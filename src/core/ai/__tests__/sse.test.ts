import { sseEvents, type SseEvent } from '../sse';

const bytes = (s: string) => new TextEncoder().encode(s);

async function* pieces(all: Uint8Array, sizes: number[]): AsyncGenerator<Uint8Array> {
  let at = 0;
  for (let i = 0; at < all.length; i++) {
    const n = sizes[i % sizes.length];
    yield all.subarray(at, at + n);
    at += n;
  }
}

async function collect(chunks: AsyncIterable<Uint8Array>): Promise<SseEvent[]> {
  const out: SseEvent[] = [];
  for await (const e of chunks ? sseEvents(chunks) : []) out.push(e);
  return out;
}

const STREAM = [
  'event: message_start',
  'data: {"type":"message_start"}',
  '',
  ': a comment the server may send to keep the line open',
  'event: content_block_delta',
  'data: {"text":"こんにちは、世界"}',
  '',
  'data: first line',
  'data: second line',
  '',
  'event: message_stop',
  'data: {"type":"message_stop"}',
  '',
  '',
].join('\n');

const EXPECTED: SseEvent[] = [
  { event: 'message_start', data: '{"type":"message_start"}' },
  { event: 'content_block_delta', data: '{"text":"こんにちは、世界"}' },
  { event: null, data: 'first line\nsecond line' },
  { event: 'message_stop', data: '{"type":"message_stop"}' },
];

describe('server-sent events', () => {
  it('reads events from one piece', async () => {
    expect(await collect(pieces(bytes(STREAM), [100_000]))).toEqual(EXPECTED);
  });

  it('puts text back together however the bytes were cut, even inside a character', async () => {
    for (const sizes of [[1], [2], [3], [5, 1, 7], [64]]) {
      expect(await collect(pieces(bytes(STREAM), sizes))).toEqual(EXPECTED);
    }
  });

  it('accepts CRLF line ends and a last event without its closing blank line', async () => {
    expect(await collect(pieces(bytes('event: a\r\ndata: 1\r\n\r\nevent: b\r\ndata: 2'), [4]))).toEqual([
      { event: 'a', data: '1' },
      { event: 'b', data: '2' },
    ]);
  });

  it('yields nothing for an empty stream', async () => {
    expect(await collect(pieces(bytes(''), [1]))).toEqual([]);
  });
});

describe('server-sent events, at length', () => {
  it('reads a very long line that arrives in very small pieces without going over it again for each piece', async () => {
    const long = `data: ${'x'.repeat(400_000)}\n\ndata: end\n\n`;
    const started = Date.now();
    const out = await collect(pieces(bytes(long), [37]));
    expect(out.map((e) => e.data.length)).toEqual([400_000, 3]);
    // Eleven seconds before the fix; a small part of one after.
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('keeps what it was handed even if the sender reuses its buffer', async () => {
    async function* reusing(): AsyncGenerator<Uint8Array> {
      const buffer = new Uint8Array(8);
      for (const part of ['data: ab', 'cdefgh\n\n']) {
        buffer.set(bytes(part));
        yield buffer.subarray(0, part.length);
      }
    }
    expect(await collect(reusing())).toEqual([{ event: null, data: 'abcdefgh' }]);
  });
});
