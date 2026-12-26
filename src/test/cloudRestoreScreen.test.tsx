/**
 * クラウドからの復元 (M1-7): the cloud is asked only when the owner presses the button; the app's own backup files are
 * listed by the day they were saved; the one picked is opened with its password, and the phrase goes on to "pick
 * addresses" with the cloud it came from. The cloud here is one in memory; the key derivation is the real one with
 * small settings.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import { encryptBackup } from '@/core/backup/cloudBackup';
import { CloudError, type CloudErrorCode, type CloudStore } from '@/core/backup/cloudStore';
import { setLanguage } from '@/i18n';
import { expectPasswordField, toggleShown } from '@/test/passwordField';
import { renderWithTheme } from '@/test/render';
import { setCloudStoreForTest } from '@/wallet/cloudBackup';
import { cloudOutcome } from '@/wallet/cloudOutcome';
import { importDraft } from '@/wallet/importDraft';
import { tellLocked } from '@/wallet/lockSignal';
import CloudRestoreScreen from '@/wallet/screens/CloudRestoreScreen';

// Public dev phrase.
const PHRASE = 'test test test test test test test test test test test junk';
const FAST = { alg: 'argon2id' as const, m: 64, t: 1, p: 1 };

jest.mock('@/core/crypto/kdf', () => {
  const actual = jest.requireActual('@/core/crypto/kdf');
  return {
    ...actual,
    deriveKey: (secret: Uint8Array, salt: Uint8Array, p: object) => {
      if (mockPhone.fails) throw new Error('Argon2 failed');
      return actual.deriveKey(secret, salt, { ...p, m: 64, t: 1 });
    },
  };
});
const mockPhone = { fails: false };
const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
const mockWallet = { status: 'new', setupRound: 0 };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockStrict = { on: false };
jest.mock('@/wallet/a11yGuard', () => ({
  useStrictGuard: () => mockStrict.on,
  useA11yGuard: () => ({ untrusted: [] }),
  serviceNames: () => '',
  openAccessibilitySettings: jest.fn(),
}));
const mockForget = jest.fn();
/** Google's account chooser: null when this phone has none. */
const mockChoose: { pick: (() => Promise<void>) | null } = { pick: null };
jest.mock('@/wallet/cloudBackup', () => ({
  ...jest.requireActual('@/wallet/cloudBackup'),
  forgetCloudAccount: () => mockForget(),
  canChooseCloudAccount: () => mockChoose.pick !== null,
  chooseCloudAccount: () => mockChoose.pick!(),
}));
jest.mock('@/core/guard/protect', () => ({ useProtectedSurface: jest.fn() }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

const heard = new Set<(s: AppStateStatus) => void>();
jest.spyOn(AppState, 'addEventListener').mockImplementation(((kind: string, f: (s: AppStateStatus) => void) => {
  if (kind === 'change') heard.add(f);
  return { remove: () => void heard.delete(f) };
}) as never);

const AT = new Date(2026, 11, 17, 14, 3).getTime();

function cloud(files: { id: string; name: string; at: number; text: string }[], fail?: CloudErrorCode) {
  const asked = { list: 0, read: 0 };
  const store: CloudStore = {
    kind: 'icloud',
    list: async () => {
      asked.list++;
      if (fail) throw new CloudError(fail);
      return files.map(({ id, name, at }) => ({ id, name, at }));
    },
    save: async () => Promise.reject(new CloudError('failed')),
    read: async (id) => {
      asked.read++;
      return files.find((f) => f.id === id)?.text ?? Promise.reject(new CloudError('not-found'));
    },
    remove: async () => {},
  };
  return { store, asked };
}

const backup = (password: string) => JSON.stringify(encryptBackup(PHRASE, password, FAST));
const press = async (label: string) => {
  await act(async () => {
    fireEvent.press(screen.getByText(label));
  });
};
const type = async (label: string, text: string) => {
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText(label), text);
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockWallet.status = 'new';
  mockWallet.setupRound = 0;
  mockStrict.on = false;
  mockPhone.fails = false;
  mockChoose.pick = null;
  cloudOutcome.answered();
  importDraft.clear();
});
afterEach(() => {
  setCloudStoreForTest(undefined);
  setLanguage('ja');
});

