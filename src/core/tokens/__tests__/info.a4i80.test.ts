/**
 * A4-I80 (docs/security/AUDIT_2026-12-23.md): readTokenInfo said "no token here" (null) also when no endpoint
 * answered, so トークンの追加 told the owner of a right address that it was not found. A read that did not reach the
 * contract fails now; null is kept for what the chain says. The real client over a played fetch: nothing is asked
 * outside.
 */
import { encodeFunctionResult, erc20Abi } from 'viem';

import { createChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';

import { readTokenInfo } from '../info';

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

type Answer = { result: unknown } | { error: { code: number; message: string; data?: string } };
type Ask = { method: string; params: [{ data: string }] };
let answer: (q: Ask) => Answer | 'no net' | 'busy';

const realFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    const asked = JSON.parse(init.body) as (Ask & { id: number }) | (Ask & { id: number })[];
    const list = Array.isArray(asked) ? asked : [asked];
    const said = list.map((q) => ({ id: q.id, a: answer(q) }));
    if (said.some((x) => x.a === 'no net')) throw new TypeError('Network request failed');
    if (said.some((x) => x.a === 'busy')) return new Response('slow down', { status: 429 });
    const out = said.map((x) => ({ jsonrpc: '2.0', id: x.id, ...(x.a as Answer) }));
    return new Response(JSON.stringify(Array.isArray(asked) ? out : out[0]), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const read = () => readTokenInfo(createChainClient(NETWORKS.ethereum), USDC);
/** Code at the address, and `call` for what it answers. */
const contract = (call: (data: string) => ReturnType<typeof answer>) => (q: Ask) => (q.method === 'eth_getCode' ? { result: '0x60806040' } : call(q.params[0].data));
const text = (s: string): Answer => ({ result: encodeFunctionResult({ abi: erc20Abi, functionName: 'symbol', result: s }) });
const SYMBOL = '0x95d89b41';
const DECIMALS = '0x313ce567';

describe('readTokenInfo (A4-I80)', () => {
  it('fails when no endpoint is reached', async () => {
    answer = () => 'no net';
    await expect(read()).rejects.toThrow();
  });

  it('fails when the code was read, and the endpoints then stop answering or are over their limit', async () => {
    answer = contract(() => 'no net');
    await expect(read()).rejects.toThrow();
    answer = contract(() => 'busy');
    await expect(read()).rejects.toThrow();
    answer = contract(() => ({ error: { code: -32005, message: 'limit exceeded' } }));
    await expect(read()).rejects.toThrow();
    answer = contract(() => ({ error: { code: -32603, message: 'Internal error' } }));
    await expect(read()).rejects.toThrow();
  });

  it('is null for an address without code', async () => {
    answer = () => ({ result: '0x' });
    expect(await read()).toBeNull();
  });

  it('is null for a contract that is no token: it answers nothing, turns the call back, breaks off, or answers nonsense', async () => {
    answer = contract(() => ({ result: '0x' }));
    expect(await read()).toBeNull();
    answer = contract(() => ({ error: { code: 3, message: 'execution reverted', data: '0x' } }));
    expect(await read()).toBeNull();
    answer = contract(() => ({ error: { code: -32000, message: 'execution reverted' } }));
    expect(await read()).toBeNull();
    answer = contract(() => ({ error: { code: -32000, message: 'invalid opcode: INVALID' } }));
    expect(await read()).toBeNull();
    answer = contract(() => ({ result: `0x${'ff'.repeat(32)}` }));
    expect(await read()).toBeNull();
    answer = contract((d) => (d === DECIMALS ? { result: `0x${'00'.repeat(31)}ff` } : text('ODD')));
    expect(await read()).toBeNull();
  });

  it('is the token when only its name cannot be read', async () => {
    answer = contract((d) => (d === SYMBOL ? text('USDC') : d === DECIMALS ? { result: `0x${'00'.repeat(31)}06` } : { result: '0x' }));
    expect(await read()).toEqual({ address: USDC, name: 'USDC', symbol: 'USDC', decimals: 6 });
  });
});
