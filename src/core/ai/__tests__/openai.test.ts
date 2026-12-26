import { fakeTransport, response, sse } from '../__fixtures__/http';
import { createOpenAiClient, openaiRequestBody } from '../openai';
import { AiError, type AiEvent, type AiRequest, type AiTurn } from '../types';

// A made-up string in the shape of a key. It opens nothing.
const KEY = `sk-proj-${'t'.repeat(40)}`;
const tools = [{ name: 'get_contract', description: 'Looks a contract up.', inputSchema: { type: 'object', properties: { address: { type: 'string' } }, required: ['address'] } }];
const request = (turns: AiTurn[]): AiRequest => ({ model: 'gpt-6.2-sol', system: 'You help build recipes.', tools, turns });

const reasoning = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'enc-abc' };
const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'get_contract', arguments: '{"address":"0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35"}', status: 'completed' };
const message = { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'コントラクトを調べます。', annotations: [] }], created_by: { type: 'model' } };

/** A streamed answer in the Responses API's events: reasoning, a sentence, one tool call. */
const TOOL_ANSWER = sse(
  [
    { type: 'response.created', response: { id: 'resp_1' } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [] } },
    { type: 'response.output_item.done', output_index: 0, item: reasoning },
    { type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'msg_1', role: 'assistant', content: [] } },
    { type: 'response.output_text.delta', output_index: 1, content_index: 0, delta: 'コントラクトを' },
    { type: 'response.output_text.delta', output_index: 1, content_index: 0, delta: '調べます。' },
    { type: 'response.output_item.done', output_index: 1, item: message },
    { type: 'response.output_item.added', output_index: 2, item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'get_contract', arguments: '' } },
    { type: 'response.function_call_arguments.delta', output_index: 2, delta: '{"address":' },
    { type: 'response.output_item.done', output_index: 2, item: call },
    { type: 'response.completed', response: { id: 'resp_1', status: 'completed' } },
  ],
  false,
);

