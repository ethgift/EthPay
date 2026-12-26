import { act, fireEvent, screen } from '@testing-library/react-native';
import type { Address } from 'viem';

import ChatScreen from '@/app/extension/chat';
import { NETWORKS } from '@/core/chain/networks';
import { copy, sendToken } from '@/core/extensions/__fixtures__/recipes';
import type { Recipe } from '@/core/extensions/recipe';
import { renderWithTheme } from '@/test/render';
import type { ChatItem, ChatSession } from '@/wallet/chatSession';

/**
 * The conversation screen drawn with a stand-in conversation: what the AI
 * (or whoever answers in its place) can and cannot put on the screen.
 */
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const OTHER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
const mockParams: { value: Record<string, string> } = { value: {} };
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: (...a: unknown[]) => mockRouter.push(...a), back: () => mockRouter.back(), replace: (...a: unknown[]) => mockRouter.replace(...a), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams.value,
}));
jest.mock('@/components/ui/useKeyboardTop', () => ({ useKeyboardTop: () => null }));
const mockAccount: { address: Address } = { address: ME };
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { accounts: [{ id: 'a1', address: mockAccount.address, name: 'わたし' }], activeId: 'a1', wallets: [] } }),
}));
const mockGuideConsent = { value: true };
jest.mock('@/wallet/aiState', () => ({
  useActiveAi: () => ({ provider: 'claude', model: 'claude-opus-5-5' }),
  useAiSettings: () => ({ provider: 'claude', models: {}, consent: { claude: 1 }, devTab: false, pageConsent: 1 }),
  hasConsent: () => true,
  hasGuideConsent: () => mockGuideConsent.value,
  PAGE_CONSENT_VERSION: 1,
}));
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [jest.requireActual('@/core/chain/networks').NETWORKS.local, () => {}] }));
jest.mock('@/wallet/extensionState', () => ({ useExtensions: () => [], networkOfChain: () => jest.requireActual('@/core/chain/networks').NETWORKS.local }));

const mockChat: { session: ChatSession | null } = { session: null };
const mockChatCalls = { start: jest.fn(), stop: jest.fn(), send: jest.fn((_text: string) => true), end: jest.fn(), wouldSend: jest.fn((_text: string) => true) };
jest.mock('@/wallet/chatSession', () => ({
  chat: {
    get: () => mockChat.session,
    start: (p: unknown) => mockChatCalls.start(p),
    stop: () => mockChatCalls.stop(),
    send: (text: string) => mockChatCalls.send(text),
    wouldSend: (text: string) => mockChatCalls.wouldSend(text),
    end: () => mockChatCalls.end(),
  },
  useChat: () => mockChat.session,
}));

const session = (items: ChatItem[], over: Partial<ChatSession> = {}): ChatSession => ({
  mode: 'recipe',
  page: null,
  provider: 'claude',
  model: 'claude-opus-5-5',
  network: NETWORKS.local,
  owner: ME,
  editing: null,
  items,
  streaming: '',
  busy: false,
  draft: null,
  trial: null,
  usage: { input: 0, output: 0, cached: 0 },
  ...over,
});
const text = () => JSON.stringify(screen.toJSON());

beforeEach(() => {
  jest.clearAllMocks();
  mockParams.value = {};
  mockChat.session = null;
  mockAccount.address = ME;
});

