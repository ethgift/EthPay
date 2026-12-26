/**
 * A2-M8 on the real sheet (PoCs docs/security/poc/2026-12-11/tests/F02-02-code/daiPush.sheet.poc.test.tsx and
 * F02-02-impact/tokenForms.poc.test.tsx, turned around): a push, a move, an approveAndCall or an authorizeOperator on
 * a token gets the sheet of the send, the move or the allowance it is, with its amount and who gets it, not the
 * yellow 「このサイトの操作を実行しますか？」. An allowance by another form cannot be lowered on the sheet (the app would
 * write a plain approve in its place).
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { clockNow } from '@/core/guard/clock';
import { renderWithTheme } from '@/test/render';
import { layOutSwipe, swipeToConfirm } from '@/test/swipe';
import { markUnlocked } from '@/wallet/unlockClock';

import { ARM_MS, RequestSheet, type SheetRequest } from '../RequestSheet';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
const mockHistory: never[] = [];
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not expected')) }),
  getHistoryStore: () => ({ get: () => mockHistory }),
}));

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const FIVE = 5n * 10n ** 18n;
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi([
  'function approve(address,uint256)',
  'function transfer(address,uint256)',
  'function push(address,uint256)',
  'function move(address,address,uint256)',
  'function approveAndCall(address,uint256,bytes)',
  'function authorizeOperator(address)',
]);
const on = (fn: string, args: readonly unknown[]) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi, functionName: fn, args } as never) as Hex });
const capField = () => screen.queryAllByLabelText('許可する量（JPYC）', { includeHiddenElements: true }).find((n) => n.props.onChangeText);

async function show(decoded: Decoded) {
  const onApprove = jest.fn();
  const r: SheetRequest = { kind: 'sign', host: 'evil.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH', self: ME };
  await renderWithTheme(<RequestSheet request={r} requestKey={1} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} />);
  await act(async () => {});
  return onApprove;
}

beforeEach(() => markUnlocked(clockNow()));

describe('A2-M8: the sheet of what the call does', () => {
  it("push(attacker, 5) on JPYC is a send of 5 JPYC: the amount and the attacker's whole address, as a transfer's", async () => {
    const onApprove = await show(on('push', [ATTACKER, FIVE]));
    await screen.findByText('5 JPYC');
    expect(screen.getByText(/を送りますか？/)).toBeTruthy();
    expect(screen.getByText('送り先')).toBeTruthy();
    expect(screen.getByLabelText(ATTACKER)).toBeTruthy();
    expect(screen.getByText(/はじめて送る相手です/)).toBeTruthy();
    expect(screen.queryByText(/中身をすべては読み解けない操作です/)).toBeNull();
    // Yellow, for someone the owner has not sent to (M16), as a transfer to them is.
    await layOutSwipe('スワイプで実行する', ARM_MS);
    await waitFor(() => expect(screen.getByLabelText('スワイプで実行する').props['aria-disabled']).toBe(false));
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ saw: { told: true, alike: false, red: false } }));
  });

  it('move(me, attacker, 5) on JPYC is red: 5 JPYC sent straight from the holding, ことわる first', async () => {
    const onApprove = await show(on('move', [ME, ATTACKER, FIVE]));
    await screen.findByText('5 JPYC');
    expect(screen.getByText(/を送りますか？/)).toBeTruthy();
    expect(screen.getByLabelText(ATTACKER)).toBeTruthy();
    expect(screen.getByText(/あなたのトークンを直接送ろうとしています/)).toBeTruthy();
    expect(screen.getAllByText(/ことわる|スワイプで/)[0].props.children).toBe('ことわる');
    await layOutSwipe('スワイプで許可する', ARM_MS);
    await waitFor(() => expect(screen.getByLabelText('スワイプで許可する').props['aria-disabled']).toBe(false));
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ saw: { told: true, alike: false, red: true } }));
  });

  it('a bounded approveAndCall is an allowance of 5 JPYC, which is not offered to be lowered', async () => {
    await show(on('approveAndCall', [ATTACKER, FIVE, '0x']));
    await screen.findByText('5 JPYC まで');
    expect(screen.getByText(/使う許可を出しますか？/)).toBeTruthy();
    expect(screen.getByText('許可した量までは、このサイトがあなたの許可なく動かせます。')).toBeTruthy();
    expect(screen.queryByText('くわしく見る・上限を決める')).toBeNull();
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText('使えるようになる相手')).toBeTruthy();
    expect(capField()).toBeUndefined();
  });

  it('a plain approve of the same is still offered to be lowered', async () => {
    await show(on('approve', [ATTACKER, FIVE]));
    await screen.findByText('5 JPYC まで');
    await act(async () => fireEvent.press(screen.getByText('くわしく見る・上限を決める')));
    expect(capField()).toBeTruthy();
    // A plain form's details name no function, as before.
    expect(screen.queryByText('関数')).toBeNull();
  });

  it('authorizeOperator(attacker) on JPYC is red: all of JPYC, and nothing to lower', async () => {
    await show(on('authorizeOperator', [ATTACKER]));
    await screen.findByText('JPYC 全部');
    expect(screen.getByText('今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。これから入る JPYC も同じです。')).toBeTruthy();
    expect(screen.getAllByText(/ことわる|スワイプで/)[0].props.children).toBe('ことわる');
    expect(screen.queryByText('くわしく見る・上限を決める')).toBeNull();
  });
});

describe('A2-M8: くわしく見る still names the function of another form, as it did before the call was read', () => {
  // Such a call may do more than its plain form (transferAndCall and approveAndCall call the recipient with data).
  it.each([
    ['push', [ATTACKER, FIVE], '5 JPYC', '0xb753a98c'],
    ['move', [ME, ATTACKER, FIVE], '5 JPYC', '0xbb35783b'],
    ['approveAndCall', [ATTACKER, FIVE, '0x'], '5 JPYC まで', '0xcae9ca51'],
    ['authorizeOperator', [ATTACKER], 'JPYC 全部', '0x959b8c3f'],
  ] as const)('%s: the 関数 line with its four bytes', async (fn, args, heading, selector) => {
    await show(on(fn, args));
    await screen.findByText(heading);
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText('トークン')).toBeTruthy();
    expect(screen.getByText('関数')).toBeTruthy();
    expect(screen.getByText(selector)).toBeTruthy();
  });

  it("a plain transfer's details name no function, as before", async () => {
    await show(on('transfer', [ATTACKER, FIVE]));
    await screen.findByText('5 JPYC');
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText('トークン')).toBeTruthy();
    expect(screen.queryByText('関数')).toBeNull();
  });
});
