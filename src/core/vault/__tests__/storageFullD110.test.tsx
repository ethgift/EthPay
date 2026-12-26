/**
 * D110 (audit A2-L37): with no free space, Android's expo-secure-store kept a write in memory and said nothing, so the
 * wrong-PIN count was lost at the next start and the PIN could be tried again with no wait. Now:
 * - the module throws ERR_SECURESTORE_STORAGE_FULL when the file could not be written (patches/, built from source);
 * - the vault counts a try before it checks the PIN, so the PIN is then not checked at all;
 * - the PIN pads say 「空き容量が足りないため、…」, not 「番号がちがいます」.
 *
 * The native part cannot run here: its lines are checked in the installed module (the patch applied), as
 * src/core/browser/__tests__/webviewPatch.test.ts does for the WebView. The vault runs on a stand-in that behaves as
 * SharedPreferences does (memory changes, the file only when there is room) with the patch's answer.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import PinSetupScreen from '@/app/(onboarding)/pin-setup';
import LockScreen from '@/app/lock';
import ChangePinScreen from '@/app/settings/pin';
import { renderWithTheme } from '@/test/render';

import type { Clock } from '../attempts';
import { NOT_CHECKED_TEXT } from '../keyTrouble';
import type { SecretStorage } from '../storage';
import { STORAGE_FULL_CHECK_TEXT, STORAGE_FULL_CODE, STORAGE_FULL_SAVE_TEXT } from '../storageFull';
import { Vault } from '../vault';

const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter, usePreventRemove: jest.fn() }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const full = () => Object.assign(new Error('no free space'), { code: STORAGE_FULL_CODE });
const notDeleted = () => new Error('Could not delete the item from SecureStore');
const mockWallet = {
  hasPending: () => true,
  finishSetup: jest.fn(async (): Promise<{ commit: () => void }> => {
    throw full();
  }),
  checkPin: jest.fn(async () => ({ ok: true })),
  changePin: jest.fn(async (): Promise<void> => {
    throw full();
  }),
  biometricsOn: () => false,
  waitMs: async () => 0,
  unlockWithBiometrics: async () => ({ ok: false }),
  unlockWithPin: jest.fn(async (): Promise<{ ok: true; commit: () => void }> => {
    throw full();
  }),
  lockCount: () => 0,
  // The first-run PIN step tells the wallet when the PIN is set (D107).
  confirmingSetup: () => 0,
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

const FAST = { alg: 'argon2id' as const, m: 64, t: 1, p: 1 };
const PIN = '482913';

/**
 * SharedPreferences under the patched module, as AOSP has it: commit() changes the memory first and keeps the change
 * when the file cannot be written; a write that succeeds saves the whole memory. With no room the patched set throws,
 * and so does a delete, as the module always did (audit A4, C389).
 */
function phoneStorage() {
  let file = new Map<string, string>();
  let memory = new Map<string, string>();
  let room = true;
  const save = () => {
    if (room) file = new Map(memory);
    return room;
  };
  const storage: SecretStorage = {
    async get(key) {
      return memory.get(key) ?? null;
    },
    async set(key, value) {
      memory.set(key, value);
      if (!save()) throw full();
    },
    async delete(key) {
      memory.delete(key);
      if (!save()) throw notDeleted();
    },
  };
  return {
    storage,
    fill: () => void (room = false),
    file: () => [...file.keys()].sort(),
    free: () => void (room = true),
    restart: () => void (memory = new Map(file)),
  };
}

const clock = (): Clock => ({ wall: 1_000_000, boot: 'b1', mono: 5_000 });

describe('D110: the vault with no free space', () => {
  it('does not check the PIN when the try cannot be counted, and a restart gives no free tries', async () => {
    const phone = phoneStorage();
    const vault = new Vault({ storage: phone.storage, clock, kdf: FAST });
    (await vault.create(PIN)).lock();
    phone.fill();
    for (let run = 0; run < 3; run++) {
      for (let i = 0; i < 4; i++) {
        // The right PIN too: nothing is checked, so nothing can be learnt.
        await expect(vault.unlockWithPin(i === 3 ? PIN : '730561')).rejects.toMatchObject({ code: STORAGE_FULL_CODE });
      }
      phone.restart();
    }
  });
});

