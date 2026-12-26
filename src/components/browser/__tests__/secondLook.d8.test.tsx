/**
 * The owner's decision D8 of 2026-12-24 in the browser's flow (src/app/web.tsx): a site's transaction whose amounts are
 * not all in its data is tried once its sheet is up, beside its fee, and once more after the owner's yes, right before
 * it is signed. Where that is worse than what its sheet said, nothing is signed and the same request is asked again.
 * Each ending is here: signed once, not signed and shown again, told no; and its page always gets exactly one answer.
 *
 * The browser screen with react-native-webview stubbed, as in audit4Requests.e2e.test.tsx. The sheet is a stand-in that
 * keeps what it is given (the app's own in one test), and the trials, the fees and the PIN answer when the test says.
 */
import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeFunctionData, erc20Abi, getAddress, parseAbi } from 'viem';

import { WebScreen } from '@/app/web';
import { ARM_MS, type SheetRequest } from '@/components/browser/RequestSheet';
import type { Trial } from '@/core/chain/trial';
import { monotonicNow } from '@/core/guard/clock';
import { connectedAddress, connectSite, disconnectSite } from '@/core/provider/sites';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';
import { addressCheck } from '@/wallet/addressCheck';
import { getSitesStore } from '@/wallet/browserState';
import { browserTabs } from '@/wallet/browserTabs';
import { tellLocked, tellOpened } from '@/wallet/lockSignal';
import { blockSite, resetSiteAsks, siteMayAsk, siteRefused } from '@/wallet/siteAsks';
import { getActivityStore, NotSent } from '@/wallet/txActivity';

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
/** What a test changes and the screen follows: whether it is in view, and the network in use. */
const mockFocus = { on: true, listeners: new Set<(on: boolean) => void>() };
const mockNet = { id: 'ethereum', listeners: new Set<(id: string) => void>() };
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: 'https://shop.example/' }),
    useFocusEffect: (cb: () => void | (() => void)) => {
      const [on, set] = React.useState(mockFocus.on);
      React.useEffect(() => {
        mockFocus.listeners.add(set);
        return () => void mockFocus.listeners.delete(set);
      }, []);
      React.useEffect(() => (on ? cb() : undefined), [cb, on]);
    },
  };
});
jest.mock('@/wallet/chainState', () => {
  const React = jest.requireActual('react');
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({ request: async () => '0x' }),
    getHistoryStore: () => ({ get: () => [], update: () => {} }),
    useNetwork: () => {
      const [id, set] = React.useState(mockNet.id);
      React.useEffect(() => {
        mockNet.listeners.add(set);
        return () => void mockNet.listeners.delete(set);
      }, []);
      return [NETWORKS[id], () => {}];
    },
  };
});
// Public development addresses (Hardhat/Foundry), no real funds.
const mockAccounts = {
  wallets: [],
  accounts: [
    { id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', icon: 'person', color: 'blue' },
    { id: 'a2', name: '貯金', address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', icon: 'star', color: 'green' },
  ],
  activeId: 'a1',
};
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async (..._a: unknown[]) => '0xsig'), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async (..._a: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
const mockWalletSheet: { props: Record<string, unknown> } = { props: {} };
jest.mock('@/components/browser/WalletSheet', () => ({
  WalletSheet: (props: Record<string, unknown>) => {
    mockWalletSheet.props = props;
    return null;
  },
}));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/phoneNotice', () => ({ askExactTimes: async () => false, exactTimes: async () => 'yes', allowedByPhone: async () => true, phoneCanNotify: () => true, cancelSiteTimer: async () => {}, dismissSiteTimers: async () => {} }));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, useSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [], removedTokens: () => [] }));
// What the network's servers say is the code at an address, when the test says: undefined for none.
const mockCode: ((code: undefined) => void)[] = [];
jest.mock('@/wallet/opinions', () => ({ opinions: () => [0, 1, 2].map(() => ({ getCode: () => new Promise((resolve) => mockCode.push(resolve)) })), publicOpinions: () => [] }));
const mockPolicy = { value: 'large' };
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => mockPolicy.value }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));
const mockFees: { resolve: (fee: object) => void; reject: (e: Error) => void }[] = [];
jest.mock('@/wallet/feeQuote', () => ({
  ...jest.requireActual('@/wallet/feeQuote'),
  guardedQuote: () => new Promise((resolve, reject) => mockFees.push({ resolve, reject })),
}));
const mockTrials: { on: string; tx: Record<string, unknown>; resolve: (t: Trial) => void; reject: (e: Error) => void }[] = [];
jest.mock('@/wallet/trial', () => ({
  ...jest.requireActual('@/wallet/trial'),
  tryCall: (network: { id: string }, tx: Record<string, unknown>) => new Promise((resolve, reject) => mockTrials.push({ on: network.id, tx, resolve, reject })),
}));
// The line that signs and sends: what it is handed is kept, and goes or ends when the test says, or the app's own takes it (`real`).
type Handed = { fee: unknown; quotedAt: unknown; tx: unknown; look?: () => Promise<boolean> };
const mockLine: { real: boolean; taken: (Handed & { goes: (hash: string) => void; ends: (e: Error) => void })[] } = { real: false, taken: [] };
jest.mock('@/wallet/txActivity', () => {
  const actual = jest.requireActual('@/wallet/txActivity');
  return {
    ...actual,
    submitTx: (p: Handed) => {
      if (mockLine.real) return actual.submitTx(p);
      const sent = new Promise((resolve, reject) => mockLine.taken.push({ ...p, goes: resolve, ends: reject }));
      return { id: 'd8', waits: false, sent };
    },
  };
});
const mockSheet: { real: boolean; props: Record<string, unknown> } = { real: false, props: {} };
jest.mock('@/components/browser/RequestSheet', () => {
  const React = jest.requireActual('react');
  const actual = jest.requireActual('@/components/browser/RequestSheet');
  return {
    ...actual,
    RequestSheet: (props: Record<string, unknown>) => {
      mockSheet.props = props;
      return mockSheet.real ? React.createElement(actual.RequestSheet, props) : null;
    },
  };
});

