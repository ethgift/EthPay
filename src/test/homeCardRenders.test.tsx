/**
 * Swiping Home's currency cards redraws only what depends on the card showing (the owner's report of 2026-12-17:
 * on an old 32-bit phone the part under the cards came late after a swipe). Moving from one card to the next must
 * not draw again the Home screen itself, the cards that did not change, or the latest sends; the 発行・償還 button,
 * the dots and 送る still follow the card. Home with what it reads replaced, with the real carousel.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/index';
import { renderWithTheme } from '@/test/render';

const mockHome = jest.fn();
const mockCard = jest.fn();
const mockRow = jest.fn();

jest.mock('@/wallet/networkState', () => ({ takeNetworksNotice: () => false }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }), useFocusEffect: () => {} }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { wallets: [], active: null }, startBackup: jest.fn() }),
  getAccountsStore: () => ({ takeRenamed: () => null }),
}));
jest.mock('@/core/accounts/accounts', () => ({
  ...jest.requireActual('@/core/accounts/accounts'),
  activeAccount: () => ({ address: '0x1111111111111111111111111111111111111111', name: 'A', walletId: 'w', index: 0, color: 'blue', icon: 'wallet' }),
  phraseToBackUp: () => null,
}));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  const { shownTokens, useTokenPrefs } = jest.requireActual('@/wallet/tokenState');
  const hash = (n: number) => `0x${String(n).repeat(64)}`;
  const sends = [1, 2, 3].map((n) => ({
    hash: hash(n),
    network: 'ethereum',
    tokenId: 'ethereum:ETH',
    from: '0x1111111111111111111111111111111111111111',
    to: '0x2222222222222222222222222222222222222222',
    amount: '1000000000000000',
    at: Date.now() - n * 60_000,
    status: 'confirmed',
  }));
  const history = { get: () => sends, subscribe: () => () => {}, takeNotice: () => false };
  const balances = { 'ethereum:JPYC': 10n ** 18n, 'ethereum:ETH': 10n ** 18n };
  const ok = { balances, status: 'ok', refreshing: false, refresh: () => Promise.resolve() };
  return {
    FEE_GAS_RESERVE: 1n,
    getHistoryStore: () => history,
    useBalances: () => ok,
    useGasPrice: () => null,
    useNetwork: () => [NETWORKS.ethereum],
    // Called once each time Home itself is drawn.
    useTokens: () => {
      mockHome();
      useTokenPrefs();
      return shownTokens('ethereum');
    },
  };
});
jest.mock('@/wallet/txActivity', () => {
  const none: never[] = [];
  return { useActivity: () => none };
});
jest.mock('@/wallet/majorState', () => {
  const none = { balances: null, status: 'ok', refresh: () => Promise.resolve() };
  // The list as read at once (the lock screen reads it ahead in the app).
  return { useMajorBalances: () => none, useMajorTokens: (n: string) => jest.requireActual('@/core/tokens/majorList').majorTokens(n) };
});
jest.mock('@/wallet/sponsoredWatch', () => {
  const none: never[] = [];
  return { useWaitingPayments: () => none };
});
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
jest.mock('@/wallet/tokenPicture', () => ({ useTokenPicture: () => null }));
// Each latest-send row reads its time once each time it is drawn.
jest.mock('@/core/format/time', () => {
  const actual = jest.requireActual('@/core/format/time');
  return {
    ...actual,
    sentAgo: (...a: Parameters<typeof actual.sentAgo>) => {
      mockRow();
      return actual.sentAgo(...a);
    },
  };
});
jest.mock('@/components/wallet/BalanceCard', () => ({
  BalanceCard: (p: { token: { id: string } }) => {
    mockCard(p.token.id);
    return null;
  },
}));
jest.mock('@/components/wallet/MajorTokens', () => ({
  MAJOR_COLOR: jest.requireActual('@/components/wallet/MajorTokens').MAJOR_COLOR,
  MajorListCard: () => null,
  MajorTokenList: () => null,
}));
jest.mock('@/components/wallet/JpycExSheet', () => ({ JpycExSheet: () => null }));
jest.mock('@/components/wallet/WeakPinSheet', () => ({ WeakPinSheet: () => null }));
jest.mock('@/components/wallet/BioChangedSheet', () => ({ BioChangedSheet: () => null }));
jest.mock('@/components/wallet/ActiveChangedSheet', () => ({ ActiveChangedSheet: () => null }));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/components/wallet/TokenHalo', () => ({ TokenHalo: () => null }));
jest.mock('@/components/wallet/A11yNotice', () => ({ A11yBand: () => null, A11ySheet: () => null }));

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
const dot = (symbol: string) => screen.getByRole('button', { name: symbol });

/** Home, with the carousel given a width (as the phone's layout does) so its cards are drawn. */
async function home() {
  await renderWithTheme(<HomeScreen />);
  let box = dot('ETH') as { props: Record<string, unknown>; parent: unknown } | null;
  while (box && !box.props.onLayout) box = box.parent as typeof box;
  await act(async () => {
    fireEvent(box as never, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 411, height: 300 } } });
  });
  // Every card and every latest send is there before the swipe.
  expect(mockCard).toHaveBeenCalledWith('ethereum:JPYC');
  expect(mockCard).toHaveBeenCalledWith('ethereum:ETH');
  expect(mockRow).toHaveBeenCalled();
  jest.clearAllMocks();
}

