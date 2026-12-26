import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { useEffect, useState, type ComponentProps } from 'react';
import { Dimensions } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import type { Hex } from 'viem';

import { ToastProvider } from '@/components/motion/Toast';
import type { TxRecord } from '@/core/activity/activity';
import { renderWithTheme } from '@/test/render';
import { currentNotices, focusTx, pushNotice, resetTxNotice, setTxNavigator } from '@/wallet/txNotice';

import { dayLabel, WalletSheet } from '../WalletSheet';

const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;

const mockAuthorize = jest.fn(async (_prompt: string, _action?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ accounts: { accounts: [], wallets: [] } }) }));
jest.mock('@/wallet/chainState', () => ({
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, explorer: 'https://etherscan.io' }, () => {}],
  useTokens: () => [],
  useBalances: () => ({ balances: {} }),
}));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));

let mockList: TxRecord[] = [];
const mockPrice = { gas: 60_000n, maxFeePerGas: 50_000_000_000n, maxPriorityFeePerGas: 2_000_000_000n, maxFee: 3_000_000_000_000_000n };
const mockQuote = jest.fn(async (..._a: unknown[]) => mockPrice);
const mockReplace = jest.fn(async (..._a: unknown[]) => 'ok');
const mockCancel = jest.fn((..._a: unknown[]) => true);
const mockSameAgain = jest.fn(async (..._a: unknown[]): Promise<string | null> => 'accepted');
/** The ids whose kept call has no good HMAC (audit L30). */
const mockUnsealed = new Set<string>();
jest.mock('@/wallet/txActivity', () => ({
  useActivity: () => mockList,
  keptCall: (r: TxRecord) => (r.state === 'sent' && !r.cancelHash && !mockUnsealed.has(r.id) ? (r.call ?? null) : null),
  quoteReplacement: (...a: unknown[]) => mockQuote(...a),
  replaceTx: (...a: unknown[]) => mockReplace(...a),
  cancelWaiting: (...a: unknown[]) => mockCancel(...a),
  sendSameAgain: (...a: unknown[]) => mockSameAgain(...a),
}));

const at = new Date(2026, 11, 8, 14, 2).getTime();
const tx = (p: Partial<TxRecord> & { id: string }): TxRecord => ({ network: 'ethereum', from: ME, fn: 'approve', site: 'bitcoinu.org', at, state: 'waiting', hashes: [], ...p });
const out = tx({ id: 'out', state: 'sent', nonce: 41, hashes: [hash(1)], fee: { gas: '60000', maxFeePerGas: '1', maxPriorityFeePerGas: '1' }, call: { to: ME, value: '0' } });
const waiting = tx({ id: 'wait', fn: 'claim', site: 'app.example', at: at + 180_000 });

const account = { id: 'a1', name: 'アドレス 1', address: ME, icon: 'person', color: 'blue' };
const sheet = (over: Partial<ComponentProps<typeof WalletSheet>> = {}) => (
  <ToastProvider>
    <WalletSheet
      visible
      onClose={() => {}}
      host="bitcoinu.org"
      connected={ME}
      account={account as unknown as ComponentProps<typeof WalletSheet>['account']}
      onSelect={() => {}}
      onConnect={async () => true}
      onDisconnect={() => 0}
      onQuit={() => {}}
      onOpenLink={() => {}}
      {...over}
    />
  </ToastProvider>
);
/** The sheet, drawn again whenever `again()` is called: for a list that changes under it. */
let again: () => void = () => {};
function Live(props: { over?: Partial<ComponentProps<typeof WalletSheet>> }) {
  const [, set] = useState(0);
  useEffect(() => {
    again = () => set((n) => n + 1);
  }, []);
  return sheet(props.over);
}
/** The overview has been measured: the history is laid out to its height. */
const measured = () => fireEvent(screen.getByTestId('wallet-page'), 'layout', { nativeEvent: { layout: { height: 500 } } });
/** To the history page, by its bar at the top (it is kept from a screen reader until it is the page in view). */
const toHistory = async () => {
  await measured();
  await fireEvent.press(screen.getByRole('tab', { name: '履歴' }));
};
/** A drag across the sheet: to the left for a negative distance; `speed` is how fast the finger was on letting go. */
const drag = async (dx: number, speed = 0) => {
  await act(async () => {
    fireGestureHandler(getByGestureTestId('wallet-pages'), [
      { state: State.BEGAN, translationX: 0 },
      { state: State.ACTIVE, translationX: dx / 2 },
      { state: State.ACTIVE, translationX: dx },
      { state: State.END, translationX: dx, velocityX: speed },
    ]);
  });
};
const selected = () => screen.getAllByRole('tab').map((x) => x.props.accessibilityState?.selected);

