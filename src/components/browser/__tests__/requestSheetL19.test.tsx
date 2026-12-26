/**
 * A2-L19 on the real sheet (PoCs docs/security/poc/2026-12-11/tests/F02-03-code/nftApproveInBatch.poc.test.tsx and
 * F02-03-impact/nftApproveBatch.poc.test.tsx, turned around): an NFT's approve wrapped in its collection's own
 * multicall is shown as the same approve alone is (L8): red, the NFT named, ことわる first, and a send's 送り先 row as
 * alone. It is asked about after the swipe as a send of that NFT is, NFT #0 included. Whatever the setting only where the
 * contract says nothing of itself, so that the sheet cannot tell what is given (the owner's decision D27 of 2026-12-25;
 * until then for being red). A batch whose allowance is on a token read as one looks as it did, and a batch with no
 * allowance or token send reads nothing.
 */
import { act, screen, waitFor } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { Contact } from '@/core/contacts/contacts';
import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { clockNow } from '@/core/guard/clock';
import type { SiteAuth } from '@/core/provider/authPolicy';
import { renderWithTheme } from '@/test/render';
import { layOutSwipe, swipeToConfirm } from '@/test/swipe';
import { confirmation, type SheetSaw } from '@/wallet/requestFlow';
import { markUnlocked } from '@/wallet/unlockClock';

import { ARM_MS, RequestSheet, type SheetRequest } from '../RequestSheet';

// What the owner knows (audit M16): no address, so a recipient is someone the owner has not sent to, unless a case
// puts a contact in. The same objects on every render, as a store gives them.
const mockSources = { contacts: [] as Contact[], history: [], own: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
let mockSiteAuth: SiteAuth = 'large';
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockSources.contacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({ 'ethereum:JPYC': (10_000n * 10n ** 18n).toString() }) }),
  getSiteAuthStore: () => ({ get: () => mockSiteAuth }),
}));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
// Nothing here reaches the network: the public RPCs' opinion on a token the app does not know (audit A2-L33) is
// stood in for by none, so only the chain above is read (cross-lane review).
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));
const mockReads: string[] = [];
const mockHistory: never[] = [];
const mockPositions = '0xc36442b4a4522e871399cd717abdd847ab11fe88';
const mockBroken = '0x0000000000000000000000000000000000c0ffee';
// The chain, by contract. Uniswap V3's positions contract is an ERC-721 collection with a multicall of its own: it
// says so (supportsInterface 0x80ac58cd), answers symbol() and reverts decimals(). mockBroken answers nothing. Any
// other contract never answers: a read of it would hold the swipe.
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({
    readContract: ({ address, functionName }: { address: string; functionName: string }) => {
      mockReads.push(`${address.toLowerCase()} ${functionName}`);
      if (address.toLowerCase() === mockBroken) return Promise.reject(new Error('execution reverted'));
      if (address.toLowerCase() !== mockPositions) return new Promise(() => {});
      if (functionName === 'supportsInterface') return Promise.resolve(true);
      if (functionName === 'symbol') return Promise.resolve('UNI-V3-POS');
      return Promise.reject(new Error('execution reverted'));
    },
  }),
  getHistoryStore: () => ({ get: () => mockHistory, update: () => {} }),
}));

// Public development addresses (Hardhat/Foundry), public contracts and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const FRIEND: Contact = {
  id: 'c1',
  address: getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'),
  name: 'ともだち',
  icon: 'user',
  color: 'blue',
  trusted: false,
  createdAt: 0,
};
const POSITIONS = getAddress(mockPositions);
const BROKEN = getAddress(mockBroken);
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const ROUTER = getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const ID = 123_456n;
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi([
  'function approve(address spender, uint256 id)',
  'function transfer(address to, uint256 id)',
  'function approveAndCall(address spender, uint256 amount, bytes data)',
  'function multicall(bytes[] data)',
  'function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params)',
]);
const router = parseAbi([
  'function multicall(uint256 deadline, bytes[] data)',
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)',
  'function unwrapWETH9(uint256 amountMinimum, address recipient)',
]);
const enc = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;
const multi = (...calls: Hex[]) => enc('multicall', [calls]);

/** Shows a site's transaction on the real sheet, as the browser does. */
async function show(decoded: Decoded) {
  const onApprove = jest.fn();
  const r: SheetRequest = { kind: 'sign', host: 'app.uniswap.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH', self: ME };
  await renderWithTheme(<RequestSheet request={r} requestKey={1} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} connected />);
  await act(async () => {});
  return onApprove;
}

