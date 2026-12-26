/**
 * H3 (docs/security/AUDIT_2026-12-09.md, PoC sendflow/h3): an endpoint that answers every receipt with status 0x0
 * turned real sends into 'failed' records, which the 24-hour total did not count, so 1 ETH could be sent again and
 * again with the swipe alone, and the sends dropped out of the lists. Now anything signed and sent counts whatever
 * its receipt says, and stays in the lists. The real chainState / rpcKeys / transfer / history / limits /
 * requestFlow modules; only the Keychain is memory and fetch a fake RPC (nothing leaves the test).
 */
import { keccak256, numberToHex, type Address, type Hex } from 'viem';

import { quoteFee } from '@/core/chain/fees';
import { addSend, recentRecipients, recentSends, setStatus } from '@/core/history/history';
import { clockNow } from '@/core/guard/clock';
import { sendNeedsAuth, usedInWindow, type Limits } from '@/core/limits/limits';
import { nativeToken } from '@/core/tokens/registry';
import { buildTransfer, waitForOutcome } from '@/core/tokens/transfer';
import { signAndSend } from '@/test/chainSend';
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { getClient, getHistoryStore } from '../chainState';
import { recordSent } from '../requestFlow';
import { setRpcUrl } from '../rpcKeys';
import { sentAt } from '../spending';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const THIEF = '0x000000000000000000000000000000000000dEaD' as Address;
const ETH = nativeToken('ethereum');
const ONE = 10n ** 18n;
const limits: Limits = { [ETH.id]: ONE.toString() };

const RELAY = 'https://relay.example.org/v1/key';

/** A relay that takes every transaction and answers every receipt with status 0x0 ("turned back"). */
function lyingRelay(): FakeRpc {
  const rpc = fakeRpc();
  let nonce = 0;
  let block = 100n;
  const mined = new Set<string>();
  const ZERO32 = `0x${'00'.repeat(32)}`;
  rpc.handlers = {
    eth_chainId: () => ({ result: '0x1' }),
    eth_blockNumber: () => ({ result: numberToHex((block += 1n)) }),
    eth_getTransactionCount: () => ({ result: numberToHex(nonce) }),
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
      const hash = keccak256(params[0] as Hex);
      nonce += 1;
      mined.add(hash);
      return { result: hash };
    },
    eth_getTransactionReceipt: (params) => {
      const hash = params[0] as string;
      if (!mined.has(hash)) return { result: null };
      return {
        result: {
          transactionHash: hash, transactionIndex: '0x0', blockHash: `0x${'33'.repeat(32)}`, blockNumber: numberToHex(block), from: ME, to: THIEF,
          cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x1', contractAddress: null, logs: [], logsBloom: `0x${'00'.repeat(256)}`,
          status: '0x0', type: '0x2',
        },
      };
    },
    eth_getTransactionByHash: () => ({ result: null }),
  };
  return rpc;
}

let net: { restore(): void };

beforeAll(async () => {
  const rpc = lyingRelay();
  net = fakeFetch(() => rpc);
  grant('rpc.set');
  await setRpcUrl('ethereum', RELAY);
});
afterAll(() => net.restore());
beforeEach(() => getHistoryStore().update(() => []));

/** What send/confirm.tsx does after the swipe, with the same modules. */
async function confirmScreenSend(amount: bigint) {
  const tx = buildTransfer(ETH, ME, THIEF, amount);
  const fee = await quoteFee(getClient('ethereum'), tx);
  const needsAuth = sendNeedsAuth({ limits, history: getHistoryStore().get(), contacts: [], tokenId: ETH.id, to: THIEF, amount, now: clockNow() });
  const out = { hash: await signAndSend(getClient('ethereum'), KEY, tx, fee) };
  getHistoryStore().update((l) => addSend(l, { hash: out.hash, network: 'ethereum', tokenId: ETH.id, from: ME, to: THIEF, amount: amount.toString(), ...sentAt(), status: 'pending' }));
  const outcome = await waitForOutcome(getClient('ethereum'), out.hash, 20_000);
  if (outcome !== 'pending') getHistoryStore().update((l) => setStatus(l, out.hash, outcome));
  return { needsAuth, outcome };
}

describe('H3: a receipt that says "turned back" gives nothing back', () => {
  it('the second 1 ETH asks for the PIN although the first was said to fail, and the first stays in the lists', async () => {
    const first = await confirmScreenSend(ONE);
    expect(first).toEqual({ needsAuth: false, outcome: 'failed' });
    const h = getHistoryStore().get();
    expect(usedInWindow(h, [], ETH.id, clockNow())).toBe(ONE);
    expect(sendNeedsAuth({ limits, history: h, contacts: [], tokenId: ETH.id, to: THIEF, amount: ONE / 10n, now: clockNow() })).toBe(true);
    expect(recentSends(h, ME, 'ethereum').map((x) => x.status)).toEqual(['failed']);
    expect(recentRecipients(h, 'ethereum').map((x) => x.address)).toEqual([THIEF]);
  }, 60_000);

  it('a site\'s send counts the same, whatever its receipt says', async () => {
    const tx = buildTransfer(ETH, ME, THIEF, ONE);
    const fee = await quoteFee(getClient('ethereum'), tx);
    const out = { hash: await signAndSend(getClient('ethereum'), KEY, tx, fee) };
    recordSent({ account: { id: 'a', address: ME }, networkId: 'ethereum', decoded: { kind: 'send-native', to: THIEF, value: ONE } as never }, out.hash);
    for (let i = 0; i < 100 && getHistoryStore().get()[0]?.status === 'pending'; i++) await new Promise((r) => setTimeout(r, 50));
    const h = getHistoryStore().get();
    expect(h[0]?.status).toBe('failed');
    expect(usedInWindow(h, [], ETH.id, clockNow())).toBe(ONE);
  }, 30_000);
});
