import { fakeTransport, sse, TEST_KEY } from '../__fixtures__/http';
import { createClaudeClient } from '../claude';
import { sseEvents, type SseEvent } from '../sse';
import type { AiReply, HttpResponse } from '../types';

/**
 * The stream reader and the Claude client against many ways of cutting the
 * same bytes into pieces (a network delivers them however it likes), and
 * against damaged streams. From a fixed seed, so a failure can be run again.
 */
const RUNS = Number(process.env.FUZZ_RUNS) || 300;

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] };
}
type Rng = ReturnType<typeof rng>;

const bytes = (s: string) => new TextEncoder().encode(s);

/** The same bytes, cut at random places: one byte at a time, in the middle of characters, in large pieces. */
function cut(all: Uint8Array, r: Rng): Uint8Array[] {
  const out: Uint8Array[] = [];
  const style = r.int(4);
  for (let at = 0; at < all.length; ) {
    const n = style === 0 ? 1 : style === 1 ? 1 + r.int(4) : style === 2 ? 1 + r.int(64) : 1 + r.int(2000);
    out.push(all.slice(at, at + n));
    at += n;
    // Now and then nothing at all arrives.
    if (r.int(20) === 0) out.push(new Uint8Array(0));
  }
  return out;
}
async function* from(parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const p of parts) yield p;
}
async function events(parts: Uint8Array[]): Promise<SseEvent[]> {
  const out: SseEvent[] = [];
  for await (const e of sseEvents(from(parts))) out.push(e);
  return out;
}
const answerOf = (parts: Uint8Array[]): HttpResponse => ({
  status: 200,
  header: () => null,
  text: async () => '',
  chunks: () => from(parts),
});

const TEXTS = ['こんにちは、世界。', 'plain ascii', '😀 絵文字 👩\u200d💻 と 全角ＡＢＣ', 'a\\nb "quoted" \\u2028', '', 'x'.repeat(3000), '{"not":"json for the app"}'];

describe('server-sent events, cut every which way', () => {
  it('gives the same events however the bytes arrive, with either kind of line end', async () => {
    const r = rng(11);
    for (let i = 0; i < RUNS; i++) {
      const list = Array.from({ length: 1 + r.int(6) }, () => ({ type: r.pick(['a', 'b', 'content_block_delta']), text: r.pick(TEXTS), n: r.int(1000) }));
      let stream = sse(list, r.int(2) === 0);
      if (r.int(3) === 0) stream = stream.replace(/\n/g, '\r\n');
      if (r.int(4) === 0) stream = `: keep-alive\n\n${stream}`;
      // The last blank line may be missing when the connection is closed.
      if (r.int(4) === 0) stream = stream.replace(/(\r?\n)+$/, '');
      const whole = await events([bytes(stream)]);
      expect(whole.map((e) => JSON.parse(e.data))).toEqual(list);
      const pieces = await events(cut(bytes(stream), r));
      expect(pieces).toEqual(whole);
    }
  });

  it('never throws on bytes that are not a stream at all', async () => {
    const r = rng(12);
    for (let i = 0; i < RUNS; i++) {
      const junk = Uint8Array.from({ length: r.int(400) }, () => r.pick([0x0a, 0x0d, 0x3a, 0x20, 0x64, 0x61, 0x74, 0xff, 0xe3, 0x81, 0x00, r.int(256)]));
      const out = await events(cut(junk, r));
      for (const e of out) expect(typeof e.data).toBe('string');
    }
  });
});

describe('an answer from Claude, cut every which way', () => {
  const input = { address: '0x1111111111111111111111111111111111111111', note: '日本語 "と" \\ 記号 😀' };
  const json = JSON.stringify(input);
  const stream = (r: Rng) => {
    const words = r.pick(TEXTS.filter((t) => t.length < 100 && t !== ''));
    const jsonAt = 1 + r.int(json.length - 1);
    const e: object[] = [
      { type: 'message_start', message: { id: 'm', usage: { input_tokens: 10, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hm' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig==' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'ping' },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      ...Array.from(words, (c) => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: c } })),
      { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_contract', input: {} } },
      { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: json.slice(0, jsonAt) } },
      { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: json.slice(jsonAt) } },
      { type: 'content_block_stop', index: 2 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 33 } },
      { type: 'message_stop' },
    ];
    return { words, bytes: bytes(sse(e)) };
  };
  const send = (parts: Uint8Array[]) => {
    let shown = '';
    return createClaudeClient(fakeTransport([answerOf(parts)]).transport)
      .send(TEST_KEY, { model: 'claude-opus-5-5', system: 's', tools: [], turns: [{ role: 'user', text: 'x' }] }, (e) => {
        if (e.type === 'text') shown += e.delta;
      })
      .then((reply): AiReply & { shown: string } => ({ ...reply, shown }));
  };

  it('reads the same words, the same tool call and the same blocks to send back', async () => {
    const r = rng(21);
    for (let i = 0; i < RUNS; i++) {
      const s = stream(r);
      const reply = await send(cut(s.bytes, r));
      expect(reply.stop).toBe('tools');
      expect(reply.turn.text).toBe(s.words);
      expect(reply.shown).toBe(s.words);
      expect(reply.turn.calls).toEqual([{ id: 'toolu_1', name: 'get_contract', input }]);
      expect(reply.turn.raw).toEqual([
        { type: 'thinking', thinking: 'hm', signature: 'sig==' },
        { type: 'text', text: s.words },
        { type: 'tool_use', id: 'toolu_1', name: 'get_contract', input },
      ]);
      expect(reply.usage).toEqual({ input: 10, output: 33, cached: 0 });
    }
  });

  it('a stream that breaks off anywhere is an error to send again, never half an answer acted on', async () => {
    const r = rng(22);
    for (let i = 0; i < RUNS; i++) {
      const s = stream(r);
      const short = s.bytes.slice(0, r.int(s.bytes.length - 20));
      await expect(send(cut(short, r))).rejects.toMatchObject({ code: 'network' });
    }
  });
});
