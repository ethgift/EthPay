/**
 * A2-L18, round 6: quoteFee (one client's fee, with no cap; the app signs with guardedQuote, this stays for tests on the
 * local chain) reads viem's estimateFeesPerGas, the latest block's base fee and a call's gas, which viem takes as the
 * node gives them. A fee or gas no chain can charge is now a read that failed: no quote, as when the read throws.
 * Honest numbers give the quote as before. viem's own client over a stand-in transport (the node's raw text).
 */
import { custom, maxUint256, numberToHex, type Address, type Hex } from 'viem';

import { createChainClient } from '../client';
import { quoteFee, type TxRequest } from '../fees';
import { NETWORKS } from '../networks';

const GWEI = 10n ** 9n;
const hex = (v: bigint) => numberToHex(v);
// A public development address (Hardhat/Foundry) and a made-up contract: nothing is sent anywhere.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const TO = '0x000000000000000000000000000000000000dEaD' as Address;
const CALL: TxRequest = { from: ME, to: TO, value: 0n, data: '0xa694fc3a' as Hex };
const PLAIN: TxRequest = { from: ME, to: TO, value: 1n };

/** A client whose node says the latest block's base fee, the tip and the gas as raw text ('throws': that read fails). */
function nodeSaying(s: { base: string; tip: string; gas: string }) {
  const said = (v: string) => {
    if (v === 'throws') throw new Error('timeout');
    return v;
  };
  const request = async ({ method }: { method: string }) => {
    if (method === 'eth_maxPriorityFeePerGas') return said(s.tip);
    if (method === 'eth_estimateGas') return said(s.gas);
    if (method === 'eth_getBlockByNumber') {
      const zero = `0x${'00'.repeat(32)}`;
      return {
        number: '0x64', hash: `0x${'11'.repeat(32)}`, parentHash: `0x${'22'.repeat(32)}`, baseFeePerGas: said(s.base), gasLimit: '0x1c9c380', gasUsed: '0x0',
        timestamp: '0x6000', transactions: [], difficulty: '0x0', extraData: '0x', logsBloom: `0x${'00'.repeat(256)}`, miner: `0x${'00'.repeat(20)}`, mixHash: zero,
        nonce: '0x0000000000000000', receiptsRoot: zero, sha3Uncles: zero, size: '0x0', stateRoot: zero, totalDifficulty: '0x0', transactionsRoot: zero, uncles: [],
      };
    }
    throw new Error(`Not asked here: ${method}`);
  };
  return createChainClient(NETWORKS.local, [], custom({ request }, { retryCount: 0 }));
}

type Saying = { base: string; tip: string; gas: string };
const honest: Saying = { base: hex(GWEI), tip: hex(GWEI), gas: hex(50_000n) };
const outcome = (s: Saying, tx: TxRequest = CALL) =>
  quoteFee(nodeSaying(s), tx).then(
    (q) => q,
    () => 'failed',
  );

describe('A2-L18 round 6: quoteFee takes a fee or gas no chain can charge as a read that failed', () => {
  it.each([
    ["a base fee of '-' and 40,000 nines", { base: `-${'9'.repeat(40_000)}` }],
    ['a base fee of -5 under a tip of 1 gwei', { base: '-5' }],
    ['a base fee of 100,000 hex digits', { base: `0x${'f'.repeat(100_000)}` }],
    ['a tip of -5', { tip: '-5' }],
    ['a tip of 2^256', { tip: hex(2n ** 256n) }],
    ["a call's gas of -5", { gas: '-5' }],
    ["a call's gas of 100,000 hex digits", { gas: `0x${'f'.repeat(100_000)}` }],
  ])('%s: no quote, as when that read throws', async (_label, change) => {
    const part = Object.keys(change)[0] as keyof Saying;
    expect(await outcome({ ...honest, [part]: 'throws' })).toBe('failed');
    expect(await outcome({ ...honest, ...change })).toBe('failed');
  });

  it.each([
    ['0', 0n, 0n],
    ['1 gwei', GWEI, GWEI],
    ['a large one', 10n ** 70n, GWEI],
    ['all of a uint256 as the tip', 0n, maxUint256],
  ])('a base fee of %s: the quote as before', async (_label, base, tip) => {
    const maxFeePerGas = (base * 12n) / 10n + tip;
    expect(await outcome({ base: hex(base), tip: hex(tip), gas: hex(50_000n) })).toEqual({
      gas: 60_000n,
      maxFeePerGas,
      maxPriorityFeePerGas: tip,
      maxFee: 60_000n * maxFeePerGas,
      likelyFee: 60_000n * (base + tip),
    });
    expect(await outcome({ base: hex(base), tip: hex(tip), gas: 'throws' }, PLAIN)).toMatchObject({ gas: 21_000n, maxFeePerGas });
  });
});
