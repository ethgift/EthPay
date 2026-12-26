/**
 * Audit C308: a new iPhone set up from the old one's backup has its list of transactions, not the key of the seals.
 * What was 送信中 was sent again by itself (even on the welcome screen), and one the old phone had made faster since
 * ended 送れず although the money had arrived. The real txActivity / nonces / protectedStores; the Keychain is memory,
 * fetch a fake chain (nothing leaves the test). A public test key.
 */
import { Platform } from 'react-native';
import type { Address, Hex } from 'viem';

import { stateLabel } from '@/core/activity/activity';
import { quoteFee, type TxRequest } from '@/core/chain/fees';
import { explorerRecordUrl, getNetwork } from '@/core/chain/networks';
import { clockNow } from '@/core/guard/clock';
import { fakeChain, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { getClient, getHistoryStore } from '../chainState';
import { forgetIntegrity, loadIntegrityKey } from '../protectedStores';
import { checkAll, getActivityStore, quoteReplacement, replaceTx, resetTxActivity, setTxSigner, submitTx } from '../txActivity';
import { markUnlocked } from '../unlockClock';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('../outcome', () => ({ ...jest.requireActual('../outcome'), waitAndSettle: async () => 'pending' }));

const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const PAYEE = '0x000000000000000000000000000000000000dEaD' as Address;
const PUBLIC = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY), accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined) };

let chain: FakeChain;
let net: { restore(): void };
beforeAll(() => {
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
});
afterAll(() => net.restore());
beforeEach(async () => {
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of PUBLIC) chain.rpc(url);
  await loadIntegrityKey();
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  markUnlocked(clockNow());
  setTxSigner(signer);
});
afterEach(() => {
  jest.restoreAllMocks();
  Platform.OS = 'ios';
});

const byId = (id: string) => getActivityStore().get().find((x) => x.id === id)!;
async function sendOne() {
  const tx: TxRequest = { from: ME, to: PAYEE, value: 1n };
  const s = submitTx({ from: ME, networkId: 'ethereum', tx, fee: await quoteFee(getClient('ethereum'), tx), decoded: undefined, site: 'shop.example' });
  await s.sent;
  return s.id;
}
/** The pool no longer has what was sent. */
function poolForgets() {
  chain.pool = [];
  chain.nonce = 7;
}
/** The database on a new phone: the list as the backup had it, a new key, no wallet yet. */
async function movedTo(backup: string) {
  await forgetIntegrity();
  await loadIntegrityKey();
  resetTxActivity();
  setTxSigner(null);
  getActivityStore().update(() => JSON.parse(backup));
}

it('what the pool has forgotten is not sent again by the new phone', async () => {
  const id = await sendOne();
  await movedTo(JSON.stringify(getActivityStore().get()));
  poolForgets();
  const before = chain.taken.length;
  await checkAll();
  expect(chain.taken).toHaveLength(before);
  expect(chain.pool).toHaveLength(0);
  expect(byId(id).state).toBe('sent');
});

it('made faster on the old phone after the backup: not 送れず, and the way to look is the address’s page', async () => {
  const id = await sendOne();
  const backup = JSON.stringify(getActivityStore().get());
  // (The fake chain takes one of a higher fee only once the first is out of its pool.)
  poolForgets();
  grant('tx.faster');
  expect(await replaceTx(id, 'faster', (await quoteReplacement(id, 'faster'))!)).toBe('ok');
  chain.mine();
  await movedTo(backup);
  for (let i = 0; i < 4; i++) await checkAll();
  const r = byId(id);
  expect(r).toMatchObject({ state: 'lost', oldPhone: true });
  expect(stateLabel(r)).toBe('確認できず');
  expect(explorerRecordUrl(getNetwork('ethereum'), r)).toBe(`https://etherscan.io/address/${ME}`);
});

it('in a block as this list has it: 完了, as ever', async () => {
  const id = await sendOne();
  const backup = JSON.stringify(getActivityStore().get());
  chain.mine();
  await movedTo(backup);
  await checkAll();
  expect(byId(id).state).toBe('done');
});

it('this phone’s own is sent again as before', async () => {
  const id = await sendOne();
  resetTxActivity();
  poolForgets();
  await checkAll();
  expect(byId(id).state).toBe('sent');
  expect(chain.pool).toHaveLength(1);
});
