/**
 * M8 on the sheet (the owner's decision of 2026-12-11): an allowance past its token's 送金認証の設定
 * (with the last 24 hours) says so in one line, and the sheet stays yellow; red is for unlimited ones only, as before.
 * The PoC's JPYC approve(attacker, 2^128-1) is the over-the-amount case.
 */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { clockNow } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';
import { renderWithTheme } from '@/test/render';
import { layOutSwipe, swipeToConfirm } from '@/test/swipe';
import { markUnlocked } from '@/wallet/unlockClock';

import { ARM_MS, RequestSheet, type SheetRequest } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
const mockHistory: SendRecord[] = [];
// 10,000 JPYC with the swipe alone in 24 hours.
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({ 'ethereum:JPYC': (10_000n * 10n ** 18n).toString() }) }),
  getSiteAuthStore: () => ({ get: () => 'never' }),
}));
jest.mock('@/wallet/tokenState', () => ({
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => mockHistory }),
}));

const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const E18 = 10n ** 18n;
const LINE = '設定した額より多い許可です。取り消すまで、後から入れたお金も含めて、この量まで動かせます。';
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi(['function approve(address,uint256)']);
const approve = (amount: bigint): Decoded => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi, functionName: 'approve', args: [ATTACKER, amount] }) });

async function show(decoded: Decoded) {
  // One sheet at a time.
  await cleanup();
  const onApprove = jest.fn();
  const r: SheetRequest = { kind: 'sign', host: 'evil.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH' };
  await renderWithTheme(<RequestSheet request={r} requestKey={1} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} />);
  await act(async () => {});
  return onApprove;
}

beforeEach(() => {
  markUnlocked(clockNow());
  mockHistory.length = 0;
});

describe('M8 sheet', () => {
  it('the PoC: JPYC approve(attacker, 2^128-2) says it is past the amount, and stays yellow', async () => {
    const onApprove = await show(approve(2n ** 128n - 2n));
    expect(screen.getByText(LINE)).toBeTruthy();
    // Yellow: the swipe is the main button (red would put ことわる first and say スワイプで許可する).
    expect(screen.queryByLabelText(/スワイプで許可する/)).toBeNull();
    await layOutSwipe(/スワイプで実行する/, ARM_MS);
    await waitFor(() => expect(screen.getByLabelText(/スワイプで実行する/).props['aria-disabled']).toBe(false));
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ saw: { told: true, alike: false, red: false } }));
  });

  it('within the amount: no line; with the last 24 hours past it: the line', async () => {
    await show(approve(1_000n * E18));
    expect(screen.queryByText(LINE)).toBeNull();
    mockHistory.push({ hash: `0x${'01'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: ATTACKER, to: ATTACKER, amount: (9_500n * E18).toString(), ...{ at: clockNow().wall, stamp: clockNow() }, status: 'confirmed' });
    await show(approve(1_000n * E18));
    expect(screen.getByText(LINE)).toBeTruthy();
  });

  it('unlimited: red, as before, and not this line (it says more)', async () => {
    await show(approve(2n ** 256n - 1n));
    expect(screen.getByText('JPYC 全部')).toBeTruthy();
    expect(screen.queryByText(LINE)).toBeNull();
    // Lowered on the sheet to more than the amount: the line; to within it: gone.
    await act(async () => fireEvent.press(screen.getByText('くわしく見る・上限を決める')));
    const cap = () => screen.queryAllByLabelText('許可する量（JPYC）', { includeHiddenElements: true }).find((n) => n.props.onChangeText)!;
    await act(async () => fireEvent.changeText(cap(), '20000'));
    expect(screen.getByText(LINE)).toBeTruthy();
    await act(async () => fireEvent.changeText(cap(), '5000'));
    expect(screen.queryByText(LINE)).toBeNull();
  });
});