it('the cloud is not asked until the button is pressed, and the warning stands over it', async () => {
  const { store, asked } = cloud([]);
  setCloudStoreForTest(store);
  await renderWithTheme(<CloudRestoreScreen />);
  expect(screen.getByTestId('restore-warning')).toBeTruthy();
  expect(asked.list).toBe(0);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByTestId('cloud-none')).toBeTruthy());
  expect(asked.list).toBe(1);
  // Each kind of phone has its own cloud (audit A4-I11).
  expect(screen.getByTestId('cloud-none-other').props.children).toBe('Android で保存したバックアップは、ここには出ません。Android の EthPay で戻せます。');
});

it('nothing found: which account was looked in, when the cloud says it (audit A4-L22)', async () => {
  const account = jest.fn(async (): Promise<string | null> => 'someone@example.com');
  setCloudStoreForTest({ ...cloud([]).store, account });
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByTestId('cloud-list-where').props.children).toBe('探したアカウント：someone@example.com'));
  account.mockRejectedValue(new CloudError('offline'));
  await press('もう一度探す');
  await waitFor(() => expect(screen.getByTestId('cloud-none')).toBeTruthy());
  expect(screen.queryByTestId('cloud-list-where')).toBeNull();
});

it('something found: the account is said there too, once: it may be the one with an older wallet’s (audit A4-J101)', async () => {
  setCloudStoreForTest({ ...cloud([{ id: 'f1', name: 'ethpay-backup-1.json', at: AT, text: backup('correct horse') }]).store, account: async () => 'someone@example.com' });
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByTestId('cloud-list-where').props.children).toBe('探したアカウント：someone@example.com'));
  expect(screen.queryByTestId('cloud-none')).toBeNull();
  await act(async () => {
    fireEvent.press(screen.getByLabelText('2026年12月17日 14:03 に保存したバックアップ'));
  });
  expect(screen.getByLabelText('パスワード')).toBeTruthy();
  expect(screen.queryByText(/someone@example\.com/)).toBeNull();
});

it('as it is left, the account looked in is forgotten: a later backup does not go there (audit A4-L2)', async () => {
  setCloudStoreForTest(cloud([]).store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  expect(mockForget).not.toHaveBeenCalled();
  await screen.unmount();
  expect(mockForget).toHaveBeenCalledTimes(1);
});

it.each([
  ['unlocked', { kind: 'not-picked', title: '別のアカウントで探す' }],
  // No auto-lock of the owner's yet, and no unlock to say it after.
  ['new', null],
])('another account picked while the app locked, wallet %s: told after the unlock (J10)', async (status, told) => {
  mockWallet.status = status;
  mockChoose.pick = async () => {
    tellLocked();
    throw new CloudError('stopped');
  };
  setCloudStoreForTest(cloud([]).store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByTestId('cloud-none')).toBeTruthy());
  await press('別のアカウントで探す');
  expect(cloudOutcome.get()).toEqual(told);
});

it("lists the app's own backups by the day they were saved, newest first, and nothing else in the folder", async () => {
  const { store } = cloud([
    { id: 'a', name: 'ethpay-backup-w1.json', at: AT - 86_400_000, text: backup('correct horse') },
    { id: 'b', name: 'something-else.txt', at: AT, text: 'x' },
    { id: 'c', name: 'ethpay-backup-w2.json', at: AT, text: backup('another one!') },
  ]);
  setCloudStoreForTest(store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByText('2026年12月17日 14:03')).toBeTruthy());
  expect(screen.getByText('2026年12月16日 14:03')).toBeTruthy();
  const rows = screen.getAllByText('iCloud のバックアップ');
  expect(rows).toHaveLength(2);
});

