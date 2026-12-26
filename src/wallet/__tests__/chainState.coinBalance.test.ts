/**
 * A2-L18, round 5: what Home (and the send screens, which read the same balances) is given when the node answers a
 * coin balance no chain can hold. It is what a failed read gives: the coin left out of the balances (Home draws its
 * card at 0, as it does when that one read fails), the saved numbers written the same way, and, when nothing else
 * could be read, 'error' (or 'stale' over the saved numbers) with Home's 更新できませんでした. A number saved before
 * such answers were turned away is left out when the saved numbers are shown, as one that is not a number is.
 * The client is viem's own, over a stand-in transport: the answers are the node's raw text.
 */
import { renderHook, waitFor } from '@testing-library/react-native';
import { maxUint256, numberToHex, type Address } from 'viem';

import { getSettingsStore } from '@/store/settings';
import { appDriver } from '@/wallet/appDriver';
import { useBalances } from '@/wallet/chainState';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
/** What the node answers to eth_getBalance ('throws': the read fails); every token holds 10^22; `down`: nothing answers. */
const mockNode = { coin: '0x0', down: false };
jest.mock('@/core/chain/client', () => {
  const actual = jest.requireActual('@/core/chain/client');
  const { custom, encodeAbiParameters } = jest.requireActual('viem');
  const request = async ({ method }: { method: string }) => {
    if (mockNode.down) throw new Error('timeout');
    if (method === 'eth_getBalance') {
      if (mockNode.coin === 'throws') throw new Error('timeout');
      return mockNode.coin;
    }
    if (method === 'eth_call') return encodeAbiParameters([{ type: 'uint256' }], [10n ** 22n]);
    throw new Error(`Not asked here: ${method}`);
  };
  return { ...actual, createChainClient: (network: unknown, extra: string[]) => actual.createChainClient(network, extra, custom({ request }, { retryCount: 0 })) };
});

const IMPOSSIBLE: [string, string][] = [
  ['-5', '-5'],
  ['2^256', numberToHex(2n ** 256n)],
  ['a 66,000-digit hex', `0x${'f'.repeat(66_000)}`],
];
const HONEST: [string, string, bigint][] = [
  ['0', '0x0', 0n],
  ['1 wei', '0x1', 1n],
  ['maxUint256', numberToHex(maxUint256), maxUint256],
];

/** A new address for each read, so that no read starts from another's saved numbers. */
let made = 0;
const nextOwner = () => `0x${(0xa11ce000 + ++made).toString(16).padStart(40, '0')}` as Address;
const savedValues = (network: string, owner: Address) => JSON.parse(appDriver().get('balances.v1') ?? '{}')[`${network}:${owner.toLowerCase()}`]?.values ?? null;

/** What useBalances settles on for an address, and what it saved. */
async function read(network: 'ethereum' | 'base', owner = nextOwner()) {
  getSettingsStore().set('network', network);
  const hook = await renderHook(() => useBalances(owner));
  await waitFor(() => expect(hook.result.current.status !== 'loading' && !hook.result.current.refreshing).toBe(true));
  const { balances, status } = hook.result.current;
  await hook.unmount();
  return { balances, status, saved: savedValues(network, owner) };
}

