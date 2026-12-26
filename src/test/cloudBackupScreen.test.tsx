/**
 * 6-3 クラウドに保存 (M1-7): the password typed twice, then the secret phrase, encrypted on the phone, saved in the
 * owner's cloud and read back, and only then the wallet marked as backed up. The cloud here is one in memory; the
 * key derivation is the real one with small settings.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus, Platform, StyleSheet, TextInput } from 'react-native';

import CloudBackupScreen from '@/app/(onboarding)/cloud-backup';
import { backupId, decryptBackup } from '@/core/backup/cloudBackup';
import { CloudError, type CloudErrorCode, type CloudStore } from '@/core/backup/cloudStore';
import { monotonicNow } from '@/core/guard/clock';
import { expectPasswordField, toggleShown } from '@/test/passwordField';
import { renderWithTheme } from '@/test/render';
import { palettes } from '@/theme';
import { setCloudStoreForTest } from '@/wallet/cloudBackup';
import { cloudOutcome } from '@/wallet/cloudOutcome';
import { tellLocked, tellOpened } from '@/wallet/lockSignal';

// Public dev phrase.
const PHRASE = 'test test test test test test test test test test test junk';

jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/core/crypto/kdf', () => {
  const actual = jest.requireActual('@/core/crypto/kdf');
  return { ...actual, deriveKey: (secret: Uint8Array, salt: Uint8Array, p: object) => actual.deriveKey(secret, salt, { ...p, m: 64, t: 1 }) };
});
const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
/** The guard against going back: what `usePreventRemove` was last given. */
const mockGuard: { on: boolean; back: () => void } = { on: false, back: () => {} };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  usePreventRemove: (on: boolean, back: () => void) => void Object.assign(mockGuard, { on, back }),
}));
const mockAuthorize = jest.fn(async (..._a: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockGrant = { given: true };
const mockTarget: { id: string | null } = { id: 'w1' };
const mockWallet = {
  accounts: { wallets: [{ id: 'w1', kind: 'mnemonic', backup: 'none' as string }], accounts: [], activeId: null },
  hasWordsGrant: jest.fn((_id: string) => mockGrant.given),
  grantWords: jest.fn((_id: string) => {}),
  readWords: jest.fn(async (_id: string) => PHRASE.split(' ')),
  markBackedUp: jest.fn((_id: string, _how: string) => {}),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet, useBackupTarget: () => mockTarget.id }));
const mockStrict = { on: false };
jest.mock('@/wallet/a11yGuard', () => ({
  useStrictGuard: () => mockStrict.on,
  useA11yGuard: () => ({ untrusted: [] }),
  serviceNames: () => '',
  openAccessibilitySettings: jest.fn(),
}));
const mockClock = { ahead: 0 };
jest.mock('@/core/guard/clock', () => {
  const actual = jest.requireActual('@/core/guard/clock');
  return { ...actual, monotonicNow: () => ({ ...actual.monotonicNow(), ms: actual.monotonicNow().ms + mockClock.ahead }) };
});
jest.mock('@/core/guard/protect', () => ({ useProtectedSurface: jest.fn() }));
/** Google's account chooser: null when this phone has none (the store in memory does not). */
const mockChoose: { pick: (() => Promise<void>) | null } = { pick: null };
const mockForget = jest.fn();
jest.mock('@/wallet/cloudBackup', () => ({
  ...jest.requireActual('@/wallet/cloudBackup'),
  canChooseCloudAccount: () => mockChoose.pick !== null,
  chooseCloudAccount: () => mockChoose.pick!(),
  forgetCloudAccount: () => mockForget(),
}));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

const heard = new Set<(s: AppStateStatus) => void>();
jest.spyOn(AppState, 'addEventListener').mockImplementation(((kind: string, f: (s: AppStateStatus) => void) => {
  if (kind === 'change') heard.add(f);
  return { remove: () => void heard.delete(f) };
}) as never);

function memory(fail?: CloudErrorCode) {
  const files: { id: string; name: string; text: string }[] = [];
  let made = 0;
  const store: CloudStore = {
    kind: 'icloud',
    list: async () => {
      if (fail) throw new CloudError(fail);
      return files.map((f, i) => ({ id: f.id, name: f.name, at: i + 1 }));
    },
    save: async (name, text) => {
      const id = `f${++made}`;
      files.push({ id, name, text });
      return { id, name, at: files.length };
    },
    read: async (id) => files.find((f) => f.id === id)?.text ?? '',
    remove: async (id) => void files.splice(files.findIndex((f) => f.id === id), 1),
  };
  return { store, files };
}

