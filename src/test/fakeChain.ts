import { keccak256, numberToHex, parseTransaction, recoverTransactionAddress, type Address, type Hex } from 'viem';

import { fakeRpc, type FakeRpc } from './fakeRpc';

/**
 * Test helper: one chain, seen through several RPC servers (see fakeRpc.ts; nothing leaves the test). The servers
 * share one pool: what one takes, the others have too. How each answers a sending is set with `send`:
 * - 'ok': takes it ("already known" for bytes in the pool, "nonce too low" for a number used up);
 * - 'lost': takes it, and the answer is lost on the way back (the PoC's cut connection or time-out);
 * - 'down': never reaches it (nothing changes);
 * - any other text: answers that error, and takes nothing.
 * Every other question is answered from the shared chain. `mine()` puts the pool in a block.
 */
export type SendMode = 'ok' | 'lost' | 'down' | (string & {});

export type FakeChain = {
  /** The number for the next transaction, the pool counted (what 'pending' answers). */
  nonce: number;
  /** Transactions in blocks, counted (what 'latest' answers). */
  latest: number;
  /** Signed bytes in the pool, not in a block yet. */
  pool: Hex[];
  /** Hashes in a block, with their status. */
  mined: Map<Hex, 'success' | 'reverted'>;
  /** Every distinct transaction ever taken, in order. */
  taken: Hex[];
  /** The servers, by URL. */
  rpcs: Map<string, FakeRpc & { send: SendMode }>;
  /** Adds a server answering for this chain. */
  rpc(url: string, send?: SendMode): FakeRpc & { send: SendMode };
  /** Puts every transaction of the pool in a block. */
  mine(status?: 'success' | 'reverted'): void;
};

const ZERO32 = `0x${'00'.repeat(32)}`;

export function fakeChain(opts: { chainId?: number; nonce?: number; from: Address }): FakeChain {
  const chainId = opts.chainId ?? 1;
  let block = 100n;
  const chain: FakeChain = {
    nonce: opts.nonce ?? 7,
    latest: opts.nonce ?? 7,
    pool: [],
    mined: new Map(),
    taken: [],
    rpcs: new Map(),
    rpc(url, send = 'ok') {
      const rpc = Object.assign(fakeRpc(), { send });
      rpc.handlers = handlers(rpc);
      chain.rpcs.set(url, rpc);
      return rpc;
    },
    mine(status = 'success') {
      for (const raw of chain.pool) {
        chain.mined.set(keccak256(raw), status);
        chain.latest += 1;
      }
      chain.pool = [];
      block += 1n;
    },
  };

  const handlers = (rpc: FakeRpc & { send: SendMode }): FakeRpc['handlers'] => ({
    eth_chainId: () => ({ result: numberToHex(chainId) }),
    eth_blockNumber: () => ({ result: numberToHex(block) }),
    eth_getTransactionCount: (params) => ({ result: numberToHex(params[1] === 'latest' ? chain.latest : chain.nonce) }),
    eth_gasPrice: () => ({ result: numberToHex(20n * 10n ** 9n) }),
    eth_maxPriorityFeePerGas: () => ({ result: numberToHex(10n ** 9n) }),
    eth_estimateGas: () => ({ result: numberToHex(21_000n) }),
    eth_getBalance: () => ({ result: numberToHex(10n * 10n ** 18n) }),
    eth_getBlockByNumber: () => ({
      result: {
        number: numberToHex(block), hash: `0x${'11'.repeat(32)}`, parentHash: `0x${'22'.repeat(32)}`, baseFeePerGas: numberToHex(10n * 10n ** 9n),
        gasLimit: numberToHex(30_000_000n), gasUsed: '0x0', timestamp: numberToHex(Math.floor(Date.now() / 1000)), transactions: [], difficulty: '0x0',
        extraData: '0x', logsBloom: `0x${'00'.repeat(256)}`, miner: `0x${'00'.repeat(20)}`, mixHash: ZERO32, nonce: '0x0000000000000000',
        receiptsRoot: ZERO32, sha3Uncles: ZERO32, size: '0x0', stateRoot: ZERO32, totalDifficulty: '0x0', transactionsRoot: ZERO32, uncles: [],
      },
    }),
    eth_sendRawTransaction: (params) => {
      const raw = params[0] as Hex;
      const hash = keccak256(raw);
      if (rpc.send === 'down') return { drop: true };
      if (rpc.send !== 'ok' && rpc.send !== 'lost') return { error: { code: -32000, message: rpc.send } };
      if (chain.pool.includes(raw) || chain.mined.has(hash)) return { error: { code: -32000, message: 'already known' } };
      const tx = parseTransaction(raw);
      if ((tx.nonce ?? 0) < chain.nonce) return { error: { code: -32000, message: `nonce too low: next nonce ${chain.nonce}, tx nonce ${tx.nonce}` } };
      if ((tx.nonce ?? 0) > chain.nonce) return { error: { code: -32000, message: 'nonce too high' } };
      chain.pool.push(raw);
      chain.taken.push(raw);
      chain.nonce += 1;
      return rpc.send === 'lost' ? { drop: true } : { result: hash };
    },
    eth_getTransactionReceipt: (params) => {
      const hash = params[0] as Hex;
      const status = chain.mined.get(hash);
      if (!status) return { result: null };
      return {
        result: {
          transactionHash: hash, transactionIndex: '0x0', blockHash: `0x${'33'.repeat(32)}`, blockNumber: numberToHex(block), from: opts.from, to: opts.from,
          cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x1', contractAddress: null, logs: [], logsBloom: `0x${'00'.repeat(256)}`,
          status: status === 'success' ? '0x1' : '0x0', type: '0x2',
        },
      };
    },
    eth_getTransactionByHash: () => ({ result: null }),
  });
  return chain;
}

/** Who signed `raw`, and for which number (to check what reached the pool). */
export async function whatIs(raw: Hex): Promise<{ from: Address; nonce: number; to: Address | null | undefined; value: bigint | undefined }> {
  const tx = parseTransaction(raw);
  return { from: await recoverTransactionAddress({ serializedTransaction: raw as never }), nonce: tx.nonce ?? 0, to: tx.to, value: tx.value };
}
