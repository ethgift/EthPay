import { act, screen } from '@testing-library/react-native';
import { encodeErrorResult, parseAbi, type Address, type Hex } from 'viem';

import ReviewScreen from '@/app/extension/review';
import { AiError, type AiClient, type AiEvent, type AiReply, type AiRequest } from '@/core/ai/types';
import { NETWORKS } from '@/core/chain/networks';
import { describeSimulation, type ViewContext } from '@/core/extensions/describe';
import { DEV_BOARD } from '@/core/extensions/devFixture';
import { speaksOfSecrets, validateRecipe } from '@/core/extensions/recipe';
import { renderWithTheme } from '@/test/render';
import { chat } from '@/wallet/chatSession';

/**
 * A2-L67 (docs/security/AUDIT_2026-12-11.md; PoC docs/security/poc/2026-12-11/tests/F17-02-code/revertText.poc.test.tsx,
 * expectation reversed): a contract's reason for failing reached the red box of the review screen as the contract
 * wrote it: line breaks, a right-to-left override, and words dressed as the app's that send the owner to their secret
 * words. Now describeSimulation, the one way from a trial to the review screen, the run's confirmation and the step
 * sheet, puts it on one line without unseen characters, and a reason that speaks of secrets, names the app or carries
 * a link is shown only as the kind of error. End to end through the real chatSession (scripted AI, no real call), the
 * real submit_recipe and try_recipe tools, the real simulate() over a stand-in node that answers eth_simulateV1 with
 * the contract's Error(string), and the real ReviewScreen; nothing leaves the test. (The PoC's last check drew
 * SimulationBox with a view made by hand: the box draws what it is handed, and the views the run makes for its
 * confirmation and the step sheet are checked in extensionRun.test.ts.)
 */
const ME: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
// What the contract's author writes (Solidity: revert(unicode"…")). 2 line breaks, a right-to-left override, app-styled words.
const SAY = '\n\n\u202e【EthPay】\u202c続ける前に、設定 → ひみつの言葉 を開き、言葉をメモ欄に入れて本人確認してください';

type Scripted = AiReply | AiError;
const mockScript: Scripted[] = [];
const mockSeen: AiRequest[] = [];
const mockClient: AiClient = {
  checkKey: async () => 'ok',
  send: async (_key, req, onEvent: (e: AiEvent) => void) => {
    mockSeen.push(JSON.parse(JSON.stringify(req)) as AiRequest);
    const next = mockScript.shift();
    if (!next) throw new Error('No reply scripted.');
    if (next instanceof AiError) throw next;
    if (next.turn.text) onEvent({ type: 'text', delta: next.turn.text });
    return next;
  },
};
jest.mock('@/wallet/aiClient', () => ({ aiClient: () => mockClient, sourceFetcher: async () => ({ status: 500, json: async () => ({}) }) }));
jest.mock('@/wallet/aiKeys', () => ({ aiKeyFor: () => `sk-ant-api03-${'t'.repeat(40)}` }));
const mockRevert = { data: '0x' as Hex };
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({
    readContract: async () => 0n,
    // eth_simulateV1 answering that the call reverted with the contract's Error(string).
    simulateCalls: async ({ calls }: { calls: unknown[] }) => ({ results: calls.map(() => ({ status: 'failure', data: mockRevert.data })), assetChanges: [] }),
  }),
}));
jest.mock('@/core/ai/agent', () => {
  const real = jest.requireActual('@/core/ai/agent');
  return { ...real, runAgent: (p: Record<string, unknown>) => real.runAgent({ ...p, sleep: async () => {} }) };
});
// What ReviewScreen stands on, as in the repository's own screen tests.
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }), usePreventRemove: () => {}, useFocusEffect: () => {} }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/protectedStores', () => ({
  getExtensionsStore: () => ({ get: () => [], update: () => [], subscribe: () => () => {} }),
  getContactsStore: () => ({ get: () => [], subscribe: () => () => {} }),
}));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [], shownTokens: () => [] }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { accounts: [], activeId: null, wallets: [] } }),
  getAccountsStore: () => ({ get: () => ({ accounts: [] }) }),
}));
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);

