import { copy, depositWithFloor, sendToken } from '@/core/extensions/__fixtures__/recipes';
import { addExtension, removeExtension } from '@/core/extensions/store';

/**
 * The saved list of extensions, through the real signing and checking: a
 * list changed outside the app comes back with every extension stopped,
 * and stays that way.
 */
const mockRows = new Map<string, string>();
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => true,
}));
const mockSecrets = new Map<string, string>();
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => mockSecrets.get(k) ?? null,
    set: async (k: string, v: string) => void mockSecrets.set(k, v),
    delete: async (k: string) => void mockSecrets.delete(k),
  },
}));

type Stores = typeof import('../protectedStores');
/** The stores as a fresh start of the app would load them (the saved rows and the Keychain stay). */
async function freshStart(): Promise<Stores> {
  let stores!: Stores;
  jest.isolateModules(() => {
    stores = jest.requireActual('../protectedStores') as Stores;
  });
  await stores.loadIntegrityKey();
  return stores;
}

const A = '0011223344556677';
const B = '8899aabbccddeeff';

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
  delete (globalThis as { __ethpayIntegrityKey?: unknown }).__ethpayIntegrityKey;
  delete (globalThis as { __ethpayIntegrityVersions?: unknown }).__ethpayIntegrityVersions;
});

describe('the saved extensions', () => {
  it('come back as they were saved', async () => {
    const first = await freshStart();
    first.getExtensionsStore().update((l) => addExtension(addExtension(l, { id: A, recipe: copy(sendToken), now: 1 }), { id: B, recipe: copy(depositWithFloor), now: 2 }));
    const again = (await freshStart()).getExtensionsStore();
    expect(again.tampered()).toBe(false);
    expect(again.get().map((e) => [e.id, e.disabled])).toEqual([
      [B, undefined],
      [A, undefined],
    ]);
  });

  it('changed outside the app: every one is stopped, and stays stopped after the list is saved again', async () => {
    const first = await freshStart();
    first.getExtensionsStore().update((l) => addExtension(addExtension(l, { id: A, recipe: copy(sendToken), now: 1 }), { id: B, recipe: copy(depositWithFloor), now: 2 }));
    // Someone edits the saved row: the recipient-to-be of a step, say. Here, one name.
    const raw = mockRows.get('extensions.v1')!;
    expect(raw).toContain('Send JPYC');
    mockRows.set('extensions.v1', raw.replace('Send JPYC', 'Send JPYC to me'));

    const store = (await freshStart()).getExtensionsStore();
    expect(store.tampered()).toBe(true);
    expect(store.get().map((e) => e.disabled)).toEqual([true, true]);
    // The edited content is shown as found, stopped: it is not silently trusted, and not silently thrown away.
    expect(store.get().find((e) => e.id === A)!.recipe.name).toBe('Send JPYC to me');

    // Removing one saves the list again, signed: the other one is still stopped at the next start.
    store.update((l) => removeExtension(l, A));
    const later = (await freshStart()).getExtensionsStore();
    expect(later.get().map((e) => [e.id, e.disabled])).toEqual([[B, true]]);
  });

  it('a row that is not even readable gives an empty list, not an error', async () => {
    await freshStart();
    mockRows.set('extensions.v1', '{not json');
    const store = (await freshStart()).getExtensionsStore();
    expect(store.get()).toEqual([]);
  });

  it('a row signed with another key (another install\'s) is treated as changed', async () => {
    const first = await freshStart();
    first.getExtensionsStore().update((l) => addExtension(l, { id: A, recipe: copy(sendToken), now: 1 }));
    // The Keychain key is replaced; the row stays.
    mockSecrets.clear();
    delete (globalThis as { __ethpayIntegrityKey?: unknown }).__ethpayIntegrityKey;
    delete (globalThis as { __ethpayIntegrityVersions?: unknown }).__ethpayIntegrityVersions;
    const store = (await freshStart()).getExtensionsStore();
    expect(store.tampered()).toBe(true);
    expect(store.get().every((e) => e.disabled)).toBe(true);
  });
});
