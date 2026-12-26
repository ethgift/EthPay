/**
 * A multicall with several red calls, or with an allowance beside a send (audit A4-C281, A4-C282, A4-J07): the heaviest
 * leads the sheet, everyone who is given an allowance or is sent something is on it, and an amount of 0 hides nothing.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, maxUint256, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction } from '@/core/decode/decode';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';
import { confirmation, confirmQuestion, type SheetSaid } from '@/wallet/requestFlow';

import { ARM_MS, RequestSheet } from '../RequestSheet';

const mockSources = { contacts: [], history: [], own: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockSources.contacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
const mockVault = '0xbeef01735c132ada46aa9aa4c54623caa92a64cb';
const mockUnlisted = '0x0000000000000000000000000000000000c0ffee';
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [{ id: 'ethereum:steakUSDC', address: mockVault, symbol: 'steakUSDC', decimals: 18 }] }));
// A token the wallet does not list answers as one (TKN, 18 decimals); anything else does not answer.
const mockAnswers: Record<string, unknown> = { symbol: 'TKN', decimals: 18 };
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({
    readContract: async ({ address, functionName }: { address: string; functionName: string }) => {
      if (address.toLowerCase() !== mockUnlisted || !(functionName in mockAnswers)) throw new Error('not read');
      return mockAnswers[functionName];
    },
  }),
  getHistoryStore: () => ({ get: () => [] }),
}));
jest.mock('@/wallet/tokenInfoCheck', () => ({ saysNft: async (_n: string, a: string) => a.toLowerCase() === '0xc36442b4a4522e871399cd717abdd847ab11fe88', publicAgree: () => async () => true }));

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const SHOP = getAddress('0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const PERMIT2 = getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3');
const VAULT = getAddress(mockVault);
const TKN = getAddress(mockUnlisted);
const NFT = getAddress('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
const E18 = 10n ** 18n;
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi([
  'function transfer(address,uint256)',
  'function transferFrom(address,address,uint256)',
  'function safeTransferFrom(address,address,uint256)',
  'function approve(address,uint256)',
  'function setApprovalForAll(address,bool)',
  'function multicall(bytes[] data)',
]);
type Fn = 'transfer' | 'transferFrom' | 'safeTransferFrom' | 'approve' | 'setApprovalForAll';
const f = (functionName: Fn, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
const multi = (...calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });

/** What the sheet hands over of the token that it has read. */
const READ: SheetSaid = { read: [{ address: TKN, name: { symbol: 'TKN', decimals: 18, stranger: true } }] };

const clock = testClock();
const onApprove = jest.fn();
async function show(to: Hex, data: Hex) {
  await renderWithTheme(
    <RequestSheet request={{ kind: 'sign', host: 'app.example', self: ME, decoded: decodeTransaction({ to, data }), isTransaction: true, fee, feeSymbol: 'ETH' }} requestKey={1} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} />,
  );
  await act(async () => {});
}
const header = () => {
  const text = (x: unknown): string => (typeof x === 'string' ? x : Array.isArray(x) ? x.map(text).join('') : x && typeof x === 'object' && 'props' in x ? text((x as { props: { children?: unknown } }).props.children) : '');
  return text(screen.getByRole('header').props.children);
};
/** In a row of its own, as who gets an allowance (whole; and not by the ends either); and by fours in two lines. */
const on = (a: string) => screen.queryAllByText(a).length + screen.queryAllByText(`${a.slice(0, 6)} ・・ ${a.slice(-4)}`).length;
const whole = (a: string) => screen.queryAllByLabelText(a).length;
const ask = (to: Hex, data: Hex, said?: SheetSaid) => confirmQuestion({ decoded: decodeTransaction({ to, data }), isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME, said });
beforeEach(() => onApprove.mockClear());

