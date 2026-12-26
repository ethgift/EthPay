/**
 * D117 (audit A2-L27, the owner's decision of 2026-12-13): a site's read answer is capped at PAGE_READ_MAX_BYTES, and
 * the cap is checked as the answer arrives, not after it is all in: the read is stopped, and the site told it failed.
 * The arguments a site sends go on as they are (the extra ones of eth_call that a swap simulates with). From the
 * audit's PoC docs/security/poc/2026-12-11/tests/G02-03-code/webPageMessages.test.tsx (10 MB answers), turned.
 */
import { shouldThrow } from 'viem';

import { NETWORKS } from '@/core/chain/networks';

import { AnswerTooLargeError, cappedRpcFetch, isAnswerTooLarge, PAGE_READ_MAX_BYTES, type StreamingFetch } from '../cappedFetch';
import { createChainClient } from '../client';

const MB = 1024 * 1024;
const enc = new TextEncoder();

/** A server that answers `text` in pieces of `piece` bytes, counting what was read of it and whether it was stopped. */
function server(answer: (body: unknown) => string, piece = 64 * 1024, headers: Record<string, string> = {}) {
  const seen = { bodies: [] as unknown[], pulled: 0, total: 0, cancelled: 0 };
  const fetchImpl: StreamingFetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    seen.bodies.push(body);
    const bytes = enc.encode(answer(body));
    seen.total = bytes.length;
    let at = 0;
    const h = new Map(Object.entries({ 'content-type': 'application/json', ...headers }));
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: (n: string) => h.get(n.toLowerCase()) ?? null },
      body: {
        getReader: () => ({
          read: async () => {
            if (at >= bytes.length) return { done: true };
            const value = bytes.slice(at, at + piece);
            at += value.length;
            seen.pulled += value.length;
            return { done: false, value };
          },
          cancel: async () => void (seen.cancelled += 1),
        }),
      },
    };
  };
  return { fetchImpl, seen };
}

/** A JSON-RPC answer for each request, its result `size` characters of hex. */
const answers = (sizeOf: (r: { id: number; method: string }) => number) => (body: unknown) => {
  const one = (r: { id: number; method: string }) => ({ jsonrpc: '2.0', id: r.id, result: `0x${'ab'.repeat(sizeOf(r) / 2)}` });
  return JSON.stringify(Array.isArray(body) ? body.map(one) : one(body as { id: number; method: string }));
};

const client = (fetchImpl: StreamingFetch) =>
  createChainClient({ ...NETWORKS.ethereum, rpcs: ['https://rpc.example'] }, [], undefined, { fetchFn: cappedRpcFetch(fetchImpl), maxResponseBodySize: false });

