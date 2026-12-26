/**
 * docs/DEVICE_LOCK.md on the real WalletProvider and vault: a wallet made without a question, opened and confirmed by the
 * phone's own prompt; the app's own passcode on and off; and what happens when the phone loses its screen lock, or its key
 * does not open.
 */
import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';

import { getSettingsStore } from '@/store/settings';
import { forgetAddresses } from '@/test/forgetAddresses';
import { phone } from '@/test/phoneKeys';

import { beginPasscodeVisit, clearGrants, grant, inPasscodeVisit, NotAuthorized } from '../authGate';
import { useWallet, WalletProvider } from '../WalletProvider';

jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('@/core/vault/secureStorage', () => jest.requireActual('@/test/phoneKeys'));
jest.mock('@/core/guard/screenLock', () => jest.requireActual('@/test/phoneKeys'));
jest.mock('@/core/guard/ownerConfirm', () => jest.requireActual('@/test/phoneKeys'));
jest.mock('@/core/crypto/kdf', () => {
  const real = jest.requireActual('@/core/crypto/kdf');
  return { ...real, PIN_KDF: { alg: 'argon2id', m: 64, t: 1, p: 1 } };
});
jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: async () => true,
  isEnrolledAsync: async () => true,
  getEnrolledLevelAsync: async () => 3,
  supportedAuthenticationTypesAsync: async () => [1],
  authenticateAsync: async () => ({ success: false, error: 'not_used' }),
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));

const PIN = '482913';
let wallet: ReturnType<typeof useWallet>;
function Probe() {
  const w = useWallet();
  useEffect(() => {
    wallet = w;
  });
  return null;
}
const start = () =>
  render(
    <WalletProvider>
      <Probe />
    </WalletProvider>,
  );
const drawn = (status: string) => waitFor(() => expect(wallet?.status).toBe(status));

async function newWallet(pin: string | null) {
  await start();
  await drawn('new');
  await act(async () => {
    wallet.startNewWallet();
    (await wallet.finishSetup(pin)).commit();
  });
  await drawn('unlocked');
}
/** Closes the app and opens it again. */
async function restart(status = 'locked') {
  await cleanup();
  await start();
  await drawn(status);
}
async function openWithDevice() {
  let r: Awaited<ReturnType<typeof wallet.unlockWithDevice>> | null = null;
  await act(async () => {
    r = await wallet.unlockWithDevice();
    if (r.ok) r.commit();
  });
  return r!;
}

beforeEach(() => {
  phone.reset();
  clearGrants();
  forgetAddresses();
  getSettingsStore().set('biometrics', true);
  wallet = undefined as never;
});
afterEach(async () => void (await cleanup()));

describe('the first run on a phone with a screen lock', () => {
  it('makes the wallet without a single prompt, and the words are shown without one too (D48)', async () => {
    await newWallet(null);
    expect(phone.prompts).toEqual([]);
    expect(wallet.mode).toBe('device');
    expect(wallet.hasWordsGrant(wallet.accounts.accounts[0].walletId)).toBe(true);
  });

  it('leaves nothing behind when the key is not kept, and works at the next try', async () => {
    await start();
    await drawn('new');
    phone.broken = true;
    await act(async () => {
      wallet.startNewWallet();
      await expect(wallet.finishSetup(null)).rejects.toThrow();
    });
    phone.broken = false;
    expect(phone.has('vault.device')).toBe(false);
    expect(wallet.hasPending()).toBe(true);
    await act(async () => void (await wallet.finishSetup(null)).commit());
    await drawn('unlocked');
  });
});

describe('opening and confirming with the phone’s lock', () => {
  it('opens after a restart with one prompt; closing it leaves the wallet locked', async () => {
    await newWallet(null);
    await restart();
    phone.answer = 'cancel';
    expect(await openWithDevice()).toEqual({ ok: false, reason: 'cancelled' });
    expect(wallet.status).toBe('locked');
    phone.answer = 'yes';
    expect((await openWithDevice()).ok).toBe(true);
    await drawn('unlocked');
    expect(phone.prompts).toHaveLength(2);
  });

  it('a confirmation is one prompt, for a biometric only when that is asked for', async () => {
    await newWallet(null);
    expect(await wallet.confirmWithDevice('送金')).toBe('yes');
    expect(await wallet.confirmWithDevice('送金', { biometricOnly: true })).toBe('yes');
    expect(phone.prompts.map((p) => p.biometricOnly)).toEqual([false, true]);
    phone.answer = 'cancel';
    expect(await wallet.confirmWithDevice('送金')).toBe('no');
    phone.answer = 'stuck';
    expect(await wallet.confirmWithDevice('送金')).toBe('failed');
    phone.dropLock();
    expect(await wallet.confirmWithDevice('送金')).toBe('gone');
  });
});

