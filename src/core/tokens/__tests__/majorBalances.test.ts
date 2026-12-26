/**
 * Balances of the major tokens (docs/TOKEN_LIST.md): read through Multicall3 in a few calls sent together, each token
 * able to fail alone; without Multicall3, plain reads a round at a time. The client is viem's own over a stand-in
 * node, which counts what it is asked.
 */
import { custom, decodeFunctionData, encodeFunctionResult, erc20Abi, multicall3Abi, type Address, type Hex } from 'viem';

import { createChainClient } from '@/core/chain/client';
import { customNetwork, NETWORKS, type Network } from '@/core/chain/networks';

import { MAJOR_BATCH_BYTES, readMajorBalances } from '../majorBalances';
import { majorTokens } from '../majorList';

// A public development address (Hardhat/Foundry): nothing is sent anywhere.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const LIST = majorTokens('ethereum');

type Answer = (token: Address) => bigint | 'fails';

/** A node that answers balanceOf per token as `answer` says, inside Multicall3's aggregate3 or alone. */
function node(answer: Answer) {
  const asked = { calls: 0, requests: 0, tokensPerCall: [] as number[] };
  const balanceOf = (token: Address): { success: boolean; returnData: Hex } => {
    const v = answer(token);
    return v === 'fails' ? { success: false, returnData: '0x' } : { success: true, returnData: encodeFunctionResult({ abi: erc20Abi, functionName: 'balanceOf', result: v }) };
  };
  const request = async ({ method, params }: { method: string; params?: unknown }) => {
    asked.requests++;
    if (method !== 'eth_call') throw new Error(`Not asked here: ${method}`);
    asked.calls++;
    const { to, data } = (params as [{ to: Address; data: Hex }])[0];
    if (to.toLowerCase() === '0xca11bde05977b3631167028862be2a173976ca11') {
      const { args } = decodeFunctionData({ abi: multicall3Abi, data });
      const calls = args[0] as readonly { target: Address }[];
      asked.tokensPerCall.push(calls.length);
      return encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: calls.map((c) => balanceOf(c.target)) });
    }
    const one = balanceOf(to);
    if (!one.success) throw new Error('execution reverted');
    return one.returnData;
  };
  return { asked, request };
}

const clientOn = (network: 'ethereum' | 'local' | Network, answer: Answer) => {
  const n = node(answer);
  const on = typeof network === 'string' ? NETWORKS[network] : network;
  return { asked: n.asked, client: createChainClient(on, [], custom({ request: n.request }, { retryCount: 0 })) };
};

it('reads the whole list in one call of Multicall3, keyed by token, leaving out one that failed', async () => {
  const usdc = LIST.find((t) => t.symbol === 'USDC')!;
  const weth = LIST.find((t) => t.symbol === 'WETH')!;
  const { asked, client } = clientOn('ethereum', (a) => (a === usdc.address ? 5_000_000n : a === weth.address ? 'fails' : 0n));
  const got = await readMajorBalances(client, ME, LIST);
  expect(got[usdc.key]).toBe(5_000_000n);
  expect(weth.key in got).toBe(false);
  expect(Object.keys(got)).toHaveLength(LIST.length - 1);
  // One call for the whole list (36 bytes a read, MAJOR_BATCH_BYTES a call), not one per token.
  expect(asked.calls).toBe(Math.ceil((LIST.length * 36) / MAJOR_BATCH_BYTES));
  expect(asked.calls).toBe(1);
  expect(asked.tokensPerCall.reduce((a, b) => a + b, 0)).toBe(LIST.length);
});

it('reads an added Arbitrum One’s list in one call too: its chain names no Multicall3, the app knows where it is', () => {
  const arbitrum = customNetwork({ chainId: 42161, name: 'Arbitrum One', rpc: 'https://arb1.arbitrum.io/rpc', symbol: 'ETH' });
  expect(arbitrum.chain.contracts?.multicall3).toBeUndefined();
  const list = majorTokens(arbitrum.id);
  const usdc = list.find((t) => t.symbol === 'USDC' && t.decimals === 6)!;
  const { asked, client } = clientOn(arbitrum, (a) => (a === usdc.address ? 1_000_000n : 0n));
  return readMajorBalances(client, ME, list).then((got) => {
    expect(got[usdc.key]).toBe(1_000_000n);
    expect(asked.calls).toBe(1);
    expect(asked.tokensPerCall).toEqual([list.length]);
  });
});

it('throws when nothing could be read, so the page says so and keeps what it had', async () => {
  const { client } = clientOn('ethereum', () => 'fails');
  await expect(readMajorBalances(client, ME, LIST.slice(0, 10))).rejects.toBeTruthy();
});

it('without Multicall3 (a fresh local chain), reads plainly, a round at a time', async () => {
  const some = majorTokens('local').slice(0, 60);
  const { asked, client } = clientOn('local', (a) => (a === some[59].address ? 7n : 0n));
  const got = await readMajorBalances(client, ME, some);
  expect(got[some[59].key]).toBe(7n);
  expect(asked.tokensPerCall).toEqual([]);
  expect(asked.calls).toBe(60);
});

it('asks nothing for an empty list', async () => {
  const { asked, client } = clientOn('ethereum', () => 0n);
  expect(await readMajorBalances(client, ME, [])).toEqual({});
  expect(asked.requests).toBe(0);
});
