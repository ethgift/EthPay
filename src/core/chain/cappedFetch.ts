/**
 * The size cap on sites' reads (D117, audit A2-L27): a site that reads the chain through the wallet (eth_call,
 * eth_getLogs, a whole block…) is told "failed" for an answer over PAGE_READ_MAX_BYTES, instead of the wallet taking
 * in, and putting into the page, an answer of tens of megabytes. From JS's first read on, the size is checked as the
 * answer arrives, piece by piece, and the connection dropped once it is passed. Before that first read it is not:
 * expo/fetch's native side pumps the body into a sink of its own, with no limit, from the moment the headers are in
 * until JS reads (the same limit R2-L6 recorded for the icons, 6b4b4f5). The first read follows the headers at once,
 * so what slips in is what arrives in that moment, not the whole answer. A Content-Length over the cap is refused
 * before any read. An answer over the cap is final: the same read is not sent to the next endpoint, nor again for a
 * while (isAnswerTooLarge, for the fallback; the memory in cappedRpcFetch, for viem's retry).
 *
 * Only the cap: the arguments a site sends (the extra ones a swap uses to simulate a transaction too) go on as they are.
 */

/** The most one read's answer may be, in bytes (as the server sends it, once inflated). */
export const PAGE_READ_MAX_BYTES = 2 * 1024 * 1024;

/** What an answer over the cap is: the read failed. */
export class AnswerTooLargeError extends Error {
  constructor() {
    super('Response too large.');
    this.name = 'AnswerTooLargeError';
  }
}

type Reader = { read(): Promise<{ done: boolean; value?: unknown }>; cancel(reason?: unknown): Promise<void> };
type Streamed = {
  ok: boolean;
  status: number;
  statusText: string;
  headers: { get(name: string): string | null };
  url?: string;
  body?: { getReader(): Reader } | null;
  text?(): Promise<string>;
};
/** A fetch that can hand the answer over piece by piece (expo/fetch). */
export type StreamingFetch = (url: string, init?: RequestInit) => Promise<Streamed>;
/** The fetch viem's http transport is given (its `fetchFn`). */
export type RpcFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** The ids of a batch's reads, in its order. */
function idsOf(body: unknown): unknown[] {
  try {
    const v: unknown = JSON.parse(String(body));
    return Array.isArray(v) ? v.map((r) => (r && typeof r === 'object' ? (r as { id?: unknown }).id : undefined)) : [];
  } catch {
    return [];
  }
}

/** How many reads a JSON-RPC body holds: a batch of n, or one. */
function readsIn(body: unknown): number {
  if (typeof body !== 'string') return 1;
  try {
    const v: unknown = JSON.parse(body);
    return Array.isArray(v) ? Math.max(1, v.length) : 1;
  } catch {
    return 1;
  }
}

const asBytes = (v: unknown): Uint8Array | null =>
  v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : null;

/** Whether an error is, or was caused by, an answer over the cap (viem wraps it in an HttpRequestError). */
export function isAnswerTooLarge(err: unknown): boolean {
  for (let e = err, depth = 0; e && typeof e === 'object' && depth < 8; e = (e as { cause?: unknown }).cause, depth++) {
    if (e instanceof AnswerTooLargeError) return true;
  }
  return false;
}

/** Stops reading: the native side stops pumping and the request is dropped. */
const stop = (reader: Reader | null): never => {
  reader?.cancel().catch(() => {});
  throw new AnswerTooLargeError();
};

/**
 * Reads the answer with the cap: `max` bytes at most, counted as each piece arrives (a Content-Length over it is
 * refused before reading). Over it, the read is stopped and AnswerTooLargeError thrown. Without a stream to read piece
 * by piece, the answer is read whole and measured then (its UTF-8 bytes), as viem's own readResponseBody does.
 */
async function readCapped(res: Streamed, max: number): Promise<string> {
  const reader = res.body?.getReader?.() ?? null;
  const declared = Number(res.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) return stop(reader);
  if (!reader) {
    const whole = res.text ? await res.text() : '';
    if (utf8Length(whole) > max) return stop(null);
    return whole;
  }
  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const piece = asBytes(value);
    if (!piece) return stop(reader);
    total += piece.byteLength;
    if (total > max) return stop(reader);
    text += decoder.decode(piece, { stream: true });
  }
  return text + decoder.decode();
}