const type = async (label: string, text: string) => {
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText(label), text);
  });
};
const press = async (label: string) => {
  await act(async () => {
    fireEvent.press(screen.getByText(label));
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockGrant.given = true;
  mockTarget.id = 'w1';
  mockClock.ahead = 0;
  mockStrict.on = false;
  mockWallet.accounts.wallets[0].backup = 'none';
  mockChoose.pick = null;
});
afterEach(() => setCloudStoreForTest(undefined));

async function toRepeat(password: string) {
  await renderWithTheme(<CloudBackupScreen />);
  await type('パスワード', password);
  await press('つぎへ');
}

it('a password under 8 letters, or one letter repeated, is not taken', async () => {
  setCloudStoreForTest(memory().store);
  await renderWithTheme(<CloudBackupScreen />);
  await type('パスワード', '1234567');
  await press('つぎへ');
  expect(screen.getByTestId('cloud-error').props.children).toBe('8文字以上にしてください');
  await type('パスワード', 'aaaaaaaaaaaa');
  await press('つぎへ');
  expect(screen.getByTestId('cloud-error').props.children).toBe('同じ文字だけのパスワードは使えません');
  expect(screen.queryByText('もう一度\n入れてください')).toBeNull();
});

it('the meter says why, and never calls a password strong for its length (audit A4-M8)', async () => {
  setCloudStoreForTest(memory().store);
  await renderWithTheme(<CloudBackupScreen />);
  const says = async (password: string, line: string) => {
    await type('パスワード', password);
    expect(screen.getByTestId('cloud-meter').props.accessibilityLabel).toBe(line);
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText(/強いパスワード/)).toBeNull();
  };
  const EASY = '当てられやすいパスワードです。よくある言葉、日付、電話番号、文字の並びやくり返しだけのものは使えません';
  await says('1234567', '8文字以上にしてください');
  await says('aaaaaaaaaaaa', '同じ文字だけのパスワードは使えません');
  await says('ruby8274', '使えますが、12文字以上をおすすめします');
  await says('830591746028', '使えますが、数字だけは当てられやすいです。文字もまぜることをおすすめします');
  await says('kitamura19850401', '使えますが、よくある言葉や日付、文字の並びが入っています。もっと長くすることをおすすめします');
  await says('correct horse', '長さは十分です。Apple のアカウントなど、ほかと同じパスワードは使わないでください');
  await says('password1234', EASY);
  // Pressed anyway: the reason, once, and no second step.
  await press('つぎへ');
  expect(screen.getByTestId('cloud-error').props.children).toBe(EASY);
  expect(screen.getAllByText(EASY)).toHaveLength(1);
  expect(screen.queryByText('もう一度\n入れてください')).toBeNull();
});

it('the first step says not to save with an account or password from somebody else, once (audit A4-L23)', async () => {
  setCloudStoreForTest(memory().store);
  await renderWithTheme(<CloudBackupScreen />);
  const LINE = '他人に言われたアカウントやパスワードで保存しないでください。資産を盗まれる恐れがあります。';
  expect(screen.getAllByText(LINE)).toHaveLength(1);
  await type('パスワード', 'correct horse');
  await press('つぎへ');
  expect(screen.queryByText(LINE)).toBeNull();
});

it('typed twice the same: encrypted, saved, read back, then marked; the file opens with that password only', async () => {
  const { store, files } = memory();
  setCloudStoreForTest(store);
  await toRepeat('correct horse');
  expect(screen.getByTestId('cloud-forget')).toBeTruthy();
  await type('パスワード（もう一度）', 'correct horse');
  await press('iCloud に保存する');
  await waitFor(() => expect(screen.getAllByText('バックアップ完了').length).toBeGreaterThan(0));
  // The owner's words (2026-12-22): two paragraphs, each its own text for a screen reader, the second in red.
  expect(screen.getByText('ひみつの言葉を暗号化してiCloudに保存しました。')).toBeTruthy();
  const keep = screen.getByText('暗号化を解くパスワードは厳重に保管してください。紛失するとバックアップが使えなくなります。');
  expect(StyleSheet.flatten(keep.props.style).color).toBe(palettes.light.danger);
  expect(screen.getByTestId('cloud-done-where').props.children).toBe('保存先：この iPhone の iCloud');
  expect(mockWallet.markBackedUp).toHaveBeenCalledWith('w1', 'icloud');
  expect(files).toHaveLength(1);
  expect(files[0].name).toBe(`ethpay-backup-${backupId(PHRASE)}.json`);
  expect(files[0].text).not.toContain('junk');
  expect(decryptBackup(JSON.parse(files[0].text), 'correct horse')).toEqual({ ok: true, mnemonic: PHRASE });
  expect(decryptBackup(JSON.parse(files[0].text), 'correct horsE').ok).toBe(false);
  // The words were allowed a moment ago (right after the wallet was made): not asked again.
  expect(mockAuthorize).not.toHaveBeenCalled();
});