it('a wrong password is said and nothing goes on; the right one hands the phrase on with the cloud it came from', async () => {
  const { store } = cloud([{ id: 'a', name: 'ethpay-backup-w1.json', at: AT, text: backup('correct horse') }]);
  setCloudStoreForTest(store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByText('2026年12月17日 14:03')).toBeTruthy());
  await press('2026年12月17日 14:03');
  await type('パスワード', 'correct horsE');
  await press('ウォレットを戻す');
  await waitFor(() => expect(screen.getByTestId('cloud-error')).toBeTruthy());
  expect(screen.getByTestId('cloud-error').props.children).toBe('パスワードがちがいます');
  expect(importDraft.get()).toBeNull();
  expect(mockRouter.replace).not.toHaveBeenCalled();

  await type('パスワード', 'correct horse');
  await press('ウォレットを戻す');
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/pick-address'));
  expect(importDraft.get()).toBe(PHRASE);
  expect(importDraft.cloud()).toBe('icloud');
});

it('a backup saved by a later version: the app is to be updated, not called a broken file (audit A4-I65)', async () => {
  const later = JSON.stringify({ ...JSON.parse(backup('correct horse')), v: 2 });
  setCloudStoreForTest(cloud([{ id: 'a', name: 'ethpay-backup-w1.json', at: AT, text: later }]).store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByText('2026年12月17日 14:03')).toBeTruthy());
  await press('2026年12月17日 14:03');
  await type('パスワード', 'correct horse');
  await press('ウォレットを戻す');
  await waitFor(() => expect(screen.getByTestId('cloud-error')).toBeTruthy());
  expect(screen.getByTestId('cloud-error').props.children).toBe('このバックアップは、新しい EthPay で保存したものです。アプリを更新してから、もう一度ためしてください。');
});

it('the calculation failing on this phone: the backup is not called unreadable, and the same press works later (audit A4-I9)', async () => {
  const { store } = cloud([{ id: 'a', name: 'ethpay-backup-w1.json', at: AT, text: backup('correct horse') }]);
  setCloudStoreForTest(store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByText('2026年12月17日 14:03')).toBeTruthy());
  await press('2026年12月17日 14:03');
  await type('パスワード', 'correct horse');
  mockPhone.fails = true;
  await press('ウォレットを戻す');
  await waitFor(() => expect(screen.getByTestId('cloud-error')).toBeTruthy());
  expect(screen.getByTestId('cloud-error').props.children).toBe(
    'このスマホで、バックアップを開く計算ができませんでした。ほかのアプリを閉じて、もう一度ためしてください。バックアップは、クラウドにそのまま残っています。',
  );
  mockPhone.fails = false;
  await press('ウォレットを戻す');
  await waitFor(() => expect(importDraft.get()).toBe(PHRASE));
});

it('a password shown is dots again after the app was left; what was typed stays (audit A4-I10)', async () => {
  const { store } = cloud([{ id: 'a', name: 'ethpay-backup-w1.json', at: AT, text: backup('correct horse') }]);
  setCloudStoreForTest(store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByText('2026年12月17日 14:03')).toBeTruthy());
  await press('2026年12月17日 14:03');
  await type('パスワード', 'correct horse');
  await toggleShown();
  expectPasswordField('パスワード', true);
  await act(async () => heard.forEach((f) => f('inactive')));
  expectPasswordField('パスワード', true);
  await act(async () => heard.forEach((f) => f('background')));
  await act(async () => heard.forEach((f) => f('active')));
  expectPasswordField('パスワード', false);
  expect(screen.getByLabelText('パスワード').props.value).toBe('correct horse');
});

/** What the WalletProvider does when the first run is started over (D107). */
let redraw = () => {};
function Host() {
  const [, setN] = useState(0);
  useEffect(() => {
    redraw = () => setN((n) => n + 1);
  });
  return <CloudRestoreScreen />;
}
const startOver = async () => {
  mockWallet.setupRound++;
  await act(async () => {
    tellLocked();
    redraw();
  });
};