describe('WalletSheet: transactions in progress', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockList = [];
    mockUnsealed.clear();
  });

  it('shows no list while nothing is in progress', async () => {
    mockList = [tx({ id: 'd', state: 'done', nonce: 1, hashes: [hash(9)], mined: hash(9) })];
    await renderWithTheme(sheet());
    expect(screen.queryByText(/進行中/)).toBeNull();
  });

  it('lists the one that is out first, with its link, then the ones waiting, without one', async () => {
    const elsewhere = tx({ id: 'poly', network: 'polygon', state: 'sent', nonce: 3, hashes: [hash(5)] });
    const someoneElse = tx({ id: 'other', from: '0x00000000000000000000000000000000000000bb' });
    mockList = [waiting, out, elsewhere, someoneElse];
    const onOpenLink = jest.fn();
    await renderWithTheme(sheet({ onOpenLink }));
    expect(screen.getByText('進行中 2')).toBeTruthy();
    const rows = screen.getAllByTestId(/^tx-/);
    expect(rows.map((r) => r.props.testID)).toEqual(['tx-out', 'tx-wait']);
    expect(rows[0].props.accessibilityLabel).toBe('approve、bitcoinu.org、14:02、番号 41、発信済');
    expect(rows[1].props.accessibilityLabel).toBe('claim、app.example、14:05、発信待ち');
    expect(within(rows[0]).getByText('#41')).toBeTruthy();
    // Only the one that is out has the flowing fill, which swells and shrinks; none of its words are part of that.
    const fill = within(rows[0]).getByTestId('out-fill');
    expect(within(fill).queryByText(/./)).toBeNull();
    expect(within(rows[1]).queryByTestId('out-fill')).toBeNull();
    // Only what has been sent has a page to look at.
    expect(within(rows[1]).queryByRole('link')).toBeNull();
    await fireEvent.press(within(rows[0]).getByRole('link'));
    expect(onOpenLink).toHaveBeenCalledWith(`https://etherscan.io/tx/${hash(1)}`);
  });

  it('offers to speed up or cancel one that is out, each with the most it can cost', async () => {
    mockList = [out];
    await renderWithTheme(sheet());
    await fireEvent.press(screen.getByTestId('tx-out'));
    await act(async () => {});
    expect(mockQuote).toHaveBeenCalledWith('out', 'faster');
    expect(mockQuote).toHaveBeenCalledWith('out', 'cancel');
    expect(screen.getAllByText('手数料は最大 0.003 ETH')).toHaveLength(2);
    // What would be signed again is said first (audit L30).
    expect(screen.getByText('0 ETH を送る')).toBeTruthy();
    expect(screen.getByText('相手 0xf39F d6e5 1aad 88F6 F4ce 6aB8 8272 79cf fFb9 2266')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: '手数料を上げて速くする' }));
    expect(mockAuthorize).toHaveBeenCalledWith('この取引を、手数料を上げて送り直します。', 'tx.faster');
    expect(mockReplace).toHaveBeenCalledWith('out', 'faster', mockPrice, expect.anything());
    // The card closes when it is done.
    expect(screen.queryByRole('button', { name: '手数料を上げて速くする' })).toBeNull();

    await fireEvent.press(screen.getByTestId('tx-out'));
    await act(async () => {});
    await fireEvent.press(screen.getByRole('button', { name: 'オンチェーンキャンセル' }));
    expect(mockReplace).toHaveBeenLastCalledWith('out', 'cancel', mockPrice, expect.anything());
  });

  it('offers only another cancel once a cancel is out', async () => {
    mockList = [{ ...out, hashes: [hash(1), hash(2)], cancelHash: hash(2) }];
    await renderWithTheme(sheet());
    expect(screen.getByTestId('tx-out').props.accessibilityLabel).toMatch(/取り消し中$/);
    await fireEvent.press(screen.getByTestId('tx-out'));
    await act(async () => {});
    expect(screen.queryByRole('button', { name: '手数料を上げて速くする' })).toBeNull();
    expect(screen.getByRole('button', { name: 'もう一度キャンセルを送る' })).toBeTruthy();
  });

  it('offers only the cancel for a call that is not the one this app sent (audit L30)', async () => {
    mockList = [out];
    mockUnsealed.add('out');
    await renderWithTheme(sheet());
    await fireEvent.press(screen.getByTestId('tx-out'));
    await act(async () => {});
    expect(screen.queryByRole('button', { name: '手数料を上げて速くする' })).toBeNull();
    expect(screen.getByText('この取引は速くできません。キャンセルはできます。')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'オンチェーンキャンセル' }));
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenLastCalledWith('out', 'cancel', mockPrice, expect.anything());
  });

  it('calls one that no RPC said it has 確認中, and offers its page and the very same bytes again, as well as speeding up and cancelling (audit M10)', async () => {
    const unknown = { ...out, delivery: 'unknown' as const, raws: { [hash(1)]: '0x02aa' as Hex } };
    mockList = [unknown];
    const onOpenLink = jest.fn();
    await renderWithTheme(sheet({ onOpenLink }));
    expect(screen.getByTestId('tx-out').props.accessibilityLabel).toBe('approve、bitcoinu.org、14:02、番号 41、確認中');
    await fireEvent.press(screen.getByTestId('tx-out'));
    await act(async () => {});
    expect(screen.getByText('もう一度送らないでください。届いていることがあります。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '手数料を上げて速くする' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'オンチェーンキャンセル' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: '同じものを送り直す' }));
    await act(async () => {});
    expect(mockSameAgain).toHaveBeenCalledWith('out');
    expect(screen.getByText('同じものを送り直しました')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'くわしく見る' }));
    expect(onOpenLink).toHaveBeenCalledWith(`https://etherscan.io/tx/${hash(1)}`);
  });

  it('offers no sending again for one whose bytes this app did not keep (saved by an older version)', async () => {
    mockList = [{ ...out, delivery: 'unknown' as const }];
    await renderWithTheme(sheet());
    await fireEvent.press(screen.getByTestId('tx-out'));
    await act(async () => {});
    expect(screen.queryByRole('button', { name: '同じものを送り直す' })).toBeNull();
    expect(screen.getByRole('button', { name: 'くわしく見る' })).toBeTruthy();
  });

  it('names the network the transaction is on in the card, first (D99, audit A2-M6)', async () => {
    mockList = [out, waiting];
    await renderWithTheme(sheet());
    await fireEvent.press(screen.getByTestId('tx-out'));
    await act(async () => {});
    expect(screen.getByText('Ethereum　bitcoinu.org　14:02　#41　発信済')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: '閉じる' }));
    await fireEvent.press(screen.getByTestId('tx-wait'));
    expect(screen.getByText('Ethereum　app.example　14:05　発信待ち')).toBeTruthy();
  });

  it('takes back one that is waiting, which costs nothing', async () => {
    mockList = [out, waiting];
    await renderWithTheme(sheet());
    await fireEvent.press(screen.getByTestId('tx-wait'));
    expect(screen.getByText(/手数料はかかりません/)).toBeTruthy();
    expect(mockQuote).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'キャンセル' }));
    expect(mockCancel).toHaveBeenCalledWith('wait');
    expect(screen.queryByRole('button', { name: 'キャンセル' })).toBeNull();
  });
});