describe('talking to OpenAI', () => {
  it('sends the documented request, to OpenAI only, with the key in its header', async () => {
    const { transport, requests } = fakeTransport([response(200, TOOL_ANSWER)]);
    await createOpenAiClient(transport).send(KEY, request([{ role: 'user', text: 'この金庫に預ける機能を作りたい' }]), () => {});
    const [r] = requests;
    expect(r.url).toBe('https://api.openai.com/v1/responses');
    expect(r.headers).toEqual({ 'content-type': 'application/json', authorization: `Bearer ${KEY}` });
    expect(r.body).not.toContain(KEY);
    expect(JSON.parse(r.body!)).toEqual({
      model: 'gpt-6.2-sol',
      instructions: 'You help build recipes.',
      input: [{ role: 'user', content: 'この金庫に預ける機能を作りたい' }],
      tools: [{ type: 'function', name: 'get_contract', description: 'Looks a contract up.', parameters: tools[0].inputSchema, strict: false }],
      stream: true,
      store: false,
      include: ['reasoning.encrypted_content'],
    });
  });

  it('reads a streamed answer: text as it arrives, and tool calls once whole', async () => {
    const { transport } = fakeTransport([response(200, TOOL_ANSWER)]);
    const events: AiEvent[] = [];
    const reply = await createOpenAiClient(transport).send(KEY, request([{ role: 'user', text: 'x' }]), (e) => events.push(e));
    expect(events).toEqual([{ type: 'thinking' }, { type: 'text', delta: 'コントラクトを' }, { type: 'text', delta: '調べます。' }, { type: 'tool', name: 'get_contract' }]);
    expect(reply.stop).toBe('tools');
    expect(reply.turn.text).toBe('コントラクトを調べます。');
    expect(reply.turn.calls).toEqual([{ id: 'call_1', name: 'get_contract', input: { address: '0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35' } }]);
    expect(reply.turn.raw).toEqual([reasoning, message, call]);
  });

  it('sends every item of its answer back in order, then the tool results', () => {
    const body = openaiRequestBody(
      request([
        { role: 'user', text: 'x' },
        { role: 'assistant', text: '', calls: [], raw: [reasoning, message, call] },
        { role: 'tool', results: [{ id: 'call_1', name: 'get_contract', content: '{"verified":true}' }] },
      ]),
    );
    const { created_by: _dropped, ...sentMessage } = message;
    expect(body.input).toEqual([{ role: 'user', content: 'x' }, reasoning, sentMessage, call, { type: 'function_call_output', call_id: 'call_1', output: '{"verified":true}' }]);
  });

  it('keeps a tool call whose JSON cannot be read apart, and tells an answer cut short or declined', async () => {
    const answer = (items: object[], last: object) => sse([...items.map((item) => ({ type: 'response.output_item.done', item })), last], false);
    const send = async (body: string) => createOpenAiClient(fakeTransport([response(200, body)]).transport).send(KEY, request([{ role: 'user', text: 'x' }]), () => {});
    const bad = await send(answer([{ ...call, arguments: '{"address": "0x70' }], { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }));
    expect(bad.stop).toBe('max_tokens');
    // An answer cut short: its half tool call is neither run nor sent back.
    expect(bad.turn.calls).toEqual([]);
    expect(bad.turn.raw).toEqual([]);
    const unreadable = await send(answer([{ ...call, arguments: '{"address": "0x70' }], { type: 'response.completed', response: {} }));
    expect(unreadable.stop).toBe('tools');
    expect(unreadable.turn.calls).toEqual([{ id: 'call_1', name: 'get_contract', invalid: '{"address": "0x70' }]);
    const refused = await send(answer([{ type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: 'no' }] }], { type: 'response.completed', response: {} }));
    expect(refused.stop).toBe('refusal');
    const plain = await send(answer([message], { type: 'response.completed', response: {} }));
    expect(plain.stop).toBe('end');
  });

  it('turns failures into errors that say what to do, and never carry the key', async () => {
    const body = (code: string | null, message: string) => JSON.stringify({ error: { code, type: code, message } });
    const cases: [number, string | null, string, string][] = [
      [401, 'invalid_api_key', `Incorrect API key provided: ${KEY}`, 'auth'],
      [429, 'insufficient_quota', 'You exceeded your current quota', 'billing'],
      [429, 'rate_limit_exceeded', 'slow down', 'rate'],
      [400, 'context_length_exceeded', 'too long', 'too-large'],
      [400, null, 'bad', 'bad-request'],
      [404, 'model_not_found', 'no such model', 'model'],
      [500, null, 'oops', 'server'],
    ];
    for (const [status, code, message, expected] of cases) {
      const { transport } = fakeTransport([response(status, body(code, message))]);
      const err = (await createOpenAiClient(transport)
        .send(KEY, request([{ role: 'user', text: 'x' }]), () => {})
        .catch((e: unknown) => e)) as AiError;
      expect(err).toBeInstanceOf(AiError);
      expect(err.code).toBe(expected);
      expect(`${err.message} ${err.detail}`).not.toContain(KEY);
    }
    const inside = sse([{ type: 'response.failed', response: { error: { code: 'rate_limit_exceeded', message: 'x' } } }], false);
    const failed = await createOpenAiClient(fakeTransport([response(200, inside)]).transport)
      .send(KEY, request([{ role: 'user', text: 'x' }]), () => {})
      .catch((e: AiError) => e.code);
    expect(failed).toBe('rate');
    const cut = sse([{ type: 'response.output_text.delta', delta: 'a' }], false);
    expect(
      await createOpenAiClient(fakeTransport([response(200, cut)]).transport)
        .send(KEY, request([{ role: 'user', text: 'x' }]), () => {})
        .catch((e: AiError) => e.code),
    ).toBe('network');
  });

  it('asks whether a key works without spending anything', async () => {
    const check = async (status: number) => {
      const { transport, requests } = fakeTransport([response(status, '{}')]);
      const result = await createOpenAiClient(transport).checkKey(KEY, 'gpt-6.2-sol');
      expect(requests[0]).toMatchObject({ url: 'https://api.openai.com/v1/models/gpt-6.2-sol', method: 'GET' });
      return result;
    };
    expect(await check(200)).toBe('ok');
    expect(await check(401)).toBe('invalid');
    expect(await check(404)).toBe('model');
    expect(await check(503)).toBe('failed');
  });
});
