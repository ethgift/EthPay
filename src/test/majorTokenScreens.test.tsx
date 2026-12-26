/**
 * The major tokens on the screens (the owner's request of 2026-12-16, docs/TOKEN_LIST.md): the picker that トークンを
 * 追加 opens first, the caution on トークンの追加 for a token that reads as a major one, and the way back to Home when
 * adding began on Home's last page.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import TokenAddScreen from '@/app/manage/token-add';
import TokenAmountScreen from '@/app/manage/token-amount';
import TokenPickScreen from '@/app/manage/token-pick';
import TokensScreen from '@/app/manage/tokens';
import { MAJOR_PAGE_ROWS } from '@/components/wallet/MajorTokens';
import { majorTokens } from '@/core/tokens/majorList';
import { customToken } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { resetMajorBalances } from '@/wallet/majorState';
import { tokenDraft } from '@/wallet/tokenDraft';
import { getTokenStore, NO_TOKEN_PREFS, removeToken } from '@/wallet/tokenState';

const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: (...a: unknown[]) => mockRouter.push(...a),
    back: () => mockRouter.back(),
    dismissTo: (...a: unknown[]) => mockRouter.dismissTo(...a),
    canGoBack: () => true,
  }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => mockParams,
  Redirect: () => null,
}));
let mockParams: { address?: string; from?: string } = {};
const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (text: string) => mockToast.show(text) }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [{ id: 'ethereum', name: 'Ethereum' }, jest.fn()], getClient: () => ({}) }));
jest.mock('@/wallet/protectedStores', () => ({ getLimitsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
jest.mock('@/wallet/tokenSiteState', () => ({ useTokenSite: () => null, foundTokenSite: () => null }));
// A public development address (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ accounts: { wallets: [], active: null } }) }));
jest.mock('@/core/accounts/accounts', () => ({ activeAccount: () => ({ address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', name: 'Main' }) }));
const mockAuthorize = jest.fn(async (_prompt: string, action?: string | string[]) => {
  if (action) jest.requireActual('@/wallet/authGate').grant(action);
  return true;
});
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
const mockInfo: { found: unknown } = { found: null };
jest.mock('@/core/tokens/info', () => ({ readTokenInfo: async () => mockInfo.found }));
const mockRead = jest.fn();
jest.mock('@/core/tokens/majorBalances', () => ({ readMajorBalances: (...a: unknown[]) => mockRead(...a) }));

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
const type = async (el: Parameters<typeof fireEvent.changeText>[0], text: string) => {
  await act(async () => {
    fireEvent.changeText(el, text);
  });
};

const LIST = majorTokens('ethereum');
const USDC = LIST.find((t) => t.symbol === 'USDC')!;
const USDT = LIST.find((t) => t.symbol === 'USDT')!;
const LINK = LIST.find((t) => t.symbol === 'LINK')!;
// A public development address (Hardhat/Foundry): no token there.
const FAKE = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
/** The tickers of the rows, in order. */
const rows = () => screen.getAllByLabelText(/を追加する。残高/).map((n) => String(n.props.accessibilityLabel).split('（')[0]);

beforeEach(() => {
  jest.clearAllMocks();
  getTokenStore().update(() => NO_TOKEN_PREFS);
  tokenDraft.clear();
  resetMajorBalances();
  mockInfo.found = null;
  mockParams = {};
  mockRead.mockResolvedValue({ [LINK.key]: 3n * 10n ** 18n, [USDT.key]: 12_500_000n });
});

describe('7-9 トークンを追加', () => {
  it('opens the major tokens first', async () => {
    await renderWithTheme(<TokensScreen />);
    await press(screen.getByText('トークンを追加'));
    expect(mockRouter.push).toHaveBeenCalledWith('/manage/token-pick');
  });
});

