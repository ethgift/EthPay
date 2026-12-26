/**
 * A site's transaction that waited its turn is tried once more on that turn, right before it is signed, and held to what
 * its sheet said (the owner's decision D8 of 2026-12-24). The browser looks when the owner swipes (secondLook.d8.test.tsx),
 * but one behind another is signed as much later as that one takes: a site asks for something harmless first, and the
 * second takes 0.001 ETH when it is shown and when the owner says yes, and 50 ETH by its turn.
 *
 * From the page's request to the chain: the browser screen (src/app/web.tsx) with react-native-webview stubbed, and the
 * app's own line (txActivity), fee (feeQuote), numbers and sending on a fake chain. What trying a transaction shows is
 * said by the test. A public test key.
 */
import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { WebScreen } from '@/app/web';
import type { SheetRequest } from '@/components/browser/RequestSheet';
import type { Trial } from '@/core/chain/trial';
import { clockNow } from '@/core/guard/clock';
import { connectSite } from '@/core/provider/sites';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';
import { renderWithTheme } from '@/test/render';
import { addressCheck } from '@/wallet/addressCheck';
import { getSitesStore } from '@/wallet/browserState';
import { browserTabs } from '@/wallet/browserTabs';
import { getHistoryStore } from '@/wallet/chainState';
import { tellBack, tellOpened } from '@/wallet/lockSignal';
import { resetSiteAsks } from '@/wallet/siteAsks';
import { checkAll, getActivityStore, resetTxActivity, setTxSigner } from '@/wallet/txActivity';
import { markUnlocked } from '@/wallet/unlockClock';

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    mockWeb.props = props;
    React.useImperativeHandle(ref, () => ({ injectJavaScript: (c: string) => mockWeb.injected.push(c), goBack: () => {}, reload: () => {} }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: 'https://shop.example/' }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(() => cb(), [cb]),
  };
});
jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('@/wallet/protectedStores', () => ({
  ...jest.requireActual('@/wallet/protectedStores'),
  getContactsStore: () => ({ get: () => [], subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));
jest.mock('@/wallet/outcome', () => ({ ...jest.requireActual('@/wallet/outcome'), waitAndSettle: async () => 'pending' }));
const mockWallet = {
  accounts: { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf', icon: 'person', color: 'blue' }], activeId: 'a1' },
  setActiveAccount: jest.fn(),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/phoneNotice', () => ({ askExactTimes: async () => false, exactTimes: async () => 'yes', allowedByPhone: async () => true, phoneCanNotify: () => true, cancelSiteTimer: async () => {}, dismissSiteTimers: async () => {} }));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, useSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
/** Every trial that was asked for, in order; the test says what it shows. */
const mockTrials: { data: unknown; shows: (t: Trial) => void }[] = [];
jest.mock('@/wallet/trial', () => ({ tryCall: (_n: unknown, tx: { data?: unknown }) => new Promise((resolve) => mockTrials.push({ data: tx.data, shows: resolve })) }));
const mockSheet: { props: Record<string, unknown> } = { props: {} };
jest.mock('@/components/browser/RequestSheet', () => ({
  ...jest.requireActual('@/components/browser/RequestSheet'),
  RequestSheet: (props: Record<string, unknown>) => {
    mockSheet.props = props;
    return null;
  },
}));

const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = getAddress('0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf');
const SITE = 'https://shop.example';
const CONTRACT = getAddress('0x00000000000000000000000000000000000c0de5');
const buys = (id: bigint) => ({ to: CONTRACT, data: encodeFunctionData({ abi: parseAbi(['function buy(uint256 id)']), args: [id] }) });
/** So many thousandths of an ETH leave the owner. */
const leaves = (thousandths: number): Trial => ({ kind: 'seen', out: [{ token: null, amount: BigInt(thousandths) * 10n ** 15n, symbol: 'ETH', decimals: 18, listed: true }], in: [], nftsOut: [], nftsIn: [] });
const FAILS: Trial = { kind: 'fails' };

let chain: FakeChain;
let net: { restore(): void };
let view: { unmount: () => unknown };
beforeAll(() => {
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
});
afterAll(() => {
  setTxSigner(null);
  net.restore();
});
beforeEach(async () => {
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co']) chain.rpc(url);
  Object.assign(mockWeb, { props: null, injected: [] });
  mockTrials.length = 0;
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  markUnlocked(clockNow());
  tellOpened();
  tellBack();
  setTxSigner({ withSigningKey: (_id, fn) => fn(KEY), accountIdOf: (a) => (a === ME ? 'a1' : undefined) });
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
  browserTabs.clear();
  getSitesStore().update(() => connectSite([], SITE, ME, Date.now()));
  view = await renderWithTheme((<WebScreen />) as ReactNode as never);
  await act(async () => {});
});

let nextId = 1;
/** Every answer the page has been given for a request: a value, or an error's code. */
const answers = (id: string) =>
  mockWeb.injected.flatMap((c) => {
    const [, ok] = c.match(new RegExp(`__ethpay\\.resolve\\("${id}", (.*)\\); true;$`)) ?? [];
    const [, no] = c.match(new RegExp(`__ethpay\\.reject\\("${id}", (-?\\d+),`)) ?? [];
    return ok ? [JSON.parse(ok)] : no ? [Number(no)] : [];
  });
/** The fee, the numbers and the sending are the app's own: they take a moment, and this waits for them. */
async function until(is: () => boolean) {
  for (let i = 0; i < 500 && !is(); i++) await act(async () => new Promise<void>((r) => setTimeout(r, 10)));
  expect(is()).toBe(true);
}
const states = () => getActivityStore().get().map((x) => x.state);
/** The page asks, trying it shows `t`, the owner swipes, and it is the same right after that. */
async function saidYesTo(tx: object, t: Trial) {
  const id = `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
  const before = states().length;
  await act(async () => (mockWeb.props!.onMessage as (e: object) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method: 'eth_sendTransaction', params: [{ from: ME, ...tx }] }), url: `${SITE}/` } }));
  await until(() => !!(mockSheet.props.request as Extract<SheetRequest, { kind: 'sign' }> | null)?.fee);
  await act(async () => mockTrials.at(-1)!.shows(t));
  await act(async () => (mockSheet.props.onApprove as (o: object) => void)({ requestKey: mockSheet.props.requestKey }));
  await act(async () => mockTrials.at(-1)!.shows(t));
  await until(() => states().length > before);
  return id;
}
/** One is out, and the other waits behind it, neither signed nor answered. */
async function oneBehind(shown: Trial) {
  const first = await saidYesTo(buys(1n), leaves(0));
  await until(() => answers(first).length > 0);
  const id = await saidYesTo(buys(2n), shown);
  expect(states()).toEqual(['waiting', 'sent']);
  expect(answers(id)).toEqual([]);
  expect(mockTrials).toHaveLength(4);
  mockToast.mockClear();
  return id;
}
/** The first is in a block, so the other has its turn; `now` is what trying that one shows by then. Gives how often it was tried. */
async function itsTurn(now: Trial) {
  await act(async () => {
    chain.mine();
    await checkAll();
  });
  await until(() => mockTrials.length > 4 || states()[0] !== 'waiting');
  const again = mockTrials.slice(4);
  expect(states()[0]).toBe(again.length ? 'waiting' : 'sent');
  for (const t of again) await act(async () => t.shows(now));
  // However it ends, the owner is told.
  await until(() => mockToast.mock.calls.length > 0);
  expect(again.map((t) => t.data)).toEqual(again.map(() => buys(2n).data));
  return again.length;
}
const signedNumbers = async () => (await Promise.all(chain.taken.map(whatIs))).map((x) => x.nonce);

it('takes far more by its turn than its sheet said: not signed, and its page and the owner are told', async () => {
  const id = await oneBehind(leaves(1));
  expect(await itsTurn(leaves(50_000))).toBe(1);
  expect(await signedNumbers()).toEqual([7]);
  expect(answers(id)).toEqual([-32603]);
  expect(mockToast.mock.calls).toEqual([['できませんでした']]);
  expect(states()).toEqual(['lost', 'done']);
});

it('takes what its sheet said: signed, once, and its page told', async () => {
  const id = await oneBehind(leaves(1));
  expect(await itsTurn(leaves(1))).toBe(1);
  expect(await signedNumbers()).toEqual([7, 8]);
  expect(answers(id)).toEqual([expect.stringMatching(/^0x[0-9a-f]{64}$/)]);
  expect(mockToast.mock.calls).toEqual([['送信しました']]);
  expect(states()).toEqual(['sent', 'done']);
});

it('its sheet could only say that it would fail, as an exchange does before the allowance in front of it is given: it goes on its turn', async () => {
  const id = await oneBehind(FAILS);
  expect(await itsTurn(leaves(1))).toBe(0);
  expect(await signedNumbers()).toEqual([7, 8]);
  expect(answers(id)).toEqual([expect.stringMatching(/^0x[0-9a-f]{64}$/)]);
});

it.each([
  ['far more', leaves(50_000), [7], 'できませんでした'],
  ['what its sheet said', leaves(1), [7, 8], '送信しました'],
])('the browser is closed by its turn, and it takes %s: looked at all the same, and the owner told', async (_name, now, numbers, told) => {
  await oneBehind(leaves(1));
  await act(async () => void (await view.unmount()));
  expect(await itsTurn(now)).toBe(1);
  expect(await signedNumbers()).toEqual(numbers);
  expect(mockToast.mock.calls).toEqual([[told]]);
});