describe('D110: a PIN change that could not be saved', () => {
  const NEW = '730561';

  it('leaves the current PIN the PIN, after space is freed, in the same run and after a restart', async () => {
    const phone = phoneStorage();
    const vault = new Vault({ storage: phone.storage, clock, kdf: FAST });
    const session = await vault.create(PIN);
    phone.fill();
    await expect(vault.changePin(session, NEW)).rejects.toMatchObject({ code: STORAGE_FULL_CODE });
    session.lock();
    phone.free();
    // The next write that succeeds (this try's count) saves the whole memory: it must hold the current PIN.
    const same = await vault.unlockWithPin(NEW);
    expect(same.ok).toBe(false);
    const current = await vault.unlockWithPin(PIN);
    expect(current.ok).toBe(true);
    if (current.ok) current.session.lock();
    phone.restart();
    expect((await vault.unlockWithPin(NEW)).ok).toBe(false);
    const after = await vault.unlockWithPin(PIN);
    expect(after.ok).toBe(true);
    if (after.ok) after.session.lock();
  });
});

describe('D110: a first setup that could not be saved', () => {
  it('leaves no vault behind, so that a retry with room sets it up', async () => {
    const phone = phoneStorage();
    const vault = new Vault({ storage: phone.storage, clock, kdf: FAST });
    phone.fill();
    await expect(vault.create(PIN)).rejects.toMatchObject({ code: STORAGE_FULL_CODE });
    expect(await vault.exists()).toBe(false);
    phone.free();
    (await vault.create(PIN)).lock();
    phone.restart();
    const r = await vault.unlockWithPin(PIN);
    expect(r.ok).toBe(true);
    if (r.ok) r.session.lock();
  });
});

describe('A4, C389 and C390: what cannot be removed or written on a full phone', () => {
  const secret = { kind: 'privateKey' as const, hex: 'ab'.repeat(32) };

  it('destroy: one that fails does not keep the rest, and it is told; the next good write saves it', async () => {
    const phone = phoneStorage();
    const vault = new Vault({ storage: phone.storage, clock, kdf: FAST });
    const s = await vault.create(PIN);
    await vault.putSecret(s, 'w1', secret);
    phone.fill();
    await expect(vault.destroy()).rejects.toThrow('Could not delete');
    expect(await vault.exists()).toBe(false);
    phone.free();
    (await vault.create(PIN)).lock();
    expect(phone.file()).toEqual(['vault.attempts', 'vault.meta']);
  });

  it('a secret is never there without its name: the name is written first', async () => {
    const phone = phoneStorage();
    const vault = new Vault({ storage: phone.storage, clock, kdf: FAST });
    const s = await vault.create(PIN);
    const set = phone.storage.set;
    const seen: string[] = [];
    phone.storage.set = async (key, value) => {
      seen.push(key);
      return set(key, value);
    };
    await vault.putSecret(s, 'w1', secret);
    expect(seen).toEqual(['vault.meta', 'vault.secret.w1']);
  });

  it('deleteSecret: the name goes too when the file cannot be written', async () => {
    const phone = phoneStorage();
    const vault = new Vault({ storage: phone.storage, clock, kdf: FAST });
    const s = await vault.create(PIN);
    await vault.putSecret(s, 'w1', secret);
    phone.fill();
    await expect(vault.deleteSecret('w1')).rejects.toThrow('Could not delete');
    expect(await vault.ids()).toEqual([]);
    phone.free();
    await vault.putSecret(s, 'w2', secret);
    expect(phone.file()).toEqual(['vault.attempts', 'vault.meta', 'vault.secret.w2']);
  });
});

