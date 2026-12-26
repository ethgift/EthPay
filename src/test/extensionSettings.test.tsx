import { act, fireEvent, screen } from '@testing-library/react-native';

import ConsentScreen from '@/app/extension/consent';
import AiSettingsScreen from '@/app/settings/ai';
import { renderWithTheme } from '@/test/render';

/**
 * The settings screen of AI拡張 and the consent screen, with stand-ins for
 * the keys and the stores: what is said about the key and about what is
 * sent, and that taking a key away ends the conversation that used it.
 */
const mockParams: { value: Record<string, string> } = { value: {} };
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: (...a: unknown[]) => mockRouter.push(...a), back: () => mockRouter.back(), replace: (...a: unknown[]) => mockRouter.replace(...a), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams.value,
}));
const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (text: string) => mockToast.show(text) }) }));

const mockKeys: { masked: Partial<Record<'claude' | 'openai', string>> } = { masked: {} };
const mockSetKey = jest.fn(async (_p: string, _k: string | null) => {});
jest.mock('@/wallet/aiKeys', () => ({ useMaskedAiKeys: () => mockKeys.masked, setAiKey: (p: string, k: string | null) => mockSetKey(p, k) }));
jest.mock('@/wallet/aiClient', () => ({ providerUsable: (p: string) => p === 'claude' }));
const mockSettings = { provider: 'claude', models: {}, consent: {}, devTab: false, sigCheck: 0, guideConsent: {} };
const mockAiStore = { update: jest.fn() };
jest.mock('@/wallet/aiState', () => ({
  useAiSettings: () => mockSettings,
  getAiStore: () => ({ get: () => mockSettings, update: (fn: (s: typeof mockSettings) => typeof mockSettings) => mockAiStore.update(fn(mockSettings)) }),
  useActiveAi: () => ({ provider: 'claude', model: 'claude-opus-5-5' }),
  removeAiKey: (p: string) => mockSetKey(p, null),
  CONSENT_VERSION: 2,
  SIG_CHECK_CONSENT: 1,
  GUIDE_CONSENT_VERSION: 1,
}));
jest.mock('@/wallet/protectedStores', () => ({ getExtensionsStore: () => ({ get: () => [], update: jest.fn(), subscribe: () => () => {} }) }));
const mockChat: { provider: string | null } = { provider: null };
const mockEnd = jest.fn();
jest.mock('@/wallet/chatSession', () => ({ chat: { get: () => (mockChat.provider ? { provider: mockChat.provider } : null), end: () => mockEnd() } }));

const text = () => JSON.stringify(screen.toJSON());
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockKeys.masked = {};
  mockChat.provider = null;
  mockParams.value = {};
});

describe('settings → AI拡張', () => {
  it('without a key: how to get one, or paste one; and who is billed, and where the key is kept', async () => {
    await renderWithTheme(<AiSettingsScreen />);
    expect(screen.getByText('キーは未設定')).toBeTruthy();
    expect(text()).toContain('キーは、この端末の中にだけ保存します。EthPay の運営には送られず');
    expect(text()).toContain('EthPay は AI を提供せず、料金も受け取りません');
    // A provider this build cannot talk to says so, and offers nothing to press.
    expect(screen.getByText('まだ使えません')).toBeTruthy();
    await press(screen.getByText('もう持っている（貼り付ける）'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/settings/ai-key', params: { provider: 'claude' } });
  });

  it('with a key: only its mask is shown, and the model can be chosen', async () => {
    mockKeys.masked = { claude: 'sk-ant-••••wxyz' };
    await renderWithTheme(<AiSettingsScreen />);
    expect(screen.getByText('sk-ant-••••wxyz')).toBeTruthy();
    await press(screen.getByText('モデル'));
    expect(await screen.findByText(/Claude Sonnet 5.5/)).toBeTruthy();
    expect(screen.getAllByText(/Claude Opus 5.5/).length).toBeGreaterThan(0);
  });

  it('taking the key away ends the conversation that was using it', async () => {
    mockKeys.masked = { claude: 'sk-ant-••••wxyz' };
    mockChat.provider = 'claude';
    await renderWithTheme(<AiSettingsScreen />);
    await press(screen.getByText('キーを消す'));
    expect(await screen.findByText(/下のメニューの「AI拡張」も消えます/)).toBeTruthy();
    // The red button in the sheet (the first with this text is the link on the card).
    await press(screen.getAllByText('キーを消す').at(-1)!);
    expect(mockEnd).toHaveBeenCalled();
    expect(mockSetKey).toHaveBeenCalledWith('claude', null);
  });

  // Found 2026-12-17: the note and the sheet called the button 「AI に確かめてもらう」; on a request it carries the
  // company's name (AiCheck.tsx).
  it("the check of sites' requests: the note and the sheet name the button as a request shows it", async () => {
    mockKeys.masked = { claude: 'sk-ant-••••wxyz' };
    await renderWithTheme(<AiSettingsScreen />);
    expect(screen.getByText(/依頼の画面に「Claude に確かめてもらう」が出ます。押したときだけ、Claude に送ります/)).toBeTruthy();
    expect(screen.queryByText(/「AI に確かめてもらう」/)).toBeNull();
    await press(screen.getByLabelText('サイトの依頼を AI に確かめてもらう'));
    expect(await screen.findByText(/依頼の画面で「Claude に確かめてもらう」を押すと/)).toBeTruthy();
  });
});

describe('what is sent to the AI company', () => {
  it('says what goes, what never does, what can still be worked out, and records the yes', async () => {
    await renderWithTheme(<ConsentScreen />);
    const all = text();
    expect(all).toContain('あなたが相談に書いた文章');
    expect(all).toContain('額は送りません');
    expect(all).toContain('ひみつの言葉、秘密鍵、パスコード');
    expect(all).toContain('あなたのアドレス、残高、アドレス帳、送金の記録');
    expect(all).toContain('AI がおおよその残高を推し量れることがあります');
    // A trial gives the AI one answer only, and the screen says so, and that the recipe's contracts act as the owner.
    expect(all).toContain('ぜんぶ成功しそうかどうか、だけ');
    expect(all).toContain('レシピのコントラクトはあなたとして動きます');
    expect(all).toContain('伏せた場所からあなたがだれか分かることがあります');
    expect(all).toContain('Sourcify');
    await press(screen.getByText('同意して相談をはじめる'));
    expect(mockAiStore.update).toHaveBeenCalledWith(expect.objectContaining({ consent: { claude: 2 } }));
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/extension/chat', params: {} });
  });
});

describe('what is sent when asking how to use the app', () => {
  it('says what goes (the question and the guide that comes with the app), what never does, and records the yes for this AI company', async () => {
    mockParams.value = { mode: 'guide' };
    await renderWithTheme(<ConsentScreen />);
    const all = text();
    expect(all).toContain('あなたが質問に書いた文章');
    expect(all).toContain('アプリの使い方の資料（アプリに入っているもの）');
    expect(all).toContain('あなたのアドレス、残高、アドレス帳、送金の記録、レシピ、情報の画面');
    expect(all).toContain('操作することもできません');
    await press(screen.getByText('同意して質問をはじめる'));
    expect(mockAiStore.update).toHaveBeenCalledWith(expect.objectContaining({ guideConsent: { claude: 1 }, consent: {} }));
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/extension/chat', params: { mode: 'guide' } });
  });
});
