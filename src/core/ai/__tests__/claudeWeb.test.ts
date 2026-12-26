import { fakeTransport, response, sse, TEST_KEY } from '../__fixtures__/http';
import { runAgent, type AgentEvent } from '../agent';
import { claudeRequestBody, createClaudeClient, webToolSpecs } from '../claude';
import { createOpenAiClient } from '../openai';
import { AiError, type AiRequest } from '../types';

/** Claude's own web tools (web search, web fetch): what is asked for, how a paused answer goes on, what is counted. */

const request = (web: AiRequest['web'], model = 'claude-opus-5-5'): AiRequest => ({ model, system: 'You help.', tools: [], turns: [{ role: 'user', text: 'ETH の値動きの画面を作りたい' }], web });

/** An answer that searched once and then paused (the server's own loop ran long). */
const PAUSED = sse([
  { type: 'message_start', message: { id: 'msg_1', usage: { input_tokens: 10, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} } },
  { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"query":"ETH price"}' } },
  { type: 'content_block_stop', index: 0 },
  {
    type: 'content_block_start',
    index: 1,
    content_block: { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', title: 'T', url: 'https://example.org/', encrypted_content: 'ENC123' }] },
  },
  { type: 'content_block_stop', index: 1 },
  { type: 'message_delta', delta: { stop_reason: 'pause_turn' }, usage: { output_tokens: 20, server_tool_use: { web_search_requests: 1 } } },
  { type: 'message_stop' },
]);

const DONE = sse([
  { type: 'message_start', message: { id: 'msg_2', usage: { input_tokens: 30, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '調べました。' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
  { type: 'message_stop' },
]);

describe("Claude's web tools", () => {
  it('asks for the filtering versions on Opus and Sonnet, the plain ones on Haiku, with the limits given', () => {
    const web = [{ name: 'web_search', maxUses: 3 }, { name: 'web_fetch', maxUses: 2, domains: ['etherscan.io'] }] as const;
    expect(webToolSpecs('claude-opus-5-5', web)).toEqual([
      { type: 'web_search_20260209', name: 'web_search', max_uses: 3 },
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 2, allowed_domains: ['etherscan.io'], max_content_tokens: 20000 },
    ]);
    expect(webToolSpecs('claude-haiku-5-5', web).map((t) => t.type)).toEqual(['web_search_20250305', 'web_fetch_20250910']);
    // None asked for: none sent.
    expect((claudeRequestBody(request(undefined)).tools as unknown[]).length).toBe(0);
    expect((claudeRequestBody(request(web)).tools as { name: string }[]).map((t) => t.name)).toEqual(['web_search', 'web_fetch']);
  });

  it('keeps a paused answer whole, sends it back unchanged, and goes on; searches are counted', async () => {
    const { transport, requests } = fakeTransport([response(200, PAUSED), response(200, DONE)]);
    const events: AgentEvent[] = [];
    const result = await runAgent({
      client: createClaudeClient(transport),
      key: TEST_KEY,
      model: 'claude-opus-5-5',
      system: 'You help.',
      tools: [],
      web: [{ name: 'web_search', maxUses: 3 }],
      turns: [{ role: 'user', text: 'ETH の値動き' }],
      onEvent: (e) => events.push(e),
    });
    expect(result.stop).toBe('end');
    expect(result.usage.searches).toBe(1);
    expect(events).toContainEqual({ type: 'server-tool', name: 'web_search' });
    // The second request carries the paused answer exactly, encrypted search results included, and no "continue".
    const second = JSON.parse(requests[1].body!);
    expect(second.messages).toHaveLength(2);
    expect(second.messages[1].role).toBe('assistant');
    expect(second.messages[1].content[0]).toEqual({ type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'ETH price' } });
    expect(second.messages[1].content[1].content[0].encrypted_content).toBe('ENC123');
    // Then the two answers go back as one turn of the AI's.
    expect(result.added.map((t) => t.role)).toEqual(['assistant', 'assistant']);
  });

  it('stops after the rounds allowed when the answer pauses every time', async () => {
    const { transport, requests } = fakeTransport(Array.from({ length: 5 }, () => response(200, PAUSED)));
    const result = await runAgent({ client: createClaudeClient(transport), key: TEST_KEY, model: 'claude-opus-5-5', system: 's', tools: [], web: [{ name: 'web_search', maxUses: 1 }], turns: [{ role: 'user', text: 'x' }], onEvent: () => {}, maxRounds: 3 });
    expect(result.stop).toBe('too-many-rounds');
    expect(requests).toHaveLength(3);
  });

  it('says plainly when the owner’s organisation has web search turned off', async () => {
    const body = JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'web search is not enabled for this organization' } });
    const { transport } = fakeTransport([response(400, body), response(400, body)]);
    await expect(createClaudeClient(transport).send(TEST_KEY, request([{ name: 'web_search', maxUses: 1 }]), () => {})).rejects.toMatchObject({ code: 'web-off' });
  });

  it('OpenAI is never asked with web tools: nothing is sent', async () => {
    const { transport, requests } = fakeTransport([]);
    await expect(createOpenAiClient(transport).send(TEST_KEY, request([{ name: 'web_search', maxUses: 1 }], 'gpt-6.2-sol'), () => {})).rejects.toBeInstanceOf(AiError);
    expect(requests).toHaveLength(0);
  });
});
