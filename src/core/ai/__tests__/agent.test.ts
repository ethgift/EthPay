import { runAgent, type AgentEvent, type AgentTool } from '../agent';
import { AiError, type AiClient, type AiReply, type AiRequest } from '../types';

/** A client that answers from a script and remembers what it was sent. */
function scripted(replies: AiReply[]): { client: AiClient; seen: AiRequest[] } {
  const seen: AiRequest[] = [];
  return {
    seen,
    client: {
      checkKey: async () => 'ok',
      send: async (_key, req) => {
        seen.push(JSON.parse(JSON.stringify(req)) as AiRequest);
        const next = replies.shift();
        if (!next) throw new Error('No reply scripted.');
        return next;
      },
    },
  };
}

const call = (id: string, name: string, input: unknown): AiReply => ({ turn: { role: 'assistant', text: '', calls: [{ id, name, input }], raw: [{ id }] }, stop: 'tools' });
const say = (text: string, stop: AiReply['stop'] = 'end'): AiReply => ({ turn: { role: 'assistant', text, calls: [], raw: [{ text }] }, stop });

const echo: AgentTool = { name: 'echo', description: 'Says it back.', inputSchema: { type: 'object' }, run: async (input) => ({ content: JSON.stringify(input) }) };
const broken: AgentTool = { name: 'broken', description: 'Fails.', inputSchema: { type: 'object' }, run: async () => Promise.reject(new Error('secret internal detail')) };

const run = (client: AiClient, tools: AgentTool[], events: AgentEvent[] = [], maxRounds?: number) =>
  runAgent({ client, key: 'k', model: 'm', system: 's', tools, turns: [{ role: 'user', text: 'hello' }], onEvent: (e) => events.push(e), maxRounds });

describe('the tool loop', () => {
  it('runs the tools the AI asks for and sends the results back, until it answers', async () => {
    const { client, seen } = scripted([call('c1', 'echo', { a: 1 }), say('done')]);
    const events: AgentEvent[] = [];
    const result = await run(client, [echo], events);
    expect(result.stop).toBe('end');
    expect(result.added.map((t) => t.role)).toEqual(['assistant', 'tool', 'assistant']);
    expect(result.added[1]).toEqual({ role: 'tool', results: [{ id: 'c1', name: 'echo', content: '{"a":1}' }] });
    // The second request carries the whole conversation so far.
    expect(seen[1].turns.map((t) => t.role)).toEqual(['user', 'assistant', 'tool']);
    // The AI is only told about the tools, never handed their code.
    expect(seen[0].tools).toEqual([{ name: 'echo', description: 'Says it back.', inputSchema: { type: 'object' } }]);
    expect(events).toEqual([{ type: 'tool-done', name: 'echo', isError: false }]);
  });

  it('answers an unknown tool, unreadable JSON and a failing tool with an error the AI can act on', async () => {
    const reply: AiReply = {
      turn: {
        role: 'assistant',
        text: '',
        calls: [
          { id: '1', name: 'nope', input: {} },
          { id: '2', name: 'echo', invalid: '{"a": ' },
          { id: '3', name: 'broken', input: {} },
        ],
        raw: [],
      },
      stop: 'tools',
    };
    const { client } = scripted([reply, say('ok')]);
    const result = await run(client, [echo, broken]);
    const results = (result.added[1] as { results: { content: string; isError?: boolean }[] }).results;
    expect(results.map((r) => r.isError)).toEqual([true, true, true]);
    expect(results[0].content).toContain('no tool of that name');
    expect(JSON.parse(results[1].content)).toEqual({ INVALID_JSON: '{"a": ' });
    // What went wrong inside the app is not passed on.
    expect(results[2].content).not.toContain('secret internal detail');
  });

  it('runs no tool from an answer that was cut short or declined', async () => {
    const ran = jest.fn(async () => ({ content: 'x' }));
    const tool: AgentTool = { ...echo, run: ran };
    for (const stop of ['max_tokens', 'refusal'] as const) {
      const cut: AiReply = { turn: { role: 'assistant', text: '', calls: [{ id: '1', name: 'echo', input: {} }], raw: [] }, stop };
      const { client } = scripted([cut]);
      const result = await run(client, [tool]);
      expect(result.stop).toBe(stop);
      expect(result.added).toHaveLength(1);
    }
    expect(ran).not.toHaveBeenCalled();
  });

  it('stops a loop that never ends', async () => {
    const { client } = scripted(Array.from({ length: 5 }, (_, i) => call(`c${i}`, 'echo', {})));
    const result = await run(client, [echo], [], 3);
    expect(result.stop).toBe('too-many-rounds');
    expect(result.added.filter((t) => t.role === 'assistant')).toHaveLength(3);
  });
});