const [ME, SAVINGS] = mockAccounts.accounts.map((a) => getAddress(a.address));
const SITE = 'https://shop.example';
const CONTRACT = getAddress('0x00000000000000000000000000000000000c0de5');
const CALL = { to: CONTRACT, data: encodeFunctionData({ abi: parseAbi(['function buy(uint256 id)']), args: [7n] }) };
const OTHER_CALL = { to: CONTRACT, data: encodeFunctionData({ abi: parseAbi(['function buy(uint256 id)']), args: [8n] }) };
const FEE = { gas: 100_000n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 2n * 10n ** 15n, likelyFee: 10n ** 15n };
const HASH = `0x${'ab'.repeat(32)}`;
const TOLD_NO = 4001;
/** Trying it showed that so many thousandths of an ETH leave the owner. */
const leaves = (thousandths: number): Trial => ({ kind: 'seen', out: [{ token: null, amount: BigInt(thousandths) * 10n ** 15n, symbol: 'ETH', decimals: 18, listed: true }], in: [], nftsOut: [], nftsIn: [] });
const UNKNOWN: Trial = { kind: 'unknown' };
const FAILS: Trial = { kind: 'fails' };

const { later } = testClock();
let view: { unmount: () => unknown };
async function open() {
  view = await renderWithTheme((<WebScreen />) as ReactNode as never);
  await act(async () => {});
}
let nextId = 1;
/** A message of the page's document, or of the one that is there once it has been loaded anew. */
async function ask(method: string, params: unknown[], id = `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`) {
  await act(async () => (mockWeb.props!.onMessage as (e: object) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method, params }), url: `${SITE}/` } }));
  return id;
}
const asksForCall = (tx: object = CALL) => ask('eth_sendTransaction', [{ from: ME, ...tx }]);
const loadedAnew = () => ask('eth_chainId', [], 'b1b2b3b4b5b6b7b8b9b0b1b2:0');
/** Every answer the page has been given for a request: a value, or an error's code. */
const answers = (id: string) =>
  mockWeb.injected.flatMap((c) => {
    const [, ok] = c.match(new RegExp(`__ethpay\\.resolve\\("${id}", (.*)\\); true;$`)) ?? [];
    const [, no] = c.match(new RegExp(`__ethpay\\.reject\\("${id}", (-?\\d+),`)) ?? [];
    return ok ? [JSON.parse(ok)] : no ? [Number(no)] : [];
  });

type Sign = Extract<SheetRequest, { kind: 'sign' }>;
const sheet = () => mockSheet.props.request as Sign | null;
const requestKey = () => mockSheet.props.requestKey as number;
const yes = (key = requestKey()) => act(async () => (mockSheet.props.onApprove as (o: object) => void)({ requestKey: key }));
const no = () => act(async () => (mockSheet.props.onReject as () => void)());
/** The last trial asked for ends. */
const sees = (t: Trial) => act(async () => mockTrials.at(-1)!.resolve(t));
const feeComes = (fee: object = FEE) => act(async () => mockFees.at(-1)!.resolve(fee));
/** A site's call on its sheet, with its fee and what trying it showed. */
async function onSheet(shown: Trial = leaves(100), tx: object = CALL) {
  const id = await asksForCall(tx);
  await feeComes();
  await sees(shown);
  expect(sheet()).toMatchObject({ trial: shown, fee: FEE });
  return id;
}
/** The next yes is asked for the PIN, which is entered when the test says. */
function atPin() {
  mockPolicy.value = 'always';
  let enter!: (ok: boolean) => void;
  mockAuthorize.mockImplementationOnce(() => new Promise((resolve) => (enter = resolve)));
  return () => act(async () => enter(true));
}
/** It is on the sheet again, by itself: not signed, and its page not answered. */
function askedAgain(id: string, now: Trial, before: number) {
  expect(sheet()).toMatchObject({ kind: 'sign', trial: now, changed: true });
  expect(requestKey()).not.toBe(before);
  expect(mockLine.taken).toEqual([]);
  expect(answers(id)).toEqual([]);
}
const focus = (on: boolean) =>
  act(async () => {
    mockFocus.on = on;
    for (const l of [...mockFocus.listeners]) l(on);
  });