describe('7-8 ⓪ the major tokens', () => {
  it('shows what the address holds first, then A to Z, with ticker, name, address and balance; reads once', async () => {
    await renderWithTheme(<TokenPickScreen />);
    await act(async () => {});
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(mockRead.mock.calls[0][1]).toBe(ME);
    // Held: LINK and USDT, A to Z; then the rest from A. Rows come in a few a frame, from the top.
    await waitFor(() => expect(rows().length).toBeGreaterThanOrEqual(3));
    expect(rows().slice(0, 3)).toEqual(['LINK', 'USDT', LIST.filter((t) => t !== LINK && t !== USDT)[0].symbol]);
    expect(screen.getByLabelText(/^USDT（Tether）を追加する。残高 12\.5\sアドレス 0x\w{6}…\w{6}$/)).toBeTruthy();
    expect(screen.getByText(`${USDT.address.slice(0, 8)}…${USDT.address.slice(-6)}`)).toBeTruthy();
    // A long list draws its first rows, a few each frame from the top, and more on request (or scrolled to its end).
    await waitFor(() => expect(rows()).toHaveLength(MAJOR_PAGE_ROWS));
    await press(screen.getByText(`もっと見る（あと ${LIST.length - MAJOR_PAGE_ROWS}）`));
    await waitFor(() => expect(rows()).toHaveLength(MAJOR_PAGE_ROWS * 2));
  });

  it('leaves out a token the owner added, also a hidden one', async () => {
    getTokenStore().update((p) => ({ ...p, custom: [customToken('ethereum', USDC.address, 'USDC', 6)], hidden: [`ethereum:${USDC.address.toLowerCase()}`] }));
    await renderWithTheme(<TokenPickScreen />);
    await type(screen.getByLabelText('ティッカーで探す'), 'usd');
    await waitFor(() => expect(rows()).toContain('USDT'));
    expect(rows()).not.toContain('USDC');
  });

  it('offers one again whose row was changed outside the app: 7-9 says to add it again from here (J14)', async () => {
    getTokenStore().update((p) => ({ ...p, custom: [{ ...customToken('ethereum', USDC.address, 'USDC', 8), unsure: true }] }));
    await renderWithTheme(<TokenPickScreen />);
    await type(screen.getByLabelText('ティッカーで探す'), 'usdc');
    await waitFor(() => expect(rows()).toEqual(['USDC']));
  });

  it('searches by ticker, and says when nothing is found', async () => {
    await renderWithTheme(<TokenPickScreen />);
    await type(screen.getByLabelText('ティッカーで探す'), 'usdc');
    await waitFor(() => expect(rows()).toEqual(['USDC']));
    await type(screen.getByLabelText('ティッカーで探す'), 'qqqq');
    expect(screen.getByText('「qqqq」のトークンは一覧にありません')).toBeTruthy();
  });

  it('goes on to ① with the token’s address; a token not on the list by its address', async () => {
    await renderWithTheme(<TokenPickScreen />);
    await type(screen.getByLabelText('ティッカーで探す'), 'usdc');
    await press(await screen.findByLabelText(/^USDC（USDC）を追加する/));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/manage/token-add', params: { address: USDC.address } });
    await press(screen.getByText('一覧にないトークンを追加'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/manage/token-add');
  });

  it('puts back a listed currency taken off the list', async () => {
    removeToken('ethereum:COINU');
    await renderWithTheme(<TokenPickScreen />);
    await press(screen.getByLabelText('COINU を一覧に戻す'));
    expect(getTokenStore().get().removed).toEqual([]);
    expect(mockToast.show).toHaveBeenCalledWith('COINU を一覧に戻しました');
  });

  it('says so when the balances could not be read, and reads again on request', async () => {
    mockRead.mockRejectedValueOnce(new Error('down'));
    await renderWithTheme(<TokenPickScreen />);
    await act(async () => {});
    await press(screen.getByText('残高を読めませんでした　もう一度'));
    expect(mockRead).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('残高を読めませんでした　もう一度')).toBeNull();
  });
});

describe('7-8 ① a token from the list is checked as one typed by hand', () => {
  it('reads the contract: what it says is what is added, with no caution for the list’s own token', async () => {
    mockParams = { address: USDC.address };
    mockInfo.found = { address: USDC.address, name: 'USD Coin', symbol: 'USDC', decimals: 6 };
    await renderWithTheme(<TokenAddScreen />);
    await act(async () => {});
    expect(screen.getByDisplayValue(USDC.address)).toBeTruthy();
    expect(screen.getByText('USD Coin')).toBeTruthy();
    expect(screen.queryByTestId('not-major')).toBeNull();
    await press(screen.getByText('つぎへ'));
    expect(tokenDraft.get()).toMatchObject({ symbol: 'USDC', decimals: 6, address: USDC.address });
  });

  it('cautions that a "USDC" at another address is not the list’s USDC', async () => {
    mockInfo.found = { address: FAKE, name: 'USD Coin', symbol: 'ＵＳＤＣ', decimals: 6 };
    await renderWithTheme(<TokenAddScreen />);
    await type(screen.getByLabelText('トークンのコントラクトアドレス'), FAKE);
    await act(async () => {});
    expect(screen.getByTestId('not-major')).toBeTruthy();
    expect(screen.getByText(`主なトークンの一覧の USDC（${USDC.address.slice(0, 8)}…${USDC.address.slice(-6)}）とは、別のアドレスのトークンです。偽物かもしれません。`)).toBeTruthy();
  });

  // Audit A4-I35: the code behind some of the list's tokens can be changed with one key; at an address on the list,
  // nothing was said of it.
  it('cautions that a token of the list calls itself something else now, by both names', async () => {
    const base = LIST.find((t) => t.symbol === 'BASE')!;
    mockParams = { address: base.address };
    mockInfo.found = { address: base.address, name: 'USD Coin', symbol: 'USDC', decimals: 9 };
    await renderWithTheme(<TokenAddScreen />);
    await act(async () => {});
    expect(screen.getByText('主なトークンの一覧では BASE ですが、いまは USDC と名乗っています。')).toBeTruthy();
    expect(screen.queryByTestId('not-major')).toBeNull();
  });

  it('says nothing of one whose contract never spelled itself as the list does (aETHc says ankrETH)', async () => {
    const aeth = LIST.find((t) => t.symbol === 'aETHc')!;
    expect(aeth.says).toBe('ankrETH');
    mockParams = { address: aeth.address };
    mockInfo.found = { address: aeth.address, name: 'Ankr Staked ETH', symbol: 'ankrETH', decimals: 18 };
    await renderWithTheme(<TokenAddScreen />);
    await act(async () => {});
    expect(screen.getByText('ankrETH')).toBeTruthy();
    expect(screen.queryByTestId('renamed-major')).toBeNull();
  });

  it('one of the list that now calls itself JPYC has the red warning alone', async () => {
    const base = LIST.find((t) => t.symbol === 'BASE')!;
    mockParams = { address: base.address };
    mockInfo.found = { address: base.address, name: 'JPY Coin', symbol: 'JPYC', decimals: 9 };
    await renderWithTheme(<TokenAddScreen />);
    await act(async () => {});
    expect(screen.getByText('これは JPYC ではありません')).toBeTruthy();
    expect(screen.queryByTestId('renamed-major')).toBeNull();
  });

  it('a listed currency’s lookalike keeps its own red warning, not this caution', async () => {
    mockInfo.found = { address: FAKE, name: 'JPY Coin', symbol: 'JPYC', decimals: 18 };
    await renderWithTheme(<TokenAddScreen />);
    await type(screen.getByLabelText('トークンのコントラクトアドレス'), FAKE);
    await act(async () => {});
    expect(screen.getByText('これは JPYC ではありません')).toBeTruthy();
    expect(screen.queryByTestId('not-major')).toBeNull();
  });
});

describe('the way back', () => {
  const addThrough = async (from?: string) => {
    mockParams = { address: USDC.address, ...(from ? { from } : {}) };
    mockInfo.found = { address: USDC.address, name: 'USD Coin', symbol: 'USDC', decimals: 6 };
    const add = await renderWithTheme(<TokenAddScreen />);
    await act(async () => {});
    await press(screen.getByText('つぎへ'));
    await add.unmount();
    const amount = await renderWithTheme(<TokenAmountScreen />);
    await press(screen.getByText('追加する'));
    await act(async () => {});
    await amount.unmount();
  };

  it('to Home, when adding began on Home’s last page', async () => {
    await addThrough('home');
    expect(mockAuthorize).toHaveBeenCalledWith('USDC を追加します。', 'token.add');
    expect(getTokenStore().get().custom.map((t) => t.symbol)).toEqual(['USDC']);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');
  });

  it('a “USDC” that is not the list’s: the question gives its address and reads the warning again (C290)', async () => {
    mockParams = { address: FAKE };
    mockInfo.found = { address: FAKE, name: 'USD Coin', symbol: 'USDC', decimals: 6 };
    const add = await renderWithTheme(<TokenAddScreen />);
    await act(async () => {});
    await press(screen.getByText('つぎへ'));
    await add.unmount();
    const amount = await renderWithTheme(<TokenAmountScreen />);
    await press(screen.getByText('追加する'));
    await act(async () => {});
    await amount.unmount();
    expect(mockAuthorize.mock.calls.at(-1)).toEqual([
      expect.stringMatching(/^一覧にないトークン「USDC」（0x[0-9a-fA-F]{8}…[0-9a-fA-F]{8}）を追加します。$/),
      'token.add',
      { warning: expect.stringContaining('とは、別のアドレスのトークンです。偽物かもしれません。') },
    ]);
  });

  it('to 7-9 otherwise', async () => {
    await addThrough();
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/manage/tokens');
  });
});