describe('A4-C281: the heaviest red call leads', () => {
  it('one NFT to a shop, then the whole collection to someone else', async () => {
    await show(NFT, multi(f('safeTransferFrom', ME, SHOP, 5n), f('setApprovalForAll', THIEF, true)));
    expect(header()).toBe('あなたの\nNFT 全部\nを動かす許可を相手に与えますか？');
    expect(on(THIEF)).toBe(1);
    expect(whole(SHOP)).toBe(1);
    expect(screen.getByText('今いくつ持っているかは分かりません。この相手が、このコレクションの NFT を、いつでも全部動かせるようになります。これから入る分も同じです。ほかに 1 件の操作もいっしょに実行します。NFT（5 番） も出ていきます。')).toBeTruthy();
  });

  it('a move of 0, or of a little, does not lead before all of it', async () => {
    await show(VAULT, multi(f('transferFrom', ME, SHOP, 0n), f('transfer', THIEF, 100_000n * E18)));
    expect(header()).toBe('100,000 steakUSDC を送りますか？');
    expect(whole(THIEF)).toBe(1);
    // Still red, and still confirmed.
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
  });

  it('of two moves of a token, the larger; the other is said', async () => {
    await show(VAULT, multi(f('transferFrom', ME, SHOP, 10n * E18), multi(f('transferFrom', ME, THIEF, 100_000n * E18))));
    expect(header()).toBe('100,000 steakUSDC を送りますか？');
    expect(screen.getByText(/10 steakUSDC も出ていきます。$/)).toBeTruthy();
  });

  it('two NFTs: both numbers on the sheet, and in the list of calls', async () => {
    await show(NFT, multi(f('safeTransferFrom', ME, SHOP, 5n), f('safeTransferFrom', ME, THIEF, 777n)));
    expect(header()).toBe('NFT（5 番） を送りますか？');
    expect(screen.getByText(/NFT（777 番） も出ていきます。$/)).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText(`safeTransferFrom ${ME} → ${THIEF} NFT（777 番）`)).toBeTruthy();
  });

  it('an unlimited allowance to the real Permit2 and to someone else: both on the sheet, and in the question how many, and the stranger', async () => {
    const data = multi(f('approve', PERMIT2, maxUint256), f('approve', THIEF, maxUint256));
    await show(VAULT, data);
    expect(header()).toBe('あなたの\nsteakUSDC 全部\nの送金許可を相手に与えますか？');
    expect(on(PERMIT2)).toBe(1);
    expect(on(THIEF)).toBe(1);
    expect(ask(VAULT, data)).toBe('steakUSDC を全部、0xBAd0…0Bad など 2 人 が使える許可を出します。');
  });

  it('one red call: the sheet of today', async () => {
    await show(VAULT, f('approve', THIEF, maxUint256));
    expect(header()).toBe('あなたの\nsteakUSDC 全部\nの送金許可を相手に与えますか？');
    expect(on(THIEF)).toBe(1);
  });
});

describe('A4-C282: an allowance of 0 hides nothing', () => {
  it('of a listed token it is none; of two, the larger is asked about', () => {
    expect(ask(VAULT, multi(f('approve', SHOP, 0n), f('transfer', THIEF, E18)))).toBe('1 steakUSDC を送金します。');
    expect(ask(VAULT, multi(f('approve', SHOP, 1n), f('approve', THIEF, 9n * E18)))).toBe('9 steakUSDC まで、0xBAd0…0Bad など 2 人 が使える許可を出します。');
  });

  it('of a contract that may be an NFT it stays; read as a token, it is none', () => {
    const data = multi(f('approve', SHOP, 0n), f('transfer', THIEF, E18));
    expect(ask(TKN, data)).toBe('未登録のトークン を送ります。未登録のトークン を、0x9965…A4dc が動かせる許可を出します。');
    expect(ask(TKN, data, { read: [{ address: TKN, unread: 'nft' }] })).toMatch(/^NFT（1000000000000000000 番） を送ります。NFT（0 番） を、0x9965…A4dc が動かせる許可を出します。$/);
    expect(ask(TKN, data, READ)).toBe('1 TKN（未登録のトークン） を送金します。');
  });

  it('the sheet says it read the token as one, and the question after the swipe goes by it', async () => {
    await show(TKN, multi(f('approve', SHOP, 0n), f('transfer', THIEF, E18)));
    expect(header()).toBe('1 TKN を送りますか？');
    expect(on(SHOP)).toBe(0);
    clock.later();
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ said: READ }));
    const d = decodeTransaction({ to: TKN, data: multi(f('approve', SHOP, 0n), f('transfer', THIEF, E18)) });
    // (An extension's step has no account of its own to name: it is asked by its recipe.)
    expect(confirmation({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'plain', said: READ }).question).toBe('plain');
  });
});

describe('A4-J07: an allowance beside a send', () => {
  it('who gets it is on the sheet, though the send leads', async () => {
    await show(VAULT, multi(f('transfer', SHOP, E18), f('approve', THIEF, 900_000n * E18)));
    expect(header()).toBe('1 steakUSDC を送りますか？');
    expect(screen.getByText('使えるようになる相手')).toBeTruthy();
    expect(on(THIEF)).toBe(1);
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    // Whole in the list of calls, and not twice.
    expect(on(THIEF)).toBe(0);
    expect(screen.getByText(new RegExp(`^approve ${THIEF}`))).toBeTruthy();
  });

  it('a send without one has no such row', async () => {
    await show(VAULT, multi(f('transfer', SHOP, E18)));
    expect(screen.queryByText('使えるようになる相手')).toBeNull();
  });
});
