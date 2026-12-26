import { act, fireEvent, screen } from '@testing-library/react-native';

import TokenAddScreen from '@/app/manage/token-add';
import TokenOptionsScreen from '@/app/manage/token-options';
import TokensScreen from '@/app/manage/tokens';
import { customToken, findToken } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { tokenDraft } from '@/wallet/tokenDraft';
import { allTokens, getTokenStore, NO_TOKEN_PREFS, removeToken } from '@/wallet/tokenState';

/**
 * 7-9 トークンの管理 and the screens of 7-8 トークンの追加 that changed with
 * it: one 編集 per token, also for the listed currencies; the address and
 * the note; taking a listed currency off the list and putting it back.
 */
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
let mockParams: { address?: string } = {};
const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (text: string) => mockToast.show(text) }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [{ id: 'ethereum', name: 'Ethereum' }, jest.fn()], getClient: () => ({}) }));
const mockLimits = { update: jest.fn() };
jest.mock('@/wallet/protectedStores', () => ({ getLimitsStore: () => ({ update: (fn: unknown) => mockLimits.update(fn) }) }));
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
const mockSite: { found: string | null } = { found: null };
jest.mock('@/wallet/tokenSiteState', () => ({
  useTokenSite: (t: { id: string; symbol: string }) => (t.id.endsWith(`:${t.symbol}`) ? null : mockSite.found),
  foundTokenSite: (id: string) => (id.includes(':0x') ? mockSite.found : null),
}));
/** パスワード認証: the owner confirms (and the change gets its leave, as authorize() gives it) unless a test says not. */
const mockAuth = { says: true };
const mockAuthorize = jest.fn(async (_prompt: string, action?: string | string[]) => {
  if (mockAuth.says && action) jest.requireActual('@/wallet/authGate').grant(action);
  return mockAuth.says;
});
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockInfo: { found: unknown } = { found: null };
jest.mock('@/core/tokens/info', () => ({ readTokenInfo: async () => mockInfo.found }));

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
const symbols = () => allTokens('ethereum').map((t) => t.symbol);

beforeEach(() => {
  jest.clearAllMocks();
  getTokenStore().update(() => NO_TOKEN_PREFS);
  tokenDraft.clear();
  mockInfo.found = null;
  mockSite.found = null;
  mockAuth.says = true;
});