const network = (id: string) =>
  act(async () => {
    mockNet.id = id;
    for (const l of [...mockNet.listeners]) l(id);
  });
/** The tab goes on to a page, or its page is loaded anew: it is shown, and loaded to its end. */
const goesTo = (url: string) =>
  act(async () => {
    const p = mockWeb.props as Record<string, (e: unknown) => void>;
    p.onLoadStart({ nativeEvent: { url, mainDocumentURL: url } });
    p.onNavigationStateChange({ url, title: '', loading: false, canGoBack: true });
    p.onMessage({ nativeEvent: { url, data: '{"type":"shown"}' } });
    p.onLoad({ nativeEvent: { url } });
    p.onLoadEnd({ nativeEvent: { url } });
  });

beforeEach(() => {
  Object.assign(mockWeb, { props: null, injected: [] });
  mockFocus.on = true;
  mockNet.id = 'ethereum';
  mockPolicy.value = 'large';
  mockLine.real = false;
  mockSheet.real = false;
  for (const list of [mockFees, mockTrials, mockCode, mockLine.taken]) list.length = 0;
  mockAuthorize.mockReset().mockResolvedValue(true);
  mockToast.mockClear();
  mockWallet.withSigningKey.mockClear();
  getActivityStore().update(() => []);
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1', 'a2'], []);
  browserTabs.clear();
  getSitesStore().update(() => connectSite([], SITE, ME, Date.now()));
});
afterEach(() => tellOpened());

describe('while its sheet is up', () => {
  it('a call is tried beside its fee, on its network, and no yes is taken before that has shown something', async () => {
    await open();
    const id = await asksForCall();
    expect(sheet()).toMatchObject({ kind: 'sign', trial: null, fee: null });
    expect(mockFees).toHaveLength(1);
    expect(mockTrials.map(({ on, tx }) => ({ on, ...tx }))).toEqual([{ on: 'ethereum', from: ME, value: 0n, ...CALL }]);
    await feeComes();
    await yes();
    expect(sheet()).toMatchObject({ trial: null, fee: FEE });
    await sees(leaves(100));
    expect(sheet()).toMatchObject({ trial: leaves(100), fee: FEE });
    expect(mockTrials).toHaveLength(1);
    expect(mockLine.taken).toEqual([]);
    expect(answers(id)).toEqual([]);
  });

  it('one that cannot be tried is said to be so, whatever went wrong', async () => {
    await open();
    await asksForCall();
    await act(async () => mockTrials[0].reject(new Error('no node')));
    expect(sheet()).toMatchObject({ trial: UNKNOWN });
  });

  it.each([
    ['a send', 'eth_sendTransaction', [{ from: ME, to: SAVINGS, value: '0x1' }]],
    ['an allowance', 'eth_sendTransaction', [{ from: ME, to: CONTRACT, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SAVINGS, 5n] }) }]],
    ['a text to sign', 'personal_sign', ['0x68656c6c6f', ME]],
  ])('%s says its own amount, or none: not tried, before its yes or after', async (_name, method, params) => {
    await open();
    const id = await ask(method, params);
    expect(sheet()!.trial).toBeUndefined();
    if (method === 'eth_sendTransaction') await feeComes();
    await yes();
    expect(mockTrials).toEqual([]);
    expect(method === 'personal_sign' ? answers(id) : mockLine.taken).toHaveLength(1);
  });

  it('one that waits behind another is tried once it is its turn', async () => {
    await open();
    await asksForCall();
    await asksForCall(OTHER_CALL);
    expect(mockTrials.map((t) => t.tx.data)).toEqual([CALL.data]);
    await no();
    expect(sheet()).toMatchObject({ trial: null });
    expect(mockTrials.map((t) => t.tx.data)).toEqual([CALL.data, OTHER_CALL.data]);
  });

  it('what comes after its sheet has gone is not given to the next one', async () => {
    await open();
    await asksForCall();
    await asksForCall(OTHER_CALL);
    await no();
    await act(async () => mockTrials[0].resolve(leaves(1)));
    expect(sheet()).toMatchObject({ trial: null });
    await act(async () => mockTrials[1].resolve(leaves(2)));
    expect(sheet()).toMatchObject({ trial: leaves(2) });
  });

  it('while another screen covers the browser nothing is tried; it is as the sheet comes up', async () => {
    await open();
    await focus(false);
    await asksForCall();
    expect(mockSheet.props).toMatchObject({ hidden: true, request: { trial: null } });
    expect(mockTrials).toEqual([]);
    await focus(true);
    expect(mockTrials).toHaveLength(1);
  });

  it('a take-back of a collection that would use far more gas than one is a call, and is tried then', async () => {
    await open();
    await asksForCall({ to: CONTRACT, data: encodeFunctionData({ abi: parseAbi(['function setApprovalForAll(address operator, bool approved)']), args: [SAVINGS, false] }) });
    expect(sheet()).toMatchObject({ decoded: { kind: 'approve-all' } });
    expect(sheet()!.trial).toBeUndefined();
    await feeComes({ ...FEE, gas: 900_000n });
    expect(sheet()).toMatchObject({ decoded: { kind: 'contract-call' }, trial: null });
    expect(mockTrials).toHaveLength(1);
  });

  it('coin with data for an address with no code is a plain send: its yes waits for no trial, and it is not tried again', async () => {
    await open();
    const id = await asksForCall({ ...CALL, value: '0x1' });
    await feeComes();
    expect(sheet()).toMatchObject({ decoded: { kind: 'contract-call' }, reading: true, trial: null });
    await act(async () => mockCode.forEach((says) => says(undefined)));
    expect(sheet()).toMatchObject({ decoded: { kind: 'send-native' }, reading: false });
    expect(sheet()!.trial).toBeUndefined();
    await sees(leaves(100));
    expect(sheet()!.trial).toBeUndefined();
    await yes();
    expect(mockTrials).toHaveLength(1);
    await act(async () => mockLine.taken[0].goes(HASH));
    expect(answers(id)).toEqual([HASH]);
  });

  it.each([
    ['could not be tried', UNKNOWN, 2],
    ['would have failed', FAILS, 2],
    ['showed what leaves', leaves(100), 1],
  ])('a tap on a fee that could not be worked out, where trying it %s', async (_name, shown, trials) => {
    await open();
    await asksForCall();
    await sees(shown);
    await act(async () => mockFees[0].reject(new Error('no node')));
    expect(sheet()).toMatchObject({ feeFailed: true, trial: shown });
    await act(async () => (mockSheet.props.onRetryFee as () => void)());
    expect(mockFees).toHaveLength(2);
    expect(mockTrials).toHaveLength(trials);
    expect(sheet()!.trial).toEqual(trials === 2 ? null : shown);
  });
});

