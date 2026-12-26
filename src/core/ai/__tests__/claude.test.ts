import { fakeTransport, response, sse, TEST_KEY } from '../__fixtures__/http';
import { claudeRequestBody, createClaudeClient, echoBlocks } from '../claude';
import { AiError, type AiEvent, type AiRequest, type AiTurn } from '../types';

const tools = [{ name: 'get_contract', description: 'Looks a contract up.', inputSchema: { type: 'object', properties: { address: { type: 'string' } }, required: ['address'] } }];
const request = (turns: AiTurn[], model = 'claude-opus-5-5'): AiRequest => ({ model, system: 'You help build recipes.', tools, turns });

/** A streamed answer: some thinking, a sentence, and one tool call whose input arrives in pieces. */
const TOOL_ANSWER = sse([
  { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: 'claude-opus-5-5' } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-abc' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'ping' },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'コントラクトを' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '調べます。' } },
  { type: 'content_block_stop', index: 1 },
  { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_contract', input: {} } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"address":"0x70' } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '0b6A60ce7EaaEA56F065753d8dcB9653dbAD35"}' } },
  { type: 'content_block_stop', index: 2 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 40 } },
  { type: 'message_stop' },
]);

describe('talking to Claude', () => {
  it('sends the documented request, to Anthropic only, with the key in its header', async () => {
    const { transport, requests } = fakeTransport([response(200, TOOL_ANSWER)]);
    await createClaudeClient(transport).send(TEST_KEY, request([{ role: 'user', text: 'この金庫に預ける機能を作りたい' }]), () => {});
    const [r] = requests;
    expect(r.url).toBe('https://api.anthropic.com/v1/messages');
    expect(r.method).toBe('POST');
    expect(r.headers).toEqual({
      'content-type': 'application/json',
      'x-api-key': TEST_KEY,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    });
    // The key is in the header and nowhere in the body.
    expect(r.body).not.toContain(TEST_KEY);
    expect(JSON.parse(r.body!)).toEqual({
      model: 'claude-opus-5-5',
      max_tokens: 64000,
      stream: true,
      cache_control: { type: 'ephemeral' },
      system: 'You help build recipes.',
      output_config: { effort: 'medium' },
      fallbacks: 'default',
      tools: [{ name: 'get_contract', description: 'Looks a contract up.', input_schema: tools[0].inputSchema, eager_input_streaming: true }],
      messages: [{ role: 'user', content: 'この金庫に預ける機能を作りたい' }],
    });
  });

  it('does not ask for a server-side fallback on a model that has none', () => {
    const body = claudeRequestBody(request([], 'claude-haiku-5-5'));
    expect(body.fallbacks).toBeUndefined();
  });

  it('reads a streamed answer: text as it arrives, and tool calls once whole', async () => {
    const { transport } = fakeTransport([response(200, TOOL_ANSWER)]);
    const events: AiEvent[] = [];
    const reply = await createClaudeClient(transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), (e) => events.push(e));
    expect(events).toEqual([{ type: 'thinking' }, { type: 'text', delta: 'コントラクトを' }, { type: 'text', delta: '調べます。' }, { type: 'tool', name: 'get_contract' }]);
    expect(reply.stop).toBe('tools');
    expect(reply.turn.text).toBe('コントラクトを調べます。');
    expect(reply.turn.calls).toEqual([{ id: 'toolu_1', name: 'get_contract', input: { address: '0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35' } }]);
    expect(reply.turn.raw).toEqual([
      { type: 'thinking', thinking: '', signature: 'sig-abc' },
      { type: 'text', text: 'コントラクトを調べます。' },
      { type: 'tool_use', id: 'toolu_1', name: 'get_contract', input: { address: '0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35' } },
    ]);
  });

  it('sends its own blocks back unchanged, with the tool results in one message', async () => {
    const { transport, requests } = fakeTransport([response(200, TOOL_ANSWER), response(200, TOOL_ANSWER)]);
    const client = createClaudeClient(transport);
    const first = await client.send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {});
    const turns: AiTurn[] = [
      { role: 'user', text: 'x' },
      first.turn,
      { role: 'tool', results: [{ id: 'toolu_1', name: 'get_contract', content: '{"verified":true}' }, { id: 'toolu_2', name: 'get_contract', content: 'no', isError: true }] },
    ];
    await client.send(TEST_KEY, request(turns), () => {});
    const sent = JSON.parse(requests[1].body!) as { messages: unknown[] };
    expect(sent.messages).toEqual([
      { role: 'user', content: 'x' },
      { role: 'assistant', content: first.turn.raw },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: '{"verified":true}' },
          { type: 'tool_result', tool_use_id: 'toolu_2', content: 'no', is_error: true },
        ],
      },
    ]);
  });

  it('keeps a tool call whose JSON cannot be read apart from the ones that can', async () => {
    const answer = sse([
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_9', name: 'get_contract', input: {} } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"address": "0x70' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
      { type: 'message_stop' },
    ]);
    const { transport } = fakeTransport([response(200, answer)]);
    const reply = await createClaudeClient(transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {});
    expect(reply.stop).toBe('tools');
    expect(reply.turn.calls).toEqual([{ id: 'toolu_9', name: 'get_contract', invalid: '{"address": "0x70' }]);
    // What goes back to the API is still a well-formed block.
    expect(reply.turn.raw).toEqual([{ type: 'tool_use', id: 'toolu_9', name: 'get_contract', input: {} }]);
  });

  it.each(['max_tokens', 'refusal', 'model_context_window_exceeded', 'something_new'])('keeps only the words of an answer that stopped on %s, so the conversation can go on', async (reason) => {
    const answer = sse([
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hm' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '調べます。' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_9', name: 'get_contract', input: {} } },
      { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"address": "0x70' } },
      { type: 'message_delta', delta: { stop_reason: reason } },
      { type: 'message_stop' },
    ]);
    const first = fakeTransport([response(200, answer)]);
    const reply = await createClaudeClient(first.transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {});
    expect(reply.stop).toBe(reason === 'something_new' ? 'other' : reason === 'model_context_window_exceeded' ? 'context' : reason);
    // No half tool call to run, and none to send back unanswered.
    expect(reply.turn.calls).toEqual([]);
    if (reason === 'refusal') {
      // Of a declined answer nothing is kept: what was written before the model stopped is not sent back.
      expect(reply.turn).toMatchObject({ text: '', raw: [] });
      return;
    }
    expect(reply.turn.raw).toEqual([{ type: 'text', text: '調べます。' }]);
    // The next request is one the API accepts: user, assistant (words only), user.
    const next = fakeTransport([response(200, sse([{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }]))]);
    await createClaudeClient(next.transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }, reply.turn, { role: 'user', text: 'つづきを頼みます' }]), () => {});
    expect((JSON.parse(next.requests[0].body!) as { messages: unknown[] }).messages).toEqual([
      { role: 'user', content: 'x' },
      { role: 'assistant', content: [{ type: 'text', text: '調べます。' }] },
      { role: 'user', content: 'つづきを頼みます' },
    ]);
  });

  it('sends two messages of the owner\'s side in a row as one, the tool results first', async () => {
    const { transport, requests } = fakeTransport([response(200, sse([{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }]))]);
    const turns: AiTurn[] = [
      { role: 'user', text: 'a' },
      { role: 'assistant', text: '', calls: [{ id: 't1', name: 'echo', input: {} }], raw: [{ type: 'tool_use', id: 't1', name: 'echo', input: {} }] },
      { role: 'tool', results: [{ id: 't1', name: 'echo', content: 'ok' }] },
      { role: 'user', text: 'b' },
      { role: 'user', text: 'c' },
    ];
    await createClaudeClient(transport).send(TEST_KEY, request(turns), () => {});
    const messages = (JSON.parse(requests[0].body!) as { messages: { role: string; content: unknown }[] }).messages;
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(messages[2].content).toEqual([
      { type: 'tool_result', tool_use_id: 't1', content: 'ok' },
      { type: 'text', text: 'b' },
      { type: 'text', text: 'c' },
    ]);
  });

  it('tells a conversation that no longer fits the model from an ordinary bad request, and survives an empty event', async () => {
    const long = fakeTransport([response(400, JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long: 1200000 tokens > 1000000 maximum' } }))]);
    await expect(createClaudeClient(long.transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {})).rejects.toMatchObject({ code: 'too-large' });
    const body = `data: null\n\n${sse([{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'はい' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }])}`;
    const reply = await createClaudeClient(fakeTransport([response(200, body)]).transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {});
    expect(reply.turn.text).toBe('はい');
  });

  it('reports a refusal, and leaves out what came before a switch of models when echoing', async () => {
    const answer = sse([
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'お手伝いできません。' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'refusal' } },
      { type: 'message_stop' },
    ]);
    const { transport } = fakeTransport([response(200, answer)]);
    expect((await createClaudeClient(transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {})).stop).toBe('refusal');

    const blocks = [
      { type: 'thinking', thinking: '', signature: 's1' },
      { type: 'text', text: 'partial' },
      { type: 'tool_use', id: 'a', name: 'x', input: {} },
      { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-5' } },
      { type: 'thinking', thinking: '', signature: 's2' },
      { type: 'tool_use', id: 'b', name: 'x', input: {} },
    ];
    expect(echoBlocks(blocks)).toEqual([blocks[1], blocks[3], blocks[4], blocks[5]]);
    expect(echoBlocks(blocks.slice(0, 3))).toEqual(blocks.slice(0, 3));
  });

  it('only runs tool calls made after the last switch of models', async () => {
    const answer = sse([
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'old', name: 'get_contract', input: {} } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-5' } } },
      { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'new', name: 'get_contract', input: {} } },
      { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"address":"0x1"}' } },
      { type: 'content_block_stop', index: 2 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
      { type: 'message_stop' },
    ]);
    const { transport } = fakeTransport([response(200, answer)]);
    const reply = await createClaudeClient(transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {});
    expect(reply.turn.calls.map((c) => c.id)).toEqual(['new']);
  });

  it('turns HTTP failures into errors that say what to do, and never carry the key', async () => {
    const body = (type: string, message: string) => JSON.stringify({ type: 'error', error: { type, message } });
    const cases: [number, string, string, string][] = [
      [401, 'authentication_error', `invalid x-api-key ${TEST_KEY}`, 'auth'],
      [402, 'billing_error', 'payment required', 'billing'],
      [400, 'invalid_request_error', 'Your credit balance is too low to access the API.', 'billing'],
      [400, 'invalid_request_error', 'messages: bad', 'bad-request'],
      [403, 'permission_error', 'no', 'permission'],
      [404, 'not_found_error', 'model: nope', 'model'],
      [413, 'request_too_large', 'too big', 'too-large'],
      [429, 'rate_limit_error', 'slow down', 'rate'],
      [500, 'api_error', 'oops', 'server'],
      [529, 'overloaded_error', 'busy', 'overloaded'],
    ];
    for (const [status, type, message, code] of cases) {
      const { transport } = fakeTransport([response(status, body(type, message), status === 429 ? { 'retry-after': '12' } : {})]);
      const err = await createClaudeClient(transport)
        .send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {})
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AiError);
      const e = err as AiError;
      expect(e.code).toBe(code);
      expect(`${e.message} ${e.detail}`).not.toContain(TEST_KEY);
      if (status === 429) expect(e.retryAfter).toBe(12);
    }
  });

  it('reports a dropped connection, a stream that stops short, and an error sent inside the stream', async () => {
    const client = (answers: Parameters<typeof fakeTransport>[0]) => createClaudeClient(fakeTransport(answers).transport);
    const send = (c: ReturnType<typeof client>) => c.send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {}).catch((e: AiError) => e.code);
    expect(await send(client([new Error('fetch failed')]))).toBe('network');
    const cut = sse([{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }]);
    expect(await send(client([response(200, cut)]))).toBe('network');
    const inside = sse([{ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]);
    expect(await send(client([response(200, inside)]))).toBe('overloaded');
  });

  it('asks whether a key works without spending anything', async () => {
    const check = async (status: number | Error) => {
      const { transport, requests } = fakeTransport([status instanceof Error ? status : response(status, '{}')]);
      const result = await createClaudeClient(transport).checkKey(TEST_KEY, 'claude-opus-5-5');
      expect(requests[0]).toMatchObject({ url: 'https://api.anthropic.com/v1/models/claude-opus-5-5', method: 'GET' });
      expect(requests[0].body).toBeUndefined();
      return result;
    };
    expect(await check(200)).toBe('ok');
    expect(await check(401)).toBe('invalid');
    expect(await check(404)).toBe('model');
    expect(await check(500)).toBe('failed');
    expect(await check(new Error('offline'))).toBe('failed');
  });

  it('reports what a request used: everything sent (cached or not), and what was written', async () => {
    const answer = sse([
      { type: 'message_start', message: { id: 'm', usage: { input_tokens: 12, cache_creation_input_tokens: 300, cache_read_input_tokens: 5000, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'はい' } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 42 } },
      { type: 'message_stop' },
    ]);
    const reply = await createClaudeClient(fakeTransport([response(200, answer)]).transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {});
    expect(reply.usage).toEqual({ input: 5312, output: 42, cached: 5000 });
    // A stream that says nothing about it counts as nothing, not as an error.
    const silent = sse([{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }]);
    expect((await createClaudeClient(fakeTransport([response(200, silent)]).transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {})).usage).toEqual({ input: 0, output: 0, cached: 0 });
  });

  it('does not send a blank text block back, and runs the tool calls of an answer that says it has ended', async () => {
    const answer = sse([
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '\n\n' } },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_contract', input: {} } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{}' } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
      { type: 'message_stop' },
    ]);
    const reply = await createClaudeClient(fakeTransport([response(200, answer)]).transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {});
    // Every call must get its result: the answer is treated as asking for its tools.
    expect(reply.stop).toBe('tools');
    expect(reply.turn.calls).toHaveLength(1);
    const next = fakeTransport([response(200, sse([{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }]))]);
    await createClaudeClient(next.transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }, reply.turn, { role: 'tool', results: [{ id: 'toolu_1', name: 'get_contract', content: 'ok' }] }]), () => {});
    const sent = (JSON.parse(next.requests[0].body!) as { messages: { content: unknown }[] }).messages[1].content;
    expect(sent).toEqual([{ type: 'tool_use', id: 'toolu_1', name: 'get_contract', input: {} }]);
  });

  it('goes on without the fallback beta when the key does not have it, and does not ask for it again', async () => {
    const ok = () => response(200, sse([{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'はい' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }]));
    const noBeta = response(400, JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Unexpected value(s) `server-side-fallback-2026-07-01` for the `anthropic-beta` header.' } }));
    const { transport, requests } = fakeTransport([noBeta, ok(), ok()]);
    const client = createClaudeClient(transport);
    expect((await client.send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {})).turn.text).toBe('はい');
    await client.send(TEST_KEY, request([{ role: 'user', text: 'y' }]), () => {});
    expect(requests.map((r) => 'anthropic-beta' in r.headers)).toEqual([true, false, false]);
    expect(requests.map((r) => 'fallbacks' in (JSON.parse(r.body!) as object))).toEqual([true, false, false]);
    // Any other bad request is not sent twice.
    const other = fakeTransport([response(400, JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'messages: something else is wrong' } }))]);
    await expect(createClaudeClient(other.transport).send(TEST_KEY, request([{ role: 'user', text: 'x' }]), () => {})).rejects.toMatchObject({ code: 'bad-request' });
    expect(other.requests).toHaveLength(1);
  });
});
