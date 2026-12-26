/**
 * Audit A4-J163: the wallet's usual client goes on to the next RPC when its first is down, so its answer and that of the
 * public RPC beside it could be one server's, counted twice: with two of three down, the one left alone could have the
 * register say that a payment did not come. Each RPC is asked by itself. The real opinions and outcome modules; fetch is a
 * fake (nothing leaves the test).
 */
import type { Address, Hex } from 'viem';

import { getNetwork } from '@/core/chain/networks';

import { askCame, setOutcomePause } from '../outcome';

jest.mock('../rpcKeys', () => ({ rpcUrlFor: () => null }));

const HASH = `0x${'cd'.repeat(32)}` as Hex;
const SHOP = '0xddDD2228d250A8928Aa397339EC081f66cb79aC6' as Address;
const net = getNetwork('ethereum');
const [first, second, third] = net.rpcs.map((url) => new URL(url).host);
const realFetch = globalThis.fetch;
/** What each host answers (no entry: it cannot be reached); `asked` is told of each question first. */
const answer = (says: Record<string, unknown>, asked: (host: string, method: string) => unknown = () => undefined) => {
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    const host = new URL(typeof input === 'string' ? input : ((input as { url?: string }).url ?? String(input))).host;
    if (!(host in says)) throw new Error('Network request failed');
    const body = JSON.parse(init?.body ?? '{}');
    const one = (x: { id: number; method: string }) => {
      const own = asked(host, x.method);
      return { jsonrpc: '2.0', id: x.id, result: own === undefined ? says[host] : own };
    };
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as never;
};
beforeAll(() => setOutcomePause(async () => {}));
afterAll(() => {
  setOutcomePause(null);
  globalThis.fetch = realFetch;
});

it.each([[first], [second], [third]])('%s alone has no receipt, the others cannot be reached: not known', async (host) => {
  answer({ [host]: null });
  await expect(askCame(net, [HASH], () => false)).resolves.toBeNull();
});

it('two that say so are believed', async () => {
  answer({ [first]: null, [third]: null });
  await expect(askCame(net, [HASH], () => false)).resolves.toBe(false);
});

describe('while it may still get in (audit A4-J165, A4-J187)', () => {
  const NUMBER = { from: SHOP, nonce: 7 };
  /** Each host's count of the account's number; no receipt at any of them, but `then` may change that once one was asked. */
  const counts = (says: Record<string, string>, then: (host: string, method: string) => unknown = () => undefined) =>
    answer(Object.fromEntries(Object.keys(says).map((h) => [h, null])), (host, method) => then(host, method) ?? (method === 'eth_getTransactionCount' ? says[host] : undefined));
  const came = () => askCame(net, [HASH], () => true, NUMBER);

  it('nobody having a receipt says nothing until two count its number as used', async () => {
    for (const says of [{ [first]: '0x8' }, { [first]: '0x7', [second]: '0x8', [third]: '0x7' }, { [first]: '0x7', [second]: '0x7', [third]: '0x7' }]) {
      counts(says);
      await expect(came()).resolves.toBeNull();
    }
    counts({ [first]: '0x7', [second]: '0x8', [third]: '0x9' });
    await expect(came()).resolves.toBe(false);
  });

  it('its number is asked for first: getting in between the two questions, it is not said never to come', async () => {
    let block = false;
    const receipt = { transactionHash: HASH, status: '0x1', logs: [], blockNumber: '0x1', transactionIndex: '0x0', gasUsed: '0x1', cumulativeGasUsed: '0x1', effectiveGasPrice: '0x1', type: '0x2' };
    // The usual RPC says that the number was used, whatever is in a block. The block comes as soon as anything was asked.
    const chain = (host: string, method: string) => {
      const now = block;
      block = true;
      if (method === 'eth_getTransactionCount') return host === first || now ? '0x8' : '0x7';
      return now && host !== first ? receipt : null;
    };
    counts({ [first]: '', [second]: '', [third]: '' }, chain);
    await expect(came()).resolves.toBe(true);
  });

  it('an RPC a block behind, which has no receipt as it has no such block, does not make up the two', async () => {
    // The usual one says that the number was used and hides the receipt, the third is behind, and the second, which has the
    // payment, no longer answers.
    counts({ [first]: '0x8', [third]: '0x7' });
    await expect(came()).resolves.toBeNull();
  });
});