describe('after the yes, and the PIN: tried once more', () => {
  it.each([
    ['the same', leaves(100), leaves(100)],
    ['less', leaves(100), leaves(50)],
    ['still not to be tried', UNKNOWN, UNKNOWN],
    ['still to fail', FAILS, FAILS],
  ])('%s: signed, once, and its page told once', async (_name, shown, now) => {
    const enter = atPin();
    await open();
    const id = await onSheet(shown);
    const key = requestKey();
    await yes();
    // Not before the PIN: what counts is what it does as it is signed.
    expect(sheet()).toBeNull();
    expect(mockTrials).toHaveLength(1);
    await enter();
    expect(mockTrials.map((t) => t.tx)).toEqual([mockTrials[0].tx, mockTrials[0].tx]);
    expect(mockLine.taken).toEqual([]);
    await yes(key);
    await sees(now);
    expect(mockLine.taken).toHaveLength(1);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(sheet()).toBeNull();
    await act(async () => mockLine.taken[0].goes(HASH));
    expect(answers(id)).toEqual([HASH]);
  });

  it.each([
    ['more leaves', leaves(100), leaves(200)],
    ['it would fail now', leaves(100), FAILS],
    ['no node could try it now', leaves(100), UNKNOWN],
    ['it could not be tried before, and something leaves', UNKNOWN, leaves(1)],
    ['it would have failed before, and something leaves', FAILS, leaves(1)],
  ])('%s: not signed; the same request is up again at once, as it is now', async (_name, shown, now) => {
    await open();
    const id = await onSheet(shown);
    const [before, was] = [requestKey(), sheet()];
    await yes();
    await sees(now);
    askedAgain(id, now, before);
    // All the rest is as it was, its fee and the time of it among them: nothing new is asked for.
    expect(sheet()).toEqual({ ...was, trial: now, changed: true });
    expect(mockFees).toHaveLength(1);
    expect(mockTrials).toHaveLength(2);
    expect(mockToast).not.toHaveBeenCalled();
    // The swipe of the sheet before is no yes to this one.
    await yes(before);
    expect(mockTrials).toHaveLength(2);
    // The next yes is to what is shown now, and that is what it is held to.
    await yes();
    await sees(now);
    expect(mockLine.taken).toMatchObject([{ fee: FEE, tx: CALL }]);
    await act(async () => mockLine.taken[0].goes(HASH));
    expect(answers(id)).toEqual([HASH]);
  });

  it('it goes with the fee it was shown with, as old as that is by then (submitTx looks at an old one again)', async () => {
    await open();
    await onSheet();
    const quotedAt = monotonicNow();
    later(50_000);
    await yes();
    await sees(leaves(200));
    later(50_000);
    await yes();
    await sees(leaves(200));
    expect(mockLine.taken).toMatchObject([{ fee: FEE, quotedAt }]);
    expect(mockFees).toHaveLength(1);
  });

  it('a no to it then ends it: its page is told no, once', async () => {
    await open();
    const id = await onSheet();
    await yes();
    await sees(leaves(200));
    await no();
    expect(answers(id)).toEqual([TOLD_NO]);
    expect(sheet()).toBeNull();
    expect(mockLine.taken).toEqual([]);
  });

  it('worse each time: asked each time, one PIN for each yes, and never signed; a no ends it', async () => {
    mockPolicy.value = 'always';
    await open();
    const id = await onSheet(leaves(100));
    for (const [i, now] of [200, 300, 400].entries()) {
      const before = requestKey();
      await yes();
      expect(mockAuthorize).toHaveBeenCalledTimes(i + 1);
      await sees(leaves(now));
      askedAgain(id, leaves(now), before);
    }
    await no();
    expect(answers(id)).toEqual([TOLD_NO]);
    expect(mockLine.taken).toEqual([]);
  });

  it('a node that answers now and then does not have the owner say yes to the same thing again and again', async () => {
    await open();
    const id = await onSheet(leaves(100));
    const first = requestKey();
    await yes();
    await sees(UNKNOWN);
    askedAgain(id, UNKNOWN, first);
    // Tried again, it takes what the owner said yes to at first.
    await yes();
    await sees(leaves(100));
    expect(mockLine.taken).toHaveLength(1);
    // But not more than that.
    mockLine.taken.length = 0;
    const other = await onSheet(leaves(100));
    await yes();
    await sees(UNKNOWN);
    const second = requestKey();
    await yes();
    await sees(leaves(102));
    askedAgain(other, leaves(102), second);
  });

  it('with the app\'s own sheet: its swipe takes a finger again, and signs once it is as shown', async () => {
    mockSheet.real = true;
    await open();
    const id = await onSheet();
    for (const [i, now] of [leaves(200), leaves(200)].entries()) {
      await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
      expect(mockTrials).toHaveLength(i + 2);
      expect(mockLine.taken).toEqual([]);
      await sees(now);
    }
    expect(mockLine.taken).toHaveLength(1);
    await act(async () => mockLine.taken[0].goes(HASH));
    expect(answers(id)).toEqual([HASH]);
  });

  it('is neither a no nor a yes: the refusals counted before stay until it is signed', async () => {
    await open();
    siteRefused(SITE);
    siteRefused(SITE);
    await onSheet();
    await yes();
    await sees(leaves(200));
    expect(siteMayAsk(SITE)).toBe(true);
    await no();
    // The third within a minute.
    expect(siteMayAsk(SITE)).toBe(false);
  });

  /** One is handed to the line after two refusals, `happens` there, and the owner says no to the next: whether the site may still ask. */
  async function askedAfter(happens: (line: (typeof mockLine.taken)[number]) => void) {
    await open();
    siteRefused(SITE);
    siteRefused(SITE);
    await onSheet();
    await yes();
    await sees(leaves(100));
    await act(async () => happens(mockLine.taken[0]));
    await onSheet();
    await no();
    return siteMayAsk(SITE);
  }
  it('signed, it is a yes: they are forgotten', async () => {
    expect(await askedAfter((line) => line.goes(HASH))).toBe(true);
  });
  it.each<[string, Parameters<typeof askedAfter>[0]]>([
    ['waits its turn', () => {}],
    ['ended there unsigned', (line) => line.ends(new NotSent('failed'))],
    ['was taken back there', (line) => line.ends(new NotSent('cancelled'))],
  ])('one that %s is no yes: they still count', async (_name, happens) => {
    expect(await askedAfter(happens)).toBe(false);
  });

  const TYPED = { domain: { name: 'Shop', version: '1', chainId: 1 }, types: { Hello: [{ name: 'text', type: 'string' }] }, primaryType: 'Hello', message: { text: 'hello' } };
  it.each([
    ['a text', 'personal_sign', ['0x68656c6c6f', ME]],
    ['typed data', 'eth_signTypedData_v4', [ME, JSON.stringify(TYPED)]],
  ])('%s that is signed is a yes as well, and one that the key did not sign is none', async (_name, method, params) => {
    await open();
    for (const signs of [true, false]) {
      resetSiteAsks();
      siteRefused(SITE);
      siteRefused(SITE);
      if (!signs) mockWallet.withSigningKey.mockRejectedValueOnce(new Error('No key.'));
      const id = await ask(method, params);
      await yes();
      expect(answers(id)).toEqual([signs ? '0xsig' : -32603]);
      await ask(method, params);
      await no();
      expect(siteMayAsk(SITE)).toBe(signs);
    }
  });
});

