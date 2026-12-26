/**
 * D117 (audit A2-L27): the client sites read through (getPageClient) reads each answer with the size cap, through
 * expo/fetch, which hands the answer over piece by piece; the wallet's own client (getClient) is not changed.
 */
const mockSeen = { urls: [] as string[], pulled: 0, cancelled: 0 };
jest.mock('expo/fetch', () => ({
  fetch: async (url: string, init: { body: string }) => {
    mockSeen.urls.push(url);
    const body = JSON.parse(init.body);
    const one = (r: { id: number }) => ({ jsonrpc: '2.0', id: r.id, result: `0x${'ab'.repeat(5 * 1024 * 1024)}` });
    const bytes = new TextEncoder().encode(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    let at = 0;
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? 'application/json' : null) },
      body: {
        getReader: () => ({
          read: async () => {
            if (at >= bytes.length) return { done: true };
            const value = bytes.slice(at, at + 65536);
            at += value.length;
            mockSeen.pulled += value.length;
            return { done: false, value };
          },
          cancel: async () => void (mockSeen.cancelled += 1),
        }),
      },
    };
  },
}));

// Each endpoint the client asks, whether or not anything is fetched (a read remembered as over the cap is not).
const mockAsked: string[] = [];
jest.mock('@/core/chain/cappedFetch', () => {
  const actual = jest.requireActual('@/core/chain/cappedFetch');
  return {
    ...actual,
    cappedRpcFetch: (...args: unknown[]) => {
      const inner = actual.cappedRpcFetch(...args);
      return (input: string, init: unknown) => (mockAsked.push(String(input)), inner(input, init));
    },
  };
});

// eslint-disable-next-line import/first
import { PAGE_READ_MAX_BYTES } from '@/core/chain/cappedFetch';
// eslint-disable-next-line import/first
import { NETWORKS } from '@/core/chain/networks';

// eslint-disable-next-line import/first
import { getPageClient } from '../chainState';

it("a site's read of 10 MB through getPageClient fails, each attempt stopped at the cap, on the public endpoints", async () => {
  await expect(getPageClient('ethereum').request({ method: 'eth_call', params: [{ to: '0x0000000000000000000000000000000000000001', data: '0x' }, 'latest'] })).rejects.toThrow();
  // Final: the answer is not fetched again from another endpoint, nor again on viem's retry (review of 98bc230).
  expect(mockSeen.urls).toHaveLength(1);
  // Not even asked: the fallback goes to no other endpoint, and viem's one retry is refused before any fetch.
  expect(new Set(mockAsked)).toEqual(new Set([mockSeen.urls[0]]));
  for (const u of mockSeen.urls) expect(NETWORKS.ethereum.rpcs).toContain(u.replace(/\/$/, ''));
  expect(mockSeen.cancelled).toBe(mockSeen.urls.length);
  expect(mockSeen.pulled / mockSeen.urls.length).toBeLessThanOrEqual(PAGE_READ_MAX_BYTES + 65536);
});
