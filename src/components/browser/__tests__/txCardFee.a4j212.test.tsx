/**
 * Audit A4-J212: the card of a transaction on its way, left open for minutes, went on showing, and then signed, the
 * prices of when it was opened. It asks for them again about once a minute, and looks at an old one before it is signed.
 * The real card and clockwork; what txActivity would price, sign and send is replaced.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import type { TxRecord } from '@/core/activity/activity';
import { setClockSource } from '@/core/guard/clock';
import { renderWithTheme } from '@/test/render';
import type { Replacement } from '@/wallet/txActivity';

import { TxActionDialog } from '../TxActionDialog';

const mockAuthorize = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), router: { push: jest.fn() } }));
jest.mock('@/wallet/elsewhere', () => ({ useWaitsElsewhere: () => false }));
const mockQuote = jest.fn();
const mockNow = jest.fn();
const mockReplace = jest.fn(async (..._args: unknown[]) => 'ok');
jest.mock('@/wallet/txActivity', () => ({
  cancelWaiting: () => true,
  keptCall: () => ({ to: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', value: '0' }),
  quoteReplacement: (...args: unknown[]) => mockQuote(...args),
  replacementNow: (...args: unknown[]) => mockNow(...args),
  replaceTx: (...args: unknown[]) => mockReplace(...args),
  sendSameAgain: async () => 'accepted',
}));

/** The most that 21,000 gas can cost at `gwei` is 0.000021 ETH a gwei. */
const at = (gwei: bigint): Replacement => ({ gas: 21_000n, maxFeePerGas: gwei * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 21_000n * gwei * 10n ** 9n });
const RECORD: TxRecord = {
  id: 't1',
  network: 'ethereum',
  from: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  fn: 'transfer',
  site: null,
  at: Date.UTC(2026, 11, 13, 9, 0, 0),
  state: 'sent',
  nonce: 5,
  hashes: [`0x${'1'.repeat(64)}`],
  delivery: 'accepted',
};
const CANCEL = 'オンチェーンキャンセル';
const FASTER = '手数料を上げて速くする';
const MOVED = '手数料の相場が変わりました。';
const NOT_SENT = '手数料の相場が変わったため、送っていません。もう一度お試しください。';

let ms = 0;
beforeEach(() => {
  jest.clearAllMocks();
  ms = 1_000_000;
  setClockSource({ wall: () => 0, mono: () => ({ boot: 'a', ms }) });
  mockQuote.mockReset().mockResolvedValue(at(2n));
  mockNow.mockReset();
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
});
afterEach(() => {
  jest.useRealTimers();
  setClockSource(null);
});
/** The time that passes with the card in front. */
const pass = async (seconds: number) => {
  for (let i = 0; i < seconds; i += 5) {
    ms += 5_000;
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
  }
};
/** The time that passes with no timer running: the app was away. */
const away = (seconds: number) => {
  ms += seconds * 1000;
};
const open = async () => {
  const onClose = jest.fn();
  const onCloseAll = jest.fn();
  const view = await renderWithTheme(<TxActionDialog record={RECORD} feeSymbol="ETH" onClose={onClose} onCloseAll={onCloseAll} />);
  await act(async () => {});
  return { ...view, onClose, onCloseAll };
};
const press = async (label: string) => {
  await act(async () => void fireEvent.press(screen.getByRole('button', { name: label })));
  await act(async () => {});
};

it('both prices are asked for again about once a minute; the old ones stay until the new ones are there, and where nothing answers', async () => {
  await open();
  await pass(60);
  expect(mockQuote).toHaveBeenCalledTimes(2);
  mockQuote.mockRejectedValue(new Error('offline'));
  await pass(10);
  expect(mockQuote).toHaveBeenCalledTimes(4);
  expect(screen.getAllByText('手数料は最大 0.000042 ETH')).toHaveLength(2);
  mockQuote.mockResolvedValue(at(40n));
  await pass(65);
  expect(screen.getAllByText('手数料は最大 0.00084 ETH')).toHaveLength(2);
  expect(screen.queryByText(MOVED)).toBeNull();
  await press(CANCEL);
  expect(mockNow).not.toHaveBeenCalled();
  expect(mockReplace).toHaveBeenCalledWith('t1', 'cancel', at(40n), expect.anything());
});

it('opened with no connection: once there is one, the prices come within some seconds, with the card still up (audit A4-J219)', async () => {
  mockQuote.mockRejectedValue(new Error('offline'));
  await open();
  expect(screen.getByText('いまは速くできません')).toBeTruthy();
  expect(screen.getByText('いまはキャンセルできません')).toBeTruthy();
  await pass(15);
  expect(mockQuote).toHaveBeenCalledTimes(4);
  mockQuote.mockResolvedValue(at(2n));
  await pass(15);
  expect(screen.getAllByText('手数料は最大 0.000042 ETH')).toHaveLength(2);
  expect(screen.queryByText(/^いまは/)).toBeNull();
  // From then on once a minute, as ever.
  const asked = mockQuote.mock.calls.length;
  await pass(50);
  expect(mockQuote).toHaveBeenCalledTimes(asked);
});

