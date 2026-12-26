import { act, fireEvent, screen } from '@testing-library/react-native';
import type { Hex } from 'viem';

import ConfirmScreen from '@/app/send/confirm';
import type { TxRecord } from '@/core/activity/activity';
import { priced } from '@/core/chain/feeGuard';
import { setClockSource } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';
import { parseHistory } from '@/core/history/history';
import { createJsonStore } from '@/store/jsonStore';
import { getSettingsStore } from '@/store/settings';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { AuthContext } from '@/wallet/authorizeContext';
import { feeRatioFor } from '@/wallet/feeRatio';

/**
 * 2-4 送金の確認 and its fee sheet (audit M12, the owner's shape): the row shows the fee at the network's saved ratio,
 * the sheet changes it (and saves it for next time), and what is signed is the fee the row shows.
 */
const HASH = `0x${'ab'.repeat(32)}` as Hex;

const mockPush = jest.fn();
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ usePreventRemove: jest.fn(), useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }) }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { activeId: 'a1', accounts: [{ id: 'a1', name: 'アドレス 1', address: '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' }] }, withSigningKey: jest.fn() }),
}));
jest.mock('@/core/accounts/accounts', () => ({ activeAccount: (s: { accounts: { id: string }[] }) => s.accounts[0] }));
const mockAuthorize = jest.fn(async (_q: string, _a?: unknown, _o?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
/** Whether a screen reader is on, whose double tap confirms the swipe after the PIN. */
const mockReader = { on: false };
jest.mock('@/wallet/a11yGuard', () => {
  const actual = jest.requireActual('@/wallet/a11yGuard');
  return {
    ...actual,
    useStrictGuard: () => false,
    useA11yGuard: () => (mockReader.on ? { ...actual.a11yGuard.get(), assistOn: true } : actual.useA11yGuard()),
    a11yGuard: { ...actual.a11yGuard, assistAllowed: async () => mockReader.on },
  };
});
jest.mock('@/wallet/rpcTrust', () => ({ useRpcDisagreed: () => false }));
const mockStandard: { press: (() => void) | undefined } = { press: undefined };
jest.mock('@/components/wallet/RpcBadge', () => ({
  RpcBadge: ({ onStandard }: { onStandard?: () => void }) => {
    mockStandard.press = onStandard;
    return null;
  },
}));
const mockSetRpc = jest.fn(async (_n: string, _u: string | null) => {});
jest.mock('@/wallet/rpcKeys', () => ({ ...jest.requireActual('@/wallet/rpcKeys'), setRpcUrl: (n: string, u: string | null) => mockSetRpc(n, u) }));
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => jest.fn(), useEndSend: () => jest.fn() }));
jest.mock('@/wallet/sendDraft', () => ({ ...jest.requireActual('@/wallet/sendDraft'), useSendDraft: () => ({ tokenId: 'ethereum:native', to: '0x00000000000000000000000000000000000000bB', amount: 14n * 10n ** 17n }) }));
jest.mock('@/wallet/tokenState', () => ({ findAnyToken: () => ({ id: 'ethereum:native', network: 'ethereum', symbol: 'ETH', note: '', decimals: 18, mark: 'E' }) }));
/** What the estimate answers with, given the quote of a market of base fee 10 gwei and tip 1 gwei (1×). */
const mockQuote = jest.fn(async (q: unknown): Promise<unknown> => q);
jest.mock('@/wallet/feeQuote', () => {
  const { priced } = jest.requireActual('@/core/chain/feeGuard');
  const g = 10n ** 9n;
  const quote = priced({ gas: 21000n, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, maxFee: 0n, likelyFee: 0n, market: { baseFee: 10n * g, tip: g, tipCap: 2n * g } }, 1);
  return { ...jest.requireActual('@/wallet/feeQuote'), guardedQuote: () => mockQuote(quote) };
});
jest.mock('@/wallet/gasHistory', () => ({ useGasHistory: () => ({ samples: [], short: false }) }));
const mockStores = {
  history: null as unknown as ReturnType<typeof createJsonStore<SendRecord[]>>,
  contacts: null as unknown as ReturnType<typeof createJsonStore<never[]>>,
};
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({}),
  getHistoryStore: () => mockStores.history,
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, explorer: 'https://etherscan.io', rpcs: [] }, () => {}],
}));
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => mockStores.contacts }));
const mockNeedsAuth = { value: false };
jest.mock('@/wallet/spending', () => ({ needsAuthNow: () => mockNeedsAuth.value, sentAt: () => ({ at: Date.now() }) }));
const mockSendNow = jest.fn();
const mockActivity = { value: [] as TxRecord[] };
jest.mock('@/wallet/txActivity', () => ({ sendNow: (...a: unknown[]) => mockSendNow(...a), useActivity: () => mockActivity.value }));
const mockSettle = jest.fn(async (): Promise<string> => 'confirmed');
jest.mock('@/wallet/outcome', () => ({ waitAndSettle: () => mockSettle() }));