describe('the tool loop, when things go wrong part of the way', () => {
  const failing = (script: (AiReply | AiError)[]): { client: AiClient; seen: AiRequest[] } => {
    const seen: AiRequest[] = [];
    return {
      seen,
      client: {
        checkKey: async () => 'ok',
        send: async (_key, req) => {
          seen.push(JSON.parse(JSON.stringify(req)) as AiRequest);
          const next = script.shift();
          if (!next) throw new Error('No reply scripted.');
          if (next instanceof AiError) throw next;
          return next;
        },
      },
    };
  };
  const go = (client: AiClient, tools: AgentTool[], over: Partial<Parameters<typeof runAgent>[0]> = {}) => {
    const events: AgentEvent[] = [];
    const waits: number[] = [];
    const result = runAgent({ client, key: 'k', model: 'm', system: 's', tools, turns: [{ role: 'user', text: 'hello' }], onEvent: (e) => events.push(e), sleep: async (s) => void waits.push(s), ...over });
    return { result, events, waits };
  };

  it('does not keep an answer with neither words nor tool calls', async () => {
    const { client } = failing([{ turn: { role: 'assistant', text: '', calls: [], raw: [] }, stop: 'refusal' }]);
    const out = await go(client, [echo]).result;
    expect(out).toMatchObject({ added: [], stop: 'refusal' });
  });

  it('tries a busy provider again after a wait, and says it is waiting', async () => {
    const { client, seen } = failing([new AiError('overloaded', null, 529), new AiError('rate', null, 429, 7), say('done')]);
    const { result, events, waits } = go(client, [echo]);
    expect((await result).stop).toBe('end');
    expect(seen).toHaveLength(3);
    // The first wait is the app's own; the second is the one the provider asked for.
    expect(waits).toEqual([2, 7]);
    expect(events.filter((e) => e.type === 'waiting')).toEqual([{ type: 'waiting', seconds: 2 }, { type: 'waiting', seconds: 7 }]);
  });

  it('gives up after a few tries, at once on a long wait, and at once on anything that waiting will not mend', async () => {
    const busy = failing([new AiError('overloaded', null, 529), new AiError('overloaded', null, 529), new AiError('overloaded', null, 529)]);
    await expect(go(busy.client, [echo]).result).rejects.toMatchObject({ code: 'overloaded' });
    expect(busy.seen).toHaveLength(3);
    const long = failing([new AiError('rate', null, 429, 600)]);
    await expect(go(long.client, [echo]).result).rejects.toMatchObject({ code: 'rate' });
    expect(long.seen).toHaveLength(1);
    const auth = failing([new AiError('auth', null, 401)]);
    await expect(go(auth.client, [echo]).result).rejects.toMatchObject({ code: 'auth' });
    expect(auth.seen).toHaveLength(1);
    // An overload reported in the middle of an answer (no status): part of it may be on the screen already.
    const mid = failing([new AiError('overloaded')]);
    await expect(go(mid.client, [echo]).result).rejects.toMatchObject({ code: 'overloaded' });
    expect(mid.seen).toHaveLength(1);
  });

  it('keeps the rounds that worked when a later request fails, so the AI remembers what it found', async () => {
    const { client } = failing([call('c1', 'echo', { a: 1 }), call('c2', 'echo', { a: 2 }), new AiError('bad-request', 'nope', 400)]);
    const out = await go(client, [echo]).result;
    expect(out.stop).toBe('failed');
    expect(out.error).toMatchObject({ code: 'bad-request' });
    expect(out.added.map((t) => t.role)).toEqual(['assistant', 'tool', 'assistant', 'tool']);
  });

  it('runs no further tool once the owner has stopped it, and still answers every call', async () => {
    const controller = new AbortController();
    const ran: string[] = [];
    const stopper: AgentTool = { name: 'first', description: '', inputSchema: {}, run: async () => (ran.push('first'), controller.abort(), { content: 'ok' }) };
    const later: AgentTool = { name: 'later', description: '', inputSchema: {}, run: async () => (ran.push('later'), { content: 'ok' }) };
    const two: AiReply = { turn: { role: 'assistant', text: '', calls: [{ id: '1', name: 'first', input: {} }, { id: '2', name: 'later', input: {} }], raw: [{}] }, stop: 'tools' };
    const { client, seen } = failing([two, say('never asked')]);
    const out = await go(client, [stopper, later], { signal: controller.signal }).result;
    expect(ran).toEqual(['first']);
    expect(out.stop).toBe('failed');
    expect(out.error).toMatchObject({ code: 'aborted' });
    const results = (out.added[1] as { results: { id: string; isError?: boolean }[] }).results;
    // The one that was running when the stop came is let go of; the one after it never starts.
    expect(results.map((r) => [r.id, !!r.isError])).toEqual([['1', true], ['2', true]]);
    expect(seen).toHaveLength(1);
  });

  it('answers a tool call with a name out of the language itself like any unknown tool', async () => {
    const { client } = failing([call('c1', '__proto__', {}), call('c2', 'constructor', {}), say('ok')]);
    const out = await go(client, [echo]).result;
    expect(out.stop).toBe('end');
    expect((out.added[1] as { results: { isError?: boolean }[] }).results[0].isError).toBe(true);
  });

  it('adds up what every request of a run used', async () => {
    const used = (reply: AiReply, input: number, output: number): AiReply => ({ ...reply, usage: { input, output, cached: 0 } });
    const { client } = failing([used(call('c1', 'echo', {}), 100, 10), used(say('done'), 150, 20)]);
    expect((await go(client, [echo]).result).usage).toEqual({ input: 250, output: 30, cached: 0 });
    // Also when the run ends in a failure after a round that worked.
    const partly = failing([used(call('c1', 'echo', {}), 100, 10), new AiError('bad-request', null, 400)]);
    expect((await go(partly.client, [echo]).result).usage).toEqual({ input: 100, output: 10, cached: 0 });
  });
});

