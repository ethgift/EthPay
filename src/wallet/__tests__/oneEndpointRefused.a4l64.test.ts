import type { Address, Hex } from 'viem';

import { quoteFee } from '@/core/chain/fees';
import { customNetwork, setCustomNetworks, type NetworkId } from '@/core/chain/networks';
import { clockNowOrWall } from '@/core/guard/clock';
import { addSend, parseHistory } from '@/core/history/history';
import { recentTwin } from '@/core/history/twin';
import { nativeToken } from '@/core/tokens/registry';
import { buildTransfer } from '@/core/tokens/transfer';
import { fakeChain, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { getClient, getHistoryStore } from '../chainState';
import { sentAt } from '../spending';
import { getActivityStore, resetTxActivity, sendNow } from '../txActivity';

/**
 * Audit A4-L64: where a network has one endpoint only, that one turning a send away is one server's word. It could
 * pass the bytes on all the same, so the next send to the same recipient is called out. The real sending, history and
 * notice; fetch is a fake chain (nothing leaves the test). A public test key only.
 */
jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SHOP = '0x00000000000000000000000000000000000000aa' as Address;
const RPC = 'https://rpc.shop-chain.example';
const NET = customNetwork({ chainId: 7777777, name: 'Shop Chain', rpc: RPC, symbol: 'SHP' });
const FUNDS = 'insufficient funds for gas * price + value';
const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY) };

let chain: FakeChain;
let net: { restore(): void };
beforeAll(() => {
  setCustomNetworks([NET]);
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
});
afterAll(() => {
  net.restore();
  setCustomNetworks([]);
});
beforeEach(() => {
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
});

const twin = (network: NetworkId) => recentTwin(getHistoryStore().get(), { to: SHOP, network, now: clockNowOrWall() });
async function send(network: NetworkId) {
  const coin = nativeToken(network);
  const tx = buildTransfer(coin, ME, SHOP, 1n);
  return sendNow({
    signer, accountId: 'acc', from: ME, networkId: network, tx, fee: await quoteFee(getClient(network), tx), fn: '送金', site: null, kind: 'send',
    record: (hash) => getHistoryStore().update((l) => addSend(l, { hash, network, tokenId: coin.id, from: ME, to: SHOP, amount: '1', ...sentAt(), status: 'pending' })),
  });
}

it('one endpoint turned it away: not sent, but the next send to them is called out, also after a restart', async () => {
  chain = fakeChain({ chainId: 7777777, from: ME });
  chain.rpc(RPC, FUNDS);
  expect((await send(NET.id)).outcome).toBe('refused');
  expect(getHistoryStore().get()[0].status).toBe('failed');
  expect(twin(NET.id)).toMatchObject({ refused: true });
  expect(parseHistory(JSON.stringify(getHistoryStore().get()))[0].oneSaid).toBe(true);
});

it('three endpoints turned it away: nothing is said, as before', async () => {
  chain = fakeChain({ from: ME });
  for (const u of ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co']) chain.rpc(u, FUNDS);
  expect((await send('ethereum')).outcome).toBe('refused');
  expect(getHistoryStore().get()[0]).toMatchObject({ status: 'failed' });
  expect(getHistoryStore().get()[0]).not.toHaveProperty('oneSaid');
  expect(twin('ethereum')).toBeNull();
});
