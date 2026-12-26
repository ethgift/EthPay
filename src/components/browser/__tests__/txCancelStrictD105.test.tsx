/**
 * D105 (audit A2-L30): while the strict guard is on (an accessibility service the app does not know), 「オンチェーンキャンセル」
 * and 「もう一度キャンセルを送る」 ask for an ordinary confirmation, after the card has closed, before anything is signed: such a
 * service could press them itself. Without the strict guard a cancel asks nothing, as before.
 * Replaced: what txActivity would sign and send (replaceTx and the price), the confirmation (useAuthorize), the toast.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { TxRecord } from '@/core/activity/activity';
import { renderWithTheme } from '@/test/render';
import { setA11yReader } from '@/wallet/a11yGuard';

import { TxActionDialog } from '../TxActionDialog';

const mockAuthorize = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), router: { push: jest.fn() } }));
const PRICE = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 42_000n * 10n ** 9n };
const mockReplaceTx = jest.fn(async (..._args: unknown[]) => 'ok');
jest.mock('@/wallet/elsewhere', () => ({ useWaitsElsewhere: () => false }));
jest.mock('@/wallet/txActivity', () => ({
  cancelWaiting: () => true,
  keptCall: () => null,
  quoteReplacement: async () => PRICE,
  replaceTx: (...args: unknown[]) => mockReplaceTx(...args),
  sendSameAgain: async () => 'accepted',
}));

const UNKNOWN = { id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false };

const record = (cancelHash?: `0x${string}`): TxRecord => ({
  id: 't1',
  network: 'ethereum',
  from: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  fn: 'transfer',
  site: null,
  at: Date.UTC(2026, 11, 13, 9, 0, 0),
  state: 'sent',
  nonce: 5,
  hashes: [`0x${'1'.repeat(64)}`, ...(cancelHash ? [cancelHash] : [])],
  ...(cancelHash ? { cancelHash, cancels: [cancelHash] } : null),
  delivery: 'accepted',
});

async function open(r: TxRecord) {
  const onClose = jest.fn();
  const onCloseAll = jest.fn();
  await renderWithTheme(<TxActionDialog record={r} feeSymbol="ETH" onClose={onClose} onCloseAll={onCloseAll} />);
  // The prices are asked for as the card opens.
  await act(async () => {
    await new Promise((res) => setTimeout(res, 10));
  });
  return { onClose, onCloseAll };
}

async function press(label: string) {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: label }));
    await new Promise((res) => setTimeout(res, 10));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(35);
});
afterEach(() => {
  setA11yReader(null);
  jest.restoreAllMocks();
});

describe('strict guard on', () => {
  beforeEach(() => setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [UNKNOWN] })));

  it.each([
    ['オンチェーンキャンセル', undefined],
    ['もう一度キャンセルを送る', `0x${'2'.repeat(64)}` as const],
  ])('「%s」 closes the card, then asks 「この取引をキャンセルします。」 (an ordinary one) before it is sent', async (label, cancelHash) => {
    const { onCloseAll } = await open(record(cancelHash));
    let closedFirst = false;
    mockAuthorize.mockImplementationOnce(async () => {
      closedFirst = onCloseAll.mock.calls.length === 1;
      return true;
    });
    await press(label);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledWith('この取引をキャンセルします。');
    expect(closedFirst).toBe(true);
    expect(mockReplaceTx).toHaveBeenCalledWith('t1', 'cancel', PRICE, expect.anything());
  });

  it('answered no: nothing is signed', async () => {
    await open(record());
    mockAuthorize.mockResolvedValueOnce(false);
    await press('オンチェーンキャンセル');
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockReplaceTx).not.toHaveBeenCalled();
  });
});

describe('strict guard off', () => {
  beforeEach(() => setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [] })));

  it('a cancel asks nothing, as before', async () => {
    const { onCloseAll } = await open(record());
    await press('オンチェーンキャンセル');
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(onCloseAll).not.toHaveBeenCalled();
    expect(mockReplaceTx).toHaveBeenCalledWith('t1', 'cancel', PRICE, expect.anything());
  });
});
