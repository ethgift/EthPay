/**
 * Audit A4, C306: a red 「アプリの外で書き換えられました」 with nothing under it to look at is said on one visit, and today's
 * value saved then. It never went for an owner who keeps every amount at 0 (0 cannot be saved again), nor for an empty
 * address book or a shop tab without registers.
 *
 * Real: the screens and the signed stores. Replaced: the app database and the Keychain (maps), the PIN, the router.
 */
const mockRows = new Map<string, string>();
jest.mock('@/wallet/appDriver', () => ({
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
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: () => {}, back: () => {}, dismissTo: () => {}, canGoBack: () => true }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({}),
  Redirect: () => null,
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: () => {} }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ accounts: { wallets: [], accounts: [], activeId: null } }) }));
jest.mock('@/wallet/knownRecipients', () => ({ useKnownAddresses: () => [] }));
jest.mock('@/wallet/chainState', () => {
  const none: never[] = [];
  return {
    useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chainId: 1 }],
    useTokens: () => [jest.requireActual('@/core/tokens/registry').findToken('ethereum:JPYC')],
    getHistoryStore: () => ({ get: () => none, subscribe: () => () => {} }),
  };
});
// The screens are drawn after jest.resetModules(): the library's own hooks cannot be made inside a test.
jest.mock('@testing-library/react-native', () => jest.requireActual('@testing-library/react-native/pure'));
jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.setTimeout(60_000);

const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };

/* eslint-disable @typescript-eslint/no-require-imports */
async function boot() {
  jest.resetModules();
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  const stores = require('@/wallet/protectedStores') as typeof import('@/wallet/protectedStores');
  await stores.loadIntegrityKey();
  return stores;
}
async function saysIt(screen: 'limits' | 'contacts' | 'shop'): Promise<boolean> {
  const React = require('react') as typeof import('react');
  const rtl = require('@testing-library/react-native/pure') as typeof import('@testing-library/react-native/pure');
  const { renderWithTheme } = require('@/test/render') as typeof import('@/test/render');
  const Screen = (
    screen === 'limits' ? require('@/app/manage/limits') : screen === 'contacts' ? require('@/app/manage/contacts') : require('@/app/(tabs)/shop')
  ).default as React.ComponentType;
  const r = await renderWithTheme(React.createElement(Screen));
  const red = rtl.screen.queryByText(/書き換えられ/) !== null;
  await r.unmount();
  return red;
}
/* eslint-enable @typescript-eslint/no-require-imports */

it.each([
  ['limits', 'limits.v1', '{}'],
  ['contacts', 'contacts.v1', '[]'],
  ['shop', 'shops.v1', '[]'],
] as const)('%s: said once, and not at the next visit or start; an edit after it is said again', async (screen, label, empty) => {
  mockRows.clear();
  mockSecrets.clear();
  let s = await boot();
  const save = () => (label === 'limits.v1' ? s.getLimitsStore().update(() => ({})) : label === 'contacts.v1' ? s.getContactsStore().update(() => []) : s.getShopsStore().update(() => []));
  save();
  expect(await saysIt(screen)).toBe(false);
  await s.flushIntegrityVersions();
  const edit = () => mockRows.set(label, JSON.stringify({ v: JSON.parse(empty), n: 99, mac: '0'.repeat(64) }));
  for (let round = 0; round < 2; round++) {
    edit();
    s = await boot();
    expect(await saysIt(screen)).toBe(true);
    expect(await saysIt(screen)).toBe(false);
    await s.flushIntegrityVersions();
    s = await boot();
    expect(await saysIt(screen)).toBe(false);
  }
});