describe('WalletSheet: the history page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockList = [];
  });

  it('has two bars at the top of the sheet in place of the handle, the wallet first', async () => {
    await renderWithTheme(sheet());
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((x) => x.props.accessibilityLabel)).toEqual(['ウォレット', '履歴']);
    expect(selected()).toEqual([true, false]);
    await fireEvent.press(tabs[1]);
    expect(selected()).toEqual([false, true]);
    // A pane of the overview has one handle again.
    await fireEvent.press(screen.getAllByRole('tab')[0]);
    await fireEvent.press(screen.getByLabelText(/Ethereum。変える/));
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
  });

  it('turns the page with a quick flick to the side, however short', async () => {
    await renderWithTheme(sheet());
    await drag(-40, -900);
    expect(selected()).toEqual([false, true]);
    await drag(40, 900);
    expect(selected()).toEqual([true, false]);
  });

  it('turns the page on a slow drag only past the middle', async () => {
    const { width } = Dimensions.get('window');
    await renderWithTheme(sheet());
    await drag(-width * 0.3);
    expect(selected()).toEqual([true, false]);
    await drag(-width * 0.6);
    expect(selected()).toEqual([false, true]);
    await drag(width * 0.3);
    expect(selected()).toEqual([false, true]);
    await drag(width * 0.6);
    expect(selected()).toEqual([true, false]);
  });

  it('lists what is finished, newest first, with how each ended', async () => {
    const now = Date.now();
    mockList = [
      out,
      tx({ id: 'a', state: 'done', nonce: 40, hashes: [hash(3)], mined: hash(3), fn: 'transfer', at: now - 60_000 }),
      tx({ id: 'b', state: 'failed', nonce: 39, hashes: [hash(4)], mined: hash(4), fn: 'stake', at: now - 120_000 }),
      tx({ id: 'c', state: 'cancelled', fn: 'mint', at: now - 180_000 }),
      tx({ id: 'd', state: 'lost', fn: 'burn', at: now - 240_000, site: null }),
    ];
    const onOpenLink = jest.fn();
    await renderWithTheme(sheet({ onOpenLink }));
    await toHistory();
    const page = within(screen.getByTestId('history-page'));
    const rows = page.getAllByTestId(/^tx-/);
    expect(rows.map((r) => r.props.testID)).toEqual(['tx-a', 'tx-b', 'tx-c', 'tx-d']);
    expect(rows.map((r) => String(r.props.accessibilityLabel).split('、').pop())).toEqual(['完了', '失敗', '取り消し', '送れず']);
    // A send made in the app itself has no site: it is the app's.
    expect(rows[3].props.accessibilityLabel).toContain('EthPay');
    // What never went out has no page to look at.
    expect(within(rows[2]).queryByRole('link')).toBeNull();
    await fireEvent.press(within(rows[1]).getByRole('link'));
    expect(onOpenLink).toHaveBeenCalledWith(`https://etherscan.io/tx/${hash(4)}`);
    // A finished one is only looked at.
    expect(rows[0].props.accessibilityRole).not.toBe('button');
  });

  it('says so when nothing is finished yet', async () => {
    await renderWithTheme(sheet());
    // Not there for a screen reader while the wallet's page is the one in view.
    expect(screen.queryByText('終わったトランザクションは、まだありません')).toBeNull();
    await toHistory();
    expect(screen.getByText('終わったトランザクションは、まだありません')).toBeTruthy();
  });

  it('names the day: today, yesterday, then the date', () => {
    const now = new Date(2026, 11, 8, 9, 0).getTime();
    expect(dayLabel(new Date(2026, 11, 8, 0, 5).getTime(), now)).toBe('きょう');
    expect(dayLabel(new Date(2026, 11, 7, 23, 55).getTime(), now)).toBe('きのう');
    expect(dayLabel(new Date(2026, 11, 6, 12, 0).getTime(), now)).toBe('12月6日');
  });
});

