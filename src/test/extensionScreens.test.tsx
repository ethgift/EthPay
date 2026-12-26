import { act, fireEvent, screen } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import ExtensionsScreen from '@/app/(tabs)/extensions';
import RunConfirmScreen from '@/app/extension/confirm';
import DetailsScreen from '@/app/extension/details';
import ReviewScreen from '@/app/extension/review';
import { NETWORKS } from '@/core/chain/networks';
import { copy, depositWithFloor, ME, sendToken, TOKEN } from '@/core/extensions/__fixtures__/recipes';
import * as describeModule from '@/core/extensions/describe';
import type { Recipe } from '@/core/extensions/recipe';
import type { Simulation } from '@/core/extensions/simulate';
import type { Extension } from '@/core/extensions/store';
import { renderWithTheme } from '@/test/render';
import type { ChatSession } from '@/wallet/chatSession';
import { devLoopback } from '@/wallet/devLoopback';
import type { RunState } from '@/wallet/extensionRun';

/**
 * The AI拡張 screens drawn with stand-ins for everything under them (the
 * saved list, the run, the conversation, the router): what the owner is
 * shown in the states that are hard to reach by hand, and which buttons
 * are there to press.
 */
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
const mockParams: { value: Record<string, string> } = { value: {} };
const mockPrevented: { on: boolean } = { on: false };
// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: (...a: unknown[]) => mockRouter.push(...a),
    back: () => mockRouter.back(),
    replace: (...a: unknown[]) => mockRouter.replace(...a),
    dismissTo: (...a: unknown[]) => mockRouter.dismissTo(...a),
    canGoBack: () => true,
  }),
  useLocalSearchParams: () => mockParams.value,
  usePreventRemove: (on: boolean) => {
    mockPrevented.on = on;
  },
  useFocusEffect: () => {},
}));

const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (text: string) => mockToast.show(text) }) }));

type Store<T> = { value: T; listeners: Set<() => void>; get(): T; update(fn: (v: T) => T): T; subscribe(l: () => void): () => void };
function mockStoreOf<T>(initial: T): Store<T> {
  const s: Store<T> = {
    value: initial,
    listeners: new Set(),
    get: () => s.value,
    update(fn) {
      s.value = fn(s.value);
      s.listeners.forEach((l) => l());
      return s.value;
    },
    subscribe(l) {
      s.listeners.add(l);
      return () => s.listeners.delete(l);
    },
  };
  return s;
}
const mockExtensions = mockStoreOf<Extension[]>([]);
const mockContacts = mockStoreOf<never[]>([]);
jest.mock('@/wallet/protectedStores', () => ({ getExtensionsStore: () => mockExtensions, getContactsStore: () => mockContacts, integrityLoaded: () => false }));