it('an earlier backup that could not be removed is said on the last screen, and only then (audit A4-L21)', async () => {
  const save = async () => {
    await toRepeat('correct horse');
    await type('パスワード（もう一度）', 'correct horse');
    await press('iCloud に保存する');
    await waitFor(() => expect(screen.getAllByText('バックアップ完了').length).toBeGreaterThan(0), { timeout: 5000 });
  };
  const { store, files } = memory();
  files.push({ id: 'old', name: `ethpay-backup-${backupId(PHRASE)}.json`, text: 'earlier' });
  setCloudStoreForTest({ ...store, remove: async () => Promise.reject(new CloudError('offline')) });
  await save();
  expect(screen.getByTestId('cloud-done-left').props.children).toBe('前のバックアップを消せませんでした。前のパスワードでまだ開けます。もう一度保存すると消えます。');
  expect(mockWallet.markBackedUp).toHaveBeenCalledWith('w1', 'icloud');
  await screen.unmount();
  setCloudStoreForTest(store);
  await save();
  expect(screen.queryByTestId('cloud-done-left')).toBeNull();
  expect(files).toHaveLength(1);
}, 15_000);

describe('the lock takes the screen away while it is saving (audit A4-L24)', () => {
  /** Presses save with the cloud's `call` held; gives back the way to let it go on. */
  const saveHeld = async (call: 'list' | 'save', fail?: CloudErrorCode) => {
    const { store, files } = memory();
    let go: () => void = () => {};
    const held = new Promise<void>((r) => (go = r));
    const real = store[call].bind(store) as (...a: unknown[]) => Promise<never>;
    setCloudStoreForTest({
      ...store,
      [call]: async (...a: unknown[]) => {
        await held;
        if (fail) throw new CloudError(fail);
        return real(...a);
      },
    });
    await toRepeat('correct horse');
    await type('パスワード（もう一度）', 'correct horse');
    await press('iCloud に保存する');
    await act(async () => void (await new Promise((r) => setTimeout(r, 100))));
    return { files, go };
  };
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 50))));
  beforeEach(() => cloudOutcome.answered());
  afterEach(() => tellOpened());

  it('before anything was sent: stopped, and kept to be said after the unlock', async () => {
    const { files, go } = await saveHeld('list');
    tellLocked();
    await screen.unmount();
    go();
    await settle();
    expect(files).toEqual([]);
    expect(mockWallet.markBackedUp).not.toHaveBeenCalled();
    expect(cloudOutcome.get()).toEqual({ kind: 'not-saved', walletId: 'w1', line: { text: '途中でロックされたので、止まりました。もう一度ためしてください。' } });
  });

  it('while it was being sent: it goes on, and how it ended is kept, saved or not', async () => {
    const { files, go } = await saveHeld('save');
    tellLocked();
    await screen.unmount();
    go();
    await settle();
    expect(files).toHaveLength(1);
    expect(mockWallet.markBackedUp).toHaveBeenCalledWith('w1', 'icloud');
    expect(cloudOutcome.get()).toEqual({ kind: 'saved', walletId: 'w1', cloud: 'iCloud', where: 'この iPhone の iCloud', oldLeft: false });

    const failed = await saveHeld('save', 'full');
    tellLocked();
    await screen.unmount();
    failed.go();
    await settle();
    expect(cloudOutcome.get()).toMatchObject({ kind: 'not-saved', line: { text: 'クラウドの空きが足りません。空きを作ってから、もう一度ためしてください。' } });
  });

  it('left with the wallet open: nothing is said on another screen', async () => {
    const { go } = await saveHeld('save');
    await screen.unmount();
    go();
    await settle();
    expect(mockWallet.markBackedUp).toHaveBeenCalledWith('w1', 'icloud');
    expect(cloudOutcome.get()).toBeNull();
  });

  describe('back while it is being saved is asked about once (C312)', () => {
    const slide = () => act(async () => void (await new Promise((r) => setTimeout(r, 500))));

    it('waiting: nothing is left, and the last screen comes', async () => {
      const { go } = await saveHeld('save');
      expect(mockGuard.on).toBe(true);
      await act(async () => mockGuard.back());
      expect(screen.getByText('離れても、保存は続きます。終わったら、ホームでお知らせします。「紙に書く」は、それから始めてください。')).toBeTruthy();
      await press('このまま待つ');
      await slide();
      expect(mockRouter.back).not.toHaveBeenCalled();
      // Asked again, and the save ends under the question: the question goes with it.
      await act(async () => mockGuard.back());
      go();
      await settle();
      expect(screen.getByText('ホームへ')).toBeTruthy();
      expect(screen.queryByText('このまま待つ')).toBeNull();
      expect(mockGuard.on).toBe(false);
    });

    it('leaving: gone back, and how it ended is said on the home screen', async () => {
      const { go } = await saveHeld('save');
      await act(async () => mockGuard.back());
      await press('離れる');
      expect(mockGuard.on).toBe(false);
      await slide();
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
      await screen.unmount();
      go();
      await settle();
      expect(cloudOutcome.get()).toMatchObject({ kind: 'saved', walletId: 'w1' });
    });
  });
});