describe('WalletSheet: a transaction ends while the sheet is open', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetTxNotice();
    mockList = [];
  });
  afterEach(async () => {
    await act(async () => resetTxNotice());
  });

  it('keeps the row a moment, in the colour of how it ended, before closing it', async () => {
    mockList = [out, waiting];
    await renderWithTheme(<Live />);
    expect(screen.getByText('進行中 2')).toBeTruthy();
    mockList = [{ ...out, state: 'done', mined: hash(1) }, waiting];
    await act(async () => again());
    // No longer counted, still shown: as finished, and not something to tap.
    expect(screen.getByText('進行中 1')).toBeTruthy();
    const closing = within(screen.getByTestId('closing-out')).getByTestId('tx-out');
    expect(closing.props.accessibilityLabel).toBe('approve、bitcoinu.org、14:02、番号 41、完了');
    expect(closing.props.accessibilityRole).not.toBe('button');
    expect(within(closing).queryByTestId('out-fill')).toBeNull();
    expect(screen.getByTestId('tx-wait').props.accessibilityRole).toBe('button');
  });

  it('does not show a closing row for one that was already over when the sheet opened', async () => {
    mockList = [{ ...out, state: 'done', mined: hash(1) }];
    await renderWithTheme(<Live />);
    expect(screen.queryByTestId('closing-out')).toBeNull();
    expect(screen.queryByText(/進行中/)).toBeNull();
  });

  it('shows the notice of it in the sheet too, and a tap on it turns the sheet to the history with that row lit', async () => {
    const done = { ...out, state: 'done' as const, mined: hash(1) };
    mockList = [done];
    const go = jest.fn();
    setTxNavigator(go);
    await renderWithTheme(<Live />);
    await measured();
    await act(async () => pushNotice(done));
    // (The sheet is the only thing a screen reader is given while it is open; the notice is spoken, not focused.)
    const notice = () => screen.getByTestId('notice-out', { includeHiddenElements: true });
    expect(notice().props.accessibilityLabel).toBe('approve 完了。履歴を見る');
    // Here the way is the app's own (no browser screen in this test): the sheet is put away and the history screen opens.
    await screen.unmount();
    const onClose = jest.fn();
    await renderWithTheme(<Live over={{ onClose }} />);
    await fireEvent.press(notice());
    expect(onClose).toHaveBeenCalled();
    expect(go).toHaveBeenCalledWith(expect.objectContaining({ id: 'out' }));
    expect(currentNotices()).toHaveLength(0);
  });

  it('turns to the history, with the row lit, when a notice led here', async () => {
    const done = { ...out, state: 'done' as const, mined: hash(1) };
    mockList = [done, tx({ id: 'old', state: 'done', nonce: 40, hashes: [hash(2)], mined: hash(2), at: at - 1000 })];
    await renderWithTheme(<Live />);
    await measured();
    expect(selected()).toEqual([true, false]);
    await act(async () => focusTx('out'));
    expect(selected()).toEqual([false, true]);
    const page = within(screen.getByTestId('history-page'));
    expect(within(page.getByTestId('tx-out')).getByTestId('lit-ring')).toBeTruthy();
    expect(within(page.getByTestId('tx-old')).queryByTestId('lit-ring')).toBeNull();
  });

  it('opens on the history when a notice led to it before it was open', async () => {
    const done = { ...out, state: 'done' as const, mined: hash(1) };
    mockList = [done];
    await act(async () => focusTx('out'));
    await renderWithTheme(<Live />);
    expect(selected()).toEqual([false, true]);
  });
});
