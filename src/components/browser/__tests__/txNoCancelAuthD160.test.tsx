/**
 * D160 (audit A3B-L11): the card for a transaction that carries an EIP-7702 authorization (「委任の取り消し」, a
 * register's 「手数料はお店」…) offers neither 「オンチェーンキャンセル」 nor 「手数料を上げて速くする」: it says to wait for its
 * block. Known by the record's mark, or by its kept type-4 bytes; not by its name.
 * Replaced: what txActivity would price, sign and send.
 */
import { act, screen } from '@testing-library/react-native';

import type { TxRecord } from '@/core/activity/activity';
import { renderWithTheme } from '@/test/render';

import { TxActionDialog } from '../TxActionDialog';

jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => true) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), router: { push: jest.fn() } }));
const PRICE = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 42_000n * 10n ** 9n };
const mockQuote = jest.fn(async (..._args: unknown[]) => PRICE);
jest.mock('@/wallet/elsewhere', () => ({ useWaitsElsewhere: () => false }));
jest.mock('@/wallet/txActivity', () => ({
  cancelWaiting: () => true,
  keptCall: () => null,
  quoteReplacement: (...args: unknown[]) => mockQuote(...args),
  replaceTx: jest.fn(async () => 'ok'),
  sendSameAgain: async () => 'accepted',
}));

const H = `0x${'1'.repeat(64)}` as const;
const record = (extra: Partial<TxRecord> = {}): TxRecord => ({
  id: 't1',
  network: 'ethereum',
  from: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  fn: '委任の取り消し',
  site: null,
  at: Date.UTC(2026, 11, 14, 9, 0, 0),
  state: 'sent',
  nonce: 5,
  hashes: [H],
  delivery: 'accepted',
  ...extra,
});

const WAIT = 'この取引は、速くすることもキャンセルすることもできません。ブロックに入るのを待ってください。';

async function open(r: TxRecord) {
  await renderWithTheme(<TxActionDialog record={r} feeSymbol="ETH" onClose={jest.fn()} />);
  await act(async () => {
    await new Promise((res) => setTimeout(res, 10));
  });
}

beforeEach(() => jest.clearAllMocks());

it.each([
  ['marked as carrying an authorization', record({ authorization: true })],
  ['with type-4 bytes kept (no mark), under another name', record({ fn: 'お店', raws: { [H]: '0x04f8aa' } })],
  ['marked, with a cancel already out from before', record({ authorization: true, hashes: [H, `0x${'2'.repeat(64)}`], cancelHash: `0x${'2'.repeat(64)}` })],
])('%s: no cancel, no speeding up, a word to wait', async (_name, r) => {
  await open(r);
  expect(screen.queryByRole('button', { name: 'オンチェーンキャンセル' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'もう一度キャンセルを送る' })).toBeNull();
  expect(screen.queryByRole('button', { name: '手数料を上げて速くする' })).toBeNull();
  expect(screen.getByText(WAIT)).toBeTruthy();
  expect(mockQuote).not.toHaveBeenCalled();
});

it('a plain transaction named 委任の取り消し still offers a cancel (the name decides nothing)', async () => {
  await open(record({ raws: { [H]: '0x02f8aa' } }));
  expect(screen.getByRole('button', { name: 'オンチェーンキャンセル' })).toBeTruthy();
  expect(screen.queryByText(WAIT)).toBeNull();
});
