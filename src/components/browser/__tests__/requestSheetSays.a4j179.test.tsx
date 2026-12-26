/**
 * What the sheet says of itself (the security review of 2026-12-23). A4-J179: a call that is red only because no RPC
 * answered was said to be 「中身を読み解けない、まとめた操作です」: not why, not true of a single call, and seen at every
 * request on a slow network; nor is it said of a call that is red whatever they answer (A4-J215). A4-J201: an allowance
 * the owner lowered was still said to let the site move everything; and the details said how much in digits that are not
 * those of the title (A4-J217). A4-J213: why there is no fee was not heard on the iPhone.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useState, type ReactElement } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, riskOf, type Decoded } from '@/core/decode/decode';
import { asNotRead, withCheckedPayee, withPayee, withPositionOwners } from '@/core/decode/payee';
import { warningKind } from '@/core/extensions/sigCheck';
import { clockNow } from '@/core/guard/clock';
import { renderWithTheme } from '@/test/render';
import { layOutSwipe, swipeToConfirm } from '@/test/swipe';
import { confirmQuestion, MAYBE_MORE } from '@/wallet/requestFlow';
import { markUnlocked } from '@/wallet/unlockClock';

import { ARM_MS, RequestSheet, type SheetRequest } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockNone: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'never' }),
}));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [{ id: 'ethereum:USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6 }] }));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => mockNone }),
}));

// Public contracts and made-up addresses, no real funds.
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const SPENDER = getAddress('0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35');
const PLACE = getAddress('0x46A15B0b27311cedF172AB29E4f4766fbE7F4364');
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const UNISWAP = getAddress('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi(['function approve(address,uint256)', 'function deposit(address,uint256)', 'function multicall(bytes[])']);
const one = encodeFunctionData({ abi, functionName: 'deposit', args: [USDC, 5n] });
const several = encodeFunctionData({ abi, functionName: 'multicall', args: [[one, one]] });
const call = (data: Hex, to = PLACE) => decodeTransaction({ to, value: 0n, data });

const SILENT = '接続先が答えないので、この操作の中身を確かめられません。少し待ってから、サイトでもう一度操作してください。';

async function show(decoded: Decoded, onApprove = jest.fn()) {
  await renderWithTheme(<RequestSheet request={{ kind: 'sign', host: 'app.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH' }} requestKey={1} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} />);
  await act(async () => {});
  return onApprove;
}

beforeEach(() => markUnlocked(clockNow()));

describe('A4-J179: red because nobody answered', () => {
  it.each([
    ['whom a call pays', withCheckedPayee(call(one), 'unknown')],
    ['whose a position is', withPositionOwners(call(one), { kind: 'unknown', silent: true })],
    ['the same at Uniswap', withPositionOwners(call(one, UNISWAP), { kind: 'unknown', silent: true })],
    ['of several calls', withPositionOwners(call(several), { kind: 'unknown', silent: true })],
  ] as [string, Decoded][])('%s: says so, and what to do', async (_, d) => {
    expect(riskOf(d)).toBe('danger');
    await show(d);
    expect(screen.getByText(new RegExp(`^${SILENT}`))).toBeTruthy();
    expect(screen.queryByText(/読み解けない/)).toBeNull();
    expect(warningKind(d)).toBe('call-unanswered');
  });

  it('one that cannot be read whatever anyone answers: as before, 「まとめた」 only for several calls', async () => {
    const sentence = (many: boolean) => `中身を読み解けない${many ? '、まとめた' : ''}操作です。よく知らないサイトなら、ことわってください。`;
    await show(asNotRead(call(one)));
    expect(screen.getByText(sentence(false))).toBeTruthy();
    await screen.unmount();
    await show(withPositionOwners(call(several), { kind: 'unknown' }));
    expect(screen.getByText(new RegExp(`^${sentence(true)}`))).toBeTruthy();
    await screen.unmount();
    // Several calls that cannot be told apart at all.
    await show(call(several.slice(0, 140) as Hex));
    expect(screen.getByText(sentence(true))).toBeTruthy();
    expect(warningKind(asNotRead(call(one)))).toBe('call-unreadable');
  });
});

describe('A4-J215: red for something else, and nobody answered about the rest', () => {
  const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
  const more = parseAbi(['function withdraw(address,uint256,address)', 'function deposit(uint256,address)', 'function multicall(bytes[])']);
  const vault = encodeFunctionData({ abi: more, functionName: 'deposit', args: [5n, SPENDER] });
  const read = (first: Hex, to = PLACE) => {
    const tx = { to, value: 0n, data: encodeFunctionData({ abi: more, functionName: 'multicall', args: [[first, vault]] }) };
    return withCheckedPayee(withPayee(decodeTransaction(tx), tx, ME), 'unknown');
  };

  it('a payee known to be somebody else: their whole address and that sentence, no word of trying again; and that others may receive too (audit A4-J226)', async () => {
    const d = read(encodeFunctionData({ abi: more, functionName: 'withdraw', args: [USDC, 5_000_000n, THIEF] }));
    expect(d).toMatchObject({ redFlag: 'payee', silent: true });
    await show(d);
    expect(screen.getByText('受け取り先')).toBeTruthy();
    expect(screen.getByLabelText(THIEF)).toBeTruthy();
    expect(screen.getByText(new RegExp(`^受け取り先があなたではない操作が入っています。.*${MAYBE_MORE}`))).toBeTruthy();
    expect(screen.queryByText(/もう一度操作/)).toBeNull();
    // How much is known of what they get is not all that goes out.
    expect(screen.getByText(/出ていく量：5 USDC/)).toBeTruthy();
    expect(screen.getByText(/受け取り先にどれだけ届くのかは読めません。/)).toBeTruthy();
    // The question after the swipe says it too.
    expect(confirmQuestion({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME })).toMatch(new RegExp(`が受け取ります。${MAYBE_MORE}ほかの操作もいっしょに実行します。$`));
    await screen.unmount();
    // All answered: neither.
    const { silent: _, ...answered } = d as Extract<Decoded, { kind: 'batch' }>;
    await show(answered);
    expect(screen.getByText(/^受け取り先があなたではない操作が入っています。/)).toBeTruthy();
    expect(screen.queryByText(new RegExp(MAYBE_MORE))).toBeNull();
    expect(screen.queryByText(/受け取り先にどれだけ届くのかは読めません。/)).toBeNull();
  });

  it('an allowance of everything in it: that is what it says', async () => {
    const d = read(encodeFunctionData({ abi, functionName: 'approve', args: [SPENDER, 2n ** 256n - 1n] }), USDC);
    expect(d).toMatchObject({ kind: 'batch', silent: true });
    await show(d);
    expect(screen.getByText('USDC 全部')).toBeTruthy();
    expect(screen.getByText(/^今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。/)).toBeTruthy();
    expect(screen.queryByText(/接続先が答えない/)).toBeNull();
    // How much the call that nobody answered about takes is not known, and that is said (D8 of 2026-12-24).
    expect(screen.getByText('ほかに何がいくら出ていくかは分かりません。')).toBeTruthy();
  });
});

describe('A4-J213: why there is no fee, on the sheet that is up', () => {
  const heard = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
  const alsoHeard = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  const os = Platform.OS;
  afterEach(() => void (Platform.OS = os));
  const WHY = 'この操作は失敗しそうです';
  let draw: (next: ReactElement) => void = () => {};
  function Host({ first }: { first: ReactElement }) {
    const [ui, set] = useState(first);
    draw = set;
    return ui;
  }
  const sheet = (more: Partial<Extract<SheetRequest, { kind: 'sign' }>>) => (
    <RequestSheet request={{ kind: 'sign', host: 'app.example', decoded: call(one), isTransaction: true, fee: null, feeSymbol: 'ETH', ...more }} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />
  );

  it.each([
    ['ios', 2],
    ['android', 0],
  ] as const)('%s: said by the app once each time it comes up (Android has the live region)', async (on, times) => {
    Platform.OS = on;
    heard.mockClear();
    alsoHeard.mockClear();
    await renderWithTheme(<Host first={sheet({})} />);
    await act(async () => draw(sheet({ feeFailed: true, feeWhy: WHY })));
    await act(async () => draw(sheet({ feeFailed: true, feeWhy: WHY })));
    expect(screen.getAllByText(WHY)).toHaveLength(1);
    expect(screen.getByTestId('fee-why').props.accessibilityLiveRegion).toBe('polite');
    // Asked for again by a tap, and no fee again.
    await act(async () => draw(sheet({})));
    await act(async () => draw(sheet({ feeFailed: true, feeWhy: WHY })));
    expect(heard.mock.calls).toEqual(Array(times).fill([WHY, { queue: true }]));
    expect(alsoHeard).not.toHaveBeenCalled();
  });
});

describe('A4-J217: how much, once', () => {
  it('an allowance in a multicall: in the token, in the list of its calls too (audit A4-J228)', async () => {
    const approve = encodeFunctionData({ abi, functionName: 'approve', args: [SPENDER, 120_500_000n] });
    await show(call(encodeFunctionData({ abi, functionName: 'multicall', args: [[approve, one]] }), USDC));
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText(`approve ${SPENDER} 120.5 USDC`)).toBeTruthy();
    expect(screen.queryByText(/120500000/)).toBeNull();
    await screen.unmount();
    // Of a contract that is not read as a token: the number in the call.
    await show(call(encodeFunctionData({ abi, functionName: 'multicall', args: [[approve, one]] })));
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText(`approve ${SPENDER} 120500000`)).toBeTruthy();
  });

  it('an allowance of another token than the one the sheet has read: never in that one’s units (audit A4-J234)', async () => {
    // Permit2's form in a token's own multicall leads the sheet: the token read is the one it names.
    const byPermit2 = encodeFunctionData({ abi: parseAbi(['function approve(address,address,uint160,uint48)']), functionName: 'approve', args: [USDC, SPENDER, 1_000_000n, 1_999_999_999] });
    const plain = encodeFunctionData({ abi, functionName: 'approve', args: [SPENDER, 5000n * 10n ** 18n] });
    await show(call(encodeFunctionData({ abi, functionName: 'multicall', args: [[byPermit2, plain]] })));
    expect(screen.getByRole('header')).toHaveTextContent(/1 USDC まで/);
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText(`approve（Permit2） ${SPENDER} 1 USDC`)).toBeTruthy();
    expect(screen.getByText(`approve ${SPENDER} 5000000000000000000000`)).toBeTruthy();
  });

  it('a token that cannot be read: the number in the call, in the details', async () => {
    await show(decodeTransaction({ to: PLACE, value: 0n, data: encodeFunctionData({ abi, functionName: 'approve', args: [SPENDER, 120_500_000n] }) }));
    await waitFor(() => expect(screen.getByRole('header')).toHaveTextContent(/読めないトークンか NFT/));
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText('量')).toBeTruthy();
    expect(screen.getByText('120500000')).toBeTruthy();
  });

  it('an allowance that somebody else carries out: of a listed token it is in the warning, of any other in the details', async () => {
    const meta = (token: Hex): Decoded => ({ kind: 'meta-tx', primaryType: 'ForwardRequest', target: token, inner: decodeTransaction({ to: token, value: 0n, data: encodeFunctionData({ abi, functionName: 'approve', args: [SPENDER, 120_500_000n] }) }) }) as Decoded;
    await show(meta(USDC));
    expect(screen.getByText(/120\.5 USDC まで/)).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.queryByText('量')).toBeNull();
    await screen.unmount();
    await show(meta(PLACE));
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText('120500000')).toBeTruthy();
  });
});

describe('A4-J201: an allowance that the owner lowered', () => {
  it('the warning and the details speak of the amount typed, and so does what is handed on; the red stays what the site asked for', async () => {
    const onApprove = await show(decodeTransaction({ to: USDC, value: 0n, data: encodeFunctionData({ abi, functionName: 'approve', args: [SPENDER, 2n ** 256n - 1n] }) }));
    const all = '今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。これから入る USDC も同じです。';
    const upTo = '許可した量までは、このサイトがあなたの許可なく動かせます。';
    await act(async () => fireEvent.press(screen.getByText('くわしく見る・上限を決める')));
    expect(screen.getByText(all)).toBeTruthy();
    // The title has it already, asked by the site or typed (audit A4-J217).
    expect(screen.queryByText('量')).toBeNull();
    expect(screen.queryByText('無制限')).toBeNull();
    const field = screen.queryAllByLabelText('許可する量（USDC）', { includeHiddenElements: true }).find((n) => n.props.onChangeText)!;
    await act(async () => fireEvent.changeText(field, '120.5'));
    expect(screen.getByText(upTo)).toBeTruthy();
    expect(screen.queryByText(all)).toBeNull();
    expect(screen.getByRole('header')).toHaveTextContent(/120\.5 USDC まで/);
    expect(screen.queryByText('量')).toBeNull();
    expect(screen.queryByText('120500000')).toBeNull();
    // Cleared: the site's own again.
    await act(async () => fireEvent.changeText(field, ''));
    expect(screen.getByText(all)).toBeTruthy();
    await act(async () => fireEvent.changeText(field, '120.5'));
    await layOutSwipe('スワイプで許可する', ARM_MS);
    await waitFor(() => expect(screen.getByLabelText('スワイプで許可する').props['aria-disabled']).toBe(false));
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ approveAmount: 120_500_000n, saw: { told: true, alike: false, red: true } }));
  });
});