describe('D117: a read answer over the cap fails, and is stopped as it arrives', () => {
  it('an answer of 10 MB: the site is told it failed, and no more than the cap (and a piece) was read', async () => {
    const { fetchImpl, seen } = server(answers(() => 10 * MB));
    await expect(client(fetchImpl).request({ method: 'eth_call', params: [{ to: '0x0000000000000000000000000000000000000001', data: '0x' }, 'latest'] })).rejects.toThrow();
    expect(seen.total).toBeGreaterThan(10 * MB);
    // Each attempt (the fallback tries once more) stopped just past the cap: far from the whole answer.
    expect(seen.pulled / seen.bodies.length).toBeLessThanOrEqual(PAGE_READ_MAX_BYTES + 64 * 1024);
    expect(seen.cancelled).toBe(seen.bodies.length);
  });

  it('a Content-Length over the cap is refused before anything is read', async () => {
    const { fetchImpl, seen } = server(answers(() => 3 * MB), 64 * 1024, { 'content-length': String(3 * MB + 100) });
    await expect(cappedRpcFetch(fetchImpl)('https://rpc.example', { body: JSON.stringify({ id: 1, method: 'eth_call' }) })).rejects.toBeInstanceOf(AnswerTooLargeError);
    expect(seen.pulled).toBe(0);
  });

  it('an answer just under the cap is read whole, as before', async () => {
    const { fetchImpl } = server(answers(() => PAGE_READ_MAX_BYTES - 100));
    const v = await client(fetchImpl).request({ method: 'eth_call', params: [{ to: '0x0000000000000000000000000000000000000001', data: '0x' }, 'latest'] });
    expect(typeof v).toBe('string');
    expect((v as string).length).toBe(PAGE_READ_MAX_BYTES - 100 + 2);
  });

  it('ordinary reads (a balance, a block number) are as before', async () => {
    const { fetchImpl } = server(answers(() => 64));
    expect(await client(fetchImpl).request({ method: 'eth_blockNumber' })).toMatch(/^0x(ab){32}$/);
  });

  it("the extra arguments of a site's eth_call (a state override to simulate with) go on as they are", async () => {
    const { fetchImpl, seen } = server(answers(() => 64));
    const override = { '0x0000000000000000000000000000000000000002': { code: '0x6001600055' } };
    const call = { to: '0x0000000000000000000000000000000000000002', data: '0x1234' };
    await client(fetchImpl).request({ method: 'eth_call', params: [call, 'latest', override] as never });
    // One read, as viem sends it (in a batch of one).
    expect(seen.bodies[0]).toMatchObject([{ method: 'eth_call', params: [call, 'latest', override] }]);
  });

  it('in a batch, the batch may be the cap times its reads; one read over the cap fails alone', async () => {
    const { fetchImpl } = server(answers((r) => (r.id % 2 ? 2.5 * MB : 0.5 * MB)));
    const read = cappedRpcFetch(fetchImpl);
    const body = JSON.stringify([1, 2, 3, 4].map((id) => ({ jsonrpc: '2.0', id, method: 'eth_call' })));
    const res = await read('https://rpc.example', { body });
    const out = JSON.parse(await res.text()) as { id: number; result?: string; error?: { message: string } }[];
    expect(out.map((x) => [x.id, x.error ? 'failed' : x.result!.length])).toEqual([
      [1, 'failed'],
      [2, 0.5 * MB + 2],
      [3, 'failed'],
      [4, 0.5 * MB + 2],
    ]);
  });

  it('a batch over the cap times its reads is stopped as it arrives', async () => {
    const { fetchImpl, seen } = server(answers(() => 5 * MB));
    const body = JSON.stringify([1, 2].map((id) => ({ jsonrpc: '2.0', id, method: 'eth_call' })));
    await expect(cappedRpcFetch(fetchImpl)('https://rpc.example', { body })).rejects.toBeInstanceOf(AnswerTooLargeError);
    expect(seen.pulled).toBeLessThanOrEqual(2 * PAGE_READ_MAX_BYTES + 64 * 1024);
    expect(seen.cancelled).toBe(1);
  });

  describe('with no stream to read piece by piece (review of 98bc230): read whole, then measured, as viem does', () => {
    const whole = (text: string, length?: number): StreamingFetch => async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: (n: string) => (n.toLowerCase() === 'content-length' && length !== undefined ? String(length) : null) },
      body: null,
      text: async () => text,
    });
    const ANSWER = '{"jsonrpc":"2.0","id":1,"result":"0x10"}';

    it('an ordinary answer (40 bytes) passes', async () => {
      expect(ANSWER).toHaveLength(40);
      const res = await cappedRpcFetch(whole(ANSWER))('https://rpc.example', { body: JSON.stringify({ id: 1, method: 'eth_blockNumber' }) });
      expect(await res.text()).toBe(ANSWER);
    });

    it('an answer over the cap is refused, counted in UTF-8 bytes', async () => {
      const read = (text: string) => cappedRpcFetch(whole(text), 100)('https://rpc.example', { body: JSON.stringify({ id: 1, method: 'eth_call' }) });
      await expect(read('a'.repeat(101))).rejects.toBeInstanceOf(AnswerTooLargeError);
      // 34 letters of three bytes each: 102 bytes, though 34 characters.
      await expect(read('あ'.repeat(34))).rejects.toBeInstanceOf(AnswerTooLargeError);
      await expect(read('😀'.repeat(25))).resolves.toBeTruthy();
      await expect(read('😀'.repeat(26))).rejects.toBeInstanceOf(AnswerTooLargeError);
    });

    it('a Content-Length over the cap is refused before the text is read', async () => {
      const text = jest.fn(async () => ANSWER);
      const fetchImpl: StreamingFetch = async () => ({ ok: true, status: 200, statusText: 'OK', headers: { get: () => '101' }, body: null, text });
      await expect(cappedRpcFetch(fetchImpl, 100)('https://rpc.example', { body: '{}' })).rejects.toBeInstanceOf(AnswerTooLargeError);
      expect(text).not.toHaveBeenCalled();
    });
  });
});