/** Swipes once the swipe takes a finger (its label says whether the sheet is red), and returns what the sheet found, as it handed it on. */
async function swipe(onApprove: jest.Mock, label: string): Promise<SheetSaw> {
  await layOutSwipe(label, ARM_MS);
  await waitFor(() => expect(screen.getByLabelText(label).props['aria-disabled']).toBe(false));
  await swipeToConfirm(label, { armMs: ARM_MS });
  expect(onApprove).toHaveBeenCalledTimes(1);
  return onApprove.mock.calls[0][0].saw as SheetSaw;
}

/** Whether web.tsx asks after the swipe, with what the sheet found: by 送金認証の設定, and with 「たしかめない」. */
const asks = (decoded: Decoded, saw: SheetSaw): [large: boolean, never: boolean] => {
  const under = (policy: SiteAuth) => {
    mockSiteAuth = policy;
    return confirmation({ decoded, saw, isTransaction: true, networkId: 'ethereum', plain: 'サイトの依頼を確認します。' }).ask;
  };
  return [under('large'), under('never')];
};
const TOLD: SheetSaw = { told: true, alike: false, red: false };
const TOLD_RED: SheetSaw = { ...TOLD, red: true };

const firstButton = () => screen.getAllByText(/ことわる|スワイプで/)[0].props.children;

beforeEach(() => {
  markUnlocked(clockNow());
  mockReads.length = 0;
  mockSiteAuth = 'large';
  mockSources.contacts = [];
});

describe("A2-L19: an allowance or a send wrapped in its own contract's multicall", () => {
  it("an NFT's approve in the collection's multicall is red as it is alone: the NFT named, ことわる first, and asked about as a send of it is", async () => {
    const d = decodeTransaction({ to: POSITIONS, data: multi(enc('approve', [ATTACKER, ID])) });
    const onApprove = await show(d);
    await screen.findByText('NFT（123456 番）');
    expect(screen.getByText(/を動かす許可を出しますか？/)).toBeTruthy();
    expect(screen.getByText(/この NFT を、このサイトがあなたの許可なく動かせるようになります。/)).toBeTruthy();
    expect(screen.queryByText(/件の操作/)).toBeNull();
    expect(firstButton()).toBe('ことわる');
    expect(mockReads).toContain(`${mockPositions} supportsInterface`);
    const saw = await swipe(onApprove, 'スワイプで許可する');
    expect(saw).toEqual(TOLD_RED);
    expect(asks(d, saw)).toEqual([true, false]);
  });

  it('the same for NFT #0, which is no allowance of nothing', async () => {
    const d = decodeTransaction({ to: POSITIONS, data: multi(enc('approve', [ATTACKER, 0n])) });
    const onApprove = await show(d);
    await screen.findByText('NFT（0 番）');
    expect(firstButton()).toBe('ことわる');
    const saw = await swipe(onApprove, 'スワイプで許可する');
    expect(saw).toEqual(TOLD_RED);
    expect(asks(d, saw)).toEqual([true, false]);
  });

  it('with another call before it, the sheet says that one goes too', async () => {
    const decrease = enc('decreaseLiquidity', [{ tokenId: ID, liquidity: 10n ** 20n, amount0Min: 0n, amount1Min: 0n, deadline: 9_999_999_999n }]);
    const d = decodeTransaction({ to: POSITIONS, data: multi(decrease, enc('approve', [ATTACKER, ID])) });
    const onApprove = await show(d);
    await screen.findByText('NFT（123456 番）');
    expect(screen.getByText(/ほかに 1 件の操作もいっしょに実行します。/)).toBeTruthy();
    expect(firstButton()).toBe('ことわる');
    expect(await swipe(onApprove, 'スワイプで許可する')).toEqual(TOLD_RED);
  });

  it('inside a multicall nested in the multicall too', async () => {
    const d = decodeTransaction({ to: POSITIONS, data: multi(multi(enc('approve', [ATTACKER, ID]))) });
    expect(d).toMatchObject({ kind: 'batch', calls: [{ kind: 'batch', calls: [{ kind: 'approve' }] }] });
    const onApprove = await show(d);
    await screen.findByText('NFT（123456 番）');
    expect(await swipe(onApprove, 'スワイプで許可する')).toEqual(TOLD_RED);
  });

  it('a send of the NFT by transfer in the multicall is red and named, as it is alone', async () => {
    const d = decodeTransaction({ to: POSITIONS, data: multi(enc('transfer', [ATTACKER, ID])) });
    const onApprove = await show(d);
    await screen.findByText('NFT（123456 番）');
    expect(screen.getByText(/を送りますか？/)).toBeTruthy();
    expect(screen.getByText(/NFT を送ります。送り先と番号をよく確かめてください。/)).toBeTruthy();
    expect(screen.getByLabelText(ATTACKER)).toBeTruthy();
    expect(await swipe(onApprove, 'スワイプで許可する')).toEqual(TOLD_RED);
  });

  it('a send of the NFT to a contact in the multicall names the contact in the 送り先 row, as it does alone', async () => {
    mockSources.contacts = [FRIEND];
    const d = decodeTransaction({ to: POSITIONS, data: multi(enc('transfer', [FRIEND.address, 7n])) });
    const onApprove = await show(d);
    await screen.findByText('NFT（7 番）');
    // Known, so not by fours, to be compared: the row says who it is (the call leads the row too, not only the title).
    expect(screen.getByText('送り先')).toBeTruthy();
    expect(screen.getByText('ともだち')).toBeTruthy();
    expect(screen.getByText(FRIEND.address)).toBeTruthy();
    expect(screen.queryByLabelText(FRIEND.address)).toBeNull();
    expect(await swipe(onApprove, 'スワイプで許可する')).toEqual(TOLD_RED);
  });

  it('an approveAndCall (audit A2-M8) in the multicall is read the same way', async () => {
    const d = decodeTransaction({ to: POSITIONS, data: multi(enc('approveAndCall', [ATTACKER, ID, '0x'])) });
    expect(d).toMatchObject({ kind: 'batch', calls: [{ kind: 'approve', form: 'and-call' }] });
    const onApprove = await show(d);
    await screen.findByText('NFT（123456 番）');
    expect(firstButton()).toBe('ことわる');
    expect(await swipe(onApprove, 'スワイプで許可する')).toEqual(TOLD_RED);
  });

  it('an allowance on an unlisted contract that answers nothing is red, as it is alone (L8)', async () => {
    const d = decodeTransaction({ to: BROKEN, data: multi(enc('approve', [ATTACKER, 1000n * 10n ** 18n])) });
    const onApprove = await show(d);
    await screen.findByText('読めないトークンか NFT');
    expect(screen.getByText(/このコントラクトからは、トークンの名前や桁が読めないので、いくらかは分かりません。/)).toBeTruthy();
    expect(firstButton()).toBe('ことわる');
    // What it is cannot be told: Face ID or the PIN is asked under every setting, たしかめない included.
    const saw = await swipe(onApprove, 'スワイプで許可する');
    expect(saw).toEqual({ told: false, alike: false, red: true });
    expect(asks(d, saw)).toEqual([true, true]);
  });
});

