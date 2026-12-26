// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
/**
 * Server-Sent Events from a stream of bytes: both providers answer this
 * way when asked to stream.
 *
 * Bytes are cut into lines before they are decoded: a line feed never
 * falls inside a multi-byte character, so text split across two network
 * chunks (Japanese nearly always is) is put back together whole.
 */
export type SseEvent = { event: string | null; data: string };

export async function* sseEvents(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder();
  let pending: Uint8Array = new Uint8Array(0);
  let event: string | null = null;
  let data: string[] = [];

  const line = (text: string): SseEvent | null => {
    const s = text.endsWith('\r') ? text.slice(0, -1) : text;
    if (s === '') {
      const out = data.length ? { event, data: data.join('\n') } : null;
      event = null;
      data = [];
      return out;
    }
    if (s.startsWith(':')) return null;
    const colon = s.indexOf(':');
    const field = colon < 0 ? s : s.slice(0, colon);
    const value = colon < 0 ? '' : s.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
    return null;
  };

  // The pieces of a line that has not ended yet. They are joined once, when its line feed arrives: a long line
  // that comes in many small chunks is not copied and searched again for every chunk.
  let parts: Uint8Array[] = [];
  const whole = (last: Uint8Array): Uint8Array => {
    if (!parts.length) return last;
    const all = new Uint8Array(parts.reduce((n, x) => n + x.length, 0) + last.length);
    let at = 0;
    for (const x of [...parts, last]) {
      all.set(x, at);
      at += x.length;
    }
    parts = [];
    return all;
  };

  for await (const chunk of chunks) {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] !== 0x0a) continue;
      const out = line(decoder.decode(whole(chunk.subarray(start, i))));
      start = i + 1;
      if (out) yield out;
    }
    if (start < chunk.length) parts.push(chunk.slice(start));
  }
  // A last event without its closing blank line.
  pending = whole(new Uint8Array(0));
  if (pending.length) line(decoder.decode(pending));
  const last = line('');
  if (last) yield last;
}
