/**
 * Test helper: stands in for RPC servers by replacing global fetch, so viem's own http transport (and its error
 * messages, URL included) runs as in the app while nothing leaves the test. Each RPC answers the methods it was
 * given; anything else is "method not here". (After the security PoC helper,
 * docs/security/poc/tests/ts/sendflow/fakeRpc.ts, without the local server.)
 */
/** `drop`: the server did what was asked (the handler ran), and the answer was lost on the way back. */
type Reply = { result: unknown } | { error: { code: number; message: string; data?: unknown } } | { httpStatus: number; body?: string } | { drop: true };
type Handler = (params: unknown[]) => Reply | undefined;

export type FakeRpc = {
  /** Every method asked, in order. */
  calls: string[];
  handlers: Record<string, Handler>;
};

function defaultReply(method: string): Reply {
  return method === 'eth_chainId' ? { result: '0x1' } : { error: { code: -32601, message: `method ${method} not here` } };
}

function reply(status: number, contentType: string, text: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? contentType : null) },
    body: null,
    text: async () => text,
    json: async () => JSON.parse(text),
  } as unknown as Response;
}

function answer(rpc: FakeRpc, body: string): Response | null {
  const msg = JSON.parse(body) as unknown;
  const list = (Array.isArray(msg) ? msg : [msg]) as { id: unknown; method: string; params?: unknown[] }[];
  const out: unknown[] = [];
  for (const m of list) {
    rpc.calls.push(m.method);
    const r = rpc.handlers[m.method]?.(m.params ?? []) ?? defaultReply(m.method);
    if ('drop' in r) return null;
    if ('httpStatus' in r) return reply(r.httpStatus, 'text/plain', r.body ?? 'Too Many Requests');
    out.push({ jsonrpc: '2.0', id: m.id, ...r });
  }
  return reply(200, 'application/json', JSON.stringify(Array.isArray(msg) ? out : out[0]));
}

/**
 * Replaces global fetch: a request goes to the fake RPC that `to(url)` names; a URL it names none for is refused.
 * `restore` puts the old fetch back.
 */
export function fakeFetch(to: (url: string) => FakeRpc | undefined) {
  const prev = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const rpc = to(url);
    if (!rpc) throw new TypeError(`fetch failed (test: no RPC for ${url})`);
    const got = answer(rpc, String(init?.body ?? ''));
    if (!got) throw new TypeError('fetch failed (test: the answer was lost)');
    return got;
  }) as typeof fetch;
  return { restore: () => (globalThis.fetch = prev) };
}

export function fakeRpc(): FakeRpc {
  return { calls: [], handlers: {} };
}