// One that goes at once has just been looked at. One that waits in the line is looked at there, right before it is signed:
// how the app's own line does that is in secondLookInLine.d8.test.tsx.
describe('what the line is given to look at it once more, should it wait there', () => {
  /** What that look says, where trying it shows `now` then. */
  async function looksInLine(now: Trial) {
    const before = mockTrials.length;
    const may = mockLine.taken[0].look!();
    expect(mockTrials.slice(before).map((t) => t.tx)).toEqual([mockTrials[0].tx]);
    await sees(now);
    return may;
  }
  /** The owner says yes to each sheet in turn, and what is seen then is not worse in the end. */
  async function handedOver(...shown: Trial[]) {
    await open();
    await onSheet(shown[0]);
    for (const now of [...shown.slice(1), shown.at(-1)!]) {
      await yes();
      await sees(now);
    }
    expect(mockLine.taken).toHaveLength(1);
  }

  it.each([
    ['the same', leaves(100), true],
    ['less', leaves(50), true],
    ['more', leaves(200), false],
    ['that it would fail', FAILS, false],
    ['nothing: no node could try it', UNKNOWN, false],
  ])('its sheet said what leaves, and it shows %s', async (_name, now, may) => {
    await handedOver(leaves(100));
    expect(await looksInLine(now)).toBe(may);
  });

  it('held to what the sheet said, not to what was seen after the yes', async () => {
    await open();
    await onSheet(leaves(100));
    await yes();
    await sees(leaves(1));
    expect(await looksInLine(leaves(100))).toBe(true);
  });

  it('and to the last sheet, where it came up again', async () => {
    await handedOver(leaves(100), leaves(200));
    expect(await looksInLine(leaves(200))).toBe(true);
    expect(await looksInLine(leaves(300))).toBe(false);
  });

  it.each([
    ['could not be tried', UNKNOWN],
    ['would have failed', FAILS],
  ])('where the last sheet could only say that it %s: to what the one before it said, and that again is no worse', async (_name, said) => {
    await handedOver(leaves(100), said);
    expect(await looksInLine(said)).toBe(true);
    expect(await looksInLine(leaves(100))).toBe(true);
    expect(await looksInLine(leaves(200))).toBe(false);
  });

  // An exchange asked for right behind the allowance it needs fails until that is done: the owner said yes to that.
  it.each([
    ['could not be tried', UNKNOWN],
    ['would fail', FAILS],
  ])('nothing, where no sheet could say more than that it %s', async (_name, said) => {
    await handedOver(said);
    expect(mockLine.taken[0].look).toBeUndefined();
  });
});