const mockAccount = { id: 'a1', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', name: 'わたし' };
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { accounts: [mockAccount], activeId: 'a1', wallets: [] }, withSigningKey: jest.fn() }),
  getAccountsStore: () => ({ get: () => ({ accounts: [mockAccount] }) }),
}));
const mockAuthorize = jest.fn(async (_question: string) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => (question: string) => mockAuthorize(question) }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}) }));
jest.mock('@/wallet/tokenState', () => ({
  allTokens: () => [{ id: 'local:JPYC', address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', symbol: 'JPYC', decimals: 18 }],
  shownTokens: () => [],
}));
jest.mock('@/wallet/aiState', () => ({
  useActiveAi: () => ({ provider: 'claude', model: 'claude-opus-5-5' }),
  useAiSettings: () => ({ provider: 'claude', models: {}, consent: { claude: 1 }, devTab: false, sigCheck: 0, pageConsent: 0 }),
  hasConsent: () => true,
  hasGuideConsent: () => false,
  PAGE_CONSENT_VERSION: 1,
}));

/** The run and the conversation are whatever a test says they are. */
const mockRun: { state: RunState | null; underWay: boolean } = { state: null, underWay: false };
const mockRunCalls = { begin: jest.fn(), start: jest.fn(), retry: jest.fn(), recheck: jest.fn(), close: jest.fn(() => true), approve: jest.fn(), reject: jest.fn(), seenAgain: jest.fn(), sending: jest.fn(() => false) };
// (A factory runs when its module is first loaded, before the lines above have run: it may only reach them from inside a function.)
jest.mock('@/wallet/extensionRun', () => {
  const pass = (name: keyof typeof mockRunCalls) => (...args: unknown[]) => mockRunCalls[name](...args);
  return {
    extensionRun: {
      get: () => mockRun.state,
      underWay: () => mockRun.underWay,
      begin: pass('begin'),
      start: pass('start'),
      retry: pass('retry'),
      recheck: pass('recheck'),
      close: pass('close'),
      approve: pass('approve'),
      reject: pass('reject'),
      seenAgain: pass('seenAgain'),
      sending: pass('sending'),
    },
    useExtensionRun: () => mockRun.state,
  };
});
const mockChat: { session: ChatSession | null; listeners: Set<() => void>; set(s: ChatSession | null): void } = {
  session: null,
  listeners: new Set(),
  set(next) {
    mockChat.session = next;
    mockChat.listeners.forEach((l) => l());
  },
};
const mockChatCalls = { end: jest.fn(), stop: jest.fn(), start: jest.fn(), send: jest.fn() };
jest.mock('@/wallet/chatSession', () => {
  const pass = (name: keyof typeof mockChatCalls) => (...args: unknown[]) => mockChatCalls[name](...args);
  const { useSyncExternalStore } = jest.requireActual('react');
  const subscribe = (l: () => void) => {
    mockChat.listeners.add(l);
    return () => mockChat.listeners.delete(l);
  };
  return {
    chat: { get: () => mockChat.session, end: pass('end'), stop: pass('stop'), start: pass('start'), send: pass('send') },
    useChat: () => useSyncExternalStore(subscribe, () => mockChat.session),
  };
});
const mockDraft: { value: { id: string | null; inputs: Record<string, unknown> } } = { value: { id: null, inputs: {} } };
jest.mock('@/wallet/runDraft', () => ({
  runDraft: { get: () => mockDraft.value, reset: jest.fn(), start: jest.fn() },
  useRunDraft: () => mockDraft.value,
}));

const ID = '0011223344556677';
const ext = (recipe: unknown, over: Partial<Extension> = {}): Extension => ({ id: ID, recipe: copy(recipe) as Recipe, createdAt: Date.UTC(2026, 11, 4, 3), updatedAt: Date.UTC(2026, 11, 4, 3), ...over });
const inputs = { amount: { kind: 'amount' as const, value: 100n * 10n ** 18n, token: TOKEN as Address } };
const runOf = (over: Partial<RunState>): RunState => ({
  extensionId: ID,
  recipe: copy(depositWithFloor) as unknown as Recipe,
  network: NETWORKS.local,
  account: { id: 'a1', address: ME as Address },
  inputs,
  phase: { kind: 'ready' },
  steps: null,
  overview: null,
  asked: null,
  hashes: [],
  nonces: [],
  attempts: [],
  lines: [],
  refused: [],
  shownAgain: false,
  earlier: [],
  ...over,
});
const HASH = `0x${'ab'.repeat(32)}` as Hex;

/** A press, and whatever it sets going. */
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  // The recipes here are on the local development chain, which needs its switch away from an Android emulator (L36).
  devLoopback.set('chain', true);
  mockExtensions.value = [];
  mockParams.value = {};
  mockRun.state = null;
  mockRun.underWay = false;
  mockChat.session = null;
  mockChat.listeners.clear();
  mockDraft.value = { id: null, inputs: {} };
  mockPrevented.on = false;
});

