import { MAX_RUN_INPUT, runAgent, type AgentTool } from '../agent';
import { AiError, type AiClient, type AiReply, type AiRequest } from '../types';

/**
 * What one run may cost, and what it leaves behind (review of 2026-12-16): web tool uses are a budget for the whole
 * run (A4-TP-2), a paused answer is never left at the end of the history (A4-TP-4), the run ends once what was asked
 * for is in (A4-TP-6), and a conversation grown past MAX_RUN_INPUT is not sent again.
 */
function scripted(replies: (AiReply | Error)[]): { client: AiClient; seen: AiRequest[] } {
  const seen: AiRequest[] = [];
  return {
    seen,
    client: {
      checkKey: async () => 'ok',
      send: async (_key, req) => {
        seen.push(JSON.parse(JSON.stringify(req)) as AiRequest);
        const next = replies.shift();
        if (!next) throw new Error('No reply scripted.');
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}

/** An answer that used the AI company's web tools (as the raw blocks show) and asked for one of the app's tools. */
const searched = (searches: number, fetches: number, input = 1_000): AiReply => ({
  turn: {
    role: 'assistant',
    text: '',
    calls: [{ id: `c${Math.random()}`, name: 'echo', input: {} }],
    raw: [
      ...Array.from({ length: searches }, () => ({ type: 'server_tool_use', name: 'web_search' })),
      ...Array.from({ length: fetches }, () => ({ type: 'server_tool_use', name: 'web_fetch' })),
      { type: 'tool_use', name: 'echo' },
    ],
  },
  stop: 'tools',
  usage: { input, output: 10, cached: 0 },
});
const pausedTurn = (): AiReply => ({ turn: { role: 'assistant', text: '', calls: [], raw: [{ type: 'server_tool_use', name: 'web_search' }] }, stop: 'pause', usage: { input: 100, output: 1, cached: 0 } });
const say = (text: string): AiReply => ({ turn: { role: 'assistant', text, calls: [], raw: [{ text }] }, stop: 'end' });

const echo: AgentTool = { name: 'echo', description: 'Says it back.', inputSchema: { type: 'object' }, run: async () => ({ content: 'ok' }) };
const WEB = [
  { name: 'web_search' as const, maxUses: 5 },
  { name: 'web_fetch' as const, maxUses: 5 },
];
const run = (client: AiClient, extra: Partial<Parameters<typeof runAgent>[0]> = {}) =>
  runAgent({ client, key: 'k', model: 'm', system: 's', tools: [echo], web: WEB, turns: [{ role: 'user', text: 'hi' }], onEvent: () => {}, ...extra });

describe('web tool uses are one budget for the whole run (A4-TP-2)', () => {
  it('each request is offered only what is left, and none once it is spent', async () => {
    const { client, seen } = scripted([searched(3, 1), searched(2, 4), say('done')]);
    await run(client);
    expect(seen[0].web).toEqual(WEB);
    expect(seen[1].web).toEqual([
      { name: 'web_search', maxUses: 2 },
      { name: 'web_fetch', maxUses: 4 },
    ]);
    // Both spent: the third request carries no web tools at all.
    expect(seen[2].web).toBeUndefined();
  });
});

describe('a paused answer is never left at the end (A4-TP-4)', () => {
  it('the continuation failing drops the paused turn; rounds before it are kept', async () => {
    const { client } = scripted([searched(1, 0), pausedTurn(), new AiError('network')]);
    const r = await run(client);
    expect(r.stop).toBe('failed');
    expect(r.added.map((t) => t.role)).toEqual(['assistant', 'tool']);
  });

  it('rounds running out on a pause drop it too', async () => {
    const { client } = scripted([pausedTurn(), pausedTurn()]);
    await expect(run(client, { maxRounds: 2 })).resolves.toMatchObject({ added: [], stop: 'too-many-rounds' });
  });
});

describe('the run ends when it should (A4-TP-6, input size)', () => {
  it('once `done` holds after a round of tools, no further request is made', async () => {
    let handedIn = false;
    const tool: AgentTool = { ...echo, run: async () => ((handedIn = true), { content: 'accepted' }) };
    const { client, seen } = scripted([searched(0, 0), say('never asked')]);
    const r = await run(client, { tools: [tool], done: () => handedIn });
    expect(r.stop).toBe('end');
    expect(seen).toHaveLength(1);
  });

  it(`a request past ${MAX_RUN_INPUT} input tokens is the last`, async () => {
    const { client, seen } = scripted([searched(0, 0, MAX_RUN_INPUT + 1), say('never asked')]);
    const r = await run(client);
    expect(r.stop).toBe('too-many-rounds');
    expect(seen).toHaveLength(1);
  });
});

it('a continuation that ends with nothing to keep leaves no paused turn either (review of the fixes, A5-9)', async () => {
  const empty: AiReply = { turn: { role: 'assistant', text: '', calls: [], raw: [] }, stop: 'max_tokens', usage: { input: 100, output: 1, cached: 0 } };
  const { client } = scripted([pausedTurn(), empty]);
  const r = await run(client);
  expect(r.added).toEqual([]);
});