describe('what the page does meanwhile', () => {
  it('asks for more: that waits, behind the one that is asked again too', async () => {
    await open();
    const id = await onSheet();
    const before = requestKey();
    await yes();
    const text = await ask('personal_sign', ['0x68656c6c6f', ME]);
    expect(sheet()).toBeNull();
    await sees(leaves(200));
    askedAgain(id, leaves(200), before);
    const chain = await ask('wallet_switchEthereumChain', [{ chainId: '0x89' }]);
    askedAgain(id, leaves(200), before);
    await yes();
    await sees(leaves(200));
    expect(mockLine.taken).toHaveLength(1);
    expect(sheet()).toMatchObject({ kind: 'sign', isTransaction: false });
    await no();
    expect(sheet()).toMatchObject({ kind: 'switch-chain' });
    await no();
    await act(async () => mockLine.taken[0].goes(HASH));
    expect([id, text, chain].map(answers)).toEqual([[HASH], [TOLD_NO], [TOLD_NO]]);
  });

  it('asks under the same id, or for more than may wait: turned away at the PIN and after it, as while it is on its sheet', async () => {
    const enter = atPin();
    await open();
    const id = await onSheet();
    await yes();
    await ask('personal_sign', ['0x68656c6c6f', ME], id);
    expect(answers(id)).toEqual([-32600]);
    await enter();
    await ask('personal_sign', ['0x68656c6c6f', ME], id);
    const more = [await asksForCall(OTHER_CALL), await asksForCall(OTHER_CALL), await asksForCall(OTHER_CALL)];
    expect(more.map(answers)).toEqual([[], [], [-32005]]);
    await sees(leaves(100));
    // It is on its way: it cannot come up again, and counts no more.
    expect(answers(await asksForCall(OTHER_CALL))).toEqual([]);
    await act(async () => mockLine.taken[0].goes(HASH));
    expect(answers(id)).toEqual([-32600, -32600, HASH]);
  });

  // What the owner said yes to goes on without its page, as it does from the PIN on (audit A4-J202). What they have
  // not, does not come up without it.
  const GONE: [string, () => Promise<unknown>][] = [
    ['goes to another site', () => goesTo('https://elsewhere.example/')],
    ['is loaded anew', loadedAnew],
    ['goes behind another tab', () => act(async () => browserTabs.openRoot('https://elsewhere.example/'))],
  ];
  it.each(GONE)('%s, and it is worse: told no, once, and nothing is signed', async (_name, happens) => {
    await open();
    const id = await onSheet();
    await yes();
    await happens();
    expect(answers(id)).toEqual([]);
    await sees(leaves(200));
    expect(answers(id)).toEqual([TOLD_NO]);
    expect(mockLine.taken).toEqual([]);
    expect(sheet()).toBeNull();
    expect(mockToast.mock.calls).toEqual([['できませんでした']]);
  });
  it.each(GONE)('%s, and it is as shown: signed, once', async (_name, happens) => {
    await open();
    const id = await onSheet();
    await yes();
    await happens();
    await sees(leaves(100));
    expect(mockLine.taken).toHaveLength(1);
    await act(async () => mockLine.taken[0].goes(HASH));
    expect(answers(id)).toEqual([HASH]);
  });

  it('is loaded anew at the PIN, and says so only when asked: it is asked then, and the request does not come up in it', async () => {
    const enter = atPin();
    await open();
    const id = await onSheet();
    await yes();
    await goesTo(`${SITE}/`);
    expect(mockWeb.injected.filter((c) => c.includes("window.__ethpay.sid + ':0'"))).not.toEqual([]);
    await loadedAnew();
    await enter();
    await sees(leaves(200));
    expect(answers(id)).toEqual([TOLD_NO]);
    expect(sheet()).toBeNull();
  });

  it('hears nothing of the yes, or of the look: it could change what its contract does right then', async () => {
    const enter = atPin();
    await open();
    await onSheet();
    const heard = mockWeb.injected.length;
    await yes();
    await enter();
    await sees(leaves(200));
    await yes();
    expect(mockWeb.injected).toHaveLength(heard);
  });
});