describe('the tool loop keeps a tool from holding it up', () => {
  const failing = (script: AiReply[]): AiClient => ({
    checkKey: async () => 'ok',
    send: async () => {
      const next = script.shift();
      if (!next) throw new Error('No reply scripted.');
      return next;
    },
  });
  const go = (client: AiClient, tools: AgentTool[], over: Partial<Parameters<typeof runAgent>[0]> = {}) =>
    runAgent({ client, key: 'k', model: 'm', system: 's', tools, turns: [{ role: 'user', text: 'hello' }], onEvent: () => {}, sleep: async () => {}, ...over });

  it('gives up on a tool that takes too long, tells the tool so, and goes on', async () => {
    let told = false;
    const stuck: AgentTool = {
      name: 'stuck',
      description: '',
      inputSchema: {},
      run: (_input, signal) =>
        new Promise(() => {
          signal?.addEventListener('abort', () => (told = true));
        }),
    };
    const out = await go(failing([call('c1', 'stuck', {}), say('done')]), [stuck], { toolSeconds: 0.02 });
    expect(out.stop).toBe('end');
    const result = (out.added[1] as { results: { content: string; isError?: boolean }[] }).results[0];
    expect(result.isError).toBe(true);
    expect(result.content).toContain('took too long');
    expect(told).toBe(true);
  });

  it('lets go of a tool the moment the owner stops the answer', async () => {
    const controller = new AbortController();
    const stuck: AgentTool = { name: 'stuck', description: '', inputSchema: {}, run: () => new Promise(() => {}) };
    const running = go(failing([call('c1', 'stuck', {})]), [stuck], { signal: controller.signal, toolSeconds: 60 });
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    const out = await running;
    expect(out.stop).toBe('failed');
    expect(out.error).toMatchObject({ code: 'aborted' });
    expect((out.added[1] as { results: { content: string }[] }).results[0].content).toContain('Stopped by the user');
  });

  it('runs at most a handful of tools from one answer, and answers the rest without running them', async () => {
    const ran: number[] = [];
    const count: AgentTool = { name: 'count', description: '', inputSchema: {}, run: async (input) => (ran.push((input as { n: number }).n), { content: 'ok' }) };
    const many: AiReply = { turn: { role: 'assistant', text: '', calls: Array.from({ length: 20 }, (_, n) => ({ id: `c${n}`, name: 'count', input: { n } })), raw: [{}] }, stop: 'tools' };
    const out = await go(failing([many, say('done')]), [count]);
    expect(ran).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const results = (out.added[1] as { results: { isError?: boolean; content: string }[] }).results;
    expect(results).toHaveLength(20);
    expect(results.slice(8).every((r) => r.isError && r.content.includes('Too many tool calls'))).toBe(true);
  });
});