it('the first run started over under it: the password typed is gone, and the screen is as it was opened (audit A4-L39)', async () => {
  const { store } = cloud([{ id: 'a', name: 'ethpay-backup-w1.json', at: AT, text: backup('correct horse') }]);
  setCloudStoreForTest(store);
  await renderWithTheme(<Host />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByText('2026年12月17日 14:03')).toBeTruthy());
  await press('2026年12月17日 14:03');
  await type('パスワード', 'correct horse');
  await startOver();
  expect(screen.queryByLabelText('パスワード')).toBeNull();
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByText('2026年12月17日 14:03')).toBeTruthy());
  await press('2026年12月17日 14:03');
  expect(screen.getByLabelText('パスワード').props.value).toBe('');
});

it('started over while a backup is read: the phrase in it goes nowhere (audit A4-L39)', async () => {
  const { store } = cloud([{ id: 'a', name: 'ethpay-backup-w1.json', at: AT, text: backup('correct horse') }]);
  let answer = () => {};
  const read = (id: string) => new Promise<string>((resolve) => (answer = () => void store.read(id).then(resolve)));
  setCloudStoreForTest({ ...store, read });
  await renderWithTheme(<Host />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByText('2026年12月17日 14:03')).toBeTruthy());
  await press('2026年12月17日 14:03');
  await type('パスワード', 'correct horse');
  await press('ウォレットを戻す');
  await act(async () => new Promise((r) => setTimeout(r, 100)));
  await startOver();
  await act(async () => {
    answer();
    await new Promise((r) => setTimeout(r, 50));
  });
  expect(importDraft.get()).toBeNull();
  expect(mockRouter.replace).not.toHaveBeenCalled();
  expect(screen.getByText('iCloud から探す')).toBeTruthy();
});

it('with a wallet already there, the phrase goes on to the pick screen of ウォレットの管理', async () => {
  mockWallet.status = 'unlocked';
  const { store } = cloud([{ id: 'a', name: 'ethpay-backup-w1.json', at: AT, text: backup('correct horse') }]);
  setCloudStoreForTest(store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByText('2026年12月17日 14:03')).toBeTruthy());
  await press('2026年12月17日 14:03');
  await type('パスワード', 'correct horse');
  await press('ウォレットを戻す');
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/manage/pick-address'));
});

it('a file of that name that is no backup: said, nothing goes on', async () => {
  const { store } = cloud([{ id: 'a', name: 'ethpay-backup-w1.json', at: 0, text: 'not json' }]);
  setCloudStoreForTest(store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  // The cloud did not say when it was saved.
  await waitFor(() => expect(screen.getByText('日時不明')).toBeTruthy());
  await press('日時不明');
  await type('パスワード', 'correct horse');
  await press('ウォレットを戻す');
  await waitFor(() => expect(screen.getByTestId('cloud-error')).toBeTruthy());
  expect(screen.getByTestId('cloud-error').props.children).toBe('このファイルは、EthPay のバックアップとして読めませんでした');
  expect(importDraft.get()).toBeNull();
});

it('the cloud cannot be reached: said, and the button is there again; the sheet closed by the owner: nothing said', async () => {
  setCloudStoreForTest(cloud([], 'no-account').store);
  const first = await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByTestId('cloud-error')).toBeTruthy());
  expect(screen.getByTestId('cloud-error').props.children).toBe('このスマホに、クラウドのアカウントがありません。スマホの設定でサインインしてから、もう一度ためしてください。');
  expect(screen.getByText('iCloud から探す')).toBeTruthy();
  await first.unmount();

  setCloudStoreForTest(cloud([], 'cancelled').store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('iCloud から探す');
  await waitFor(() => expect(screen.getByText('iCloud から探す')).toBeTruthy());
  expect(screen.queryByTestId('cloud-error')).toBeNull();
});

