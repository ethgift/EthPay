/**
 * Auto-lock 「すぐ」 and the phone's own prompt (the review of the device lock, 2026-12-26). On iOS the prompt makes the app
 * 'inactive', and 'active' comes before its answer or after it: neither may lock what the answer opened. A real leave
 * ('background') while the prompt is up still locks, and so does an 'inactive' that is not the prompt's.
 */
import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { getSettingsStore } from '@/store/settings';
import { forgetAddresses } from '@/test/forgetAddresses';
import { phone } from '@/test/phoneKeys';

import { clearGrants, grant } from '../authGate';
import { setAutoLockSeconds } from '../lockSettings';
import { useWallet, WalletProvider } from '../WalletProvider';

jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('@/core/vault/secureStorage', () => jest.requireActual('@/test/phoneKeys'));
jest.mock('@/core/guard/screenLock', () => jest.requireActual('@/test/phoneKeys'));
jest.mock('@/core/guard/ownerConfirm', () => jest.requireActual('@/test/phoneKeys'));
jest.mock('@/core/crypto/kdf', () => ({ ...jest.requireActual('@/core/crypto/kdf'), PIN_KDF: { alg: 'argon2id', m: 64, t: 1, p: 1 } }));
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
const heard = new Set<(s: string) => void>();
const to = (s: string) => [...heard].forEach((f) => f(s));

/** What the phone tells the app around its prompt: 'active' before the answer, or after it. */
type Order = 'before the answer' | 'after the answer';
async function prompted<T>(order: Order, fn: () => Promise<T>): Promise<T> {
  phone.up = async () => {
    to('inactive');
    if (order === 'before the answer') to('active');
  };
  let r: T;
  await act(async () => {
    r = await fn();
  });
  if (order === 'after the answer') await act(async () => to('active'));
  return r!;
}
const open = async () => {
  const r = await wallet.unlockWithDevice();
  if (r.ok) r.commit();
  return r.ok;
};
const leave = () =>
  act(async () => {
    to('background');
    to('active');
  });

beforeEach(async () => {
  phone.reset();
  clearGrants();
  forgetAddresses();
  heard.clear();
  getSettingsStore().set('biometrics', true);
  wallet = undefined as never;
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, f: (s: string) => void) => {
    heard.add(f);
    return { remove: () => heard.delete(f) };
  }) as never);
  await render(
    <WalletProvider>
      <Probe />
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
  await act(async () => {
    wallet.startNewWallet();
    (await wallet.finishSetup(null)).commit();
  });
  await act(async () => setAutoLockSeconds(0));
  expect(wallet.status).toBe('unlocked');
});
afterEach(async () => {
  jest.restoreAllMocks();
  await cleanup();
});

describe.each<Order>(['before the answer', 'after the answer'])('active heard %s', (order) => {
  it('the wallet opens and stays open, and a confirmation leaves it open', async () => {
    await leave();
    expect(wallet.status).toBe('locked');
    expect(await prompted(order, open)).toBe(true);
    expect(wallet.status).toBe('unlocked');
    expect(await prompted(order, () => wallet.confirmWithDevice('send'))).toBe('yes');
    expect(wallet.status).toBe('unlocked');
  });

  it('a prompt that was closed leaves the wallet as it was', async () => {
    phone.answer = 'cancel';
    expect(await prompted(order, () => wallet.confirmWithDevice('send'))).toBe('no');
    expect(wallet.status).toBe('unlocked');
  });

  it('a passcode is turned on, opens with the fingerprint, and is turned off', async () => {
    grant('passcode.on');
    await prompted(order, () => wallet.passcodeOn(PIN));
    expect([wallet.status, wallet.mode]).toEqual(['unlocked', 'app']);
    await leave();
    await prompted(order, async () => {
      const r = await wallet.unlockWithBiometrics();
      if (r.ok) r.commit();
    });
    expect(wallet.status).toBe('unlocked');
    expect(await prompted(order, () => wallet.confirmWithBiometrics('send'))).toBe(true);
    grant('passcode.off');
    expect(await prompted(order, () => wallet.passcodeOff())).toBe('ok');
    expect([wallet.status, wallet.mode]).toEqual(['unlocked', 'device']);
  });

  it('a forgotten passcode, and a key that does not open: held until the new passcode is set', async () => {
    await leave();
    phone.answer = 'stuck';
    expect(await prompted(order, open)).toBe(false);
    expect(await prompted(order, () => wallet.openStuck())).toBe(true);
    phone.answer = 'yes';
    await act(async () => void (await wallet.resetPasscode(PIN)).commit());
    expect([wallet.status, wallet.mode]).toEqual(['unlocked', 'app']);
    await act(async () => void (await wallet.setBiometrics(true, PIN)));
    await leave();
    expect(await prompted(order, () => wallet.openForgotten())).toBe(true);
    await act(async () => void (await wallet.resetPasscode('730561')).commit());
    expect(wallet.status).toBe('unlocked');
  });
});

it('left for real while the prompt is up: locked, and what the prompt opened with it', async () => {
  phone.up = async () => {
    to('inactive');
    to('background');
  };
  await act(async () => void (await wallet.confirmWithDevice('send')));
  await act(async () => to('active'));
  expect(wallet.status).toBe('locked');
  // The answer heard while the app is still away opens nothing for whoever comes back.
  await act(async () => void (await open()));
  await act(async () => to('active'));
  expect(wallet.status).toBe('locked');
});

it('an inactive that is not the prompt’s locks as before, also once a prompt has gone', async () => {
  await prompted('after the answer', () => wallet.confirmWithDevice('send'));
  expect(wallet.status).toBe('unlocked');
  await act(async () => {
    to('inactive');
    to('active');
  });
  expect(wallet.status).toBe('locked');
});