it('typed differently the second time: said, nothing read, nothing saved', async () => {
  const { store, files } = memory();
  setCloudStoreForTest(store);
  await toRepeat('correct horse');
  await type('パスワード（もう一度）', 'correct horsE');
  await press('iCloud に保存する');
  expect(screen.getByTestId('cloud-error').props.children).toBe('パスワードが合いません');
  expect(mockWallet.readWords).not.toHaveBeenCalled();
  expect(files).toEqual([]);
  expect(mockWallet.markBackedUp).not.toHaveBeenCalled();
});

describe('the owner says yes before a password can be chosen (audit A4-L2)', () => {
  const ASK = 'ひみつの言葉を暗号化してクラウドに保存';
  const START_OVER = 'アプリを離れたか、時間がたったので、はじめからになりました。';
  /** The one-minute clock, held here so that the test need not wait for it. */
  let minute: (() => void) | null = null;
  const realSetTimeout = globalThis.setTimeout;
  let os: { restore: () => void } | null = null;
  const onAndroid = () => void (os = jest.replaceProperty(Platform, 'OS', 'android'));
  beforeEach(() => {
    minute = null;
    // Not a jest.fn: waitFor would take the clock for a made-up one.
    globalThis.setTimeout = ((f: () => void, ms?: number, ...rest: []) => {
      if (ms !== 60_000) return realSetTimeout(f, ms, ...rest);
      minute = f;
      return realSetTimeout(() => {}, 0);
    }) as never;
  });
  afterEach(() => {
    globalThis.setTimeout = realSetTimeout;
    os?.restore();
    os = null;
  });
  /** The app is left: what the wallet does then (D48) and what the screen hears. */
  const leave = (states: AppStateStatus[] = ['background', 'active']) =>
    act(async () => {
      mockGrant.given = false;
      for (const s of states) heard.forEach((f) => f(s));
    });
  const atTheGate = (line: string | null) => {
    expect(screen.getByTestId('cloud-gate')).toBeTruthy();
    expect(screen.queryByLabelText('パスワード')).toBeNull();
    expect(screen.queryByTestId('cloud-note')?.props.children ?? null).toBe(line);
  };

  it('no password field until then; refused, it can be asked again; given, the save asks for nothing more', async () => {
    const { store, files } = memory();
    setCloudStoreForTest(store);
    mockGrant.given = false;
    mockAuthorize.mockResolvedValueOnce(false);
    await renderWithTheme(<CloudBackupScreen />);
    expect(mockAuthorize).toHaveBeenCalledWith(ASK, undefined, { high: true });
    atTheGate(null);
    await press('つぎへ');
    expect(mockAuthorize).toHaveBeenCalledTimes(2);
    // For this screen only: the words themselves are not opened by it.
    expect(mockWallet.grantWords).not.toHaveBeenCalled();
    await type('パスワード', 'correct horse');
    await press('つぎへ');
    await type('パスワード（もう一度）', 'correct horse');
    await press('iCloud に保存する');
    await waitFor(() => expect(mockWallet.markBackedUp).toHaveBeenCalledWith('w1', 'icloud'));
    expect(files).toHaveLength(1);
    expect(mockAuthorize).toHaveBeenCalledTimes(2);
  });

  it('a password someone else typed twice is not left for the owner’s yes: the app left, it is gone', async () => {
    const { store, files } = memory();
    setCloudStoreForTest(store);
    await toRepeat('correct horse');
    await type('パスワード（もう一度）', 'correct horse');
    await leave(['inactive']);
    expect(screen.getByText('iCloud に保存する')).toBeTruthy();
    await leave();
    atTheGate(START_OVER);
    await press('つぎへ');
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('パスワード').props.value).toBe('');
    expect(files).toEqual([]);
  });

  it('a minute with nothing typed: the same, and asked again even while the words may still be shown', async () => {
    setCloudStoreForTest(memory().store);
    await renderWithTheme(<CloudBackupScreen />);
    await type('パスワード', 'correct horse');
    await act(async () => minute!());
    atTheGate(START_OVER);
    expect(mockGrant.given).toBe(true);
    await press('つぎへ');
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
  });

  it('the yes ran out by the time of the save: not asked for over the typed password, but from the start', async () => {
    const { store, files } = memory();
    setCloudStoreForTest(store);
    await toRepeat('correct horse');
    await type('パスワード（もう一度）', 'correct horse');
    const now = monotonicNow();
    mockClock.ahead = 10 * 60_000 + 1;
    expect(monotonicNow().ms).toBeGreaterThan(now.ms + 10 * 60_000);
    await press('iCloud に保存する');
    atTheGate(START_OVER);
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockWallet.readWords).not.toHaveBeenCalled();
    expect(files).toEqual([]);
  });

  it('once the save has begun, Google’s own sheet does not count as leaving: closed there, it can be pressed again', async () => {
    onAndroid();
    const { store } = memory();
    let sheet: (e?: CloudError) => void = () => {};
    const list = () => new Promise<[]>((ok, no) => void (sheet = (e) => (e ? no(e) : ok([]))));
    setCloudStoreForTest({ ...store, kind: 'google', list: jest.fn(async () => [] as never[]).mockImplementationOnce(list as never).mockImplementationOnce(list as never) });
    await toRepeat('correct horse');
    await type('パスワード（もう一度）', 'correct horse');
    const save = async () => {
      await press('Google ドライブ に保存する');
      await act(async () => void (await new Promise((r) => realSetTimeout(r, 100))));
      await leave();
      expect(screen.getAllByText('保存しています').length).toBeGreaterThan(0);
    };
    await toggleShown();
    await save();
    await act(async () => sheet(new CloudError('cancelled')));
    // Shown before; the app was left meanwhile (audit A4-I10).
    expectPasswordField('パスワード（もう一度）', false);
    expect(screen.getByTestId('cloud-note').props.children).toBe('Google の画面が閉じられたので、保存していません。');
    expect(mockWallet.markBackedUp).not.toHaveBeenCalled();
    await save();
    await act(async () => sheet());
    await waitFor(() => expect(mockWallet.markBackedUp).toHaveBeenCalledWith('w1', 'google'));
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it.each<[string, { backup: string; origin?: string }]>([
    ['saved from here before', { backup: 'google', origin: 'created' }],
    ['typed in: another phone may have saved them', { backup: 'imported', origin: 'words' }],
    ['written on paper here, and perhaps typed in elsewhere', { backup: 'paper', origin: 'created' }],
  ])('an earlier backup of these words in the account it goes to is said to go (audit A4-J99, A4-J100): %s', async (_name, w) => {
    onAndroid();
    Object.assign(mockWallet.accounts.wallets[0], w);
    setCloudStoreForTest({ ...memory().store, kind: 'google' });
    await renderWithTheme(<CloudBackupScreen />);
    expect(screen.getByTestId('cloud-replaces').props.children).toBe('保存先のアカウントに、このひみつの言葉の前のバックアップがあれば、消えて、ここで決めるパスワードのものに替わります。');
  });

  it('words just made here have no earlier backup: nothing is said of one', async () => {
    onAndroid();
    Object.assign(mockWallet.accounts.wallets[0], { backup: 'none', origin: 'created' });
    setCloudStoreForTest({ ...memory().store, kind: 'google' });
    await renderWithTheme(<CloudBackupScreen />);
    expect(screen.queryByTestId('cloud-replaces')).toBeNull();
  });

  it('the account it went to is on the last screen (Google)', async () => {
    onAndroid();
    mockWallet.accounts.wallets[0].backup = 'google';
    setCloudStoreForTest({ ...memory().store, kind: 'google', account: async () => 'someone@example.com' });
    await renderWithTheme(<CloudBackupScreen />);
    await type('パスワード', 'correct horse');
    await press('つぎへ');
    await type('パスワード（もう一度）', 'correct horse');
    await press('Google ドライブ に保存する');
    await waitFor(() => expect(screen.getByTestId('cloud-done-where').props.children).toBe('保存先：someone@example.com'));
  });

  it('not the account meant: another is picked on the last screen, and it is saved there from the password on (audit A4-L22)', async () => {
    onAndroid();
    mockWallet.accounts.wallets[0].backup = 'google';
    const { store, files } = memory();
    let mine = 'theirs@example.com';
    setCloudStoreForTest({ ...store, kind: 'google', account: async () => mine });
    const save = async () => {
      await type('パスワード', 'correct horse');
      await press('つぎへ');
      await type('パスワード（もう一度）', 'correct horse');
      await press('Google ドライブ に保存する');
      await waitFor(() => expect(screen.getByTestId('cloud-done-where').props.children).toBe(`保存先：${mine}`));
    };
    await renderWithTheme(<CloudBackupScreen />);
    await save();
    // No chooser on this phone: no button.
    expect(screen.queryByText('別のアカウントに保存する')).toBeNull();
    await screen.unmount();

    mockChoose.pick = async () => {
      throw new CloudError('cancelled');
    };
    await renderWithTheme(<CloudBackupScreen />);
    await save();
    await press('別のアカウントに保存する');
    // Closed without a choice: it is saved all the same, and nothing on the screen says otherwise (A4-J220).
    expect(screen.queryByTestId('cloud-note')).toBeNull();
    expect(screen.queryByText(/保存していません/)).toBeNull();
    expect(screen.getByTestId('cloud-done-where').props.children).toBe(`保存先：${mine}`);
    mockChoose.pick = async () => {
      heard.forEach((f) => f('background'));
      heard.forEach((f) => f('active'));
      mine = 'owner@example.com';
    };
    await press('別のアカウントに保存する');
    expect(screen.getByTestId('cloud-another').props.children).toBe('保存先：owner@example.com\n前のアカウントに保存したバックアップは、そのまま残ります。');
    // One that this account may have of these words already does not stay (A4-J135).
    expect(screen.getByTestId('cloud-replaces').props.children).toMatch(/^保存先のアカウントに、このひみつの言葉の前のバックアップがあれば、消えて/);
    expect(screen.getByLabelText('パスワード').props.value).toBe('');
    await save();
    expect(files).toHaveLength(1);
  });

  it.each([
    ['the same one again', async () => 'someone@example.com'],
    ['nobody knows which', () => Promise.reject(new CloudError('offline'))],
  ])('an account picked anew, %s: what is there is not said to stay (A4-J135)', async (_name, after) => {
    onAndroid();
    let account: () => Promise<string> = async () => 'someone@example.com';
    setCloudStoreForTest({ ...memory().store, kind: 'google', account: () => account() });
    mockChoose.pick = async () => void (account = after);
    await renderWithTheme(<CloudBackupScreen />);
    await type('パスワード', 'correct horse');
    await press('つぎへ');
    await type('パスワード（もう一度）', 'correct horse');
    await press('Google ドライブ に保存する');
    await waitFor(() => expect(screen.getByTestId('cloud-done-where')).toBeTruthy());
    await press('別のアカウントに保存する');
    await waitFor(() => expect(screen.getByTestId('cloud-replaces')).toBeTruthy());
    expect(screen.queryByTestId('cloud-another')).toBeNull();
    expect(screen.queryByText(/そのまま残ります/)).toBeNull();
  });

  it('another account picked while the app locked (auto-lock at once): told after the unlock (J10)', async () => {
    onAndroid();
    setCloudStoreForTest({ ...memory().store, kind: 'google', account: async () => 'someone@example.com' });
    mockChoose.pick = async () => {
      tellLocked();
      await screen.unmount();
      throw new CloudError('stopped');
    };
    await renderWithTheme(<CloudBackupScreen />);
    await type('パスワード', 'correct horse');
    await press('つぎへ');
    await type('パスワード（もう一度）', 'correct horse');
    await press('Google ドライブ に保存する');
    await waitFor(() => expect(screen.getByTestId('cloud-done-where')).toBeTruthy());
    await press('別のアカウントに保存する');
    expect(cloudOutcome.get()).toEqual({ kind: 'not-picked', title: '別のアカウントに保存する' });
    cloudOutcome.answered();
    tellOpened();
  });

  it('as the screen goes, the account picked on it is let go of: a later save asks for the owner’s again (J11)', async () => {
    onAndroid();
    setCloudStoreForTest({ ...memory().store, kind: 'google' });
    await renderWithTheme(<CloudBackupScreen />);
    expect(mockForget).not.toHaveBeenCalled();
    await screen.unmount();
    expect(mockForget).toHaveBeenCalledTimes(1);
  });

  it('Google does not say whose it is: saved all the same, and nothing is said of an account', async () => {
    onAndroid();
    setCloudStoreForTest({ ...memory().store, kind: 'google', account: async () => Promise.reject(new CloudError('offline')) });
    await toRepeat('correct horse');
    expect(screen.queryByTestId('cloud-replaces')).toBeNull();
    await type('パスワード（もう一度）', 'correct horse');
    await press('Google ドライブ に保存する');
    await waitFor(() => expect(screen.getAllByText('バックアップ完了').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('cloud-done-where')).toBeNull();
  });
});

it('the cloud cannot be reached: said, not marked, and the screen is back on the second step', async () => {
  setCloudStoreForTest(memory('offline').store);
  await toRepeat('correct horse');
  await type('パスワード（もう一度）', 'correct horse');
  await press('iCloud に保存する');
  await waitFor(() => expect(screen.getByTestId('cloud-error')).toBeTruthy());
  expect(screen.getByTestId('cloud-error').props.children).toBe('クラウドにつながりませんでした。電波のよい所で、もう一度ためしてください。');
  expect(mockWallet.markBackedUp).not.toHaveBeenCalled();
  expect(screen.getByText('iCloud に保存する')).toBeTruthy();
});

it("the owner closed the cloud's own sheet: nothing is said, nothing marked", async () => {
  setCloudStoreForTest(memory('cancelled').store);
  await toRepeat('correct horse');
  await type('パスワード（もう一度）', 'correct horse');
  await press('iCloud に保存する');
  await waitFor(() => expect(screen.getByText('iCloud に保存する')).toBeTruthy());
  expect(screen.queryByTestId('cloud-error')).toBeNull();
  expect(mockWallet.markBackedUp).not.toHaveBeenCalled();
});

it('a phone or build with no cloud: said, with the way to paper', async () => {
  setCloudStoreForTest(null);
  await renderWithTheme(<CloudBackupScreen />);
  expect(screen.getByTestId('cloud-unusable')).toBeTruthy();
  await press('紙に書く');
  expect(mockRouter.replace).toHaveBeenCalledWith('/backup');
});

it('while a service the app does not know reads the screen: no password is taken', async () => {
  setCloudStoreForTest(memory().store);
  mockStrict.on = true;
  await renderWithTheme(<CloudBackupScreen />);
  expect(screen.getByText('いまはクラウドに保存できません')).toBeTruthy();
  expect(screen.queryByLabelText('パスワード')).toBeNull();
});

describe('Google Drive (Android): every failure says why (owner, 2026-12-17)', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'android'));

  function google(fail: CloudError) {
    const store: CloudStore = { ...memory().store, kind: 'google', list: async () => Promise.reject(fail) };
    return store;
  }
  async function saveWith(fail: CloudError) {
    setCloudStoreForTest(google(fail));
    await toRepeat('correct horse');
    await type('パスワード（もう一度）', 'correct horse');
    await press('Google ドライブ に保存する');
    await waitFor(() => expect(screen.getByText('Google ドライブ に保存する')).toBeTruthy());
  }

  it("Google's sheet closed by the owner: a quiet line, not an error, nothing marked", async () => {
    await saveWith(new CloudError('cancelled'));
    expect(screen.queryByTestId('cloud-error')).toBeNull();
    expect(screen.getByTestId('cloud-note').props.children).toBe('Google の画面が閉じられたので、保存していません。');
    expect(mockWallet.markBackedUp).not.toHaveBeenCalled();
    // Typing again clears it.
    await type('パスワード（もう一度）', 'correct hors');
    expect(screen.queryByTestId('cloud-note')).toBeNull();
  });

  it("no OAuth client for this build: the app's own setup, as an error", async () => {
    await saveWith(new CloudError('setup', 'setup', 'G10'));
    expect(screen.getByTestId('cloud-error').props.children).toBe('Google への保存の準備が、まだできていません（アプリの設定）。いまは「紙に書く」を使ってください。');
    expect(screen.queryByTestId('cloud-note')).toBeNull();
  });

  it('anything else: with the short code', async () => {
    await saveWith(new CloudError('failed', 'x', 'D503-backendError'));
    expect(screen.getByTestId('cloud-error').props.children).toBe('Google に保存できませんでした（コード D503-backendError）。少し待ってから、もう一度ためしてください。');
  });
});

