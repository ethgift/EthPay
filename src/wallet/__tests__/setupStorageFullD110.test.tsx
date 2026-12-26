/**
 * D110 (audit A2-L37), the first setup on a full phone. The vault was made, then the wallet's secret could not be
 * saved: the vault stayed (in Android's memory of the file, and in the file once a later write succeeded) with no
 * wallet in it, so the retry found "A wallet already exists." and the PIN pad said 「番号がちがいます」. Now the vault
 * is taken away again, and the retry sets it up.
 *
 * Replaced: secure storage -> SharedPreferences as AOSP has it under the patched module (memory first, kept when the
 * write fails, the whole memory saved by the next write that succeeds), a cheap Argon2, the phone's prompt.
 */
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';

import { STORAGE_FULL_CODE } from '@/core/vault/storageFull';
import { forgetAddresses } from '@/test/forgetAddresses';

import { useWallet, WalletProvider } from '../WalletProvider';

jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('@/core/vault/secureStorage', () => {
  let file = new Map<string, string>();
  let memory = new Map<string, string>();
  let full: (key: string) => boolean = () => false;
  const save = (key: string) => {
    if (full(key)) return false;
    file = new Map(memory);
    return true;
  };
  return {
    secureStorage: {
      get: async (k: string) => memory.get(k) ?? null,
      set: async (k: string, v: string) => {
        memory.set(k, v);
        if (!save(k)) throw Object.assign(new Error('no free space'), { code: 'ERR_SECURESTORE_STORAGE_FULL' });
      },
      delete: async (k: string) => {
        memory.delete(k);
        if (!save(k)) throw new Error('Could not delete the item from SecureStore');
      },
    },
    __reset: () => {
      file = new Map();
      memory = new Map();
      full = () => false;
    },
    __full: (f: (key: string) => boolean) => {
      full = f;
    },
    __restart: () => {
      memory = new Map(file);
    },
  };
});
jest.mock('@/core/crypto/kdf', () => {
  const real = jest.requireActual('@/core/crypto/kdf');
  return { ...real, PIN_KDF: { alg: 'argon2id', m: 64, t: 1, p: 1 } };
});
jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: async () => false,
  isEnrolledAsync: async () => false,
  getEnrolledLevelAsync: async () => 0,
  supportedAuthenticationTypesAsync: async () => [],
  authenticateAsync: async () => ({ success: false, error: 'passcode_not_set' }),
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));
jest.mock('../AuthProvider', () => ({ useAuthorize: () => async () => false }));

const phone = jest.requireMock('@/core/vault/secureStorage') as {
  __reset(): void;
  __full(f: (key: string) => boolean): void;
  __restart(): void;
};

let wallet: ReturnType<typeof useWallet> | null = null;
function Probe() {
  const w = useWallet();
  useEffect(() => {
    wallet = w;
  });
  return null;
}
const PIN = '135790';

it('a secret that could not be saved leaves no vault behind: the retry sets the wallet up', async () => {
  phone.__reset();
  forgetAddresses();
  await render(
    <WalletProvider>
      <Probe />
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
  // Room for the vault, none for the wallet's secret (nor for anything after it).
  let secretTried = false;
  phone.__full((key) => (secretTried ||= key.startsWith('vault.secret.')));
  await act(async () => {
    wallet!.startNewWallet();
    await expect(wallet!.finishSetup(PIN)).rejects.toMatchObject({ code: STORAGE_FULL_CODE });
  });
  // Space freed; the setup screen tries again with the same pending wallet.
  phone.__full(() => false);
  await act(async () => {
    const r = await wallet!.finishSetup(PIN);
    r.commit();
  });
  await waitFor(() => expect(wallet?.status).toBe('unlocked'));
  expect(wallet!.accounts.wallets).toHaveLength(1);
});

it('and nothing of the failed try is in the file after the next good write', async () => {
  phone.__reset();
  forgetAddresses();
  wallet = null;
  const first = await render(
    <WalletProvider>
      <Probe />
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
  let secretTried = false;
  phone.__full((key) => (secretTried ||= key.startsWith('vault.secret.')));
  await act(async () => {
    wallet!.startNewWallet();
    await expect(wallet!.finishSetup(PIN)).rejects.toMatchObject({ code: STORAGE_FULL_CODE });
  });
  phone.__full(() => false);
  // Some other write that succeeds saves the whole memory; then the app starts again.
  const { secureStorage } = jest.requireMock('@/core/vault/secureStorage') as { secureStorage: { set(k: string, v: string): Promise<void> } };
  await secureStorage.set('other', '1');
  await act(async () => first.unmount());
  phone.__restart();
  wallet = null;
  await render(
    <WalletProvider>
      <Probe />
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
});