describe('7-9 トークンの管理', () => {
  it('an added token whose row was changed outside the app says so, and how to put it right (audit A4-L30)', async () => {
    const token = { ...customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'USDC', 8), unsure: true as const };
    getTokenStore().update((p) => ({ ...p, custom: [token] }));
    await renderWithTheme(<TokensScreen />);
    expect(screen.getByTestId('token-unsure').props.children).toBe('このトークンの設定が、アプリの外で書き換えられました。「トークンを追加」から、もう一度追加してください。');
    getTokenStore().update((p) => ({ ...p, custom: [] }));
  });

  it("puts the network's own currency first, and gives every other token one 編集", async () => {
    await renderWithTheme(<TokensScreen />);
    expect(screen.getAllByText(/^(ETH|JPYC|COINU)$/).map((n) => n.props.children)).toEqual(['ETH', 'JPYC', 'COINU']);
    expect(screen.getByLabelText('JPYC の編集')).toBeTruthy();
    expect(screen.getByLabelText('COINU の編集')).toBeTruthy();
    expect(screen.queryByLabelText('ETH の編集')).toBeNull();
    expect(screen.queryByLabelText('ETH をホームに出す')).toBeNull();
    // Under each symbol: its note, which is its name until the owner writes one.
    expect(screen.getByText('Ether')).toBeTruthy();
    expect(screen.getByText('JPY Coin')).toBeTruthy();
    expect(screen.getByText('コイヌ')).toBeTruthy();
    expect(screen.queryByText('手数料に使うので、いつも表示します')).toBeNull();
    // What used to be two links on the row are inside 編集 now.
    expect(screen.queryByText('一覧から消す')).toBeNull();
    expect(screen.queryByText('アイコンと色')).toBeNull();
  });

  it('edits a listed currency: its letter starts from its own sign, and an address and a note can be written down', async () => {
    await renderWithTheme(<TokensScreen />);
    await press(screen.getByLabelText('JPYC の編集'));
    expect(screen.getByText('アイコンと色')).toBeTruthy();
    expect(screen.getByText('URL とメモ')).toBeTruthy();
    // JPYC shows its official symbol (2026-12-17): the letter is offered once the owner prefers it to the logo.
    expect(screen.queryByLabelText('アイコンの文字（空なら ¥）')).toBeNull();
    await press(screen.getByLabelText('ロゴを使う'));
    expect(screen.getByLabelText('アイコンの文字（空なら ¥）')).toBeTruthy();
    await press(screen.getByLabelText('ロゴを使う'));
    // The note starts as the currency's name.
    expect(screen.getByLabelText('メモ').props.value).toBe('JPY Coin');
    // Nothing changed yet: nothing to save.
    await press(screen.getByText('保存する'));
    expect(mockToast.show).not.toHaveBeenCalled();

    await type(screen.getByLabelText('URL（公式サイトなど）'), 'http://example.com');
    expect(screen.getByText('https:// で始まるアドレスを入れてください')).toBeTruthy();
    await press(screen.getByText('保存する'));
    expect(mockToast.show).not.toHaveBeenCalled();

    await type(screen.getByLabelText('URL（公式サイトなど）'), 'example.com/jpyc');
    await type(screen.getByLabelText('メモ'), '円のお金');
    await press(screen.getByLabelText('ロゴを使う'));
    await type(screen.getByLabelText('アイコンの文字（空なら ¥）'), '円');
    await press(screen.getByLabelText('色 140'));
    await press(screen.getByText('保存する'));
    // A new URL and note: confirmed once the sheet has gone (D137, audit A2-L41).
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledWith('JPYC の URL を example.com にします。メモも変えます。', 'token.note');
    expect(mockToast.show).toHaveBeenCalledWith('保存しました');
    expect(allTokens('ethereum')[0]).toMatchObject({ id: 'ethereum:JPYC', mark: '円', hue: 140, noImage: true, url: 'https://example.com/jpyc', memo: '円のお金' });

    // The row shows the note, and opens the address in the app's browser.
    expect(screen.getByText('円のお金')).toBeTruthy();
    await press(screen.getByLabelText('JPYC のサイトを開く'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/web', params: { url: 'https://example.com/jpyc', open: expect.any(String) } });
  });

  it('hides the letter while the logo is used: COINU', async () => {
    await renderWithTheme(<TokensScreen />);
    await press(screen.getByLabelText('COINU の編集'));
    expect(screen.queryByLabelText('アイコンの文字（空なら C）')).toBeNull();
    await press(screen.getByLabelText('ロゴを使う'));
    expect(screen.getByLabelText('アイコンの文字（空なら C）')).toBeTruthy();
    await press(screen.getByText('保存する'));
    expect(allTokens('ethereum')[1]).toMatchObject({ id: 'ethereum:COINU', noImage: true });
  });

  it('takes a listed currency off the list only after asking once more', async () => {
    await renderWithTheme(<TokensScreen />);
    await press(screen.getByLabelText('JPYC の編集'));
    await press(screen.getByText('一覧から消す'));
    expect(screen.getByText('JPYC を一覧から消しますか？')).toBeTruthy();
    expect(screen.getByText('持っている残高は、なくなりません。「トークンを追加」から、いつでも戻せます。')).toBeTruthy();
    expect(symbols()).toEqual(['JPYC', 'COINU', 'ETH']);
    await press(screen.getByText('やめる'));
    expect(symbols()).toEqual(['JPYC', 'COINU', 'ETH']);

    await press(screen.getByText('一覧から消す'));
    await press(screen.getByText('消す'));
    expect(symbols()).toEqual(['COINU', 'ETH']);
    expect(mockLimits.update).toHaveBeenCalledTimes(1);
    expect(mockToast.show).toHaveBeenCalledWith('JPYC を一覧から消しました');
    expect(screen.queryByLabelText('JPYC の編集')).toBeNull();
  });

  it('reads the name of a token added before names were kept, and shows it as its note', async () => {
    // A public development address (Hardhat/Foundry), no real funds.
    const added = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18);
    getTokenStore().update((p) => ({ ...p, custom: [added] }));
    mockInfo.found = { address: added.address, name: 'True USD', symbol: 'TUSD', decimals: 18 };
    await renderWithTheme(<TokensScreen />);
    await act(async () => {});
    expect(screen.getByText('True USD')).toBeTruthy();
    expect(screen.queryByText('追加したトークン')).toBeNull();
    expect(allTokens('ethereum').find((t) => t.id === added.id)).toMatchObject({ name: 'True USD' });
  });

  it('offers the address the public list gives, and keeps it only once the owner has seen it', async () => {
    // A public development address (Hardhat/Foundry), no real funds.
    const added = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18, {}, 'True USD');
    getTokenStore().update((p) => ({ ...p, custom: [added] }));
    mockSite.found = 'https://tusd.example';
    const saved = () => allTokens('ethereum').find((t) => t.id === added.id)!;
    await renderWithTheme(<TokensScreen />);
    await press(screen.getByLabelText('TUSD の編集'));
    expect(screen.getByLabelText('URL（公式サイトなど）').props.value).toBe('https://tusd.example');
    expect(screen.getByText(/公開リスト（Trust Wallet）で見つかった URL です。/)).toBeTruthy();

    // Another colour saved without the second page having been in front: the address is not slipped in.
    await press(screen.getByLabelText('色 140'));
    await press(screen.getByText('保存する'));
    expect(saved()).toMatchObject({ hue: 140 });
    expect('url' in saved()).toBe(false);
    // Only the colour: nothing asked (D137).
    expect(mockAuthorize).not.toHaveBeenCalled();

    // With the second page in front, the address found is there to be saved.
    await press(screen.getByLabelText('TUSD の編集'));
    await press(screen.getByText('URL とメモ'));
    await press(screen.getByText('保存する'));
    expect(saved()).toMatchObject({ url: 'https://tusd.example' });
    expect('memo' in saved()).toBe(false);
    // The URL the public list gave, taken as it was: nothing asked (D137).
    expect(mockAuthorize).not.toHaveBeenCalled();

    // The list says which domain 「サイトを開く」 goes to (audit A4-L5).
    expect(screen.getByText('サイトを開く')).toBeTruthy();
    expect(screen.getByText('tusd.example')).toBeTruthy();

    // Once the token has an address of its own, nothing is offered over it; deleting it stays deleted on save.
    await press(screen.getByLabelText('TUSD の編集'));
    expect(screen.queryByText(/公開リスト（Trust Wallet）で見つかった URL です。/)).toBeNull();
    await type(screen.getByLabelText('URL（公式サイトなど）'), '');
    await press(screen.getByText('保存する'));
    expect('url' in saved()).toBe(false);
    // Deleting it is a change of the URL: asked.
    expect(mockAuthorize).toHaveBeenCalledWith('TUSD の URL を消します。', 'token.note');
  });

  it('changes neither URL nor note when the owner does not confirm; the sheet went first, as for an address\'s name (D137, audit A2-L41)', async () => {
    mockAuth.says = false;
    await renderWithTheme(<TokensScreen />);
    await press(screen.getByLabelText('JPYC の編集'));
    await type(screen.getByLabelText('メモ'), '公式の受け取り口');
    await press(screen.getByText('保存する'));
    expect(mockAuthorize).toHaveBeenCalledWith('JPYC のメモを変えます。', 'token.note');
    // Closed before the question (a no leaves nothing open), and nothing saved.
    expect(screen.queryByText('保存する')).toBeNull();
    expect(mockToast.show).not.toHaveBeenCalled();
    expect(allTokens('ethereum')[0]).toEqual(findToken('ethereum:JPYC'));
    expect(screen.queryByText('公式の受け取り口')).toBeNull();
  });

  it('says of a token the owner added that it needs its address to come back', async () => {
    // A public development address (Hardhat/Foundry), no real funds.
    const added = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18);
    getTokenStore().update((p) => ({ ...p, custom: [added] }));
    await renderWithTheme(<TokensScreen />);
    await press(screen.getByLabelText('TUSD の編集'));
    expect(screen.getByLabelText('アイコンの文字（空なら T）')).toBeTruthy();
    await press(screen.getByText('一覧から消す'));
    expect(screen.getByText('持っている残高は、なくなりません。もう一度使うには、アドレスを入れて追加し直します。')).toBeTruthy();
    await press(screen.getByText('消す'));
    expect(symbols()).toEqual(['JPYC', 'COINU', 'ETH']);
  });

  it('says of a major token that it can be added again from the list; of a fake with its symbol, that it needs its address (audit A4-I81)', async () => {
    // USDC's public contract on Ethereum, on the bundled list; and another contract that calls itself USDC.
    const usdc = customToken('ethereum', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USDC', 6);
    const fake = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'USDC', 6);
    getTokenStore().update((p) => ({ ...p, custom: [usdc, fake] }));
    await renderWithTheme(<TokensScreen />);
    const [first, second] = [0, 1].map((i) => () => screen.getAllByLabelText('USDC の編集')[i]);
    await press(first());
    await press(screen.getByText('一覧から消す'));
    expect(screen.getByText('持っている残高は、なくなりません。「トークンを追加」の一覧から、もう一度足せます。')).toBeTruthy();
    await press(screen.getByText('やめる'));
    await press(screen.getByText('キャンセル'));
    await press(second());
    await press(screen.getByText('一覧から消す'));
    expect(screen.getByText('持っている残高は、なくなりません。もう一度使うには、アドレスを入れて追加し直します。')).toBeTruthy();
  });
});