describe('D110: the patched expo-secure-store', () => {
  const dir = 'node_modules/expo-secure-store';
  const kotlin = `${dir}/android/src/main/java/expo/modules/securestore`;

  it('is the version the patch was made for', () => {
    expect(JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')).version).toBe('58.0.3');
  });

  it('throws ERR_SECURESTORE_STORAGE_FULL when the encrypted item could not be written', () => {
    const module = readFileSync(`${kotlin}/SecureStoreModule.kt`, 'utf8');
    const setItem = module.slice(module.indexOf('private suspend fun setItemImpl('), module.indexOf('private fun saveEncryptedItem('));
    expect(setItem).toMatch(/if \(!saveEncryptedItem\([^)]*\)\) \{\s*throw StorageFullException\(key, options\.keychainService\)/);
    const exceptions = readFileSync(`${kotlin}/SecureStoreExceptions.kt`, 'utf8');
    expect(exceptions).toContain(`CodedException("${STORAGE_FULL_CODE}", `);
  });

  it('is built from source on Android, so that the patch is in the build (not the prebuilt AAR)', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: Record<string, string>;
      expo?: { autolinking?: { android?: { buildFromSource?: string[] } } };
    };
    expect(pkg.expo?.autolinking?.android?.buildFromSource).toContain('expo-secure-store');
    expect(pkg.scripts.postinstall).toBe('patch-package --error-on-fail'); // A patch that does not fit fails the install (A4-I40).
    expect(readFileSync('patches/expo-secure-store+58.0.3.patch', 'utf8')).toContain('throw StorageFullException(key, options.keychainService)');
  });
});

/** Types six digits on the number pad and lets the PIN pad finish with them. */
async function enter(pin: string) {
  for (const d of pin) {
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: d }));
    });
  }
  await act(async () => {
    await new Promise((r) => setTimeout(r, 80));
  });
}

describe('D110: what the PIN pads say', () => {
  beforeEach(() => jest.clearAllMocks());

  it('the lock screen: it could not check, not a wrong PIN', async () => {
    await renderWithTheme(<LockScreen />);
    await act(async () => {});
    await enter(PIN);
    expect(screen.getByText(STORAGE_FULL_CHECK_TEXT)).toBeTruthy();
    expect(screen.queryByText('番号がちがいます')).toBeNull();
  });

  it('changing the PIN: the new one could not be saved', async () => {
    await renderWithTheme(<ChangePinScreen />);
    // The new PIN twice, then the current one (D106).
    await enter('730561');
    await enter('730561');
    await enter(PIN);
    expect(mockWallet.changePin).toHaveBeenCalledWith('730561');
    expect(screen.getByText(STORAGE_FULL_SAVE_TEXT)).toBeTruthy();
  });

  it('the first PIN: the wallet could not be saved', async () => {
    await renderWithTheme(<PinSetupScreen />);
    await enter('135790');
    await enter('135790');
    expect(mockWallet.finishSetup).toHaveBeenCalled();
    expect(screen.getByText(STORAGE_FULL_SAVE_TEXT)).toBeTruthy();
  });

  it('nor while the PIN is changed, or the first one set (A4-I69)', async () => {
    mockWallet.changePin.mockImplementationOnce(async () => {
      throw new Error('other');
    });
    await renderWithTheme(<ChangePinScreen />);
    await enter('730561');
    await enter('730561');
    await enter(PIN);
    expect(screen.getByText(NOT_CHECKED_TEXT)).toBeTruthy();
    expect(screen.queryByText('番号がちがいます')).toBeNull();
    await screen.unmount();
    mockWallet.finishSetup.mockImplementationOnce(async () => {
      throw new Error('A wallet already exists.');
    });
    await renderWithTheme(<PinSetupScreen />);
    await enter('135790');
    await enter('135790');
    expect(screen.getByText(NOT_CHECKED_TEXT)).toBeTruthy();
    expect(screen.queryByText('番号がちがいます')).toBeNull();
  });

  it('another failure is not told as a wrong PIN either (A4-M9)', async () => {
    mockWallet.unlockWithPin.mockImplementationOnce(async () => {
      throw new Error('other');
    });
    await renderWithTheme(<LockScreen />);
    await act(async () => {});
    await enter(PIN);
    expect(screen.getByText(NOT_CHECKED_TEXT)).toBeTruthy();
    expect(screen.queryByText('番号がちがいます')).toBeNull();
  });
});