const GWEI = 10n ** 9n;
/** What sendNow was given as the fee. */
const signedFee = () => (mockSendNow.mock.calls[0][0] as { fee: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; likelyFee: bigint } }).fee;

beforeEach(() => {
  jest.clearAllMocks();
  mockStores.history = createJsonStore(memoryDriver(), 'history.v1', parseHistory);
  mockStores.contacts = createJsonStore(memoryDriver(), 'contacts', () => [] as never[]);
  mockNeedsAuth.value = false;
  mockReader.on = false;
  mockActivity.value = [];
  getSettingsStore().set('feeRatios', {});
  mockSendNow.mockImplementation(async (p: { record: (h: Hex) => void }) => {
    p.record(HASH);
    return { id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome: 'accepted', errors: [] };
  });
});

const open = async () => {
  await renderWithTheme(
    <AuthContext.Provider value={mockAuthorize as never}>
      <ConfirmScreen />
    </AuthContext.Provider>,
  );
  await act(async () => {});
};

describe('the fee on the send screen (audit M12)', () => {
  it('at 1×: the row shows the likely cost, and that fee is what is signed', async () => {
    await open();
    expect(screen.getByText('約 0.000231 ETH')).toBeTruthy();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(signedFee()).toMatchObject({ maxFeePerGas: 13n * GWEI, maxPriorityFeePerGas: GWEI, likelyFee: 21000n * 11n * GWEI });
  });

  it('the network’s saved ratio is where it starts', async () => {
    getSettingsStore().set('feeRatios', { ethereum: 1.5 });
    await open();
    expect(screen.getByText('約 0.000241 ETH')).toBeTruthy();
  });

  it('a ratio chosen on the fee sheet is shown on the row, saved for next time, and signed with', async () => {
    await open();
    await act(async () => fireEvent.press(screen.getByTestId('fee-row')));
    await act(async () => fireEvent.press(screen.getByRole('radio', { name: '安価（遅い）' })));
    await act(async () => fireEvent.press(screen.getByText('この手数料にする')));
    expect(feeRatioFor('ethereum')).toBe(0.8);
    // 0.8 × (1.2 × 10 + 1) gwei = 10.4 gwei.
    expect(screen.getByText('約 0.000218 ETH')).toBeTruthy();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(signedFee()).toMatchObject({ maxFeePerGas: 10_400_000_000n, maxPriorityFeePerGas: 800_000_000n, likelyFee: 21000n * 10_400_000_000n });
  });
});