describe('7-8 トークンの追加', () => {
  it('offers a listed currency that was taken off the list, and puts it back', async () => {
    await renderWithTheme(<TokenAddScreen />);
    expect(screen.queryByText('一覧から消した通貨')).toBeNull();
    await act(async () => removeToken('ethereum:COINU'));
    expect(screen.getByText('一覧から消した通貨')).toBeTruthy();
    await press(screen.getByLabelText('COINU を一覧に戻す'));
    expect(symbols()).toEqual(['JPYC', 'COINU', 'ETH']);
    expect(mockToast.show).toHaveBeenCalledWith('COINU を一覧に戻しました');
    expect(screen.queryByText('一覧から消した通貨')).toBeNull();
  });

  it('puts a listed currency back when its address is typed, instead of adding it by hand', async () => {
    const jpyc = findToken('ethereum:JPYC')!;
    removeToken(jpyc.id);
    mockInfo.found = { address: jpyc.address, name: 'JPY Coin', symbol: 'JPYC', decimals: 18 };
    await renderWithTheme(<TokenAddScreen />);
    await type(screen.getByLabelText('トークンのコントラクトアドレス'), jpyc.address as string);
    await act(async () => {});
    expect(screen.getByText('一覧から消した通貨です')).toBeTruthy();
    await press(screen.getByText('一覧に戻す'));
    expect(symbols()).toEqual(['JPYC', 'COINU', 'ETH']);
    expect(getTokenStore().get().custom).toEqual([]);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/manage/tokens');
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('says in red that a token whose symbol reads as JPYC is not JPYC, and marks it once added (audit L11)', async () => {
    const FAKE = '0x00000000000000000000000000000000000000cc';
    // Full-width letters.
    mockInfo.found = { address: FAKE, name: 'JPY Coin', symbol: String.fromCodePoint(0xff2a, 0xff30, 0xff39, 0xff23), decimals: 18 };
    await renderWithTheme(<TokenAddScreen />);
    await type(screen.getByLabelText('トークンのコントラクトアドレス'), FAKE);
    await act(async () => {});
    expect(screen.getByText('これは JPYC ではありません')).toBeTruthy();
    expect(screen.getByText('名前が JPYC と同じか、よく似ています。アプリが知っている JPYC とは、別のアドレスのトークンです。')).toBeTruthy();
    await press(screen.getByText('つぎへ'));
    expect(tokenDraft.get()).toMatchObject({ symbol: 'JPYC', imitates: 'JPYC', note: '偽物の可能性' });
  });

  it('opened after a payment in a token that is not registered: the address is in, and its own checks are made (audit M15)', async () => {
    const FAKE = '0x00000000000000000000000000000000000000cc';
    mockParams = { address: FAKE };
    mockInfo.found = { address: FAKE, name: 'JPY Coin', symbol: 'JPYC', decimals: 18 };
    try {
      await renderWithTheme(<TokenAddScreen />);
      await act(async () => {});
      expect(screen.getByDisplayValue(FAKE)).toBeTruthy();
      expect(screen.getByText('これは JPYC ではありません')).toBeTruthy();
      // Nothing is added until the owner goes on through the steps.
      expect(getTokenStore().get().custom).toEqual([]);
    } finally {
      mockParams = {};
    }
  });

  it('takes nothing but an address from what it was opened with', async () => {
    mockParams = { address: 'javascript:alert(1)' };
    try {
      await renderWithTheme(<TokenAddScreen />);
      expect(screen.getByLabelText('トークンのコントラクトアドレス').props.value).toBe('');
    } finally {
      mockParams = {};
    }
  });

  it('marks an added token that reads as a listed currency in the list (audit L11)', async () => {
    getTokenStore().update((p) => ({ ...p, custom: [customToken('ethereum', '0x00000000000000000000000000000000000000cc', 'JPYC', 18)] }));
    await renderWithTheme(<TokensScreen />);
    expect(screen.getByText('偽物の可能性：JPYC ではありません')).toBeTruthy();
  });

  it('③ takes an address and a note, or nothing, and does not go on with an address it cannot keep', async () => {
    // A public development address (Hardhat/Foundry), no real funds.
    tokenDraft.set(customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18));
    await renderWithTheme(<TokenOptionsScreen />);
    expect(screen.getByText(/入れなくてもかまいません。/)).toBeTruthy();
    // No name beyond the symbol, nothing on the public list: the note starts as the app's own line, the address empty.
    expect(screen.getByLabelText('メモ').props.value).toBe('追加したトークン');
    expect(screen.getByLabelText('URL（公式サイトなど）').props.value).toBe('');
    await type(screen.getByLabelText('URL（公式サイトなど）'), 'ftp://example.com');
    await press(screen.getByText('つぎへ'));
    expect(mockRouter.push).not.toHaveBeenCalled();

    await type(screen.getByLabelText('URL（公式サイトなど）'), 'https://example.com');
    await type(screen.getByLabelText('メモ'), 'ためし');
    expect(tokenDraft.get()).toMatchObject({ url: 'https://example.com', memo: 'ためし' });
    await press(screen.getByText('つぎへ'));
    expect(mockRouter.push).toHaveBeenCalledWith('/manage/token-amount');
  });

  it('③ can be passed with nothing typed', async () => {
    tokenDraft.set(customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18));
    await renderWithTheme(<TokenOptionsScreen />);
    await press(screen.getByText('つぎへ'));
    expect(mockRouter.push).toHaveBeenCalledWith('/manage/token-amount');
    expect('url' in (tokenDraft.get() ?? {})).toBe(false);
    expect('memo' in (tokenDraft.get() ?? {})).toBe(false);
  });

  it("③ starts with the token's name as its note and the address the public list gives; the owner can delete both", async () => {
    mockSite.found = 'https://tusd.example';
    tokenDraft.set(customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18, {}, 'True USD'));
    await renderWithTheme(<TokenOptionsScreen />);
    expect(screen.getByLabelText('メモ').props.value).toBe('True USD');
    expect(screen.getByLabelText('URL（公式サイトなど）').props.value).toBe('https://tusd.example');
    expect(screen.getByText(/公開リスト（Trust Wallet）で見つかった URL です。/)).toBeTruthy();
    // Left as they are, the address goes on the token; the note is the name anyway.
    expect(tokenDraft.get()).toMatchObject({ name: 'True USD', url: 'https://tusd.example' });
    expect('memo' in (tokenDraft.get() ?? {})).toBe(false);

    await type(screen.getByLabelText('URL（公式サイトなど）'), '');
    expect(screen.queryByText(/公開リスト（Trust Wallet）で見つかった URL です。/)).toBeNull();
    expect('url' in (tokenDraft.get() ?? {})).toBe(false);
    await type(screen.getByLabelText('メモ'), 'ドルのお金');
    expect(tokenDraft.get()).toMatchObject({ memo: 'ドルのお金' });
    // Deleted stays deleted when the owner goes back and comes here again.
    expect(tokenDraft.extras()).toEqual({ url: '', memo: 'ドルのお金' });
  });
});