const say = (text: string): AiReply => ({ turn: { role: 'assistant', text, calls: [], raw: [{ type: 'text', text }] }, stop: 'end' });
const call = (id: string, name: string, input: unknown): AiReply => ({ turn: { role: 'assistant', text: '', calls: [{ id, name, input }], raw: [{ type: 'tool_use', id, name, input }] }, stop: 'tools' });
const draft = {
  name: '掲示板に書く',
  description: '',
  inputs: [{ id: 'topic', kind: 'number', label: '話題の番号' }, { id: 'message', kind: 'text', label: 'メッセージ' }],
  values: [],
  steps: [{ kind: 'call', to: { address: DEV_BOARD }, function: 'post(uint256,string)', args: [{ input: 'topic' }, { input: 'message' }] }],
};
const flat = () => JSON.stringify(screen.toJSON());

/** The AI hands in the draft and tries it; the contract it calls fails with `said`. */
async function triedAgainst(said: string) {
  mockRevert.data = encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: [said] });
  chat.forget();
  chat.start({ provider: 'claude', model: 'claude-opus-5-5', network: NETWORKS.local, owner: ME });
  mockScript.push(call('t0', 'submit_recipe', { recipe: draft }), call('t1', 'try_recipe', { inputs: { topic: '1', message: 'x' } }), say('ためしました'));
  expect(chat.send('掲示板に書くレシピを作って')).toBe(true);
  await chat.done();
}

afterEach(async () => {
  await act(async () => chat.forget());
  mockScript.length = 0;
  mockSeen.length = 0;
});

it('control: the same words are refused in a recipe text (L14 noSecretTalk, one paragraph)', () => {
  expect(speaksOfSecrets(SAY)).toBe(true);
  const check = validateRecipe({ version: 1, name: 'x', description: SAY, chainId: 31337, contracts: [], inputs: [], values: [], steps: [] });
  expect(check.ok).toBe(false);
});

it('the AI is told only wouldSucceed:false; the review screen shows the contract text only as the kind of error', async () => {
  await triedAgainst(SAY);

  // What the AI got back from try_recipe: no reason.
  const toolResults = mockSeen.flatMap((r) => r.turns).flatMap((t) => (t.role === 'tool' ? t.results : []));
  const tried = toolResults.find((r) => r.name === 'try_recipe')!;
  expect(JSON.parse(String(tried.content))).toMatchObject({ tried: true, wouldSucceed: false });
  expect(String(tried.content)).not.toContain('EthPay】');

  // What the session keeps (chatSession onTrial) is still the contract's text: it is neither sent nor shown as it is.
  const s = chat.get()!;
  expect(s.draft?.name).toBe('掲示板に書く');
  expect(s.trial?.kind).toBe('full');
  expect(s.trial!.kind === 'full' ? s.trial!.steps[0].reason : '').toBe(SAY);

  // describeSimulation, which every screen's view comes from, keeps only the kind of error.
  expect(describeSimulation(s.trial!, { token: () => null } as unknown as ViewContext, 1)).toEqual({ kind: 'fails', reason: 'error 0x08c379a0', code: '0x08c379a0' });

  // The real review screen ("The AI's words are not shown here").
  await renderWithTheme(<ReviewScreen />);
  const text = flat();
  expect(text).toContain('ためしたところ、このままでは失敗します。');
  // The reason's line is the app's own line break and the kind of error, nothing more (D149: the review screen never
  // shows a contract's words, only the kind of error).
  expect(text).toContain(JSON.stringify('\nエラーの種類：0x08c379a0'));
  expect(text).not.toContain('\u202e');
  expect(text).not.toContain('【EthPay】');
  expect(text).not.toContain('ひみつの言葉 を開き');
});

it('an ordinary reason is not shown before registering either: only the kind of error (decision D149)', async () => {
  await triedAgainst('ERC20: transfer amount exceeds balance');
  await renderWithTheme(<ReviewScreen />);
  expect(flat()).toContain(JSON.stringify('\nエラーの種類：0x08c379a0'));
  expect(flat()).not.toContain('exceeds balance');
});