describe('a passcode of the app’s own', () => {
  it('needs the leave, then opens EthPay in place of the phone’s lock; the spare key goes', async () => {
    await newWallet(null);
    await expect(wallet.passcodeOn(PIN)).rejects.toThrow(NotAuthorized);
    expect(wallet.mode).toBe('device');
    grant('passcode.on');
    await act(async () => wallet.passcodeOn(PIN));
    expect(wallet.mode).toBe('app');
    expect(phone.has('vault.spare') || phone.has('vault.device')).toBe(false);
    expect(getSettingsStore().get('biometrics')).toBe(true);
    await restart();
    expect(wallet.mode).toBe('app');
    expect((await openWithDevice()).ok).toBe(false);
    await act(async () => {
      const r = await wallet.unlockWithPin(PIN);
      if (r.ok) r.commit();
    });
    await drawn('unlocked');
  });

  it('goes off with the leave and one prompt; not without it, with a closed prompt, or no screen lock', async () => {
    await newWallet(PIN);
    const before = phone.prompts.length;
    await expect(wallet.passcodeOff()).rejects.toThrow(NotAuthorized);
    expect(phone.prompts).toHaveLength(before);
    grant('passcode.off');
    phone.answer = 'cancel';
    expect(await wallet.passcodeOff()).toBe('failed');
    grant('passcode.off');
    phone.lock = 'none';
    expect(await wallet.passcodeOff()).toBe('nolock');
    expect(wallet.mode).toBe('app');
    phone.lock = 'set';
    phone.answer = 'yes';
    await act(async () => expect(await wallet.passcodeOff()).toBe('ok'));
    expect(wallet.mode).toBe('device');
    expect(phone.has('vault.bio')).toBe(false);
    await restart();
    expect((await openWithDevice()).ok).toBe(true);
  });

  it('in one visit: on, changed and off, each by the confirmation at the door', async () => {
    await newWallet(null);
    grant('passcode.open');
    beginPasscodeVisit();
    await act(async () => wallet.passcodeOn(PIN));
    await act(async () => wallet.changePin('730561'));
    expect((await wallet.checkPin(PIN)).ok).toBe(false);
    expect((await wallet.checkPin('730561')).ok).toBe(true);
    await act(async () => expect(await wallet.passcodeOff()).toBe('ok'));
    expect(wallet.mode).toBe('device');
    // A lock ends it.
    await act(async () => wallet.lock());
    expect(inPasscodeVisit()).toBe(false);
  });

  it('no other confirmation changes the passcode, and the visit is no leave for anything else', async () => {
    await newWallet(PIN);
    for (const a of ['wallet.add', 'autolock.longer', 'rpc.set', 'passcode.open'] as const) grant(a);
    expect((await wallet.checkPin(PIN)).ok).toBe(true);
    expect(await wallet.confirmWithBiometrics('送金')).toBe(true);
    await expect(wallet.changePin('730561')).rejects.toThrow(NotAuthorized);
    await expect(wallet.passcodeOff()).rejects.toThrow(NotAuthorized);
    clearGrants();
    grant('passcode.open');
    beginPasscodeVisit();
    await expect(wallet.createAnotherWallet()).rejects.toThrow(NotAuthorized);
  });

  it('forgotten: the fingerprint, then a new one', async () => {
    await newWallet(PIN);
    await restart();
    await act(async () => expect(await wallet.openForgotten()).toBe(true));
    expect(wallet.status).toBe('locked');
    await act(async () => void (await wallet.resetPasscode('730561')).commit());
    await drawn('unlocked');
    expect((await wallet.checkPin(PIN)).ok).toBe(false);
    expect((await wallet.checkPin('730561')).ok).toBe(true);
  });

  it('what was opened for a new passcode is closed by a lock: the old one stays', async () => {
    await newWallet(PIN);
    await restart();
    await act(async () => expect(await wallet.openForgotten()).toBe(true));
    await act(async () => wallet.lock());
    await expect(wallet.resetPasscode('730561')).rejects.toThrow();
    expect((await wallet.checkPin(PIN)).ok).toBe(true);
  });
});

