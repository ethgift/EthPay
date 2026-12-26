/**
 * Home's last page (the owner's request of 2026-12-16, docs/TOKEN_LIST.md): after the last currency, the major tokens
 * not on the owner's list, those held first, with a search by ticker. Its rows take the place of send / receive and
 * the latest sends; a row goes to トークンの追加 (and back to Home). The balances are read when the page is reached,
 * not again on every swipe. Home with what it reads replaced; the carousel is a row of buttons and its current page.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/index';
import { MAJOR_PAGE_ROWS, MAJOR_ROWS_PER_FRAME } from '@/components/wallet/MajorTokens';
import { forgetMajorTokens, majorTokens, majorTokensIfRead } from '@/core/tokens/majorList';
import { customToken, tokensFor } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { resetMajorBalances } from '@/wallet/majorState';
import { openingCover } from '@/wallet/openingCover';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: (...a: unknown[]) => mockPush(...a) }), useFocusEffect: () => {} }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { wallets: [], active: null }, startBackup: jest.fn() }),
  getAccountsStore: () => ({ takeRenamed: () => null }),
}));
// A public development address (Hardhat/Foundry), no real funds.
jest.mock('@/core/accounts/accounts', () => ({
  ...jest.requireActual('@/core/accounts/accounts'),
  activeAccount: () => ({ address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', name: 'Main', icon: 'wallet', color: 'blue' }),
  phraseToBackUp: () => null,
}));
jest.mock('@/wallet/networkState', () => ({ takeNetworksNotice: () => false }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS: N } = jest.requireActual('@/core/chain/networks');
  const { shownTokens, useTokenPrefs } = jest.requireActual('@/wallet/tokenState');
  const none: never[] = [];
  const history = { get: () => none, subscribe: () => () => {}, takeNotice: () => false };
  return {
    FEE_GAS_RESERVE: 1n,
    getHistoryStore: () => history,
    getClient: () => ({}),
    useBalances: () => ({ balances: {}, status: 'ok', refreshing: false, refresh: jest.fn() }),
    useGasPrice: () => null,
    useNetwork: () => [N.ethereum],
    useTokens: () => {
      useTokenPrefs();
      return shownTokens('ethereum');
    },
  };
});
jest.mock('@/wallet/txActivity', () => {
  const none: never[] = [];
  return { useActivity: () => none };
});
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
jest.mock('@/components/wallet/WeakPinSheet', () => ({ WeakPinSheet: () => null }));
jest.mock('@/components/wallet/BioChangedSheet', () => ({ BioChangedSheet: () => null }));
jest.mock('@/components/wallet/ActiveChangedSheet', () => ({ ActiveChangedSheet: () => null }));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/components/wallet/InProgressCard', () => ({ InProgressCard: () => null }));
jest.mock('@/components/wallet/TokenHalo', () => ({ TokenHalo: () => null }));
jest.mock('@/components/wallet/BalanceCard', () => ({ BalanceCard: () => null }));
jest.mock('@/components/wallet/A11yNotice', () => ({ A11yBand: () => null, A11ySheet: () => null }));
type MockCarouselProps = {
  items: unknown[];
  index: number;
  onIndexChange: (n: number) => void;
  itemLabel: (x: unknown) => string;
  renderItem: (x: unknown, i: number) => React.ReactNode;
};
jest.mock('@/components/motion/Carousel', () => {
  const { Pressable: P, Text: T, View: V } = jest.requireActual('react-native');
  return {
    useCarouselOffset: () => null,
    Carousel: (p: MockCarouselProps) => (
      <V>
        {p.items.map((item, i) => (
          <P key={i} accessibilityRole="button" accessibilityLabel={`page ${p.itemLabel(item)}`} onPress={() => p.onIndexChange(i)}>
            <T>{p.itemLabel(item)}</T>
          </P>
        ))}
        {p.renderItem(p.items[p.index], p.index)}
      </V>
    ),
  };
});
const mockRead = jest.fn();
jest.mock('@/core/tokens/majorBalances', () => ({ readMajorBalances: (...a: unknown[]) => mockRead(...a) }));

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
const LIST = majorTokens('ethereum');
const USDT = LIST.find((t) => t.symbol === 'USDT')!;
const USDC = LIST.find((t) => t.symbol === 'USDC')!;
const rows = () => screen.getAllByLabelText(/を追加する。残高/).map((n) => String(n.props.accessibilityLabel).split('（')[0]);

beforeEach(() => {
  jest.clearAllMocks();
  getTokenStore().update(() => NO_TOKEN_PREFS);
  resetMajorBalances();
  mockRead.mockResolvedValue({ [USDT.key]: 2_000_000n });
});

it('has one more page after the last currency, and reads nothing until it is reached', async () => {
  await renderWithTheme(<HomeScreen />);
  const pages = screen.getAllByLabelText(/^page /).map((n) => n.props.accessibilityLabel);
  expect(pages).toEqual([...tokensFor('ethereum').map((t) => `page ${t.symbol}`), 'page 主なトークン']);
  expect(screen.getByLabelText('送る')).toBeTruthy();
  expect(mockRead).not.toHaveBeenCalled();
});

it('shows the list in place of send and receive, held first; a row goes to トークンの追加 with its address', async () => {
  await renderWithTheme(<HomeScreen />);
  await press(screen.getByLabelText('page 主なトークン'));
  expect(mockRead).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText('送る')).toBeNull();
  // The page's dot and its card.
  expect(screen.getAllByText('主なトークン')).toHaveLength(2);
  expect(screen.getByText(`まだ追加していない ${LIST.length} 種類`)).toBeTruthy();
  expect(screen.getByText('残高のあるもの 1')).toBeTruthy();
  // Rows come in a few a frame, from the top.
  await waitFor(() => expect(rows()[0]).toBe('USDT'));
  await press(screen.getByLabelText(/^USDT（Tether）を追加する。残高 2\s/));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/manage/token-add', params: { address: USDT.address, from: 'home' } });
});

it('does not read again when swiped away and back; a pull reads again', async () => {
  await renderWithTheme(<HomeScreen />);
  await press(screen.getByLabelText('page 主なトークン'));
  await press(screen.getByLabelText('page ETH'));
  expect(screen.getByLabelText('送る')).toBeTruthy();
  await press(screen.getByLabelText('page 主なトークン'));
  expect(mockRead).toHaveBeenCalledTimes(1);
  // Pulled: the scroll that holds the screen, found up from what is on it.
  let scroll = screen.getByLabelText('ティッカーで探す') as { props: Record<string, unknown>; parent: unknown } | null;
  while (scroll && !scroll.props.refreshControl) scroll = scroll.parent as typeof scroll;
  await act(async () => (scroll?.props.refreshControl as { props: { onRefresh: () => void } }).props.onRefresh());
  expect(mockRead).toHaveBeenCalledTimes(2);
});

it('searches by ticker', async () => {
  await renderWithTheme(<HomeScreen />);
  await press(screen.getByLabelText('page 主なトークン'));
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('ティッカーで探す'), 'usdc');
  });
  await waitFor(() => expect(rows()).toEqual(['USDC']));
});

it('leaves only the tickers that start with what is typed, keeping the rows drawn for when it is cleared', async () => {
  mockRead.mockResolvedValue({});
  await renderWithTheme(<HomeScreen />);
  await press(screen.getByLabelText('page 主なトークン'));
  await waitFor(() => expect(rows()).toHaveLength(MAJOR_PAGE_ROWS));
  const first = screen.getByLabelText(new RegExp(`^${LIST[0].symbol}（`));
  const withW = LIST.filter((t) => t.symbol.toUpperCase().startsWith('W')).map((t) => t.symbol);
  expect(withW.length).toBeGreaterThan(0);
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('ティッカーで探す'), 'w');
  });
  await waitFor(() => expect(rows()).toEqual(withW.slice(0, MAJOR_PAGE_ROWS)));
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('ティッカーで探す'), '');
  });
  // The first rows are back at once, the same rows, not drawn again.
  expect(rows()).toHaveLength(MAJOR_PAGE_ROWS);
  expect(screen.getByLabelText(new RegExp(`^${LIST[0].symbol}（`))).toBe(first);
});

it('leaves out a token the owner added; no page once every one is', async () => {
  getTokenStore().update((p) => ({ ...p, custom: [customToken('ethereum', USDC.address, 'USDC', 6)] }));
  await renderWithTheme(<HomeScreen />);
  await press(screen.getByLabelText('page 主なトークン'));
  expect(screen.getByText(`まだ追加していない ${LIST.length - 1} 種類`)).toBeTruthy();
  await act(async () => {
    getTokenStore().update((p) => ({ ...p, custom: LIST.map((t) => customToken('ethereum', t.address, t.symbol, t.decimals)) }));
  });
  expect(screen.queryByLabelText('page 主なトークン')).toBeNull();
  // Back on the cards: the last currency, with send and receive.
  expect(screen.getByLabelText('送る')).toBeTruthy();
});

it('counts one whose row was changed outside the app as not added: it is to be added again (J14)', async () => {
  getTokenStore().update((p) => ({ ...p, custom: [{ ...customToken('ethereum', USDC.address, 'USDC', 8), unsure: true }] }));
  await renderWithTheme(<HomeScreen />);
  await press(screen.getByLabelText('page 主なトークン'));
  expect(screen.getByText(`まだ追加していない ${LIST.length} 種類`)).toBeTruthy();
});

it('draws the list ahead, hidden, while the last currency shows; reaching the page only shows it', async () => {
  await renderWithTheme(<HomeScreen />);
  const SEARCH = 'ティッカーで探す';
  // Far from the last page: nothing of the list.
  expect(screen.queryByLabelText(SEARCH, { includeHiddenElements: true })).toBeNull();
  const last = tokensFor('ethereum').at(-1)!;
  await press(screen.getByLabelText(`page ${last.symbol}`));
  // Beside it: drawn, but hidden (no room taken, out of a screen reader's reach), and send and receive still there.
  const field = screen.getByLabelText(SEARCH, { includeHiddenElements: true });
  expect(screen.queryByLabelText(SEARCH)).toBeNull();
  expect(screen.getByLabelText('送る')).toBeTruthy();
  // Its balances are not read for a list nobody sees yet.
  expect(mockRead).not.toHaveBeenCalled();
  await press(screen.getByLabelText('page 主なトークン'));
  // The same list, shown; send and receive hidden, not taken away.
  expect(screen.getByLabelText(SEARCH)).toBe(field);
  expect(screen.queryByLabelText('送る')).toBeNull();
  expect(screen.getByLabelText('送る', { includeHiddenElements: true })).toBeTruthy();
  expect(mockRead).toHaveBeenCalledTimes(1);
});

it('fills the list from the top, a few rows a frame, up to its first rows', async () => {
  // Nothing held: every row is a plain one, so the count is the list's alone.
  mockRead.mockResolvedValue({});
  await renderWithTheme(<HomeScreen />);
  await press(screen.getByLabelText('page 主なトークン'));
  expect(screen.queryAllByLabelText(/を追加する。残高/).length).toBeLessThan(MAJOR_PAGE_ROWS);
  await waitFor(() => expect(rows()).toHaveLength(MAJOR_PAGE_ROWS));
  // The first rows came first: the order is the list's own.
  expect(rows().slice(0, MAJOR_ROWS_PER_FRAME)).toEqual(LIST.slice(0, MAJOR_ROWS_PER_FRAME).map((t) => t.symbol));
});

describe('after the PIN (the owner\'s report of 2026-12-17: seconds of a black screen on a slow phone)', () => {
  it('does not read the list itself: the cards come first, the last page once the list has been read', async () => {
    forgetMajorTokens();
    await renderWithTheme(<HomeScreen />);
    // Drawn without it: the currencies' cards only.
    expect(screen.queryByLabelText('page 主なトークン')).toBeNull();
    expect(screen.getByLabelText('送る')).toBeTruthy();
    // Read a few rows at a time meanwhile, then the page is there, the same list as read at once.
    await waitFor(() => expect(screen.getByLabelText('page 主なトークン')).toBeTruthy());
    expect(majorTokensIfRead('ethereum')).toEqual(LIST);
  });

  it('takes the cover from the lock screen away once it has drawn', async () => {
    openingCover.raise();
    expect(openingCover.get()).toBe(true);
    await renderWithTheme(<HomeScreen />);
    await waitFor(() => expect(openingCover.get()).toBe(false));
  });
});
