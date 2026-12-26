/**
 * Audits C255, C309: what the card of a transaction that is out says after 「オンチェーンキャンセル」 and
 * 「手数料を上げて速くする」. The real card, txActivity, watcher, broadcast and signing; fetch is a fake chain (nothing
 * leaves the test), and only the notices are stand-ins. A public test key.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import { stateLabel } from '@/core/activity/activity';
import { quoteFee } from '@/core/chain/fees';
import { clockNow } from '@/core/guard/clock';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';
import { renderWithTheme } from '@/test/render';
import { getClient } from '@/wallet/chainState';
import { loadIntegrityKey } from '@/wallet/protectedStores';
import { checkAll, getActivityStore, resetTxActivity, sendNow, setTxSigner, useActivity } from '@/wallet/txActivity';
import { markUnlocked } from '@/wallet/unlockClock';

import { TxActionDialog } from '../TxActionDialog';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/AuthProvider', () => ({
  useAuthorize: () => async (_question: string, action?: string) => {
    if (action) jest.requireActual('@/wallet/authGate').grant(action);
    return true;
  },
}));

const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const OTHER = '0x000000000000000000000000000000000000dEaD' as Address;
const URLS = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY), accountIdOf: () => 'acc' };

let chain: FakeChain;
let net: { restore(): void };
beforeAll(async () => {
  await loadIntegrityKey();
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
});
afterAll(() => {
  setTxSigner(null);
  net.restore();
});
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of URLS) chain.rpc(url);
  resetTxActivity();
  getActivityStore().update(() => []);
  markUnlocked(clockNow());
  setTxSigner(signer);
  mockToast.mockClear();
});

const all = (send: string) => chain.rpcs.forEach((r) => (r.send = send));
const row = () => getActivityStore().get()[0];
async function pay() {
  const tx = { from: ME, to: OTHER, value: 1n };
  const fee = await quoteFee(getClient('ethereum'), tx);
  await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx, fee, fn: '送金', site: null, kind: 'send' });
}
function Live({ onClose }: { onClose: () => void }) {
  return <TxActionDialog record={useActivity()[0]} feeSymbol="ETH" onClose={onClose} />;
}
const CANCEL = 'オンチェーンキャンセル';
const FASTER = '手数料を上げて速くする';
async function open() {
  const view = await renderWithTheme(<Live onClose={jest.fn()} />);
  await waitFor(() => expect(screen.queryAllByText(/^手数料は最大/).length).toBeGreaterThan(0));
  return view;
}
async function press(label: string) {
  await act(async () => void fireEvent.press(screen.getByText(label)));
  await waitFor(() => expect(mockToast).toHaveBeenCalled(), { timeout: 5000 });
}

it.each(['The request took too long to respond.', 'HTTP request failed. Status: 429', 'replacement transaction underpriced'])('a cancel that no endpoint took (%s) is not 「送りました」, nor 取り消し中; it is sent again within 30 s', async (said) => {
  await pay();
  expect(row().delivery).toBe('accepted');
  await open();
  all(said);
  await press(CANCEL);
  expect(mockToast.mock.calls).toEqual([['まだ確かめられません']]);
  expect(row()).toMatchObject({ state: 'sent', delivery: 'unknown' });
  expect(stateLabel(row())).toBe('確認中');
  // The card says one thing about it: never "do not send again" beside 「もう一度キャンセルを送る」.
  expect(screen.getByText('キャンセルが届いたか、まだ確かめられません。手数料を上げて、もう一度送れます。')).toBeTruthy();
  expect(screen.getByText('もう一度キャンセルを送る')).toBeTruthy();
  for (const no of [/^もう一度送らないでください/, /^キャンセルを送ってあります/, '同じものを送り直す']) expect(screen.queryByText(no)).toBeNull();
  // The watcher: 40 s later the same cancel goes out by itself.
  const cancel = row().cancelHash as Hex;
  const sent = jest.spyOn(globalThis, 'fetch');
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => now + 40_000);
  await act(async () => checkAll());
  clock.mockRestore();
  const bytes = row().raws?.[cancel] as Hex;
  expect(sent.mock.calls.some(([, init]) => String(init?.body ?? '').includes(bytes))).toBe(true);
  sent.mockRestore();
});

it('one endpoint that takes the cancel is enough: 「キャンセルを送りました」, 取り消し中', async () => {
  await pay();
  await open();
  all('The request took too long to respond.');
  // (The fake chain knows no replacing: this one answers as a node does that has taken the bytes.)
  chain.rpc(URLS[1]).handlers.eth_sendRawTransaction = () => ({ result: `0x${'ab'.repeat(32)}` });
  await press(CANCEL);
  expect(mockToast.mock.calls).toEqual([['キャンセルを送りました']]);
  expect(stateLabel(row())).toBe('取り消し中');
});

it('made faster with no answer: not 「送り直しました」', async () => {
  await pay();
  await open();
  all('HTTP request failed. Status: 429');
  await press(FASTER);
  expect(mockToast.mock.calls).toEqual([['まだ確かめられません']]);
  expect(stateLabel(row())).toBe('確認中');
});

it.each([CANCEL, FASTER])('%s when it has just ended 送れず, its number used by another: never 「もうブロックに入っていました」 (audit C309)', async (label) => {
  await pay();
  await open();
  // Another phone's transaction took number 7; two looks have found that already, the third comes with the press.
  chain.pool = [];
  chain.latest = 8;
  await checkAll();
  await checkAll();
  await press(label);
  expect(row().state).toBe('lost');
  expect(mockToast.mock.calls).toEqual([['送れませんでした。同じ番号を、ほかの取引が使いました']]);
});

it('it got into a block just before: 「もうブロックに入っていました」, as before', async () => {
  await pay();
  await open();
  chain.mine();
  await press(CANCEL);
  expect(mockToast.mock.calls).toEqual([['もうブロックに入っていました']]);
  expect((await whatIs(chain.taken[0])).nonce).toBe(7);
});

it('the card says when a transaction of another phone goes first, and only then (audit C295)', async () => {
  const words = 'このアドレスから、ほかのスマホやウォレットで送った取引が、まだ終わっていません。それが終わるまで届きません。';
  await pay();
  const view = await open();
  expect(screen.queryByText(words)).toBeNull();
  await view.unmount();
  // Number 6 is another phone's, still in the pool; this app's own is 7.
  chain.rpcs.forEach((r) => (r.handlers.eth_getTransactionCount = (params) => ({ result: params[1] === 'pending' ? '0x8' : '0x6' })));
  await open();
  await waitFor(() => expect(screen.getByText(words)).toBeTruthy());
});
