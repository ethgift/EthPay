/**
 * Who may see the secret words (docs/security, audit M2 and R2-M1). The words were shown after the
 * phone's own prompt (expo-local-authentication), which a phone with no screen lock let through
 * unasked and which a family member who knows the phone's passcode passes; and the phrase made at
 * setup was shown unasked for as long as the app ran. Now: right after setup, or for 10 minutes
 * after the app's own パスワード認証 (its biometric key or the app PIN); never the phone's prompt;
 * ended by a lock, by leaving the app, and by marking the backup done.
 * Replaced: secure storage -> memory (fresh per test), a cheap Argon2, expo-local-authentication,
 * the clock, and useAuthorize (the app's PIN sheet).
 */
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';

import { deriveAddresses, seedFromMnemonic } from '@/core/wallet/derive';
import { forgetAddresses } from '@/test/forgetAddresses';
import { grant } from '@/wallet/authGate';

import { ALOUD, useSecretWords, type SecretWordsState } from '../useSecretWords';
import { importWarningFor } from '../importWarning';
import { useBackupTarget, useWallet, WalletProvider, WORDS_GRANT_MS } from '../WalletProvider';

jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('@/core/vault/secureStorage', () => {
  const { memoryStorage } = jest.requireActual('@/core/vault/storage');
  let s = memoryStorage();
  return {
    secureStorage: {
      get: (k: string, o?: object) => s.get(k, o),
      set: (k: string, v: string, o?: object) => s.set(k, v, o),
      delete: (k: string, o?: object) => s.delete(k, o),
    },
    __reset: () => {
      s = memoryStorage();
    },
  };
});
jest.mock('@/core/crypto/kdf', () => {
  const real = jest.requireActual('@/core/crypto/kdf');
  return { ...real, PIN_KDF: { alg: 'argon2id', m: 64, t: 1, p: 1 } };
});
// The phone's own prompt answers as on a phone with no screen lock: it must never be asked.
const mockOsPrompt = jest.fn(async (_o: unknown) => ({ success: false, error: 'passcode_not_set' }) as { success: boolean; error?: string });
jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: async () => false,
  isEnrolledAsync: async () => false,
  getEnrolledLevelAsync: async () => 0,
  supportedAuthenticationTypesAsync: async () => [],
  authenticateAsync: (o: unknown) => mockOsPrompt(o),
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));
let mockClock = { boot: 'run-1', ms: 1_000 };
jest.mock('@/core/guard/clock', () => ({ ...jest.requireActual('@/core/guard/clock'), monotonicNow: () => mockClock }));
// The app's パスワード認証: what the owner answers in its sheet.
let mockOwnerSays = false;
const mockAuthorize = jest.fn(async (_prompt: string) => mockOwnerSays);
jest.mock('../AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
// Whether a screen reader is on (D49: it is told, out loud, that the words will be read out).
let mockScreenReader = false;
let mockStrict = false;
jest.mock('../a11yGuard', () => ({
  a11yGuard: {
    current: async () => ({ screenReader: mockScreenReader, assistOn: mockScreenReader }),
    strict: () => mockStrict,
    get: () => ({ untrusted: mockStrict ? [{ label: 'Auto Tap' }] : [] }),
  },
  useStrictGuard: () => mockStrict,
  serviceNames: (l: { label: string }[]) => l.map((s) => `「${s.label}」`).join('、'),
}));
const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
// AppState: the test moves the app to the background and back.
let appStateListener: ((s: AppStateStatus) => void) | null = null;
jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
  appStateListener = fn as (s: AppStateStatus) => void;
  return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
});

let wallet: ReturnType<typeof useWallet> | null = null;
let target: string | null = null;
function Probe() {
  const w = useWallet();
  const b = useBackupTarget();
  useEffect(() => {
    wallet = w;
    target = b;
  });
  return null;
}
let words: SecretWordsState = { status: 'loading' };
function WordsScreen({ walletId }: { walletId: string }) {
  const s = useSecretWords(walletId);
  useEffect(() => {
    words = s;
  });
  return null;
}
let showWords: ((id: string | null) => void) | null = null;
/** The app: the provider, and a backup screen the test opens and closes. */
function Host() {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    showWords = setId;
  }, []);
  return (
    <WalletProvider>
      <Probe />
      {id ? <WordsScreen walletId={id} /> : null}
    </WalletProvider>
  );
}
const PIN = '135790';

/** A first run: a new phrase, the PIN set, unlocked, the phrase not yet backed up. */
async function freshWallet(): Promise<string> {
  (jest.requireMock('@/core/vault/secureStorage') as { __reset(): void }).__reset();
  forgetAddresses();
  wallet = null;
  mockClock = { boot: 'run-1', ms: 1_000 };
  render(<Host />);
  await waitFor(() => expect(wallet?.status).toBe('new'));
  await act(async () => {
    wallet!.startNewWallet();
    const r = await wallet!.finishSetup(PIN);
    expect(r.needsBackup).toBe(true);
    r.commit();
  });
  await waitFor(() => expect(wallet?.status).toBe('unlocked'));
  return wallet!.accounts.wallets[0].id;
}

