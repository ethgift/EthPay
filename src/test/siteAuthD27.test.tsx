/**
 * A send by a signature alone (EIP-3009) is confirmed as any other send is (the owner's decision D27 of 2026-12-25: 「署名だけで
 * 送る送金だけ、特別扱いは違和感ありますね。普通の送金と同じ扱いで良いと思います。」), and whatever is chosen in Settings › サイトの
 * 承認 only what its four lines name asks for Face ID or the PIN (the last of them, 「似ているアドレスへの送金」: D28 of 2026-12-26). Through the real browser screen, as a page's request goes:
 * onMessage → router → the decoder → RequestSheet → the swipe → confirmation → the signature handed out, and written down
 * for the 24-hour amounts. The third line, a fee that rose: src/wallet/__tests__/feeReaskSheetD116.test.tsx.
 */
import { act, cleanup, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeFunctionData, getAddress, hashTypedData, maxUint256, parseAbi, recoverTypedDataAddress, stringToHex, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import type { SendRecord } from '@/core/history/history';
import type { SiteAuth } from '@/core/provider/authPolicy';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';

// The public test key 0x11…11, no wallet anyone uses, and made-up addresses: no real funds.
const KEY = `0x${'11'.repeat(32)}` as Hex;
const ME = privateKeyToAccount(KEY).address;
const SHOP = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
/** A contract that answers nothing. */
const MUTE = getAddress('0x7a9000000000000000000000000000000000007a');
const YEN = 10n ** 18n;
/** The first and the last four letters of the account that signs, and another middle. */
const ALIKE = getAddress(`0x19e7${'d'.repeat(32)}ff2a`);

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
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
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A', icon: 'person', color: 'blue' }], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: async (_id: string, sign: (key: string) => unknown) => sign(`0x${'11'.repeat(32)}`), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/phoneNotice', () => ({
  askExactTimes: async () => false,
  exactTimes: async () => 'yes',
  allowedByPhone: async () => true,
  phoneCanNotify: () => true,
  cancelSiteTimer: async () => {},
  dismissSiteTimers: async () => {},
  siteTimerTitle: (site: string) => `${site} から`,
}));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
let mockHistory: SendRecord[] = [];
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({ request: async () => '0x' }),
    getHistoryStore: () => ({ get: () => mockHistory, update: (fn: (l: SendRecord[]) => SendRecord[]) => (mockHistory = fn(mockHistory)) }),
    useNetwork: () => [NETWORKS.ethereum, () => {}],
  };
});
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
jest.mock('@/wallet/opinions', () => ({ opinions: () => [0, 1, 2].map(() => ({ getCode: async () => undefined, readContract: () => Promise.reject(new Error('revert')) })), publicOpinions: () => [] }));
const mockQuotes: ((fee: unknown) => void)[] = [];
jest.mock('@/wallet/feeQuote', () => ({ ...jest.requireActual('@/wallet/feeQuote'), guardedQuote: () => new Promise((resolve) => mockQuotes.push(resolve)) }));
jest.mock('@/wallet/txActivity', () => ({ ...jest.requireActual('@/wallet/txActivity'), submitTx: () => ({ id: 'd27', waits: false, sent: new Promise(() => {}) }) }));
let mockPolicy: SiteAuth = 'large';
let mockLimits: Record<string, string> = {};
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => mockPolicy }),
  getLimitsStore: () => ({ get: () => mockLimits }),
}));

// eslint-disable-next-line import/first
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { ARM_MS } from '@/components/browser/RequestSheet';
// eslint-disable-next-line import/first
import { clockNow } from '@/core/guard/clock';
// eslint-disable-next-line import/first
import { usedInWindow } from '@/core/limits/limits';
// eslint-disable-next-line import/first
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { a11yGuard } from '@/wallet/a11yGuard';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';
// eslint-disable-next-line import/first
import { markUnlocked } from '@/wallet/unlockClock';

// One test here swipes through many requests: more than jest's 5 seconds on a Mac busy with other work.
jest.setTimeout(20_000);

const PAGE = 'https://shop.example/';
testClock();

type Typed = { types: Record<string, { name: string; type: string }[]>; domain: Record<string, unknown>; primaryType: string; message: Record<string, unknown> };
/** What a page asks for: a signature of typed data, one of a text, or a transaction. */
type Asked = Typed | string | { to: Hex; data: Hex; value?: Hex };
const fields = (list: string) => list.split(', ').map((x) => ({ type: x.split(' ')[0], name: x.split(' ')[1] }));