it('a connection that takes long to answer: the answer is waited for, not asked for again and again (audit A4-J230)', async () => {
  mockQuote.mockRejectedValue(new Error('offline'));
  await open();
  const answers: ((p: Replacement) => void)[] = [];
  mockQuote.mockImplementation(() => new Promise((r) => answers.push(r)));
  await pass(60);
  expect(answers).toHaveLength(2);
  expect(screen.getByText('いまはキャンセルできません')).toBeTruthy();
  await act(async () => answers.forEach((give) => give(at(2n))));
  expect(screen.getAllByText('手数料は最大 0.000042 ETH')).toHaveLength(2);
  // And about once a minute from then on.
  await pass(65);
  expect(answers).toHaveLength(4);
});

describe('a new price that comes while the finger is on the button (audit A4-J231)', () => {
  const during = async (label: string, next: Replacement) => {
    await open();
    const button = screen.getByRole('button', { name: label });
    await pass(60);
    mockQuote.mockResolvedValue(next);
    await act(async () => void fireEvent(button, 'pressIn'));
    await pass(5);
    await press(label);
  };
  it.each([
    [CANCEL, 'cancel'],
    [FASTER, 'faster'],
  ])('%s: one that costs more is not signed unseen; the next press signs it', async (label, kind) => {
    await during(label, at(40n));
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getAllByText(MOVED)).toHaveLength(1);
    await act(async () => void fireEvent(screen.getByRole('button', { name: label }), 'pressIn'));
    await press(label);
    expect(mockReplace).toHaveBeenCalledWith('t1', kind, at(40n), expect.anything());
    expect(screen.queryByText(MOVED)).toBeNull();
  });
  it('one that costs less goes', async () => {
    await during(CANCEL, at(1n));
    expect(mockReplace).toHaveBeenCalledWith('t1', 'cancel', at(1n), expect.anything());
  });
  it('a finger that slid off one button says nothing of the other, nor of a later press by a screen reader for long', async () => {
    await during(CANCEL, at(1n));
    mockReplace.mockClear();
    await act(async () => void fireEvent(screen.getByRole('button', { name: CANCEL }), 'pressIn'));
    mockQuote.mockResolvedValue(at(40n));
    await pass(65);
    await press(FASTER);
    expect(mockReplace).toHaveBeenCalledWith('t1', 'faster', at(40n), expect.anything());
  });
});

it.each([
  [CANCEL, 'cancel'],
  [FASTER, 'faster'],
])('%s with a price that got old and is no longer enough: nothing is asked or signed, the new one is shown with a word, and the next press signs it', async (label, kind) => {
  const { onClose, onCloseAll } = await open();
  away(300);
  mockNow.mockResolvedValue(at(40n));
  await press(label);
  expect(mockNow).toHaveBeenCalledWith('t1', kind, at(2n));
  expect(mockAuthorize).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(onCloseAll).not.toHaveBeenCalled();
  expect(screen.getAllByText('手数料は最大 0.00084 ETH')).toHaveLength(1);
  // Once, on the card alone.
  expect(screen.getAllByText(MOVED)).toHaveLength(1);
  expect(mockToast).not.toHaveBeenCalled();
  await press(label);
  expect(mockReplace).toHaveBeenCalledWith('t1', kind, at(40n), expect.anything());
});

it('still enough: it goes as it was shown', async () => {
  await open();
  away(300);
  mockNow.mockImplementation(async (_id, _kind, shown) => shown);
  await press(CANCEL);
  expect(mockReplace).toHaveBeenCalledWith('t1', 'cancel', at(2n), { boot: 'a', ms });
});

it('old, and nothing answers: nothing is signed, and it is asked for again', async () => {
  await open();
  away(300);
  mockNow.mockRejectedValue(new Error('offline'));
  await press(CANCEL);
  expect(mockReplace).not.toHaveBeenCalled();
  expect(screen.getByText('いまはキャンセルできません')).toBeTruthy();
  expect(screen.queryByText(MOVED)).toBeNull();
  await pass(5);
  expect(screen.queryByText('いまはキャンセルできません')).toBeNull();
});

it('closed while it is looked at again: nothing is signed', async () => {
  const { unmount } = await open();
  away(300);
  let answer: (p: Replacement) => void = () => {};
  mockNow.mockImplementation((_id, _kind, shown) => new Promise((r) => (answer = () => r(shown))));
  await press(CANCEL);
  await unmount();
  await act(async () => answer(at(2n)));
  expect(mockReplace).not.toHaveBeenCalled();
});

it('the PIN left open meanwhile: the price is signed with its own age, and one that is no longer enough is said, and that nothing went (audit A4-J232)', async () => {
  await open();
  const from = ms;
  mockAuthorize.mockImplementationOnce(async () => {
    away(300);
    return true;
  });
  mockReplace.mockResolvedValueOnce('moved');
  await press(FASTER);
  expect(mockReplace).toHaveBeenCalledWith('t1', 'faster', at(2n), { boot: 'a', ms: from });
  expect(mockToast.mock.calls).toEqual([[NOT_SENT]]);
});