describe('a fee that could not be read (audit A4-I121)', () => {
  const LINE = '見積もれませんでした';

  it('a tap asks again, each time; read, it is shown and can be sent with', async () => {
    mockQuote.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
    await open();
    await act(async () => fireEvent.press(screen.getByText(LINE)));
    expect(mockQuote).toHaveBeenCalledTimes(2);
    await act(async () => fireEvent.press(screen.getByText(LINE)));
    expect(screen.queryByText(LINE)).toBeNull();
    expect(screen.getByText('約 0.000231 ETH')).toBeTruthy();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockSendNow).toHaveBeenCalledTimes(1);
  });

  it('back on the standard endpoint, the fee is read again; not when the owner said no', async () => {
    await open();
    mockAuthorize.mockResolvedValueOnce(false);
    await act(async () => mockStandard.press!());
    expect(mockSetRpc).not.toHaveBeenCalled();
    expect(mockQuote).toHaveBeenCalledTimes(1);
    await act(async () => mockStandard.press!());
    expect(mockSetRpc).toHaveBeenCalledWith('ethereum', null);
    expect(mockQuote).toHaveBeenCalledTimes(2);
  });
});

// Audit A4-J195: the screen left open for minutes went on showing, and then signed, the fee of when it was opened.
describe('the fee of a screen that is left open (audit A4-J195)', () => {
  /** What the estimate answers with at a base fee of `gwei` (a tip of 1 gwei). */
  const market = (gwei: bigint, gas = 21_000n) =>
    priced({ gas, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, maxFee: 0n, likelyFee: 0n, market: { baseFee: gwei * GWEI, tip: GWEI, tipCap: 2n * GWEI } }, 1);
  const MOVED = '手数料の相場が変わりました。';
  let ms = 0;
  beforeEach(() => {
    ms = 1_000_000;
    setClockSource({ wall: () => 0, mono: () => ({ boot: 'a', ms }) });
    // (Only what looks at the fee's age: the frames of the screen's motions are left to run as they do.)
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
  });
  afterEach(() => {
    jest.useRealTimers();
    setClockSource(null);
    mockQuote.mockReset();
    mockQuote.mockImplementation(async (q: unknown) => q);
  });
  /** The time that passes with the screen in front. */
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
  const slide = async () => {
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
  };

  it('is worked out anew about once a minute, at the ratio chosen; the old one stays until the new one is there', async () => {
    getSettingsStore().set('feeRatios', { ethereum: 1.5 });
    await open();
    await pass(60);
    expect(mockQuote).toHaveBeenCalledTimes(1);
    let answer: (q: unknown) => void = () => {};
    mockQuote.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    await pass(10);
    expect(mockQuote).toHaveBeenCalledTimes(2);
    expect(screen.getByText('約 0.000241 ETH')).toBeTruthy();
    await act(async () => answer(market(20n)));
    expect(screen.queryByText('約 0.000241 ETH')).toBeNull();
    expect(screen.getByText('約 0.000451 ETH')).toBeTruthy();
    expect(screen.queryByText(MOVED)).toBeNull();
    await slide();
    expect(signedFee()).toMatchObject({ maxFeePerGas: 37_500_000_000n, maxPriorityFeePerGas: 1_500_000_000n });
    // Sent: nothing more is asked.
    const asked = mockQuote.mock.calls.length;
    await pass(180);
    expect(mockQuote).toHaveBeenCalledTimes(asked);
  });

  it('nothing answers: the one on the row stays, and is asked for again a minute later', async () => {
    await open();
    mockQuote.mockRejectedValue(new Error('offline'));
    await pass(125);
    expect(mockQuote).toHaveBeenCalledTimes(2);
    expect(screen.getByText('約 0.000231 ETH')).toBeTruthy();
    expect(screen.queryByText('見積もれませんでした')).toBeNull();
  });

  it('not while the fee sheet is open', async () => {
    await open();
    await act(async () => fireEvent.press(screen.getByTestId('fee-row')));
    await pass(120);
    expect(mockQuote).toHaveBeenCalledTimes(1);
  });

  it('swiped with one that got old while the app was away, still enough: signed as it is shown', async () => {
    await open();
    away(300);
    mockQuote.mockResolvedValue(market(10n));
    await slide();
    expect(mockQuote).toHaveBeenCalledTimes(2);
    expect(signedFee()).toMatchObject({ maxFeePerGas: 13n * GWEI });
  });

  it('not enough any more: nothing is signed nor asked, the new fee is on the row with a word, and the next swipe signs it', async () => {
    await open();
    away(300);
    mockNeedsAuth.value = true;
    mockQuote.mockResolvedValue(market(20n));
    await slide();
    expect(mockSendNow).not.toHaveBeenCalled();
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockStores.history.get()).toEqual([]);
    expect(screen.getByText(MOVED)).toBeTruthy();
    expect(screen.getByText('約 0.000441 ETH')).toBeTruthy();
    await slide();
    expect(signedFee()).toMatchObject({ maxFeePerGas: 25n * GWEI });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(MOVED)).toBeNull();
  });

  it('the PIN left open for minutes meanwhile: the same after it', async () => {
    await open();
    mockNeedsAuth.value = true;
    mockAuthorize.mockImplementationOnce(async () => {
      away(300);
      return true;
    });
    mockQuote.mockResolvedValue(market(20n));
    await slide();
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockSendNow).not.toHaveBeenCalled();
    expect(screen.getByText(MOVED)).toBeTruthy();
  });

  it('old, and no answer at the swipe: nothing is signed, and the row says that it could not be worked out', async () => {
    await open();
    away(300);
    mockQuote.mockRejectedValue(new Error('offline'));
    await slide();
    expect(mockSendNow).not.toHaveBeenCalled();
    expect(screen.getByText('見積もれませんでした')).toBeTruthy();
  });

  // The double tap asks for the PIN before the swipe is confirmed: the row goes on being worked out anew behind it, and
  // what is confirmed then is the fee of the double tap.
  describe('by a screen reader (audit A4-J211)', () => {
    /** On the screen for `before` seconds, then a double tap, and the PIN open for `pin` seconds with the price at `now`. */
    const doubleTap = async (before: number, pin: number, now: unknown) => {
      mockReader.on = true;
      await open();
      await pass(before);
      mockQuote.mockResolvedValue(now);
      let yes: (x: boolean) => void = () => {};
      mockAuthorize.mockImplementationOnce(() => new Promise<boolean>((r) => (yes = r)));
      await act(async () => {
        fireEvent(screen.getByLabelText('スワイプで送る'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
      });
      expect(mockAuthorize).toHaveBeenCalledTimes(1);
      await pass(pin);
      await act(async () => yes(true));
      await act(async () => {});
    };

    it('the price far up, and the row worked out anew behind the PIN: the old fee is not signed, and the next double tap signs the new one', async () => {
      await doubleTap(50, 20, market(20n));
      expect(mockSendNow).not.toHaveBeenCalled();
      expect(screen.getByText(MOVED)).toBeTruthy();
      expect(screen.getByText('約 0.000441 ETH')).toBeTruthy();
      await act(async () => {
        fireEvent(screen.getByLabelText('スワイプで送る'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
      });
      await act(async () => {});
      expect(signedFee()).toMatchObject({ maxFeePerGas: 25n * GWEI });
    });

    it('still enough: the fee of the double tap is signed', async () => {
      await doubleTap(50, 20, market(10n, 22_000n));
      expect(signedFee()).toMatchObject({ maxFeePerGas: 13n * GWEI });
      expect(screen.queryByText(MOVED)).toBeNull();
    });

    it('no older than a minute: signed at once, nothing asked', async () => {
      await doubleTap(20, 20, market(20n));
      expect(mockQuote).toHaveBeenCalledTimes(1);
      expect(signedFee()).toMatchObject({ maxFeePerGas: 13n * GWEI });
    });
  });

  it('closed while it is looked at again: nothing is sent', async () => {
    await open();
    away(300);
    let answer: (q: unknown) => void = () => {};
    mockQuote.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    await slide();
    await screen.unmount();
    await act(async () => answer(market(10n)));
    expect(mockSendNow).not.toHaveBeenCalled();
  });
});