describe('A2-L19: batches whose token reads as one, or with no token in them, are as they were', () => {
  it('a bounded allowance of a listed token in its multicall: yellow, asked as it is alone, nothing read from the chain', async () => {
    const d = decodeTransaction({ to: JPYC, data: multi(enc('approve', [ATTACKER, 1000n * 10n ** 18n])) });
    const onApprove = await show(d);
    // (One call is not several taken together: review of the sheet, 2026-12-24.)
    expect(screen.getByText('1,000 JPYC まで')).toBeTruthy();
    expect(screen.getByText(/使う許可を出しますか？/)).toBeTruthy();
    expect(screen.queryByText(/NFT|まとめて/)).toBeNull();
    const saw = await swipe(onApprove, 'スワイプで実行する');
    expect(saw).toEqual(TOLD);
    expect(screen.getByText('1,000 JPYC まで')).toBeTruthy();
    expect(mockReads).toEqual([]);
    // Nothing more is asked after the swipe than before.
    expect(asks(d, saw)[1]).toBe(false);
  });

  it('a swap by multicall with no allowance or token send in it reads nothing, and the swipe waits for nothing more', async () => {
    const swap = encodeFunctionData({
      abi: router,
      functionName: 'exactInputSingle',
      args: [{ tokenIn: JPYC, tokenOut: WETH, fee: 3000, recipient: getAddress('0x0000000000000000000000000000000000000002'), amountIn: 10n ** 18n, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }],
    });
    const unwrap = encodeFunctionData({ abi: router, functionName: 'unwrapWETH9', args: [1n, ME] });
    const d = decodeTransaction({ to: ROUTER, data: encodeFunctionData({ abi: router, functionName: 'multicall', args: [9_999_999_999n, [swap, unwrap]] }) });
    expect(d).toMatchObject({ kind: 'batch', calls: [{ kind: 'contract-call' }, { kind: 'contract-call' }] });
    const onApprove = await show(d);
    expect(screen.getByText('2 件の操作')).toBeTruthy();
    // (The router never answers here: had the sheet read it, the swipe would not have come.)
    expect(await swipe(onApprove, 'スワイプで実行する')).toEqual(TOLD);
    expect(mockReads).toEqual([]);
  });
});