describe('D117: an answer over the cap is final (review of 98bc230): no other endpoint, no download again', () => {
  const READ = { method: 'eth_call', params: [{ to: '0x0000000000000000000000000000000000000001', data: '0x' }, 'latest'] } as const;
  const twoEndpoints = (fetchImpl: StreamingFetch, now?: () => number) =>
    createChainClient(
      { ...NETWORKS.ethereum, rpcs: ['https://one.example', 'https://two.example'] },
      [],
      undefined,
      { fetchFn: cappedRpcFetch(fetchImpl, PAGE_READ_MAX_BYTES, now), maxResponseBodySize: false },
      { shouldThrow: (e) => isAnswerTooLarge(e) || shouldThrow(e) },
    );

  it('two endpoints, one eth_call over the cap: one fetch, and the site gets the failure', async () => {
    const urls: string[] = [];
    const { fetchImpl: inner } = server(answers(() => 3 * MB));
    const fetchImpl: StreamingFetch = (url, init) => (urls.push(url), inner(url, init));
    await expect(twoEndpoints(fetchImpl).request(READ)).rejects.toThrow();
    expect(urls).toEqual(['https://one.example/']);
  });

  it('asked again within a minute, it fails at once, with nothing fetched; after that, it is fetched again', async () => {
    let t = 1_000_000;
    const urls: string[] = [];
    const { fetchImpl: inner } = server(answers((r) => (r.method === 'eth_call' ? 3 * MB : 64)));
    const fetchImpl: StreamingFetch = (url, init) => (urls.push(url), inner(url, init));
    const client = twoEndpoints(fetchImpl, () => t);
    await expect(client.request(READ)).rejects.toThrow();
    await expect(client.request(READ)).rejects.toThrow();
    expect(urls).toHaveLength(1);
    // Another read is not held back.
    await expect(client.request({ method: 'eth_blockNumber' })).resolves.toBeTruthy();
    expect(urls).toHaveLength(2);
    t += 60_001;
    await expect(client.request(READ)).rejects.toThrow();
    expect(urls).toHaveLength(3);
  });

  it('a read over the cap in a batch is remembered alone: sent again by itself, nothing is fetched', async () => {
    const urls: string[] = [];
    const { fetchImpl: inner } = server(answers((r) => (r.id === 2 ? 2.5 * MB : 64)));
    const fetchImpl: StreamingFetch = (url, init) => (urls.push(url), inner(url, init));
    const read = cappedRpcFetch(fetchImpl);
    const batch = [1, 2].map((id) => ({ jsonrpc: '2.0', id, method: 'eth_call', params: [{ data: `0x0${id}` }, 'latest'] }));
    const out = JSON.parse(await (await read('https://one.example', { body: JSON.stringify(batch) })).text()) as { error?: unknown }[];
    expect(out.map((x) => !!x.error)).toEqual([false, true]);
    await expect(read('https://two.example', { body: JSON.stringify({ ...batch[1], id: 7 }) })).rejects.toBeInstanceOf(AnswerTooLargeError);
    await expect(read('https://two.example', { body: JSON.stringify({ ...batch[0], id: 8 }) })).resolves.toBeTruthy();
    expect(urls).toEqual(['https://one.example', 'https://two.example']);
  });

  it('isAnswerTooLarge finds the cap in the causes viem wraps it in', () => {
    expect(isAnswerTooLarge(new AnswerTooLargeError())).toBe(true);
    expect(isAnswerTooLarge(Object.assign(new Error('HTTP request failed.'), { cause: new AnswerTooLargeError() }))).toBe(true);
    expect(isAnswerTooLarge(new Error('timeout'))).toBe(false);
    expect(isAnswerTooLarge(null)).toBe(false);
  });
});
