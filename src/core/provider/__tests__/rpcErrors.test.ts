/**
 * M13 (docs/security/AUDIT_2026-12-09.md): a page's failed read must not get the RPC's URL, or the owner's API key
 * in it. Real viem errors from the app's own read client and viem's http transport, against fake RPCs (a fake
 * fetch: nothing leaves the test).
 */
import { createChainClient } from '@/core/chain/client';
import { getNetwork } from '@/core/chain/networks';
import { fakeFetch, fakeRpc } from '@/test/fakeRpc';

import { toPageError } from '../rpcErrors';

// (The project has no type definitions for Node's own modules: this one is named here as far as it is used.)
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const here = expect.getState().testPath!.replace(/\/[^/]+$/, '');

const INFURA_KEY = '3f9a1c2b4d5e6f708192a3b4c5d6e7f8';
const OWN = `https://mainnet.infura.io/v3/${INFURA_KEY}`;
const L2_KEY = 'k9Zx_PRIVATE_L2_KEY_7Qw';
const L2_RPC = `https://rpc.my-l2-provider.io/v1/${L2_KEY}`;
const REVERT = '0x08c379a00000000000000000000000000000000000000000000000000000000000000020';

const own = fakeRpc(); // answers for mainnet.infura.io and rpc.my-l2-provider.io
const pub = fakeRpc(); // answers for the public RPCs
let fetchFake: ReturnType<typeof fakeFetch>;

beforeAll(() => {
  fetchFake = fakeFetch((u) => (/infura\.io|my-l2-provider/.test(u) ? own : pub));
});
afterAll(() => fetchFake.restore());
beforeEach(() => {
  own.handlers = {};
  pub.handlers = {};
});

const CALL = [{ to: '0x000000000000000000000000000000000000dEaD', data: '0x12345678' }, 'latest'];

/** What web.tsx's 'rpc' branch does: the read through the client, and a failure through toPageError. */
async function pageGets(client: ReturnType<typeof createChainClient>, method: string, params: unknown[]) {
  const err = await client.request({ method: method as 'eth_call', params: params as never }).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).not.toBeNull();
  return { upstream: (err as Error).message, page: toPageError(err) };
}

function leaksNothing(x: unknown) {
  const s = JSON.stringify(x);
  expect(s).not.toMatch(/https?:|wss?:/i);
  expect(s).not.toContain('infura');
  expect(s).not.toContain(INFURA_KEY);
  expect(s).not.toContain(L2_KEY);
  expect(s).not.toContain('my-l2-provider');
}

describe('M13: errors a page gets from a failed read', () => {
  it('a revert through the owner’s Infura key: code 3 and the revert data, no URL or key', async () => {
    own.handlers.eth_call = () => ({ error: { code: 3, message: 'execution reverted', data: REVERT } });
    const { upstream, page } = await pageGets(createChainClient(getNetwork('ethereum'), [OWN]), 'eth_call', CALL);
    expect(upstream).toContain(INFURA_KEY); // viem's own message has it: this is what must not reach the page
    expect(page).toEqual({ code: 3, message: 'execution reverted', data: REVERT });
    leaksNothing(page);
  });

  it('an added network with one RPC, 429: a neutral -32603, no URL or key', async () => {
    own.handlers.eth_getBalance = () => ({ httpStatus: 429 });
    const l2 = createChainClient({ ...getNetwork('ethereum'), rpcs: [] }, [L2_RPC]);
    const { upstream, page } = await pageGets(l2, 'eth_getBalance', ['0x000000000000000000000000000000000000dEaD', 'latest']);
    expect(upstream).toContain(L2_KEY);
    expect(page).toEqual({ code: -32603, message: 'Internal JSON-RPC error.' });
    leaksNothing(page);
  });

  it('a public RPC’s error after the owner’s RPC failed: the code is kept, no URL', async () => {
    own.handlers.eth_call = () => ({ httpStatus: 429 });
    pub.handlers.eth_call = () => ({ error: { code: -32602, message: 'invalid argument 0' } });
    const { page } = await pageGets(createChainClient(getNetwork('ethereum'), [OWN]), 'eth_call', CALL);
    expect(page).toEqual({ code: -32602, message: 'Invalid parameters.' });
    leaksNothing(page);
  });

  it('a code without a usual message gets the neutral one; a message without a URL is passed on', () => {
    expect(toPageError({ code: -32000, message: 'header not found\n\nURL: wss://x.example/ws/abc' })).toEqual({ code: -32000, message: 'Internal JSON-RPC error.' });
    expect(toPageError({ code: -32000, message: 'header not found' })).toEqual({ code: -32000, message: 'header not found' });
    expect(toPageError(new Error('fetch failed'))).toEqual({ code: -32603, message: 'fetch failed' });
    expect(toPageError(undefined)).toEqual({ code: -32603, message: 'Internal JSON-RPC error.' });
    // Not hex, or too long: no data.
    expect(toPageError({ code: 3, message: 'x', data: 'https://evil' })).toEqual({ code: 3, message: 'x' });
    expect(toPageError({ code: 3, message: 'x', data: `0x${'00'.repeat(4097)}` })).toEqual({ code: 3, message: 'x' });
  });

  it('web.tsx answers a failed read through toPageError, not the upstream text', () => {
    const web = readFileSync(`${here}/../../../app/web.tsx`, 'utf8');
    expect(web).toContain('return reject(tabId, id, toPageError(err));');
    expect(web).not.toContain('c.message?.slice(0, 200)');
  });
});