let nonce = 1;
/** EIP-3009: a send by a signature alone. */
const signedSend = (yen: bigint, token: Hex = JPYC, to: Hex = SHOP): Typed => ({
  types: { TransferWithAuthorization: fields('address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce') },
  domain: { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: token },
  primaryType: 'TransferWithAuthorization',
  message: { from: ME, to, value: String(yen * YEN), validAfter: '0', validBefore: '99999999999', nonce: `0x${(nonce++).toString(16).padStart(64, '0')}` },
});
/** EIP-2612: an allowance by a signature. */
const permit = (amount: bigint, spender: Hex = SHOP): Typed => ({
  types: { Permit: fields('address owner, address spender, uint256 value, uint256 nonce, uint256 deadline') },
  domain: { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: JPYC },
  primaryType: 'Permit',
  message: { owner: ME, spender, value: String(amount), nonce: '0', deadline: '99999999999' },
});
const abi = parseAbi([
  'function transfer(address,uint256)',
  'function approve(address,uint256)',
  'function increaseAllowance(address,uint256)',
  'function setApprovalForAll(address,bool)',
  'function claim()',
  'function renounceOwnership()',
  'function acceptPayout()',
  'function multicall(bytes[])',
]);
const call = (functionName: string, args: readonly unknown[] = [], to: Hex = JPYC) => ({ to, data: encodeFunctionData({ abi, functionName, args } as never) as Hex });
/** Several calls to one contract at once. */
const several = (...calls: { to: Hex; data: Hex }[]) => call('multicall', [calls.map((c) => c.data)], calls[0].to);
/** A signature by which somebody else may carry out a call in the owner's name (ERC-2771). */
const carried = ({ to, data }: { to: Hex; data: Hex }): Typed => ({
  types: { ForwardRequest: fields('address from, address to, uint256 value, uint256 gas, uint256 nonce, bytes data') },
  domain: { name: 'Forwarder', version: '1', chainId: 1, verifyingContract: SHOP },
  primaryType: 'ForwardRequest',
  message: { from: ME, to, value: '0', gas: '100000', nonce: '0', data },
});
const HALF = 2n ** 127n;
const unknownTyped: Typed = { types: { Mail: fields('string contents') }, domain: { name: 'X', chainId: 1 }, primaryType: 'Mail', message: { contents: 'x' } };
const signIn = (site: string) => `${site} wants you to sign in with your Ethereum account:\n${ME}\n\nURI: https://${site}/\nVersion: 1\nChain ID: 1\nNonce: 12345678\nIssued At: 2026-12-25T00:00:00Z`;