describe.each(['android', 'ios'] as const)('the password keyboard comes up every time (owner, 2026-12-22): %s', (os) => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', os));
  const REPEAT = 'パスワード（もう一度）';
  const SAVE = os === 'android' ? 'Google ドライブ に保存する' : 'iCloud に保存する';
  const storeOf = (fail?: CloudErrorCode): CloudStore => ({ ...memory(fail).store, kind: os === 'android' ? 'google' : 'icloud' });

  /** Hidden, shown and hidden again, from whichever it is now. */
  async function bothWays(label: string, shown: boolean) {
    for (const now of [shown, !shown, shown]) {
      expectPasswordField(label, now);
      await toggleShown();
    }
    expectPasswordField(label, !shown);
    await toggleShown();
  }

  it('first step: hidden and shown, before and after each refusal', async () => {
    setCloudStoreForTest(storeOf());
    await renderWithTheme(<CloudBackupScreen />);
    await bothWays('パスワード', false);
    for (const refused of ['1234567', 'aaaaaaaaaaaa']) {
      await type('パスワード', refused);
      await press('つぎへ');
      expect(screen.getByTestId('cloud-error')).toBeTruthy();
      await bothWays('パスワード', false);
    }
    // Refused while shown: still shown, still a password keyboard.
    await toggleShown();
    await press('つぎへ');
    expect(screen.getByTestId('cloud-error')).toBeTruthy();
    await bothWays('パスワード', true);
  });

  it('second step: hidden again on arrival; hidden and shown, also after 「パスワードが合いません」', async () => {
    setCloudStoreForTest(storeOf());
    await renderWithTheme(<CloudBackupScreen />);
    await type('パスワード', 'correct horse');
    await toggleShown();
    await press('つぎへ');
    await bothWays(REPEAT, false);
    await type(REPEAT, 'correct horsE');
    await toggleShown();
    await press(SAVE);
    expect(screen.getByTestId('cloud-error').props.children).toBe('パスワードが合いません');
    await bothWays(REPEAT, true);
  });

  it.each([['failed', false], ['failed', true], ['cancelled', false], ['cancelled', true]] as const)('after a save that %s, pressed with the password shown = %s', async (fail, shown) => {
    setCloudStoreForTest(storeOf(fail));
    await toRepeat('correct horse');
    await type(REPEAT, 'correct horse');
    if (shown) await toggleShown();
    await press(SAVE);
    await waitFor(() => expect(screen.getByText(SAVE)).toBeTruthy());
    expect(screen.queryByTestId('cloud-error') !== null).toBe(fail === 'failed');
    expect(screen.getByLabelText(REPEAT).props.value).toBe('correct horse');
    await bothWays(REPEAT, shown);
  });

  it('「表示」 while typing: the text and the focus stay, the cursor at the end; not focused, no keyboard is brought up', async () => {
    // The jest preset's TextInput has no setSelection; the real one always does.
    const setSelection = jest.fn();
    Object.assign((TextInput as unknown as { prototype: object }).prototype, { setSelection });
    setCloudStoreForTest(storeOf());
    await renderWithTheme(<CloudBackupScreen />);
    await type('パスワード', 'correct');
    await toggleShown();
    expect(screen.getByLabelText('パスワード').props.autoFocus).toBe(false);
    await act(async () => {
      fireEvent(screen.getByLabelText('パスワード'), 'focus');
    });
    await toggleShown();
    expect(screen.getByLabelText('パスワード').props.value).toBe('correct');
    // Android: a new input takes the focus over. iOS: the same input, still focused.
    expect(screen.getByLabelText('パスワード').props.autoFocus).toBe(os === 'android');
    expect(setSelection.mock.calls).toEqual(os === 'android' ? [[7, 7]] : []);
  });

  it('letters of any kind are still taken', async () => {
    setCloudStoreForTest(storeOf());
    await renderWithTheme(<CloudBackupScreen />);
    await type('パスワード', 'ひみつの🐎にんじん畑');
    await press('つぎへ');
    expect(screen.getByLabelText(REPEAT)).toBeTruthy();
  });
});

