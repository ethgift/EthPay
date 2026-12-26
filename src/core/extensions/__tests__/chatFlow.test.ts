/**
 * The whole way from a conversation to a registered extension, against a
 * stand-in for the AI company (no real call is made): the AI looks the
 * contract up, hands back a recipe, the app checks it, the owner registers
 * it, and it builds the transaction it describes.
 */
import { decodeFunctionData, type Abi } from 'viem';

import { runAgent, type AgentEvent } from '@/core/ai/agent';
import { fakeTransport, response, sse, TEST_KEY } from '@/core/ai/__fixtures__/http';
import { createClaudeClient } from '@/core/ai/claude';
import type { AiTurn } from '@/core/ai/types';

import { recipeTools } from '../aiTools';
import { DEV_BOARD } from '../devFixture';
import { recipeInstructions } from '../instructions';
import type { Recipe } from '../recipe';
import { buildStep } from '../run';
import { createSourceBook } from '../source';
import { addExtension } from '../store';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

/** One streamed answer of the stand-in AI: some text and, perhaps, a tool call. */
function answer(text: string, call?: { id: string; name: string; input: unknown }): string {
  const events: object[] = [
    { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', content: [] } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
  ];
  if (call) {
    const json = JSON.stringify(call.input);
    const half = Math.floor(json.length / 2);
    events.push(
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: call.id, name: call.name, input: {} } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: json.slice(0, half) } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: json.slice(half) } },
      { type: 'content_block_stop', index: 1 },
    );
  }
  events.push({ type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn' } }, { type: 'message_stop' });
  return sse(events);
}

const draft = {
  name: '掲示板に書く',
  description: '話題の番号を付けて、メッセージを書き込みます。',
  inputs: [
    { id: 'topic', kind: 'number', label: '話題の番号' },
    { id: 'message', kind: 'text', label: 'メッセージ', maxLength: 140 },
  ],
  values: [],
  steps: [{ kind: 'call', to: { address: DEV_BOARD }, function: 'post(uint256,string)', args: [{ input: 'topic' }, { input: 'message' }] }],
};

describe('from a conversation to a registered extension', () => {
  it('builds, checks, registers and runs a recipe the stand-in AI wrote', async () => {
    // The AI's first try calls a function the contract does not have; the app says so and it fixes it.
    const wrong = { ...draft, steps: [{ ...draft.steps[0], function: 'write(uint256,string)' }] };
    const { transport, requests } = fakeTransport([
      response(200, answer('コントラクトを調べます。', { id: 't1', name: 'get_contract', input: { address: DEV_BOARD } })),
      response(200, answer('レシピを出します。', { id: 't2', name: 'submit_recipe', input: { recipe: wrong } })),
      response(200, answer('直します。', { id: 't3', name: 'submit_recipe', input: { recipe: draft } })),
      response(200, answer('ためします。', { id: 't4', name: 'try_recipe', input: { inputs: { topic: '7', message: 'こんにちは' } } })),
      response(200, answer('「掲示板に書く」ができました。画面の「登録する」で登録できます。')),
    ]);
    const drafts: Recipe[] = [];
    const tools = recipeTools({
      book: createSourceBook({ fetcher: async () => ({ status: 500, json: async () => ({}) }), chainId: 31337, fixture: true }),
      self: ME,
      read: async () => 0n,
      simulate: async (txs) => ({ kind: 'full', steps: txs.map(() => ({ status: 'success' as const })), changes: [] }),
      now: () => 1_800_000_000,
      onDraft: (r) => drafts.push(r),
    });
    const events: AgentEvent[] = [];
    const turns: AiTurn[] = [{ role: 'user', text: `${DEV_BOARD} の掲示板に書き込む機能を作りたい` }];
    const result = await runAgent({
      client: createClaudeClient(transport),
      key: TEST_KEY,
      model: 'claude-opus-5-5',
      system: recipeInstructions({ chainName: 'ローカル（開発用）', chainId: 31337 }),
      tools,
      turns,
      onEvent: (e) => events.push(e),
    });

    expect(result.stop).toBe('end');
    expect(requests).toHaveLength(5);
    expect(requests.every((r) => r.url === 'https://api.anthropic.com/v1/messages')).toBe(true);
    expect(events.filter((e) => e.type === 'tool-done')).toEqual([
      { type: 'tool-done', name: 'get_contract', isError: false },
      { type: 'tool-done', name: 'submit_recipe', isError: true },
      { type: 'tool-done', name: 'submit_recipe', isError: false },
      { type: 'tool-done', name: 'try_recipe', isError: false },
    ]);
    // The refused draft's problems went back to the AI as a tool result.
    const third = JSON.parse(requests[2].body!) as { messages: { role: string; content: { type: string; content?: string; is_error?: boolean }[] }[] };
    const refused = third.messages.at(-1)!.content[0];
    expect(refused.is_error).toBe(true);
    expect(refused.content).toContain('has no function \\"write(uint256,string)\\"');
    // Nothing the app sent carried the owner's address.
    for (const r of requests) expect(r.body!.toLowerCase()).not.toContain(ME.slice(2).toLowerCase());

    // Only the draft that passed every check was shown to the owner, with the ABI from the fixture's "published source".
    expect(drafts).toHaveLength(1);
    const [recipe] = drafts;
    expect(recipe.contracts).toEqual([{ address: DEV_BOARD, name: 'MockBoard', verified: 'fixture', checkedAt: 1_800_000_000 }]);
    const lastText = result.added.at(-1);
    expect(lastText?.role === 'assistant' && lastText.text).toContain('登録する');

    // The owner registers it, and it runs like any hand-written recipe.
    const list = addExtension([], { id: 'abcdef12', recipe, now: 1 });
    const step = await buildStep(list[0].recipe, 0, {
      self: ME,
      inputs: { topic: { kind: 'number', value: 7n }, message: { kind: 'text', value: 'こんにちは' } },
      now: 1_800_000_000,
      read: async () => 0n,
    });
    expect(step.tx.to).toBe(DEV_BOARD);
    const call = step.kind === 'call' ? decodeFunctionData({ abi: [step.function] as Abi, data: step.tx.data! }) : null;
    expect(call).toEqual({ functionName: 'post', args: [7n, 'こんにちは'] });
  });
});