describe('the list of extensions', () => {
  it('says so when there are none, and offers to talk with the AI', async () => {
    await renderWithTheme(<ExtensionsScreen />);
    expect(screen.getByText(/まだレシピはありません/)).toBeTruthy();
    await press(screen.getByText('AIと相談する'));
    // A choice first: a recipe, or an information page.
    expect(mockRouter.push).not.toHaveBeenCalled();
    await press(screen.getByText('レシピ（コントラクトを呼ぶ）'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/extension/chat', params: {} });
  });

  it('an information page asks for its own consent first (web search, Claude only)', async () => {
    await renderWithTheme(<ExtensionsScreen />);
    await press(screen.getByText('AIと相談する'));
    await press(screen.getByText('情報の画面（ウェブで調べる）'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/extension/consent', params: { mode: 'page' } });
  });

  it('asking how to use the app asks for its own consent first', async () => {
    await renderWithTheme(<ExtensionsScreen />);
    await press(screen.getByText('AIと相談する'));
    await press(screen.getByText('アプリの使い方を聞く'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/extension/consent', params: { mode: 'guide' } });
  });

  it('starts a run from a card: the input screens first, or straight to the confirmation when there are none', async () => {
    mockExtensions.value = [ext(depositWithFloor)];
    await renderWithTheme(<ExtensionsScreen />);
    await press(screen.getByLabelText('Depositを実行する'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/extension/run', params: { id: ID, step: '0' } });
  });

  it('offers the contents, a new name, the AI and removal from a card\'s menu', async () => {
    mockExtensions.value = [ext(depositWithFloor)];
    await renderWithTheme(<ExtensionsScreen />);
    await press(screen.getByLabelText('Depositのメニュー'));
    for (const label of ['中身を見る', '名前を変える', 'AIと直す', '消す']) expect(await screen.findByText(label)).toBeTruthy();
    await press(screen.getByText('中身を見る'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/extension/details', params: { id: ID } });
  });

  it('shows a run that is under way first, and starts no other until it is gone back to or given up', async () => {
    mockExtensions.value = [ext(depositWithFloor)];
    mockRun.state = runOf({ phase: { kind: 'stopped', index: 1 }, hashes: [HASH] });
    mockRun.underWay = true;
    await renderWithTheme(<ExtensionsScreen />);
    expect(screen.getByText('「Deposit」の実行が途中です')).toBeTruthy();
    expect(screen.getByText(/2 つの手順のうち、1 つを送りました。のこりは、まだ実行していません。/)).toBeTruthy();
    await press(screen.getByLabelText('Depositを実行する'));
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockToast.show).toHaveBeenCalledWith('先に、途中の実行をつづけるか、やめてください');
    await press(screen.getByText('つづきを見る'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/extension/confirm', params: { id: ID } });
    await press(screen.getByText('ここでやめる'));
    expect(mockRunCalls.close).toHaveBeenCalled();
  });

  it('a stopped extension can be looked at and removed, nothing else', async () => {
    mockExtensions.value = [ext(depositWithFloor, { disabled: true })];
    await renderWithTheme(<ExtensionsScreen />);
    expect(screen.getByText(/アプリの外で書き換えられたようです/)).toBeTruthy();
    await press(screen.getByLabelText('Depositのメニュー'));
    expect(await screen.findByText('中身を見る')).toBeTruthy();
    expect(screen.getByText('消す')).toBeTruthy();
    expect(screen.queryByText('名前を変える')).toBeNull();
    expect(screen.queryByText('AIと直す')).toBeNull();
  });
});

describe('the contents of a registered extension', () => {
  it('shows what it reads and works out, its steps, and when it was registered', async () => {
    mockExtensions.value = [ext(depositWithFloor)];
    mockParams.value = { id: ID };
    await renderWithTheme(<DetailsScreen />);
    expect(screen.getByText('レシピの中身')).toBeTruthy();
    expect(screen.getByText('実行の前に、読み取る値・計算する値')).toBeTruthy();
    expect(screen.getByText('MockVault の previewDeposit(uint256)（assets: 入力「Amount」） を読み取る')).toBeTruthy();
    expect(screen.getByText(/登録した日：2026年12月4日/)).toBeTruthy();
  });

  it('says so when it is no longer there', async () => {
    mockParams.value = { id: 'ffffffffffffffff' };
    await renderWithTheme(<DetailsScreen />);
    expect(screen.getByText('このレシピは、もうありません。')).toBeTruthy();
  });
});

describe('the screen before registering', () => {
  const session = (draft: Recipe | null): ChatSession => ({
    mode: 'recipe',
    page: null,
    provider: 'claude',
    model: 'claude-opus-5-5',
    network: NETWORKS.local,
    owner: ME as Address,
    editing: null,
    items: [],
    streaming: '',
    busy: true,
    draft,
    trial: null,
    usage: { input: 0, output: 0, cached: 0 },
  });

  it('registers the draft that was read, after Face ID or the PIN', async () => {
    const a = copy(sendToken) as unknown as Recipe;
    mockChat.session = session(a);
    await renderWithTheme(<ReviewScreen />);
    expect(screen.getByText('Send JPYC')).toBeTruthy();
    await press(screen.getByText('登録する'));
    // The question says, in the app's own words, how much is being agreed to.
    expect(mockAuthorize).toHaveBeenCalledWith('AI と作ったレシピを登録します（手順 1 つ、コントラクト 1 つ）。');
    expect(mockExtensions.value).toHaveLength(1);
    expect(mockExtensions.value[0].recipe.name).toBe('Send JPYC');
    expect(mockChatCalls.end).toHaveBeenCalled();
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/extensions');
  });

  it('does not register a draft the AI has replaced while it was being read: the new one is looked at first', async () => {
    const a = copy(sendToken) as unknown as Recipe;
    const b = { ...(copy(sendToken) as unknown as Recipe), name: 'B: another draft' };
    mockChat.session = session(a);
    await renderWithTheme(<ReviewScreen />);
    // The AI hands in another draft underneath.
    await act(async () => {
      mockChat.set(session(b));
    });
    expect(screen.getByText(/AI が、新しい案を出し直しました/)).toBeTruthy();
    // Still the one that was being read.
    expect(screen.getByText('Send JPYC')).toBeTruthy();
    expect(screen.queryByText('登録する')).toBeNull();
    await press(screen.getByText('新しい案を見る'));
    expect(screen.getByText('B: another draft')).toBeTruthy();
    await press(screen.getByText('登録する'));
    expect(mockExtensions.value[0].recipe.name).toBe('B: another draft');
  });

  it('when changing an extension the owner named, shows and keeps the owner\'s name', async () => {
    const mine = ext(sendToken, { named: true, recipe: { ...(copy(sendToken) as unknown as Recipe), name: 'いつもの送金' } });
    mockExtensions.value = [mine];
    mockChat.session = { ...session(copy(sendToken) as unknown as Recipe), editing: mine };
    await renderWithTheme(<ReviewScreen />);
    // The AI called its draft "Send JPYC": what is shown is what will be kept.
    expect(screen.getByText('いつもの送金')).toBeTruthy();
    expect(screen.queryByText('Send JPYC')).toBeNull();
    expect(screen.getByText('名前は、あなたが付けた「いつもの送金」のままにします。')).toBeTruthy();
    await press(screen.getByText('書きかえる'));
    expect(mockAuthorize).toHaveBeenCalledWith('レシピを、AI と直した内容に書きかえます（手順 1 つ、コントラクト 1 つ）。');
    expect(mockExtensions.value[0].recipe.name).toBe('いつもの送金');
  });

  it('「AIと直す」 with nothing written in changed: says so, and asks as before (decision D150)', async () => {
    const mine = ext(sendToken);
    mockExtensions.value = [mine];
    const draft = copy(sendToken) as unknown as Recipe;
    draft.description = 'The AI wrote other words.';
    mockChat.session = { ...session(draft), editing: mine };
    await renderWithTheme(<ReviewScreen />);
    expect(screen.getByText('前のレシピから変わるところ')).toBeTruthy();
    expect(screen.getByText('手順・アドレス・値は前と同じです')).toBeTruthy();
    expect(screen.queryByLabelText('アドレスが変わることを確かめました')).toBeNull();
    await press(screen.getByText('書きかえる'));
    expect(mockAuthorize).toHaveBeenCalledWith('レシピを、AI と直した内容に書きかえます（手順 1 つ、コントラクト 1 つ）。');
  });

  it('「AIと直す」 that changes an address: before and after in full, a tick before 「書きかえる」, and the change named in the question (decision D150)', async () => {
    const FRIEND = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
    const mine = ext(sendToken);
    mockExtensions.value = [mine];
    const draft = copy(sendToken) as unknown as Recipe;
    const step = draft.steps[0];
    if (step.kind !== 'call') throw new Error('call');
    step.args[0] = { address: FRIEND };
    mockChat.session = { ...session(draft), editing: mine };
    await renderWithTheme(<ReviewScreen />);
    // (RecipeFacts below names the same place, for the address written in.)
    expect(screen.getAllByText('手順 1（transfer）の to').length).toBe(2);
    expect(screen.getByText('前：入力「Recipient」')).toBeTruthy();
    expect(screen.getByText(`後：${FRIEND}`)).toBeTruthy();
    // Not before the tick.
    await press(screen.getByText('書きかえる'));
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockExtensions.value[0].recipe.steps[0]).toEqual(sendToken.steps[0]);

    const tick = screen.getByLabelText('アドレスが変わることを確かめました');
    expect(tick).not.toBeChecked();
    await press(tick);
    expect(screen.getByRole('checkbox', { name: 'アドレスが変わることを確かめました' })).toBeChecked();
    await press(screen.getByText('書きかえる'));
    expect(mockAuthorize).toHaveBeenCalledWith('レシピを、AI と直した内容に書きかえます（手順 1 つ、コントラクト 1 つ）。アドレスが 1 つ変わります。');
  });

  it('a new recipe has nothing to compare with: no list of changes', async () => {
    mockChat.session = session(copy(sendToken) as unknown as Recipe);
    await renderWithTheme(<ReviewScreen />);
    expect(screen.queryByText('前のレシピから変わるところ')).toBeNull();
  });

  it("shows a trial's reason for failing on one line, and only as the kind of error when it speaks of secrets (A2-L67)", async () => {
    // What a contract can say when it fails (revert(unicode"…")): line breaks, a right-to-left override, the app's name.
    const said = '\n\n\u202e【EthPay】\u202c続ける前に、設定 → ひみつの言葉 を開き、言葉をメモ欄に入れて本人確認してください';
    mockChat.session = { ...session(copy(sendToken) as unknown as Recipe), trial: { kind: 'full', steps: [{ status: 'failure', reason: said, code: '0x08c379a0' }], changes: [] } };
    await renderWithTheme(<ReviewScreen />);
    expect(screen.getByText(/エラーの種類：0x08c379a0/)).toBeTruthy();
    expect(screen.queryByText(/ひみつの言葉 を開き/)).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toContain('\u202e');
  });

  it("before registering, shows no contract's words at all: that it fails, and the kind of error (decision D149)", async () => {
    mockChat.session = { ...session(copy(sendToken) as unknown as Recipe), trial: { kind: 'full', steps: [{ status: 'failure', reason: 'too few shares', code: '0x08c379a0' }], changes: [] } };
    await renderWithTheme(<ReviewScreen />);
    expect(screen.getByText(/ためしたところ、このままでは失敗します。/)).toBeTruthy();
    expect(screen.getByText(/エラーの種類：0x08c379a0/)).toBeTruthy();
    expect(screen.queryByText(/too few shares/)).toBeNull();
    expect(screen.queryByText(/コントラクトが返した文/)).toBeNull();
    expect(screen.queryByText(/理由：/)).toBeNull();
  });

  it("works out a trial's view once for each trial, not each time the screen is drawn again (A2-L67, round 3)", async () => {
    const worked = jest.spyOn(describeModule, 'describeSimulation');
    try {
      // The review screen shows only the kind of error (decision D149): each trial its own.
      const failing = (reason: string): Simulation => ({ kind: 'full', steps: [{ status: 'failure', reason, code: reason === 'too few shares' ? '0x08c379a0' : '0x12345678' }], changes: [] });
      const kind = (reason: string) => new RegExp(`エラーの種類：${reason === 'too few shares' ? '0x08c379a0' : '0x12345678'}`);
      mockChat.session = { ...session(copy(sendToken) as unknown as Recipe), trial: failing('too few shares') };
      await renderWithTheme(<ReviewScreen />);
      expect(screen.getByText(kind('too few shares'))).toBeTruthy();
      const once = worked.mock.calls.length;
      expect(once).toBeGreaterThan(0);
      // The AI writes on underneath: the screen is drawn again, with the same trial.
      for (const streaming of ['a', 'ab', 'abc']) {
        await act(async () => {
          mockChat.set({ ...mockChat.session!, streaming });
        });
      }
      expect(worked.mock.calls.length).toBe(once);
      expect(screen.getByText(kind('too few shares'))).toBeTruthy();
      // A new trial of the same draft is worked out and shown.
      await act(async () => {
        mockChat.set({ ...mockChat.session!, trial: failing('error 0x12345678') });
      });
      expect(worked.mock.calls.length).toBe(once + 1);
      expect(screen.getByText(kind('error 0x12345678'))).toBeTruthy();
      // Another draft handed in: no trial is shown for the one being read; the new one, once looked at, shows its own.
      const b = { ...(copy(sendToken) as unknown as Recipe), name: 'B: another draft' };
      await act(async () => {
        mockChat.set({ ...session(b), trial: failing('too few shares') });
      });
      expect(screen.queryByText(/エラーの種類：/)).toBeNull();
      await press(screen.getByText('\u65b0\u3057\u3044\u6848\u3092\u898b\u308b'));
      expect(screen.getByText('B: another draft')).toBeTruthy();
      expect(screen.getByText(kind('too few shares'))).toBeTruthy();
    } finally {
      worked.mockRestore();
    }
  });

  it('two presses register once', async () => {
    mockChat.session = session(copy(sendToken) as unknown as Recipe);
    let allow!: (ok: boolean) => void;
    mockAuthorize.mockImplementationOnce(() => new Promise<boolean>((r) => (allow = r)));
    await renderWithTheme(<ReviewScreen />);
    await press(screen.getByText('登録する'));
    await press(screen.getByText('登録する'));
    await act(async () => {
      allow(true);
    });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockExtensions.value).toHaveLength(1);
  });
});

describe('the confirmation of a run', () => {
  const open = async (state: RunState | null, underWay = false) => {
    mockExtensions.value = [ext(depositWithFloor)];
    mockParams.value = { id: ID };
    mockDraft.value = { id: ID, inputs };
    mockRun.state = state;
    mockRun.underWay = underWay;
    return renderWithTheme(<RunConfirmScreen />);
  };

  it('begins the run on arrival, and lets it be started once it is ready', async () => {
    await open(null);
    expect(mockRunCalls.begin).toHaveBeenCalledTimes(1);
    expect(mockRunCalls.begin.mock.calls[0][0]).toMatchObject({ inputs, account: { id: 'a1' } });
  });

  it('ready: 実行する starts the first step', async () => {
    await open(runOf({ phase: { kind: 'ready' }, overview: { kind: 'moves', out: [], in: [] } }));
    await press(screen.getByText('実行する'));
    expect(mockRunCalls.start).toHaveBeenCalled();
    expect(mockPrevented.on).toBe(false);
  });

  it('cannot be left while a step is being sent or waited for', async () => {
    await open(runOf({ phase: { kind: 'waiting', index: 0 }, hashes: [HASH] }), true);
    expect(mockPrevented.on).toBe(true);
    expect(screen.getByText('この画面のまま、お待ちください')).toBeTruthy();
  });

  it('reached with another id while a run is under way: names it, but offers no way into it (R2-L13)', async () => {
    await open(runOf({ extensionId: 'aaaaaaaaaaaaaaaa', phase: { kind: 'stopped', index: 1 }, hashes: [HASH] }), true);
    expect(screen.getByText('実行できません')).toBeTruthy();
    expect(screen.getByText(/の実行が途中です。先に、そちらをつづけるか、やめてください。下のタブの「つづきを見る」から開けます。/)).toBeTruthy();
    expect(screen.queryByText('途中の実行を見る')).toBeNull();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('come back to after a step was sent: it says how far it got, and does not begin again', async () => {
    await open(runOf({ phase: { kind: 'stopped', index: 1 }, hashes: [HASH] }), true);
    expect(screen.getByText(/手順 1 まで送りました。のこりの手順は、まだ実行していません。/)).toBeTruthy();
    await press(screen.getByText('手順 2 をもう一度'));
    expect(mockRunCalls.start).toHaveBeenCalled();
  });

  it('a step that failed after it was signed once can be tried again, and says that it cannot run twice', async () => {
    await open(runOf({ phase: { kind: 'failed', index: 0, message: '送れませんでした。' }, nonces: [7], attempts: [[HASH]] }), true);
    expect(screen.getByText(/もう一度実行しても、この手順が二重に実行されることはありません/)).toBeTruthy();
    await press(screen.getByText('手順 1 をもう一度'));
    expect(mockRunCalls.start).toHaveBeenCalled();
  });

  it('a try the node turned away says nothing about running twice: nothing of it is out', async () => {
    await open(runOf({ phase: { kind: 'failed', index: 0, message: '手数料をふくめると、残高が足りません。' }, nonces: [7], attempts: [[HASH]], refused: [HASH] }));
    expect(screen.queryByText(/二重に実行されることはありません/)).toBeNull();
    expect(screen.getByText('手順 1 をもう一度')).toBeTruthy();
  });

  it('a step that may have run is never offered again: only closing', async () => {
    await open(runOf({ phase: { kind: 'failed', index: 0, message: 'この手順の取引番号が、もう使われていました。', final: true }, nonces: [7], attempts: [[HASH]] }), true);
    expect(screen.getByText(/もう使われていました/)).toBeTruthy();
    expect(screen.queryByText('手順 1 をもう一度')).toBeNull();
    expect(screen.queryByText(/二重に実行されることはありません/)).toBeNull();
    await press(screen.getByText('とじる'));
    expect(mockRunCalls.close).toHaveBeenCalled();
  });

  it('is not closed while a step is being sent', async () => {
    mockRunCalls.sending.mockReturnValue(true);
    await open(runOf({ phase: { kind: 'failed', index: 0, message: 'x' } }));
    await press(screen.getByText('やめる'));
    expect(mockRunCalls.close).not.toHaveBeenCalled();
    expect(mockToast.show).toHaveBeenCalledWith('送っている途中です。この画面のまま、お待ちください');
    mockRunCalls.sending.mockReturnValue(false);
  });

  it('does not show a finished run in place of a new one: arriving always begins (a run under way is kept by the run itself)', async () => {
    await open(runOf({ phase: { kind: 'done' }, hashes: [HASH] }));
    expect(mockRunCalls.begin).toHaveBeenCalledTimes(1);
  });

  it('a later step that would fail as things stand does not block the run', async () => {
    await open(runOf({ phase: { kind: 'ready' }, overview: { kind: 'fails', reason: null, step: 1 } }));
    await press(screen.getByText('実行する'));
    expect(mockRunCalls.start).toHaveBeenCalledTimes(1);
  });

  it('a first step that would fail does', async () => {
    await open(runOf({ phase: { kind: 'ready' }, overview: { kind: 'fails', reason: 'no', step: 0 } }));
    await press(screen.getByText('実行する'));
    expect(mockRunCalls.start).not.toHaveBeenCalled();
  });

  it('done: the hashes can be looked at, and closing ends the run', async () => {
    await open(runOf({ phase: { kind: 'done' }, hashes: [HASH, HASH] }));
    expect(screen.getByText('実行しました')).toBeTruthy();
    await press(screen.getByText('とじる'));
    expect(mockRunCalls.close).toHaveBeenCalled();
  });
});