const counts = () => ({ home: mockHome.mock.calls.length, cards: mockCard.mock.calls.length, rows: mockRow.mock.calls.length });

it('a move to the next card draws again neither Home, nor the cards, nor the latest sends', async () => {
  await home();
  expect(screen.getByRole('button', { name: '発行・償還' })).toBeTruthy();
  await press(dot('ETH'));
  expect(counts()).toEqual({ home: 0, cards: 0, rows: 0 });
  // What depends on the card did follow it: the dot, and the JPYC-only button is gone.
  expect(screen.getByRole('button', { name: 'ETH', selected: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'JPYC', selected: false })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '発行・償還' })).toBeNull();
  expect(screen.getByRole('button', { name: '送る' })).toBeTruthy();
});

it('and back again: the JPYC-only button returns, still nothing else drawn again', async () => {
  await home();
  await press(dot('ETH'));
  await press(dot('JPYC'));
  expect(counts()).toEqual({ home: 0, cards: 0, rows: 0 });
  expect(screen.getByRole('button', { name: '発行・償還' })).toBeTruthy();
});

it('keeps the JPYC-only button drawn while another card shows: a swipe only hides it and shows it again', async () => {
  await home();
  const shown = screen.getByRole('button', { name: '発行・償還' });
  await press(dot('ETH'));
  // Hidden (no room taken, out of a screen reader's reach), but the same button, not made again.
  expect(screen.queryByRole('button', { name: '発行・償還' })).toBeNull();
  expect(screen.getByRole('button', { name: '発行・償還', includeHiddenElements: true })).toBe(shown);
  await press(dot('JPYC'));
  expect(screen.getByRole('button', { name: '発行・償還' })).toBe(shown);
});

it('sends from the card showing after a swipe', async () => {
  const { sendDraft } = jest.requireActual<typeof import('@/wallet/sendDraft')>('@/wallet/sendDraft');
  await home();
  await press(dot('ETH'));
  await press(screen.getByRole('button', { name: '送る' }));
  expect(sendDraft.get().tokenId).toBe('ethereum:ETH');
});

it('receives in the currency of the card showing, for every card and after moving both ways (owner, 2026-12-17)', async () => {
  const { shownTokens } = jest.requireActual<typeof import('@/wallet/tokenState')>('@/wallet/tokenState');
  const { sendDraft } = jest.requireActual<typeof import('@/wallet/sendDraft')>('@/wallet/sendDraft');
  const tokens = shownTokens('ethereum');
  expect(tokens.length).toBeGreaterThan(1);
  await home();
  // Forwards through every card, then back again.
  const order = [...tokens, ...[...tokens].reverse()];
  for (const token of order) {
    await press(dot(token.symbol));
    mockPush.mockClear();
    await press(screen.getByRole('button', { name: '受け取る' }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/receive', params: { token: token.id } });
    // Sending and the QR scan follow the same card.
    await press(screen.getByRole('button', { name: '送る' }));
    expect(sendDraft.get().tokenId).toBe(token.id);
    sendDraft.reset();
    await press(screen.getByRole('button', { name: 'QR' }));
    expect(sendDraft.get().tokenId).toBe(token.id);
    expect(mockPush).toHaveBeenLastCalledWith('/scan');
  }
});