describe('what the owner does meanwhile', () => {
  const WORSE_OR_NOT: [string, Trial][] = [
    ['worse', leaves(200)],
    ['as shown', leaves(100)],
  ];
  const TAKEN_BACK: [string, () => Promise<unknown>][] = [
    ['lets the site go', () => act(async () => getSitesStore().update((l) => disconnectSite(l, SITE)))],
    ['connects it to another account', () => act(async () => getSitesStore().update((l) => connectSite(l, SITE, SAVINGS, Date.now())))],
    ['changes the network', () => network('polygon')],
    ['blocks the site', () => act(async () => blockSite(SITE))],
  ];
  describe.each(TAKEN_BACK)('%s', (_name, happens) => {
    it.each(WORSE_OR_NOT)('and it is %s: not signed, told no, once', async (_how, now) => {
      await open();
      const id = await onSheet();
      await yes();
      await happens();
      await sees(now);
      expect(mockLine.taken).toEqual([]);
      expect(answers(id)).toEqual([TOLD_NO]);
      expect(sheet()).toBeNull();
      expect(mockToast).toHaveBeenLastCalledWith('できませんでした');
    });
  });

  // The wallet sheet is there to be pressed while it is looked at. What it takes back of the site goes for this one too,
  // also while the site is still connected as before.
  const pick = () => act(async () => (mockWalletSheet.props.onSelect as (id: string) => void)('a2'));
  const IN_SHEET: [string, () => Promise<unknown>][] = [
    ['picks another account for the site', pick],
    [
      'picks one whose address is still being checked',
      async () => {
        addressCheck.reset();
        addressCheck.mark(['a1'], []);
        await pick();
        expect(connectedAddress(getSitesStore().get(), SITE)).toBe(ME);
      },
    ],
    [
      'lets the site go, with no room left to write it',
      async () => {
        const full = jest.spyOn(getSitesStore(), 'update').mockImplementation(() => {
          throw new Error('full');
        });
        await act(async () => (mockWalletSheet.props.onDisconnect as () => void)());
        full.mockRestore();
        expect(connectedAddress(getSitesStore().get(), SITE)).toBe(ME);
      },
    ],
  ];
  describe.each(IN_SHEET)('%s', (_name, happens) => {
    it.each(WORSE_OR_NOT)('and it is %s: not signed, told no, once, and the owner is told', async (_how, now) => {
      await open();
      const id = await onSheet();
      await yes();
      await happens();
      await sees(now);
      expect(mockLine.taken).toEqual([]);
      expect(answers(id)).toEqual([TOLD_NO]);
      expect(sheet()).toBeNull();
      expect(mockToast).toHaveBeenLastCalledWith('できませんでした');
      await act(async () => addressCheck.mark(['a1', 'a2'], []));
    });
  });

  it('picks another account for the site the page has gone on to: what the one before asked goes on', async () => {
    await open();
    const id = await onSheet();
    await yes();
    await goesTo('https://elsewhere.example/');
    await pick();
    await sees(leaves(100));
    expect(mockLine.taken).toHaveLength(1);
    expect(answers(id)).toEqual([]);
  });

  it('after a no by itself the next request comes up as ever', async () => {
    await open();
    await onSheet();
    await yes();
    await network('polygon');
    await sees(leaves(200));
    await network('ethereum');
    await asksForCall(OTHER_CALL);
    expect(sheet()).toMatchObject({ kind: 'sign', trial: null });
  });

  it('cannot be asked for the PIN: not signed, its page is answered, once, and the next request comes up', async () => {
    mockPolicy.value = 'always';
    mockAuthorize.mockRejectedValueOnce(new Error('No PIN sheet.'));
    await open();
    const id = await onSheet();
    await asksForCall(OTHER_CALL);
    await yes();
    expect(answers(id)).toEqual([-32603]);
    expect(mockTrials.map((t) => t.tx.data)).toEqual([CALL.data, OTHER_CALL.data]);
    expect(mockLine.taken).toEqual([]);
    expect(sheet()).toMatchObject({ kind: 'sign', trial: null });
    // Said as of the one before the one that is up by now.
    expect(mockToast.mock.calls).toEqual([['前の依頼は、できませんでした']]);
  });

  it('opens another screen over the browser: it waits below it, and is there on the way back', async () => {
    await open();
    const id = await onSheet();
    const before = requestKey();
    await yes();
    await focus(false);
    await sees(leaves(200));
    askedAgain(id, leaves(200), before);
    expect(mockSheet.props.hidden).toBe(true);
    await focus(true);
    expect(mockSheet.props.hidden).toBe(false);
    askedAgain(id, leaves(200), before);
    // What it showed after the yes is what it says now: not tried anew for that.
    expect(mockTrials).toHaveLength(2);
  });

  // Its page is gone with it: nobody is there to be answered.
  const CLOSED: [string, () => Promise<unknown>][] = [
    ['closes the browser', () => act(async () => void (await view.unmount()))],
    [
      'closes its tab, onto another',
      () =>
        act(async () => {
          const { current } = browserTabs.get();
          browserTabs.openRoot('https://elsewhere.example/');
          browserTabs.close(current!);
        }),
    ],
  ];
  describe.each(CLOSED)('%s', (_name, happens) => {
    it.each(WORSE_OR_NOT)('and it is %s: signed only as shown, and never asked again', async (how, now) => {
      await open();
      await onSheet();
      await yes();
      const before = mockSheet.props;
      await happens();
      await sees(now);
      expect(mockLine.taken).toHaveLength(how === 'as shown' ? 1 : 0);
      expect(mockToast.mock.calls).toEqual(how === 'as shown' ? [] : [['できませんでした']]);
      expect([before, mockSheet.props].map((x) => x.request)).toEqual([null, null]);
    });
  });

  it.each(WORSE_OR_NOT)('locks the wallet, and it is %s: listed as not sent, told no, once', async (_how, now) => {
    mockLine.real = true;
    await open();
    const id = await onSheet();
    await yes();
    await act(async () => tellLocked());
    await sees(now);
    expect(getActivityStore().get()).toMatchObject([{ state: 'lost', hashes: [] }]);
    expect(answers(id)).toEqual([TOLD_NO]);
    expect(sheet()).toBeNull();
  });

  it('locks the wallet, and nothing is signed: that is no yes, and the refusals counted before stay', async () => {
    mockLine.real = true;
    await open();
    siteRefused(SITE);
    siteRefused(SITE);
    await onSheet();
    await yes();
    await act(async () => tellLocked());
    await sees(leaves(100));
    // The third within a minute.
    expect(siteRefused(SITE)).toBe(1);
    expect(siteMayAsk(SITE)).toBe(false);
  });

  it('locked it at the PIN already: the same, and nobody is asked to try it', async () => {
    mockPolicy.value = 'always';
    mockLine.real = true;
    mockAuthorize.mockImplementationOnce(async () => {
      tellLocked();
      return true;
    });
    await open();
    const id = await onSheet();
    await yes();
    expect(mockTrials).toHaveLength(1);
    expect(getActivityStore().get()).toMatchObject([{ state: 'lost', hashes: [] }]);
    expect(answers(id)).toEqual([TOLD_NO]);
  });

  it.each(WORSE_OR_NOT)('locks it and opens it again, and it is %s: neither signed nor asked again', async (_how, now) => {
    await open();
    const id = await onSheet();
    await yes();
    await act(async () => {
      tellLocked();
      tellOpened();
    });
    await sees(now);
    expect(mockLine.taken).toEqual([]);
    expect(answers(id)).toEqual([TOLD_NO]);
    expect(sheet()).toBeNull();
  });
});