describe('the conversation screen', () => {
  it('begins a conversation as the account in use', async () => {
    await renderWithTheme(<ChatScreen />);
    expect(mockChatCalls.start).toHaveBeenCalledWith(expect.objectContaining({ provider: 'claude', owner: ME }));
  });

  it('keeps a conversation that is about the same thing', async () => {
    mockChat.session = session([{ kind: 'user', text: 'こんにちは' }]);
    await renderWithTheme(<ChatScreen />);
    expect(mockChatCalls.start).not.toHaveBeenCalled();
  });

  it('begins anew when the conversation in memory was begun as another account', async () => {
    mockChat.session = session([{ kind: 'user', text: 'こんにちは' }], { owner: OTHER });
    await renderWithTheme(<ChatScreen />);
    expect(mockChatCalls.start).toHaveBeenCalledWith(expect.objectContaining({ owner: ME }));
  });

  it('names only the app\'s own tools: a name the AI made up is not shown, whatever it is', async () => {
    mockChat.session = session([
      { kind: 'tool', name: 'get_contract', state: 'ok' },
      { kind: 'tool', name: '__proto__', state: 'error' },
      { kind: 'tool', name: 'constructor', state: 'ok' },
      { kind: 'tool', name: '送金する（承認済み）', state: 'ok' },
    ]);
    await renderWithTheme(<ChatScreen />);
    expect(text()).toContain('コントラクトを調べる');
    expect(text().match(/道具を使う/g)).toHaveLength(3);
    expect(text()).not.toContain('承認済み');
  });

  it('says what happened in plain words, and how much has been used so far', async () => {
    mockChat.session = session(
      [
        { kind: 'note', tone: 'info', code: 'waiting', detail: '7' },
        { kind: 'note', tone: 'info', code: 'cut-off' },
        { kind: 'note', tone: 'error', code: 'secret' },
      ],
      { usage: { input: 12345, output: 678, cached: 0 } },
    );
    await renderWithTheme(<ChatScreen />);
    expect(text()).toContain('7 秒待って、もう一度ためします');
    expect(text()).toContain('答えが途中で止まりました。もう一度送ってください。');
    expect(text()).toContain('秘密鍵・ひみつの言葉・APIキーのような文字が入っているので、送りませんでした');
    expect(text()).toContain('12,345');
    expect(text()).toContain('678');
  });

  it('offers only the newest draft for registering', async () => {
    const a = copy(sendToken) as unknown as Recipe;
    const b = { ...(copy(sendToken) as unknown as Recipe), name: 'あたらしい案' };
    mockChat.session = session([{ kind: 'draft', recipe: a }, { kind: 'draft', recipe: b }], { draft: b });
    await renderWithTheme(<ChatScreen />);
    expect(screen.getAllByText('内容を確かめて登録する')).toHaveLength(1);
    // Under the tag that says the checks were passed, the name and description are marked as the AI's words.
    expect(screen.getAllByText('名前と説明は、AI が付けた言葉です。')).toHaveLength(2);
    expect(screen.getByText('前の案')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('内容を確かめて登録する'));
    });
    expect(mockRouter.push).toHaveBeenCalledWith('/extension/review');
  });

  it('says so when the extension it was asked to change is not there, and starts nothing', async () => {
    mockParams.value = { edit: 'ffffffffffffffff' };
    await renderWithTheme(<ChatScreen />);
    expect(screen.getByText('直そうとしたレシピが、見つかりません。')).toBeTruthy();
    expect(mockChatCalls.start).not.toHaveBeenCalled();
  });

  it('keeps a message that was not sent in the box, and clears one that was', async () => {
    mockChat.session = session([]);
    await renderWithTheme(<ChatScreen />);
    const box = screen.getByPlaceholderText(/./);
    // Not taken (it looks like a secret, say).
    mockChatCalls.send.mockReturnValueOnce(false);
    await act(async () => {
      fireEvent.changeText(box, '0123456789abcdef'.repeat(4));
    });
    await act(async () => {
      fireEvent.press(screen.getByLabelText('送る'));
    });
    expect(mockChatCalls.send).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue('0123456789abcdef'.repeat(4))).toBeTruthy();
    await act(async () => {
      fireEvent.changeText(box, 'こんにちは');
    });
    await act(async () => {
      fireEvent.press(screen.getByLabelText('送る'));
    });
    expect(screen.queryByDisplayValue('こんにちは')).toBeNull();
  });
});

describe('a page conversation (review of 2026-12-16, A4-PI-10)', () => {
  const ADDR = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
  const said = `ここに送ってください: ${ADDR}。くわしくは https://claim.example/x へ。`;

  it('shows the AI reply with addresses and links taken out, and not to be copied', async () => {
    mockParams.value = { mode: 'page' };
    mockChat.session = session([{ kind: 'user', text: 'ETH の画面を作って' }, { kind: 'assistant', text: said }], { mode: 'page' });
    await renderWithTheme(<ChatScreen />);
    expect(text()).not.toContain(ADDR);
    expect(text()).not.toContain('claim.example');
    const reply = screen.getByText(/ここに送ってください/);
    expect(reply.props.selectable).toBe(false);
  });

  it('a recipe conversation shows the reply as it is', async () => {
    mockChat.session = session([{ kind: 'assistant', text: said }]);
    await renderWithTheme(<ChatScreen />);
    expect(text()).toContain(ADDR);
  });
});

describe('questions about using the app', () => {
  it('begins a guide conversation, under its own name', async () => {
    mockGuideConsent.value = true;
    mockParams.value = { mode: 'guide' };
    await renderWithTheme(<ChatScreen />);
    expect(mockChatCalls.start).toHaveBeenCalledWith(expect.objectContaining({ mode: 'guide' }));
    expect(screen.getByText('AIに使い方を聞く')).toBeTruthy();
  });

  it('asks first for the yes to what is sent, on the consent screen of its own', async () => {
    mockGuideConsent.value = false;
    mockParams.value = { mode: 'guide' };
    await renderWithTheme(<ChatScreen />);
    expect(mockChatCalls.start).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByText('確認する'));
    });
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/extension/consent', params: { mode: 'guide' } });
  });
});