/** The UTF-8 length of a text, in bytes, without making its bytes. */
function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** A read as it is asked, whatever its id: the same read sent again (another endpoint, viem's retry) is the same. */
function readKey(read: unknown): string {
  const r = (read && typeof read === 'object' ? read : {}) as { method?: unknown; params?: unknown };
  return JSON.stringify([r.method ?? null, r.params ?? null]);
}

/** The reads a JSON-RPC body holds, each as readKey makes it. */
function readsOf(body: unknown): string[] {
  if (typeof body !== 'string') return [];
  try {
    const v: unknown = JSON.parse(body);
    return Array.isArray(v) ? v.map(readKey) : [readKey(v)];
  } catch {
    return [];
  }
}

/** How long, and for how many reads, an answer over the cap is remembered. */
const REMEMBER_MS = 60_000;
const REMEMBER_MAX = 64;

/**
 * In a batch, each read's own answer over the cap is made that read's failure: the batch as a whole may be up to the
 * cap times its reads (checked as it arrives), one read in it no more than the cap.
 */
function capEach(text: string, max: number, over: (id: unknown) => void = () => {}): string {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return text;
  }
  if (!Array.isArray(v)) return text;
  let changed = false;
  const out = v.map((item: unknown) => {
    if (JSON.stringify(item).length <= max) return item;
    changed = true;
    const id = item && typeof item === 'object' ? (item as { id?: unknown }).id : null;
    over(id);
    return { jsonrpc: '2.0', id: id ?? null, error: { code: -32603, message: 'Response too large.' } };
  });
  return changed ? JSON.stringify(out) : text;
}

/**
 * viem's `fetchFn` for sites' reads: `fetchImpl` (expo/fetch in the app) with the cap of `max` bytes per read. Give
 * the transport `maxResponseBodySize: false`: the answer handed back is already read, and within the cap. A read (or
 * a batch) whose answer was over the cap is remembered for a while, on every endpoint: asked again, it fails at once
 * and nothing is fetched (viem's fallback retries a failed request once more; the next endpoint is stopped by
 * isAnswerTooLarge, given to the fallback's shouldThrow).
 */
export function cappedRpcFetch(fetchImpl: StreamingFetch, max = PAGE_READ_MAX_BYTES, now: () => number = Date.now): RpcFetch {
  const tooLarge = new Map<string, number>();
  const remember = (key: string) => {
    tooLarge.delete(key);
    tooLarge.set(key, now() + REMEMBER_MS);
    while (tooLarge.size > REMEMBER_MAX) tooLarge.delete(tooLarge.keys().next().value as string);
  };
  const known = (key: string) => {
    const until = tooLarge.get(key);
    if (until === undefined) return false;
    if (until > now()) return true;
    tooLarge.delete(key);
    return false;
  };
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const n = readsIn(init?.body);
    const reads = readsOf(init?.body);
    // The whole body as one: a single read, or a batch made again of the same reads.
    const whole = JSON.stringify(reads);
    if (reads.length > 0 && known(whole)) throw new AnswerTooLargeError();
    const res = await fetchImpl(url, init);
    let read: string;
    try {
      read = await readCapped(res, max * n);
    } catch (e) {
      if (e instanceof AnswerTooLargeError && reads.length > 0) remember(whole);
      throw e;
    }
    const ids = n > 1 ? idsOf(init?.body) : [];
    const text = n > 1 ? capEach(read, max, (id) => {
      const at = ids.indexOf(id);
      if (at >= 0) remember(JSON.stringify([reads[at]]));
    }) : read;
    // What viem reads of an answer: whether it is ok, its status, its headers, and its text.
    return { ok: res.ok, status: res.status, statusText: res.statusText, headers: res.headers, url: res.url ?? url, text: async () => text } as unknown as Response;
  };
}