describe('the phone lost its screen lock', () => {
  it('while EthPay is open: a passcode is set without a prompt', async () => {
    await newWallet(null);
    expect(await wallet.needsPasscode()).toBe(false);
    phone.dropLock();
    expect(await wallet.needsPasscode()).toBe(true);
    await act(async () => wallet.passcodeOn(PIN));
    expect(wallet.mode).toBe('app');
    expect(phone.prompts).toEqual([]);
  });

  it('while it is locked: nothing opens before a passcode is set', async () => {
    await newWallet(null);
    phone.dropLock();
    await restart();
    expect(await openWithDevice()).toEqual({ ok: false, reason: 'passcode' });
    expect(wallet.status).toBe('locked');
    await act(async () => void (await wallet.resetPasscode(PIN)).commit());
    await drawn('unlocked');
    expect(wallet.mode).toBe('app');
    expect(phone.has('vault.spare')).toBe(false);
  });

  it('and has one again: a new key behind it, after the prompt', async () => {
    await newWallet(null);
    phone.dropLock();
    phone.lock = 'set';
    await restart();
    phone.answer = 'cancel';
    expect(await openWithDevice()).toEqual({ ok: false, reason: 'cancelled' });
    phone.answer = 'yes';
    expect((await openWithDevice()).ok).toBe(true);
    expect(wallet.mode).toBe('device');
  });

  it('and has one again, but the new key cannot be kept: said as it is, not as a prompt that was closed', async () => {
    await newWallet(null);
    phone.dropLock();
    phone.lock = 'set';
    phone.broken = 'full';
    expect(await wallet.confirmWithDevice('send')).toBe('full');
    await restart();
    expect(await openWithDevice()).toEqual({ ok: false, reason: 'full' });
    phone.broken = true;
    expect(await openWithDevice()).toEqual({ ok: false, reason: 'again' });
    phone.broken = false;
    phone.answer = 'cancel';
    expect(await openWithDevice()).toEqual({ ok: false, reason: 'cancelled' });
  });

  it('under the strict guard: the lock that is there again is not said to be gone', async () => {
    await newWallet(null);
    phone.dropLock();
    expect(await wallet.confirmWithDevice('send', { biometricOnly: true })).toBe('gone');
    phone.lock = 'set';
    expect(await wallet.confirmWithDevice('send', { biometricOnly: true })).toBe('strict');
    expect(phone.prompts).toEqual([]);
  });

  it('and the spare key is gone as well: says so instead of a new wallet', async () => {
    await newWallet(null);
    phone.dropLock();
    phone.dropSpare();
    await restart('unreadable');
    expect(wallet.startProblem).toBe('lost');
    // Pressed twice: once at a time (audit A4-J250), and the wallet made after it opens at the next start.
    await act(async () => void (await Promise.all([wallet.startOver(), wallet.startOver()])));
    await drawn('new');
    phone.lock = 'set';
    await act(async () => {
      wallet.startNewWallet();
      (await wallet.finishSetup(null)).commit();
    });
    await drawn('unlocked');
    await restart();
    expect(wallet.startProblem).toBeNull();
  });
});

describe('the key does not open', () => {
  it('the phone’s own question opens it for a new passcode, and only for that', async () => {
    await newWallet(null);
    await restart();
    expect(await wallet.openStuck()).toBe(false);
    phone.answer = 'stuck';
    expect(await openWithDevice()).toEqual({ ok: false, reason: 'stuck' });
    await act(async () => expect(await wallet.openStuck()).toBe(true));
    expect(wallet.status).toBe('locked');
    await act(async () => void (await wallet.resetPasscode(PIN)).commit());
    await drawn('unlocked');
    expect(wallet.mode).toBe('app');
    expect(getSettingsStore().get('biometrics')).toBe(false);
  });
});
