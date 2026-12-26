/** docs/DEVICE_LOCK.md 2.2, 3.2: what the phone's secure storage is asked for each place of the data key. */
import * as SecureStore from 'expo-secure-store';

import { CHECK_SERVICES, listened, takeRefusal } from '@/components/dev/deviceLockVault';

import { makeSecureStorage, secureStorage } from '../secureStorage';

type Fn = jest.Mock<Promise<unknown>, unknown[]>;
const mockNative: { probeValueAsync?: Fn; forgetServiceAsync?: Fn } = {};
jest.mock('expo', () => ({ ...jest.requireActual<object>('expo'), requireOptionalNativeModule: () => mockNative }));
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'unlocked',
  WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 'passcode',
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
const store = SecureStore as unknown as { getItemAsync: Fn; setItemAsync: Fn; deleteItemAsync: Fn };

beforeEach(() => {
  jest.clearAllMocks();
  mockNative.probeValueAsync = jest.fn(async () => 'present');
  mockNative.forgetServiceAsync = jest.fn(async () => {});
});

it('the key behind the phone lock: deviceOwner, gone with the passcode, in a service of its own', async () => {
  await secureStorage.set('k', 'v', { place: 'device', prompt: 'open' });
  expect(store.setItemAsync).toHaveBeenCalledWith('k', 'v', {
    keychainAccessible: 'passcode',
    keychainService: 'ethpay.device',
    requireAuthentication: true,
    authenticationPolicy: 'deviceOwner',
    authenticationPrompt: 'open',
    biometricOnly: false,
  });
  await secureStorage.get('k', { place: 'device', biometricOnly: true });
  expect(store.getItemAsync.mock.calls[0]?.[1]).toMatchObject({ biometricOnly: true });
});

it('the spare: never asks, and has a service of its own', async () => {
  await secureStorage.set('k', 'v', { place: 'spare' });
  expect(store.setItemAsync).toHaveBeenCalledWith('k', 'v', {
    keychainAccessible: 'unlocked',
    keychainService: 'ethpay.spare',
    unlockedDeviceRequired: true,
  });
});

it('the rest is kept as before', async () => {
  await secureStorage.get('k');
  await secureStorage.get('k', { biometric: true, prompt: 'p' });
  expect(store.getItemAsync.mock.calls.map((c) => c[1])).toEqual([
    { keychainAccessible: 'unlocked' },
    { keychainAccessible: 'unlocked', keychainService: 'ethpay.biometric', requireAuthentication: true, authenticationPrompt: 'p' },
  ]);
});

it('without the patch there are no places, and nothing is kept in one', async () => {
  delete mockNative.probeValueAsync;
  expect(secureStorage.places).toBeUndefined();
  await expect(secureStorage.set('k', 'v', { place: 'device' })).rejects.toThrow('cannot use the phone lock');
  await expect(secureStorage.set('k', 'v', { place: 'spare' })).rejects.toThrow('cannot use the phone lock');
  expect(store.setItemAsync).not.toHaveBeenCalled();
});

it('an answer that is neither is no answer', async () => {
  mockNative.probeValueAsync = jest.fn(async () => null);
  await expect(secureStorage.places?.probe('k', 'device')).rejects.toThrow('did not say');
});

it('a prompt that was closed is told from a key that does not open', () => {
  const closed = (message: string) => secureStorage.places?.closed(new Error(message));
  for (const m of [
    'Could not authenticate the user: User canceled the authentication. Cancel',
    'Could not authenticate the user: Lockout permanent. Too many attempts.',
    'Could not authenticate the user: Timeout. ',
    'Could not authenticate the user: Unknown error (code: 5). ',
    'Could not authenticate the user: Cannot display biometric prompt when the app is not in the foreground',
    'User canceled the operation.',
    'User interaction is not allowed.',
  ])
    expect(closed(m)).toBe(true);
  for (const m of [
    "Could not decrypt the value for key 'vault.device' under keychain 'ethpay.device'. Caused by: Key user not authenticated",
    "The value for key 'vault.device' under keychain 'ethpay.device' cannot be decrypted: its key is not in the Keystore",
    'Could not authenticate the user: Vendor error. ',
    'Could not authenticate the user: Unknown error (code: 15). ',
    'Unable to decode the provided data.',
  ])
    expect(closed(m)).toBe(false);
});

it('"nobody passed it" on an iPhone is neither: it may be too many tries, or the key', () => {
  const words = new Error('Authentication failed. Provided passphrase/PIN is incorrect or there is no user authentication method configured for this device.');
  expect(secureStorage.places?.notPassed?.(words)).toBe(true);
  expect(secureStorage.places?.closed(words)).toBe(false);
  expect(secureStorage.places?.notPassed?.(new Error('Unable to decode the provided data.'))).toBe(false);
});

it('the ★ checks keep the phone’s own words for a refused key, and only for that', async () => {
  const words = Object.assign(new Error('Authentication failed.'), { code: 'ERR_KEY_CHAIN' });
  const s = listened({ ...makeSecureStorage(CHECK_SERVICES.main), get: async () => Promise.reject(words) });
  await expect(s.get('k')).rejects.toBe(words);
  expect(takeRefusal()).toBeNull();
  await expect(s.get('vault.device', { place: 'device' })).rejects.toBe(words);
  expect(takeRefusal()).toBe('ERR_KEY_CHAIN Authentication failed.');
  expect(takeRefusal()).toBeNull();
});

it('clear takes the whole service with its key, or the value where there is no such function (iPhone)', async () => {
  await secureStorage.places?.clear('k', 'spare');
  expect(mockNative.forgetServiceAsync).toHaveBeenCalledWith(expect.objectContaining({ keychainService: 'ethpay.spare' }));
  expect(store.deleteItemAsync).not.toHaveBeenCalled();
  delete mockNative.forgetServiceAsync;
  await secureStorage.places?.clear('k', 'spare');
  expect(store.deleteItemAsync).toHaveBeenCalledWith('k', expect.objectContaining({ keychainService: 'ethpay.spare' }));
});

it('the checks on a real phone never name a place of the wallet', async () => {
  const wallet = ['ethpay.biometric', 'ethpay.device', 'ethpay.spare', undefined];
  for (const services of Object.values(CHECK_SERVICES)) {
    jest.clearAllMocks();
    const s = makeSecureStorage(services);
    for (const o of [undefined, { biometric: true }, { place: 'device' as const }, { place: 'spare' as const }]) {
      await s.get('k', o);
      await s.set('k', 'v', o);
      await s.delete('k', o);
    }
    const asked = [...store.getItemAsync.mock.calls.map((c) => c[1]), ...store.setItemAsync.mock.calls.map((c) => c[2]), ...store.deleteItemAsync.mock.calls.map((c) => c[1])];
    expect(asked).toHaveLength(12);
    for (const o of asked) expect(wallet).not.toContain((o as { keychainService?: string }).keychainService);
  }
});