// Saved before readCoinBalance turned such answers away: over a uint256, far over it (the 66,000-digit hex's
// 79,000-odd decimal digits), and next to them the most a uint256 holds.
const SAVED = nextOwner();
const SAVED_LONG = nextOwner();
/** What else could stand where an address's numbers are kept (audit A4-J249), and what is shown of it. */
const ODD: [Address, unknown, Record<string, bigint> | null][] = [
  [nextOwner(), 'x', null],
  [nextOwner(), {}, null],
  [nextOwner(), { at: 1 }, null],
  [nextOwner(), { at: 1, values: null }, null],
  [nextOwner(), { at: 'x', values: { 'ethereum:ETH': '7' } }, null],
  [nextOwner(), { at: 1, values: { 'ethereum:ETH': { toString: 'x' }, 'ethereum:JPYC': ['7'], 'ethereum:COINU': '7' } }, { 'ethereum:COINU': 7n }],
];
beforeAll(() => {
  const entry = (values: Record<string, string>) => ({ at: 1, values });
  appDriver().set(
    'balances.v1',
    JSON.stringify({
      [`ethereum:${SAVED.toLowerCase()}`]: entry({ 'ethereum:ETH': (2n ** 256n).toString(), 'ethereum:JPYC': maxUint256.toString(), 'ethereum:COINU': '5' }),
      [`ethereum:${SAVED_LONG.toLowerCase()}`]: entry({ 'ethereum:ETH': BigInt(`0x${'f'.repeat(66_000)}`).toString(), 'ethereum:JPYC': '0' }),
      ...Object.fromEntries(ODD.map(([owner, kept]) => [`ethereum:${owner.toLowerCase()}`, kept])),
    }),
  );
});

beforeEach(() => {
  getTokenStore().update(() => NO_TOKEN_PREFS);
  mockNode.coin = '0x0';
  mockNode.down = false;
});

describe('A2-L18 round 5: a coin balance no chain can hold reaches Home as a failed read', () => {
  it.each(IMPOSSIBLE)('%s: the balances, the status and the saved numbers are those of a read that throws', async (_label, raw) => {
    mockNode.coin = 'throws';
    const failed = await read('ethereum');
    expect(failed).toEqual({ balances: { 'ethereum:JPYC': 10n ** 22n, 'ethereum:COINU': 10n ** 22n }, status: 'ok', saved: { 'ethereum:JPYC': '10000000000000000000000', 'ethereum:COINU': '10000000000000000000000' } });
    mockNode.coin = raw;
    expect(await read('ethereum')).toEqual(failed);
  });

  it.each(IMPOSSIBLE)('%s: on a network with only the coin, nothing could be read: error, as when the read throws', async (_label, raw) => {
    mockNode.coin = 'throws';
    const failed = await read('base');
    expect(failed).toEqual({ balances: null, status: 'error', saved: null });
    mockNode.coin = raw;
    expect(await read('base')).toEqual(failed);
  });

  it.each(HONEST)('%s is shown and saved, as before', async (_label, raw, value) => {
    mockNode.coin = raw;
    expect(await read('ethereum')).toEqual({
      balances: { 'ethereum:JPYC': 10n ** 22n, 'ethereum:COINU': 10n ** 22n, 'ethereum:ETH': value },
      status: 'ok',
      saved: { 'ethereum:JPYC': '10000000000000000000000', 'ethereum:COINU': '10000000000000000000000', 'ethereum:ETH': value.toString() },
    });
    expect(await read('base')).toEqual({ balances: { 'base:ETH': value }, status: 'ok', saved: { 'base:ETH': value.toString() } });
  });

  it('a saved number over a uint256 is left out of the saved numbers shown; the most a uint256 holds is kept', async () => {
    mockNode.down = true;
    const over = await read('ethereum', SAVED);
    expect([over.balances, over.status]).toEqual([{ 'ethereum:JPYC': maxUint256, 'ethereum:COINU': 5n }, 'stale']);
    const farOver = await read('ethereum', SAVED_LONG);
    expect([farOver.balances, farOver.status]).toEqual([{ 'ethereum:JPYC': 0n }, 'stale']);
  });

  it('A4-J249: what is no saved balance is as none; it does not keep Home from being drawn', async () => {
    mockNode.down = true;
    for (const [owner, kept, shown] of ODD) expect({ kept, ...(await read('ethereum', owner)) }).toMatchObject({ kept, balances: shown, status: shown ? 'stale' : 'error' });
    // The numbers read next take its place.
    mockNode.down = false;
    expect(await read('ethereum', ODD[3][0])).toMatchObject({ status: 'ok', balances: { 'ethereum:ETH': 0n } });
  });
});
