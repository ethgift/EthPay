/**
 * Audit A4-L131: the list of tokens is opened at the start before the added networks are registered (their endpoints are
 * read from the Keychain later). What was said of a token on one was worked out at that moment, against Ethereum: the
 * real JPYC on Avalanche was called a fake in red at every start, and a token that passes for AVAX no longer was.
 * And the network's own currency was found by no id, so a send of it ended before its confirmation (known since A2-L53).
 */
import { customNetwork, setCustomNetworks } from '@/core/chain/networks';
import { findAnyToken, getTokenStore, keptTokens } from '@/wallet/tokenState';

const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const FAKE = '0x5FC8d32690cc91D4c39d9d3abcBD16989F875707';
const row = (address: string, symbol: string, network = 'custom:43114') => ({ id: `${network}:${address.toLowerCase()}`, network, address, symbol, decimals: 18, mark: symbol[0], note: '' });
const mockRows = new Map<string, string>([
  ['tokens.v1', JSON.stringify({ custom: [row(JPYC, 'JPYC'), row(FAKE, 'AVAX'), row(FAKE, 'AVAX', 'ethereum')], hidden: [], removed: [], looks: {} })],
]);
jest.mock('@/wallet/appDriver', () => ({
  driverPersists: () => false,
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
}));

const AVALANCHE = customNetwork({ chainId: 43114, name: 'Avalanche', rpc: 'https://rpc.example.invalid', symbol: 'AVAX', explorer: null });
const said = () => Object.fromEntries(getTokenStore().get().custom.map((t) => [`${t.network} ${t.symbol}`, [t.imitates, t.sameAs, t.note]]));
const ADDED = '追加したトークン';
afterEach(() => setCustomNetworks([]));

it('the marks of tokens on an added network are those of the networks there are now, whenever they were registered', () => {
  // As the start opens it: the network is not there yet. Nothing is said of its currency; the real JPYC is known by the number.
  expect(said()).toEqual({
    'custom:43114 JPYC': [undefined, 'JPYC', '追加したトークン（JPYC と同じアドレス）'],
    'custom:43114 AVAX': [undefined, undefined, ADDED],
    'ethereum AVAX': [undefined, undefined, ADDED],
  });
  const heard = jest.fn();
  const stop = getTokenStore().subscribe(heard);
  setCustomNetworks([AVALANCHE]);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(said()).toEqual({
    'custom:43114 JPYC': [undefined, 'JPYC', '追加したトークン（JPYC と同じアドレス）'],
    'custom:43114 AVAX': ['AVAX', undefined, '偽物の可能性'],
    'ethereum AVAX': [undefined, undefined, ADDED],
  });
  expect(keptTokens('custom:43114').map((t) => [t.symbol, t.address === null, t.imitates])).toEqual([
    ['AVAX', true, undefined],
    ['JPYC', false, undefined],
    ['AVAX', false, 'AVAX'],
  ]);
  // The same value until something changes, for the screens that read it at each draw.
  expect(getTokenStore().get()).toBe(getTokenStore().get());
  stop();
  setCustomNetworks([]);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(said()['custom:43114 AVAX']).toEqual([undefined, undefined, ADDED]);
});

it('what is saved keeps every token, and the change is told once', () => {
  setCustomNetworks([AVALANCHE]);
  const heard = jest.fn();
  const stop = getTokenStore().subscribe(heard);
  getTokenStore().update((p) => ({ ...p, hidden: ['base:USDC'] }));
  expect(heard).toHaveBeenCalledTimes(1);
  stop();
  expect(getTokenStore().get().hidden).toEqual(['base:USDC']);
  expect(said()['custom:43114 AVAX'][0]).toBe('AVAX');
  expect((JSON.parse(mockRows.get('tokens.v1')!) as { custom: unknown[] }).custom).toHaveLength(3);
});

it("an added network's own currency is found by its id while the network is there, and is never Ether", () => {
  expect(findAnyToken('custom:43114:AVAX')).toBeUndefined();
  expect(findAnyToken('custom:43114:ETH')).toBeUndefined();
  setCustomNetworks([AVALANCHE]);
  expect(findAnyToken('custom:43114:AVAX')).toMatchObject({ network: 'custom:43114', symbol: 'AVAX', address: null, decimals: 18 });
  expect(findAnyToken('custom:43114:ETH')).toBeUndefined();
  expect(findAnyToken(`custom:43114:${JPYC.toLowerCase()}`)).toMatchObject({ symbol: 'JPYC', address: JPYC });
});