describe('a second save, with another password, after the first was left while it ran (audit A4-L6)', () => {
  it('the first one ends and lets the target go: the second still saves, and is the one that stays', async () => {
    const { store, files } = memory();
    let up: () => void = () => {};
    const slow = new Promise<void>((r) => (up = r));
    const save = jest.fn(store.save).mockImplementationOnce(async (name, text) => {
      await slow;
      return store.save(name, text);
    });
    setCloudStoreForTest({ ...store, save });
    mockWallet.markBackedUp.mockImplementationOnce(() => void (mockTarget.id = null));
    await toRepeat('correct horse');
    await type('パスワード（もう一度）', 'correct horse');
    await press('iCloud に保存する');
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    // Back, and in again, with another password, pressed before the first is through.
    await screen.unmount();
    await toRepeat('quiet lantern 57');
    await type('パスワード（もう一度）', 'quiet lantern 57');
    await press('iCloud に保存する');
    await act(async () => up());
    await waitFor(() => expect(screen.getAllByText('バックアップ完了').length).toBeGreaterThan(0));
    expect(mockWallet.markBackedUp).toHaveBeenCalledTimes(2);
    expect(files).toHaveLength(1);
    expect(decryptBackup(JSON.parse(files[0].text), 'quiet lantern 57')).toEqual({ ok: true, mnemonic: PHRASE });
  });

  it('the first one failed after it was left: once the second is saved, that is said no more; what is held of another phrase is (J46)', async () => {
    const line = { text: 'クラウドの空きが足りません。空きを作ってから、もう一度ためしてください。' };
    setCloudStoreForTest(memory().store);
    for (const [walletId, after] of [
      ['w1', null],
      ['w2', { kind: 'not-saved', walletId: 'w2', line }],
    ] as const) {
      mockTarget.id = 'w1';
      cloudOutcome.tell({ kind: 'not-saved', walletId, line });
      await toRepeat('quiet lantern 57');
      await type('パスワード（もう一度）', 'quiet lantern 57');
      await press('iCloud に保存する');
      await waitFor(() => expect(screen.getAllByText('バックアップ完了').length).toBeGreaterThan(0));
      expect(cloudOutcome.get()).toEqual(after);
      await screen.unmount();
    }
    cloudOutcome.answered();
  });

  it('pressed only after the first ended: saved as well', async () => {
    const { store, files } = memory();
    setCloudStoreForTest(store);
    await toRepeat('quiet lantern 57');
    await type('パスワード（もう一度）', 'quiet lantern 57');
    mockTarget.id = null;
    // A render in between, as the provider's change of the target makes.
    await toggleShown();
    await press('iCloud に保存する');
    await waitFor(() => expect(mockWallet.markBackedUp).toHaveBeenCalledWith('w1', 'icloud'));
    expect(files).toHaveLength(1);
  });

  it('opened with no phrase to save: said, not silence', async () => {
    setCloudStoreForTest(memory().store);
    mockTarget.id = null;
    await renderWithTheme(<CloudBackupScreen />);
    const line = '保存するひみつの言葉がありません。ウォレットの管理から開き直してください。';
    await waitFor(() => expect(screen.getByTestId('cloud-error').props.children).toBe(line));
    await press('つぎへ');
    expect(screen.getByTestId('cloud-error').props.children).toBe(line);
    expect(mockAuthorize).not.toHaveBeenCalled();
  });
});