it('a phone or build with no cloud, and a service that reads the screen: nothing is asked', async () => {
  setCloudStoreForTest(null);
  const first = await renderWithTheme(<CloudRestoreScreen />);
  expect(screen.getByTestId('cloud-unusable')).toBeTruthy();
  await first.unmount();

  const { store, asked } = cloud([]);
  setCloudStoreForTest(store);
  mockStrict.on = true;
  await renderWithTheme(<CloudRestoreScreen />);
  expect(screen.getByText('いまはクラウドから戻せません')).toBeTruthy();
  expect(asked.list).toBe(0);
});

it("a failure is said in the phone's language, not in the Japanese the table is keyed by", async () => {
  setLanguage('en');
  setCloudStoreForTest(cloud([], 'offline').store);
  await renderWithTheme(<CloudRestoreScreen />);
  await press('Look in iCloud');
  await waitFor(() => expect(screen.getByTestId('cloud-error')).toBeTruthy());
  expect(screen.getByTestId('cloud-error').props.children).toBe('Couldn’t reach the cloud. Try again where the connection is better.');
});

it("Google Drive (Android): the sheet closed is said quietly; Google's refusal is an error, with no 「紙に書く」", async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  setCloudStoreForTest({ ...cloud([], 'cancelled').store, kind: 'google' });
  const first = await renderWithTheme(<CloudRestoreScreen />);
  await press('Google ドライブ から探す');
  await waitFor(() => expect(screen.getByTestId('cloud-note')).toBeTruthy());
  expect(screen.getByTestId('cloud-note').props.children).toBe('Google の画面が閉じられたので、バックアップを見ていません。');
  expect(screen.queryByTestId('cloud-error')).toBeNull();
  await first.unmount();

  setCloudStoreForTest({ ...cloud([], 'setup').store, kind: 'google' });
  await renderWithTheme(<CloudRestoreScreen />);
  await press('Google ドライブ から探す');
  await waitFor(() => expect(screen.getByTestId('cloud-error')).toBeTruthy());
  expect(screen.getByTestId('cloud-error').props.children).toBe('Google からの読み込みの準備が、まだできていません（アプリの設定）。ひみつの言葉を入力して読み込んでください。');
});

describe.each(['android', 'ios'] as const)('the password keyboard comes up every time (owner, 2026-12-22): %s', (os) => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', os));

  it.each([
    ['a wrong password', 'correct horsE', 'パスワードがちがいます'],
    ['the cloud not reached', 'correct horse', null],
  ])('hidden and shown, and after %s', async (_what, password, line) => {
    const { store } = cloud([{ id: 'a', name: 'ethpay-backup-w1.json', at: AT, text: backup('correct horse') }]);
    const read = line ? store.read : async () => Promise.reject(new CloudError('offline'));
    setCloudStoreForTest({ ...store, read, kind: os === 'android' ? 'google' : 'icloud' });
    await renderWithTheme(<CloudRestoreScreen />);
    await press(os === 'android' ? 'Google ドライブ から探す' : 'iCloud から探す');
    await waitFor(() => expect(screen.getByText('2026年12月17日 14:03')).toBeTruthy());
    await press('2026年12月17日 14:03');
    expectPasswordField('パスワード', false);
    await toggleShown();
    expectPasswordField('パスワード', true);
    await type('パスワード', password);
    await press('ウォレットを戻す');
    await waitFor(() => expect(screen.getByTestId('cloud-error')).toBeTruthy());
    if (line) expect(screen.getByTestId('cloud-error').props.children).toBe(line);
    // Still shown, as the owner left it.
    expectPasswordField('パスワード', true);
    await toggleShown();
    expectPasswordField('パスワード', false);
    await press('ウォレットを戻す');
    await waitFor(() => expect(screen.getByTestId('cloud-error')).toBeTruthy());
    expectPasswordField('パスワード', false);
  });
});
