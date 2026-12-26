/**
 * Audit A4, C258: 「オンチェーンキャンセル」 on a phone with no room left said nothing, sent nothing, and left the card's
 * buttons dead. Real: TxActionDialog, txActivity, signing. The chain is one client standing for every RPC.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import type { FeeQuote } from '@/core/chain/fees';
import { renderWithTheme } from '@/test/render';
import { getActivityStore, resetTxActivity, sendNow, setTxSigner } from '@/wallet/txActivity';
import { TxActionDialog } from '@/components/browser/TxActionDialog';

const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const OTHER = '0x00000000000000000000000000000000000000bb' as Address;

const mockChain = { pending: 5, latest: 5, sent: [] as Hex[], tried: [] as Hex[], receipts: new Map<string, { status: 'success' | 'reverted' }>(), failSend: false as false | string };
const mockClient = {
  chain: { id: 1 },
  getTransactionCount: async ({ blockTag }: { blockTag: string }) => (blockTag === 'pending' ? mockChain.pending : mockChain.latest),
  sendRawTransaction: async ({ serializedTransaction }: { serializedTransaction: Hex }) => {
    mockChain.tried.push(serializedTransaction);
    if (mockChain.failSend) throw new Error(mockChain.failSend);
    mockChain.sent.push(serializedTransaction);
    return '0x' as Hex;
  },
  getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
    const r = mockChain.receipts.get(hash);
    if (!r) throw new Error('not found');
    return r;
  },
  estimateFeesPerGas: async () => ({ maxFeePerGas: 100n, maxPriorityFeePerGas: 10n }),
  getFeeHistory: async () => { throw new Error('no'); },
  estimateMaxPriorityFeePerGas: async () => 10n,
  getBlock: async () => ({ baseFeePerGas: 50n }),
  estimateGas: async () => 21_000n,
};
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => [mockClient], opinions: () => [mockClient, mockClient, mockClient] }));
const mockHistory = { value: [] as unknown[] };
jest.mock('@/wallet/chainState', () => ({
  getClient: () => mockClient,
  getHistoryStore: () => ({ get: () => mockHistory.value, update: (fn: (l: unknown[]) => unknown[]) => (mockHistory.value = fn(mockHistory.value)) }),
}));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  const full = {
    ...d,
    set: (k: string, v: string) => {
      if (mockDisk.full) throw new Error('Error code 13: database or disk is full');
      d.set(k, v);
    },
  };
  return { driverPersists: () => false, appDriver: () => full };
});
const mockDisk = { full: false };
jest.mock('@/wallet/protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return { macOf: (l: string, v: unknown) => valueMac(key, l, v), macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m) };
});
jest.mock('@/wallet/requestFlow', () => ({
  recordSent: () => {},
  signForNonce: (...a: unknown[]) => jest.requireActual('@/wallet/requestFlow').signForNonce(...a),
  spendRows: () => [],
}));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), router: { push: jest.fn() } }));

const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY), accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined) };
const fee: FeeQuote = { gas: 21_000n, maxFeePerGas: 80n, maxPriorityFeePerGas: 8n, maxFee: 21_000n * 80n, likelyFee: 21_000n * 58n };
const tick = () => new Promise<void>((r) => setTimeout(r, 15));

beforeEach(() => {
  mockDisk.full = false;
  resetTxActivity();
  mockToast.mockClear();
  Object.assign(mockChain, { pending: 5, latest: 5, sent: [], tried: [], failSend: false });
  mockChain.receipts.clear();
  setTxSigner(signer);
});

it('the phone is full when the cancel is pressed: nothing goes out, why is said, and the card closes to be opened again', async () => {
  const first = await sendNow({ accountId: 'acc', from: ME, networkId: 'ethereum', tx: { from: ME, to: OTHER, value: 10n ** 18n }, fee, fn: '送金', site: null, kind: 'send' } as never);
  expect(first.outcome).toBe('accepted');
  const onClose = jest.fn();
  await renderWithTheme(<TxActionDialog record={getActivityStore().get()[0]} feeSymbol="ETH" onClose={onClose} />);
  await act(tick);
  mockDisk.full = true;
  mockChain.tried = [];
  const press = () =>
    act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'オンチェーンキャンセル' }));
      await tick();
      await tick();
    });
  await press();
  expect(mockToast).toHaveBeenCalledWith('空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。');
  expect(mockChain.tried).toHaveLength(0);
  expect(onClose).toHaveBeenCalledTimes(1);
  // Room is made again: the button works.
  mockDisk.full = false;
  await press();
  expect(new Set(mockChain.tried).size).toBe(1);
  expect(mockToast).toHaveBeenLastCalledWith('キャンセルを送りました');
});
