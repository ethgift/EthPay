/**
 * Audit A4-L30: the owner's token list was not signed. With 8 written for USDC's 6 decimals, 「10 USDC」 was a send of
 * 1,000 on the amount, the confirmation and the PIN sheet. It is signed and numbered now, as the added networks are; the
 * list from before is taken once. Changed outside the app, a token added by hand is shown, and counts as one that is not
 * registered until it is added again.
 * Replaced: the app database (a map), the Keychain (a map).
 */
import { customToken, type Token } from '@/core/tokens/registry';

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

const USDC = customToken('ethereum', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USDC', 6, {}, 'USD Coin');
const ANVIL = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

/** A start of the app over the same rows. */
async function start() {
  delete (globalThis as { __ethpayIntegrityKey?: unknown }).__ethpayIntegrityKey;
  delete (globalThis as { __ethpayIntegrityVersions?: unknown }).__ethpayIntegrityVersions;
  let tokens!: typeof import('../tokenState');
  let stores!: typeof import('../protectedStores');
  let gate!: typeof import('../authGate');
  let registry!: typeof import('@/core/tokens/registry');
  jest.isolateModules(() => {
    stores = jest.requireActual('../protectedStores');
    tokens = jest.requireActual('../tokenState');
    gate = jest.requireActual('../authGate');
    registry = jest.requireActual('@/core/tokens/registry');
  });
  // Drawn before the key is loaded: the app's own list, and nothing is opened or kept from it.
  expect(tokens.getTokenStore().get().custom).toEqual([]);
  await stores.loadIntegrityKey();
  tokens.getTokenStore();
  const add = (t: Token) => {
    gate.grant('token.add');
    tokens.addCustomToken(t, 0n);
  };
  return { tokens, registry, add, close: () => stores.flushIntegrityVersions() };
}
const believed = (a: Awaited<ReturnType<typeof start>>) => a.tokens.allTokens('ethereum').find((t) => t.id === USDC.id);
const shown = (a: Awaited<ReturnType<typeof start>>) => a.tokens.shownTokens('ethereum').find((t) => t.id === USDC.id);
const edit = (from: string, to: string) => {
  const raw = mockRows.get('tokens.v1')!;
  expect(raw).toContain(from);
  mockRows.set('tokens.v1', raw.replace(from, to));
};

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
});

it('the list from before is taken once, at the first start that signs it; one put in later is a change', async () => {
  const plain = JSON.stringify({ custom: [USDC], hidden: [], removed: [], looks: {} });
  mockRows.set('tokens.v1', plain);
  const a = await start();
  expect(believed(a)).toEqual(USDC);
  expect(JSON.parse(mockRows.get('tokens.v1')!)).toHaveProperty('mac');
  await a.close();
  mockRows.set('tokens.v1', plain);
  expect(believed(await start())).toBeUndefined();
});

it('other decimals, or another contract, written into the row: shown, but not registered, now and at the next start', async () => {
  for (const [from, to] of [
    ['"decimals":6', '"decimals":8'],
    [USDC.address!, ANVIL],
  ]) {
    mockRows.clear();
    mockSecrets.clear();
    const a = await start();
    a.add(USDC);
    await a.close();
    expect(believed(await start())).toEqual(USDC);
    edit(from, to);
    for (let i = 0; i < 2; i++) {
      const b = await start();
      expect(b.tokens.allTokens('ethereum').filter((t) => b.registry.isAdded(t))).toEqual([]);
      const seen = b.tokens.shownTokens('ethereum').filter((t) => b.registry.isAdded(t));
      expect(seen).toMatchObject([{ symbol: 'USDC', unsure: true }]);
      expect(b.registry.cardLine(seen[0])).toBe('アプリの外で書き換えられました');
      // Its contract is still never a recipient (audit L10), and it is found for what was sent with it.
      expect(b.tokens.everyToken('ethereum')).toContainEqual(seen[0]);
      expect(b.tokens.findAnyToken(seen[0].id)?.unsure).toBe(true);
      // Its name read later from its contract does not clear it.
      b.tokens.rememberTokenName(seen[0].id, 'USD Coin');
      await b.close();
    }
  }
});

it('added again, as its contract says: believed again', async () => {
  const a = await start();
  a.add(USDC);
  await a.close();
  edit('"decimals":6', '"decimals":8');
  const b = await start();
  b.add(USDC);
  expect(believed(b)).toEqual(USDC);
  expect(shown(b)).toEqual(USDC);
  await b.close();
  expect(believed(await start())).toEqual(USDC);
});

it('an older copy of the list put back, or the list taken away with a plain one in its place, is a change too', async () => {
  const a = await start();
  a.add({ ...USDC, decimals: 8 });
  const old = mockRows.get('tokens.v1')!;
  a.tokens.removeToken(USDC.id);
  a.add(USDC);
  await a.close();
  mockRows.set('tokens.v1', old);
  const b = await start();
  expect(believed(b)).toBeUndefined();
  expect(shown(b)?.unsure).toBe(true);
});