const settle = () => act(async () => new Promise<void>((resolve) => setImmediate(resolve)));
let nextId = 1;
/** A request from the page, swiped through on its sheet (`lower`: with that much typed in first): whether Face ID or the PIN was asked for, and the page's answer. */
async function swiped(asked: Asked, policy: SiteAuth, lower?: string): Promise<{ pin: boolean; answer: string }> {
  mockPolicy = policy;
  mockWeb.injected.length = 0;
  mockQuotes.length = 0;
  mockAuthorize.mockClear();
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  const id = `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
  const [method, params] =
    typeof asked === 'string' ? ['personal_sign', [stringToHex(asked), ME]]
    : 'primaryType' in asked ? ['eth_signTypedData_v4', [ME, JSON.stringify(asked)]]
    : ['eth_sendTransaction', [{ from: ME, ...asked }]];
  await act(async () => (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method, params }), url: PAGE } }));
  await settle();
  await act(async () => mockQuotes.forEach((answer) => answer({ gas: 60_000n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 6n * 10n ** 14n, likelyFee: 3n * 10n ** 14n, market: undefined })));
  if (lower !== undefined) {
    await act(async () => void fireEvent.press(screen.getByText('くわしく見る・上限を決める')));
    const field = screen.queryAllByLabelText('許可する量（JPYC）', { includeHiddenElements: true }).find((n) => n.props.onChangeText)!;
    await act(async () => void fireEvent.changeText(field, lower));
  }
  await swipeToConfirm(screen.getByText(/^スワイプで/).props.children as string, { armMs: ARM_MS });
  await settle();
  const answer = mockWeb.injected.filter((c) => c.includes(id)).join('\n');
  await cleanup();
  return { pin: mockAuthorize.mock.calls.length > 0, answer };
}
const POLICIES: SiteAuth[] = ['always', 'money', 'large', 'never'];
/** The choices under which a request asks. */
async function asking(asked: () => Asked): Promise<SiteAuth[]> {
  const out: SiteAuth[] = [];
  for (const p of POLICIES) {
    // Each by itself: what one of them let others take is not there for the next.
    const before = mockHistory;
    if ((await swiped(asked(), p)).pin) out.push(p);
    mockHistory = before;
  }
  return out;
}

beforeEach(() => {
  markUnlocked(clockNow());
  mockHistory = [];
  mockLimits = {};
  getSitesStore().update(() => []);
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
  getSitesStore().update((l) => connectSite(l, 'https://shop.example', ME, Date.now()));
});

describe('D27: a send by a signature alone is confirmed as any other send is', () => {
  it.each([
    ['as shipped, with no amount set', {}, 1n, ['always', 'money', 'large']],
    ['within 送金認証の設定', { 'ethereum:JPYC': String(1000n * YEN) }, 1000n, ['always', 'money']],
    ['past it', { 'ethereum:JPYC': String(1000n * YEN) }, 1001n, ['always', 'money', 'large']],
  ])('%s', async (_name, limits, yen, choices) => {
    mockLimits = limits as Record<string, string>;
    expect(await asking(() => call('transfer', [SHOP, yen * YEN]))).toEqual(choices);
    expect(await asking(() => signedSend(yen))).toEqual(choices);
  });

  it('it is counted from the signature on, and so is a Permit: small ones do not add up unasked', async () => {
    mockLimits = { 'ethereum:JPYC': String(1000n * YEN) };
    const first = signedSend(600n);
    const { pin, answer } = await swiped(first, 'large');
    expect(pin).toBe(false);
    // The page has the owner's signature of what it asked for.
    const signature = /0x[0-9a-f]{130}/.exec(answer)![0] as Hex;
    expect(await recoverTypedDataAddress({ ...(first as never as Parameters<typeof hashTypedData>[0]), signature } as never)).toBe(ME);
    expect(mockHistory).toMatchObject([{ kind: 'signed', tokenId: 'ethereum:JPYC', to: SHOP, amount: String(600n * YEN), hash: hashTypedData(first as never) }]);
    expect((await swiped(permit(300n * YEN), 'large')).pin).toBe(false);
    expect(usedInWindow(mockHistory, [], 'ethereum:JPYC', clockNow())).toBe(900n * YEN);
    // 900 of the 1,000 have gone: 100 more pass, and then nothing does, by whichever way it is asked.
    expect(await asking(() => signedSend(101n))).toEqual(['always', 'money', 'large']);
    expect((await swiped(permit(100n * YEN), 'large')).pin).toBe(false);
    for (const asked of [signedSend(1n), permit(YEN), call('transfer', [SHOP, YEN]), call('approve', [SHOP, YEN])]) expect((await swiped(asked, 'large')).pin).toBe(true);
  });

  it('to somebody who only looks like an address the owner knows: under every choice, within the amount too, by either way (D28)', async () => {
    mockLimits = { 'ethereum:JPYC': String(1000n * YEN) };
    expect(await asking(() => call('transfer', [ALIKE, YEN]))).toEqual(POLICIES);
    expect(await asking(() => signedSend(1n, JPYC, ALIKE))).toEqual(POLICIES);
  });
});

describe('D27, D28: with 「たしかめない」 only the four lines of Settings are asked about', () => {
  it.each<[string, Asked, boolean, string?]>([
    ['an allowance of everything', call('approve', [SHOP, maxUint256]), true],
    ['the same, lowered on the sheet to an amount', call('approve', [SHOP, maxUint256]), false, '5'],
    ['a Permit for everything', permit(maxUint256), true],
    ['a Permit for an amount', permit(5n * YEN), false],
    ['a whole NFT collection', call('setApprovalForAll', [SHOP, true], MUTE), true],
    ['an allowance of the largest number of a uint96, which UNI and COMP never use up', call('approve', [SHOP, 2n ** 96n - 1n]), true],
    ['taking an allowance back', call('approve', [SHOP, 0n]), false],
    ['taking it back by a signature', permit(0n), false],
    ['a Permit in other fields than the token has', { ...permit(5n * YEN), types: { Permit: fields('address owner, address spender, uint256 nonce, uint256 value, uint256 deadline') } }, true],
    ['a Permit of what somebody else has', { ...permit(5n * YEN), message: { ...permit(5n * YEN).message, owner: SHOP } }, true],
    ['a signature that is not read', unknownTyped, true],
    ['a send by a signature, of a token that cannot be read', signedSend(5n, MUTE), true],
    ['a send of a token that cannot be read', call('transfer', [SHOP, 5n], MUTE), true],
    ['a send', call('transfer', [SHOP, 5n * YEN]), false],
    ['a send by a signature', signedSend(5n), false],
    ['a text', 'hello', false],
    ['a sign-in for this site', signIn('shop.example'), false],
    ['a sign-in for another site, which the sheet warns of in red', signIn('bank.example'), false],
    ['a call that is not read in full', call('claim', [], MUTE), false],
    // (audit A4-J272 to J275)
    ['the same where somebody else carries it out', carried(call('claim', [], MUTE)), true],
    ['a contract given up by the owner', call('renounceOwnership', [], MUTE), false],
    ['the same where somebody else carries it out: the sheet says that it cannot be read', carried(call('renounceOwnership', [], MUTE)), true],
    ['whom a shop’s money goes to from now on, which stands in its contract alone', call('acceptPayout', [], MUTE), true],
    ['two allowances that are all of it only together', several(call('approve', [SHOP, HALF]), call('increaseAllowance', [SHOP, HALF])), true],
    ['a unit less', several(call('approve', [SHOP, HALF]), call('increaseAllowance', [SHOP, HALF - 2n])), false],
    ['taken back by a signature, at a contract that gives no name', { ...permit(0n), domain: { ...permit(0n).domain, verifyingContract: MUTE } }, true],
    // 「似ているアドレスへの送金」: wherever the sheet warns that somebody only looks like an address the owner knows.
    ['a send to such a one', call('transfer', [ALIKE, YEN]), true],
    ['of coin', { to: ALIKE, data: '0x', value: '0xde0b6b3a7640000' }, true],
    ['of coin, with a call that is not read', { ...call('claim', [], ALIKE), value: '0xde0b6b3a7640000' }, true],
    ['by a signature', signedSend(5n, JPYC, ALIKE), true],
    ['among others', several(call('transfer', [SHOP, YEN]), call('transfer', [ALIKE, YEN])), true],
    ['that somebody else carries out', carried(call('transfer', [ALIKE, YEN])), true],
    ['an allowance up to an amount', call('approve', [ALIKE, 5n * YEN]), true],
    ['a Permit for an amount', permit(5n * YEN, ALIKE), true],
    ['an allowance of everything, lowered on the sheet to an amount', call('approve', [ALIKE, maxUint256]), true, '5'],
    ['lowered to 0, which takes back what they had: nobody gets anything', call('approve', [ALIKE, maxUint256]), false, '0'],
    ['taking an allowance back', call('approve', [ALIKE, 0n]), false],
    ['the same by a signature', permit(0n, ALIKE), false],
    ['a call that is not read, without coin: the contract gets nothing', call('claim', [], ALIKE), false],
  ])('%s', async (_name, asked, pin, ...lower) => {
    expect((await swiped(asked, 'never', lower[0])).pin).toBe(pin);
  });
});

describe('D27: by the setting as shipped, with no amount set', () => {
  it.each<[string, Asked, boolean]>([
    ['an allowance', call('approve', [SHOP, 1n]), true],
    ['taking it back: nobody may take anything by that', call('approve', [SHOP, 0n]), false],
    ['taking it back by a signature', permit(0n), false],
    ['taking back a whole collection', call('setApprovalForAll', [SHOP, false], MUTE), false],
    ['taking back several at once', several(call('approve', [SHOP, 0n]), call('approve', [MUTE, 0n])), false],
    ['the same with a new one among them', several(call('approve', [SHOP, 0n]), call('approve', [MUTE, 1n])), true],
    ['0 at a contract that the wallet does not list: it may be the NFT number 0', call('approve', [SHOP, 0n], MUTE), true],
    ['words', 'hello', false],
    ['a sign-in for another site: no money moves by it', signIn('bank.example'), false],
    ['a call that is not read in full', call('claim', [], MUTE), true],
  ])('%s', async (_name, asked, pin) => {
    expect((await swiped(asked, 'large')).pin).toBe(pin);
  });
});

describe('while an app that EthPay does not know can read the screen (Android; D44, D94)', () => {
  it.each<[string, Asked, boolean]>([
    ['a send, which is blue: the PIN will do', call('transfer', [SHOP, YEN]), false],
    ['a red one that nothing else would ask about: not let down to the PIN', signIn('bank.example'), true],
    ['one that is always confirmed', unknownTyped, true],
  ])('every request asks, whatever the choice; %s', async (_name, asked, high) => {
    const strict = jest.spyOn(a11yGuard, 'strict').mockReturnValue(true);
    try {
      expect((await swiped(asked, 'never')).pin).toBe(true);
      expect(mockAuthorize.mock.calls.map((x) => x[2])).toEqual([{ high }]);
    } finally {
      strict.mockRestore();
    }
  });
});
