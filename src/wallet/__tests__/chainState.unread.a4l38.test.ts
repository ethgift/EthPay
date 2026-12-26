/**
 * Audit A4-L38: one token's balance could not be read while others could (one endpoint's limit, a contract that does
 * not answer). The read was called whole: the token left the balances, the number kept for it was written over, and
 * the screens drew 0. Now the number from before stays, the token is named as not read, and only a token off the list
 * leaves the saved numbers. The real useBalances, fetchBalances and viem client over a stand-in transport.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { Address } from 'viem';

import { balanceUnread } from '@/core/tokens/balances';
import { findToken } from '@/core/tokens/registry';
import { getSettingsStore } from '@/store/settings';
import { appDriver } from '@/wallet/appDriver';
import { useBalances } from '@/wallet/chainState';
import { getTokenStore, NO_TOKEN_PREFS, setTokenShown } from '@/wallet/tokenState';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
/** What the node answers: a number, or null for a read that fails. `asked` holds the contracts whose balance was asked. */
const mockNode: { coin: bigint | null; tokens: Record<string, bigint | null> } = { coin: 0n, tokens: {} };
jest.mock('@/core/chain/client', () => {
  const actual = jest.requireActual('@/core/chain/client');
  const { custom, encodeAbiParameters, numberToHex } = jest.requireActual('viem');
  const request = async ({ method, params }: { method: string; params: { to: string }[] }) => {
    if (method === 'eth_getBalance') {
      if (mockNode.coin === null) throw new Error('429 Too Many Requests');
      return numberToHex(mockNode.coin);
    }
    if (method === 'eth_call') {
      const held = mockNode.tokens[params[0].to.toLowerCase()];
      if (held === undefined || held === null) throw new Error('429 Too Many Requests');
      return encodeAbiParameters([{ type: 'uint256' }], [held]);
    }
    throw new Error(`Not asked here: ${method}`);
  };
  return { ...actual, createChainClient: (network: unknown, extra: string[]) => actual.createChainClient(network, extra, custom({ request }, { retryCount: 0 })) };
});

const JPYC = 'ethereum:JPYC';
const COINU = 'ethereum:COINU';
const ETH = 'ethereum:ETH';
const at = (id: string) => findToken(id)!.address!.toLowerCase();
const YEN = 10n ** 18n;

/** A new address for each case, so that no case starts from another's saved numbers. */
let made = 0;
const nextOwner = () => `0x${(0xb0b000 + ++made).toString(16).padStart(40, '0')}` as Address;
const saved = (owner: Address): Record<string, string> => JSON.parse(appDriver().get('balances.v1') ?? '{}')[`ethereum:${owner.toLowerCase()}`]?.values ?? {};
const open = async (owner: Address) => {
  const hook = await renderHook(() => useBalances(owner));
  await waitFor(() => expect(hook.result.current.status !== 'loading' && !hook.result.current.refreshing).toBe(true));
  return hook;
};
const marked = (s: ReturnType<typeof useBalances>) => [JPYC, COINU, ETH].filter((id) => balanceUnread(s, id));

beforeEach(() => {
  getTokenStore().update(() => NO_TOKEN_PREFS);
  getSettingsStore().set('network', 'ethereum');
  mockNode.coin = 2n * YEN;
  mockNode.tokens = { [at(JPYC)]: 100_000n * YEN, [at(COINU)]: 7n };
});

it('a token whose read fails keeps the number from before, and only it is marked', async () => {
  const owner = nextOwner();
  const hook = await open(owner);
  expect(marked(hook.result.current)).toEqual([]);
  mockNode.tokens[at(JPYC)] = null;
  mockNode.tokens[at(COINU)] = 9n;
  await act(async () => hook.result.current.refresh());
  expect(hook.result.current.status).toBe('ok');
  expect(hook.result.current.balances).toEqual({ [JPYC]: 100_000n * YEN, [COINU]: 9n, [ETH]: 2n * YEN });
  expect(marked(hook.result.current)).toEqual([JPYC]);
  expect(saved(owner)).toEqual({ [JPYC]: (100_000n * YEN).toString(), [COINU]: '9', [ETH]: (2n * YEN).toString() });
  // Read again: the new number, no mark.
  mockNode.tokens[at(JPYC)] = 5n;
  await act(async () => hook.result.current.refresh());
  expect(hook.result.current.balances?.[JPYC]).toBe(5n);
  expect(marked(hook.result.current)).toEqual([]);
  await hook.unmount();
});

it('the network currency too', async () => {
  const hook = await open(nextOwner());
  mockNode.coin = null;
  await act(async () => hook.result.current.refresh());
  expect(hook.result.current.balances?.[ETH]).toBe(2n * YEN);
  expect(marked(hook.result.current)).toEqual([ETH]);
  await hook.unmount();
});

it('with no number from before there is none, and it is marked: never 0', async () => {
  mockNode.tokens[at(JPYC)] = null;
  const owner = nextOwner();
  const hook = await open(owner);
  expect(hook.result.current.balances).toEqual({ [COINU]: 7n, [ETH]: 2n * YEN });
  expect(marked(hook.result.current)).toEqual([JPYC]);
  expect(saved(owner)).toEqual({ [COINU]: '7', [ETH]: (2n * YEN).toString() });
  await hook.unmount();
});

it('the number from before outlives the screen: the next one starts from it', async () => {
  const owner = nextOwner();
  await (await open(owner)).unmount();
  mockNode.tokens[at(JPYC)] = null;
  await (await open(owner)).unmount();
  const third = await open(owner);
  expect(third.result.current.balances?.[JPYC]).toBe(100_000n * YEN);
  expect(marked(third.result.current)).toEqual([JPYC]);
  await third.unmount();
});

it('a token taken off the list leaves the saved numbers, and is not marked', async () => {
  const owner = nextOwner();
  const hook = await open(owner);
  mockNode.tokens[at(COINU)] = null;
  await act(async () => setTokenShown(COINU, false));
  await waitFor(() => expect(hook.result.current.refreshing).toBe(false));
  await act(async () => hook.result.current.refresh());
  expect(saved(owner)).toEqual({ [JPYC]: (100_000n * YEN).toString(), [ETH]: (2n * YEN).toString() });
  expect(marked(hook.result.current)).toEqual([]);
  await hook.unmount();
});

it('when nothing could be read every token is marked, as before', async () => {
  const hook = await open(nextOwner());
  mockNode.coin = null;
  mockNode.tokens = {};
  await act(async () => hook.result.current.refresh());
  expect(hook.result.current.status).toBe('stale');
  expect(marked(hook.result.current)).toEqual([JPYC, COINU, ETH]);
  await hook.unmount();
});