async function lockAndUnlock() {
  await act(async () => wallet!.lock());
  expect(wallet!.status).toBe('locked');
  await act(async () => {
    const r = await wallet!.unlockWithPin(PIN);
    if (!r.ok) throw new Error('unlock failed');
    r.commit();
  });
}

/** Opens a backup screen for `walletId` (closing any open one first), and waits until it has settled. */
async function openWords(walletId: string): Promise<SecretWordsState> {
  await act(async () => showWords!(null));
  words = { status: 'loading' };
  await act(async () => showWords!(walletId));
  await waitFor(() => expect(words.status).not.toBe('loading'));
  return words;
}

beforeEach(() => {
  mockScreenReader = false;
  mockStrict = false;
  announce.mockClear();
  mockOsPrompt.mockClear();
  mockAuthorize.mockClear();
  mockOwnerSays = false;
});
afterEach(() => expect(mockOsPrompt).not.toHaveBeenCalled());

describe('right after setup', () => {
  it('the new phrase is shown without asking (the PIN was set seconds ago)', async () => {
    const id = await freshWallet();
    expect(wallet!.hasWordsGrant(id)).toBe(true);
    const s = await openWords(id);
    expect(s.status).toBe('ready');
    expect(s.status === 'ready' && s.words).toHaveLength(12);
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('the leave ends after 10 minutes on the clock the owner cannot move; setting the date back does not stretch it', async () => {
    const id = await freshWallet();
    const realNow = Date.now;
    try {
      Date.now = () => realNow() - 365 * 24 * 3600 * 1000;
      mockClock = { boot: 'run-1', ms: 1_000 + WORDS_GRANT_MS - 1 };
      expect(wallet!.hasWordsGrant(id)).toBe(true);
      mockClock = { boot: 'run-1', ms: 1_000 + WORDS_GRANT_MS };
      expect(wallet!.hasWordsGrant(id)).toBe(false);
    } finally {
      Date.now = realNow;
    }
  });

  it('a clock that started again (another run) does not carry the leave over', async () => {
    const id = await freshWallet();
    mockClock = { boot: 'run-2', ms: 1_001 };
    expect(wallet!.hasWordsGrant(id)).toBe(false);
  });
});

describe('the leave ends', () => {
  it('on a lock (R2-M1)', async () => {
    const id = await freshWallet();
    await lockAndUnlock();
    expect(wallet!.hasWordsGrant(id)).toBe(false);
  });

  it('when the backup is marked done (R2-M1)', async () => {
    const id = await freshWallet();
    await act(async () => wallet!.markBackedUp(id, 'paper'));
    expect(wallet!.hasWordsGrant(id)).toBe(false);
  });

  it('paper and cloud are both kept on the wallet, whichever was made first (owner, 2026-12-23)', async () => {
    const id = await freshWallet();
    await act(async () => wallet!.markBackedUp(id, 'google'));
    await act(async () => wallet!.markBackedUp(id, 'paper'));
    expect(wallet!.accounts.wallets.find((w) => w.id === id)).toMatchObject({ backup: 'google', paper: true });
    await lockAndUnlock();
    expect(wallet!.accounts.wallets.find((w) => w.id === id)).toMatchObject({ backup: 'google', paper: true });
  });

  it('when the app goes to the background, not for a moment of inactive', async () => {
    const id = await freshWallet();
    await act(async () => appStateListener!('inactive'));
    expect(wallet!.hasWordsGrant(id)).toBe(true);
    await act(async () => appStateListener!('active'));
    await act(async () => appStateListener!('background'));
    expect(wallet!.hasWordsGrant(id)).toBe(false);
  });

  it('a wallet added later (no PIN needed to add one) gets none', async () => {
    await freshWallet();
    grant('wallet.add');
    await act(async () => wallet!.createAnotherWallet());
    const second = wallet!.accounts.wallets[1].id;
    expect(wallet!.hasWordsGrant(second)).toBe(false);
  });
});

describe('M2: the words are behind the app PIN, not the phone passcode', () => {
  it('the audit scenario (backed up, locked, unlocked with the PIN): the app PIN is asked; refused, nothing is read', async () => {
    const id = await freshWallet();
    await act(async () => wallet!.markBackedUp(id, 'paper'));
    await lockAndUnlock();
    await act(async () => wallet!.startBackup(id));
    mockOwnerSays = false;
    const s = await openWords(id);
    expect(s).toMatchObject({ status: 'denied' });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledWith('ひみつの言葉を表示します', undefined, { high: true });
    // (afterEach: the phone's prompt, which says "no screen lock", was never asked.)
  });

  it('confirmed with the app PIN: shown, and the check that follows does not ask again', async () => {
    const id = await freshWallet();
    await lockAndUnlock();
    mockOwnerSays = true;
    expect((await openWords(id)).status).toBe('ready');
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(wallet!.hasWordsGrant(id)).toBe(true);
    expect((await openWords(id)).status).toBe('ready');
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
  });

  it('confirmed, but the phone does not give the words: said as that, and a second try shows them (audit A4-I47)', async () => {
    const id = await freshWallet();
    await lockAndUnlock();
    mockOwnerSays = true;
    const store = (jest.requireMock('@/core/vault/secureStorage') as { secureStorage: { get(key: string): Promise<string | null> } }).secureStorage;
    const real = store.get;
    const get = jest.spyOn(store, 'get').mockImplementation(async (key) => {
      if (key.startsWith('vault.secret.')) throw new Error('the phone does not answer');
      return real.call(store, key);
    });
    const s = await openWords(id);
    expect(s.status).toBe('unread');
    get.mockRestore();
    await act(async () => s.status === 'unread' && s.retry());
    await waitFor(() => expect(words.status).toBe('ready'));
    // Confirmed a moment ago: not asked again.
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
  });

  it('a wallet added later asks for the app PIN before its words are shown', async () => {
    await freshWallet();
    grant('wallet.add');
    await act(async () => wallet!.createAnotherWallet());
    const second = wallet!.accounts.wallets[1].id;
    mockOwnerSays = false;
    const s = await openWords(second);
    expect(s).toMatchObject({ status: 'denied' });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    // 「もう一度ためす」 asks again, and shows them only once the owner is confirmed (audit A4-J184).
    await act(async () => s.status === 'denied' && s.retry!());
    await waitFor(() => expect(mockAuthorize).toHaveBeenCalledTimes(2));
    expect(words).toMatchObject({ status: 'denied' });
    mockOwnerSays = true;
    await act(async () => s.status === 'denied' && s.retry!());
    await waitFor(() => expect(words.status).toBe('ready'));
    expect(mockAuthorize).toHaveBeenCalledTimes(3);
  });
});

describe('D49: a screen reader user hears, and only hears, that the words will be read out', () => {
  it('said once when the words come up with a screen reader on; nothing without one', async () => {
    const id = await freshWallet();
    expect((await openWords(id)).status).toBe('ready');
    expect(announce).not.toHaveBeenCalled();
    mockScreenReader = true;
    expect((await openWords(id)).status).toBe('ready');
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(ALOUD);
  });

  it('not said when the words are not shown', async () => {
    mockScreenReader = true;
    await freshWallet();
    grant('wallet.add');
    await act(async () => wallet!.createAnotherWallet());
    expect(await openWords(wallet!.accounts.wallets[1].id)).toMatchObject({ status: 'denied' });
    expect(announce).not.toHaveBeenCalled();
  });
});

describe('R2-M1: while an accessibility service the app does not know is on, the words are not read', () => {
  it('even right after setup: blocked, with its name; nothing asked', async () => {
    const id = await freshWallet();
    mockStrict = true;
    expect(await openWords(id)).toEqual({ status: 'blocked', names: '「Auto Tap」' });
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('words already shown are dropped when one is turned on', async () => {
    const id = await freshWallet();
    expect((await openWords(id)).status).toBe('ready');
    mockStrict = true;
    // The screen is drawn again when the guard changes (useStrictGuard); here it is opened again.
    expect((await openWords(id)).status).toBe('blocked');
  });
});

describe('a phrase brought in, backed up from the wallets screen (2026-12-22)', () => {
  // The well-known public phrase of 24 words, no real funds.
  const LONG = [...Array<string>(23).fill('abandon'), 'art'].join(' ');

  it('24 words: asked for before they are shown, all shown, and still counted as brought in; no other phrase takes its place', async () => {
    const made = await freshWallet();
    grant('wallet.add');
    await act(async () => wallet!.addWallet({ kind: 'mnemonic', words: LONG, backup: 'imported', picks: [{ index: 0, address: deriveAddresses(seedFromMnemonic(LONG), 0, 1)[0].address }] }));
    const id = wallet!.accounts.wallets[1].id;
    await act(async () => wallet!.startBackup(id));
    expect(target).toBe(id);
    expect(await openWords(id)).toMatchObject({ status: 'denied' });
    expect(mockAuthorize).toHaveBeenCalledWith('ひみつの言葉を表示します', undefined, { high: true });
    mockOwnerSays = true;
    expect(await openWords(id)).toEqual({ status: 'ready', words: LONG.split(' ') });
    await act(async () => wallet!.markBackedUp(id, 'paper'));
    const { wallets, accounts } = wallet!.accounts;
    expect(wallets.find((w) => w.id === id)).toMatchObject({ backup: 'paper', origin: 'words' });
    expect(importWarningFor(wallet!.accounts, accounts.find((a) => a.walletId === id)!)).not.toBeNull();
    // The other phrase is not backed up, and is not put forward in its place.
    expect(wallets.find((w) => w.id === made)?.backup).toBe('none');
    expect(target).toBeNull();
    expect(wallet!.hasWordsGrant(id)).toBe(false);
  });
});
