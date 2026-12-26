import { act, renderHook } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import type { TxRequest } from '@/core/chain/fees';
import type { Network } from '@/core/chain/networks';
import { feeTooLow, refusalOf, refused, turnedAway, waitsTurn } from '@/core/chain/sendErrors';

import { broadcast } from '../broadcast';
import { removalNote, useDelegationRemoval } from '../delegationRemoval';
import { forgetKeptTransactions, useShopTx } from '../shopTx';
import { checkAll, getActivityStore, resetTxActivity } from '../txActivity';

/**
 * 「委任を取り消す」 (audit 3, range B, lane del): the real useDelegationRemoval over the real useShopTx and txActivity,
 * with stand-ins for the chain, the key and Face ID (as in shopTx.test.ts). From the PoCs in
 * docs/security/poc/2026-12-13-B/del/ (staleDone.test.ts, inflight.test.ts), asserting the fixed behaviour.
 */
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const RAW = '0x02abcdef' as Hex;
const HASH = `0x${'cd'.repeat(32)}` as Hex;
const HASH2 = `0x${'ef'.repeat(32)}` as Hex;
const DRAINER_CODE = `0xef0100${'baad'.repeat(10)}` as Hex;

type R = { status: 'success' | 'reverted'; logs: never[]; blockNumber: bigint; transactionHash: Hex };
const mockClient = {
  getCode: jest.fn(async (_: { address: Address; blockNumber?: bigint }): Promise<Hex | undefined> => undefined),
  getTransactionCount: jest.fn(async () => 7),
  sendRawTransaction: jest.fn(async (_: { serializedTransaction: Hex }) => HASH),
  waitForTransactionReceipt: jest.fn(async (_: { hash: Hex }): Promise<R> => ({ status: 'success', logs: [], blockNumber: 12n, transactionHash: HASH })),
  // Nothing is in a block unless a test says so.
  getTransactionReceipt: jest.fn(async (_: { hash: Hex }): Promise<R> => {
    throw noReceipt();
  }),
};
jest.mock('../chainState', () => ({ getClient: () => mockClient, getHistoryStore: () => ({ get: () => [], update: () => {} }) }));
/** The second RPC the code is read at (none unless a test gives one). */
const mockSecond: { getCode: (_: { address: Address }) => Promise<Hex | undefined> }[] = [];
jest.mock('../opinions', () => ({ opinions: () => [mockClient, ...mockSecond], publicOpinions: () => [] }));
// The integrity key, made up for the tests: the seal of a sent call in the wallet's line (audit L30).
jest.mock('../protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return { macOf: (l: string, v: unknown) => valueMac(key, l, v), macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m) };
});
const mockSaved = new Map<string, string>();
jest.mock('../appDriver', () => ({ driverPersists: () => false, appDriver: () => ({ get: (k: string) => mockSaved.get(k) ?? null, set: (k: string, v: string) => void mockSaved.set(k, v), delete: (k: string) => void mockSaved.delete(k) }) }));
/** What the chain answers when it has no receipt for a hash (as against not answering at all). */
const noReceipt = () => Object.assign(new Error('Transaction receipt could not be found'), { name: 'TransactionReceiptNotFoundError' });
const mockAuthorize = jest.fn(async (_question: string) => true);
jest.mock('../AuthProvider', () => ({ useAuthorize: () => (q: string) => mockAuthorize(q) }));
jest.mock('../WalletProvider', () => ({ useWallet: () => ({ withSigningKey: jest.fn() }) }));
/** Each signing gives the next hash of `hashes` (the last one again when they run out). */
let hashes: Hex[] = [HASH];
let signs = 0;
const mockSign = jest.fn(async (_wallet: unknown, _p: { nonce: number; tx: TxRequest }) => {
  const hash = hashes[Math.min(signs, hashes.length - 1)];
  return { raw: `${RAW}${String(++signs).padStart(2, '0')}` as Hex, hash };
});
jest.mock('../requestFlow', () => ({ signForNonce: (wallet: unknown, p: { nonce: number; tx: TxRequest }) => mockSign(wallet, p) }));
const mockQuote = jest.fn(async () => ({ gas: 50000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 50000n, likelyFee: 50000n }));
jest.mock('../feeQuote', () => ({ guardedQuote: () => mockQuote() }));

const network = { id: 'local', name: 'ローカル', chain: { id: 31337 } } as unknown as Network;
const account = { id: 'a1', address: ME };
const removal = (): TxRequest => ({ from: ME, to: ME, value: 0n, removeDelegation: true });

beforeEach(() => {
  jest.clearAllMocks();
  forgetKeptTransactions();
  resetTxActivity();
  getActivityStore().update(() => []);
  hashes = [HASH];
  signs = 0;
  mockSecond.length = 0;
  mockClient.getCode.mockImplementation(async () => undefined);
  mockClient.getTransactionReceipt.mockImplementation(async () => {
    throw noReceipt();
  });
  mockAuthorize.mockImplementation(async () => true);
  mockClient.sendRawTransaction.mockImplementation(async () => HASH);
  mockClient.waitForTransactionReceipt.mockImplementation(async () => ({ status: 'success', logs: [], blockNumber: 12n, transactionHash: HASH }));
});

/** The first press: the removal goes out (hash HASH) but no block has it within two minutes: said as sent (audit A4, C257; it was 取り消せませんでした). */
async function slowFirstPress() {
  mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => {
    throw new Error('Timed out while waiting for transaction');
  });
  const hook = await renderHook(() => useDelegationRemoval(network, account));
  await act(async () => {
    await hook.result.current.remove();
  });
  expect(hook.result.current.phase).toEqual({ kind: 'sent' });
  expect(mockSign).toHaveBeenCalledTimes(1);
  // It went in later, at block 12: from then on the code was gone.
  mockClient.getTransactionReceipt.mockImplementation(async ({ hash }) => {
    if (hash === HASH) return { status: 'success', logs: [], blockNumber: 12n, transactionHash: HASH };
    throw noReceipt();
  });
  return hook;
}

describe('A3B-L9 a removal kept from an earlier try never speaks for the account as it is now', () => {
  it('delegated again since (a drainer, through another wallet): a second press reads the code now, signs and sends a new removal, and says 取り消しました only once that one took the delegation off', async () => {
    const hook = await slowFirstPress();
    hashes = [HASH, HASH2];
    // Now: delegated to a drainer, until the new removal (HASH2) is in block 20.
    let removedAgain = false;
    mockClient.getCode.mockImplementation(async ({ blockNumber }) => (blockNumber === 12n ? undefined : blockNumber === 20n || removedAgain ? undefined : DRAINER_CODE));
    mockClient.sendRawTransaction.mockImplementation(async () => HASH2);
    mockClient.waitForTransactionReceipt.mockImplementation(async () => {
      removedAgain = true;
      return { status: 'success', logs: [], blockNumber: 20n, transactionHash: HASH2 };
    });

    await act(async () => {
      await hook.result.current.remove();
    });
    // The code was read as it is now (no block number), not at the old removal's block 12.
    expect(mockClient.getCode).toHaveBeenNthCalledWith(1, { address: ME });
    // A new removal: asked for (Face ID or the PIN, as any removal), signed and sent.
    expect(mockAuthorize).toHaveBeenCalledTimes(2);
    expect(mockSign).toHaveBeenCalledTimes(2);
    expect(mockSign.mock.calls[1][1].tx).toEqual(removal());
    expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(2);
    // Done, read at the new removal's own block.
    expect(mockClient.getCode).toHaveBeenLastCalledWith({ address: ME, blockNumber: 20n });
    expect(hook.result.current.phase).toEqual({ kind: 'done' });
  });

  it('delegated again, and the new removal does not take it off: 取り消せませんでした (still), never 取り消しました', async () => {
    const hook = await slowFirstPress();
    hashes = [HASH, HASH2];
    mockClient.getCode.mockImplementation(async ({ blockNumber }) => (blockNumber === 12n ? undefined : DRAINER_CODE));
    mockClient.waitForTransactionReceipt.mockImplementation(async () => ({ status: 'success', logs: [], blockNumber: 20n, transactionHash: HASH2 }));
    await act(async () => {
      await hook.result.current.remove();
    });
    expect(mockSign).toHaveBeenCalledTimes(2);
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'still' });
  });

  it('delegated again, and the owner turns down Face ID for the new removal: nothing said done', async () => {
    const hook = await slowFirstPress();
    mockClient.getCode.mockImplementation(async ({ blockNumber }) => (blockNumber === 12n ? undefined : DRAINER_CODE));
    mockAuthorize.mockImplementation(async () => false);
    await act(async () => {
      await hook.result.current.remove();
    });
    expect(mockSign).toHaveBeenCalledTimes(1);
    // The list has not seen the earlier one in its block yet.
    expect(hook.result.current.phase).toEqual({ kind: 'sent' });
  });

  it('not delegated again: the earlier removal is enough, 取り消しました with nothing new asked, signed or sent (as before)', async () => {
    const hook = await slowFirstPress();
    mockClient.getCode.mockImplementation(async () => undefined);
    await act(async () => {
      await hook.result.current.remove();
    });
    expect(mockClient.getCode).toHaveBeenLastCalledWith({ address: ME });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(1);
    expect(hook.result.current.phase).toEqual({ kind: 'done' });
  });

  it('a removal sent now is still read at its own block', async () => {
    const hook = await renderHook(() => useDelegationRemoval(network, account));
    await act(async () => {
      await hook.result.current.remove();
    });
    expect(mockClient.getCode).toHaveBeenCalledWith({ address: ME, blockNumber: 12n });
    expect(hook.result.current.phase).toEqual({ kind: 'done' });
  });

  it.each<[string, () => Promise<Hex | undefined>, object]>([
    ['says that it is still there: not said done', async () => DRAINER_CODE, { kind: 'failed', reason: 'unread' }],
    ['says so too', async () => undefined, { kind: 'done' }],
    ['does not have the block yet: as before', async () => Promise.reject(new Error('header not found')), { kind: 'done' }],
  ])('A4-I195: gone by the usual RPC at its own block, and a second one, asked at that block, %s', async (_, code, phase) => {
    const getCode = jest.fn(code);
    mockSecond.push({ getCode });
    const hook = await renderHook(() => useDelegationRemoval(network, account));
    await act(async () => {
      await hook.result.current.remove();
    });
    expect(getCode).toHaveBeenCalledWith({ address: ME, blockNumber: 12n });
    expect(hook.result.current.phase).toEqual(phase);
  });

  it('the kept removal is its own change in shopTx: a plain send of nothing to oneself does not pick up its bytes', async () => {
    const hook = await renderHook(() => useShopTx(network, account));
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('network request failed');
    });
    await act(async () => {
      await hook.result.current.run(removal(), 'q');
    });
    hashes = [HASH, HASH2];
    mockClient.waitForTransactionReceipt.mockImplementation(async () => ({ status: 'success', logs: [], blockNumber: 13n, transactionHash: HASH2 }));
    let r: unknown;
    await act(async () => {
      r = await hook.result.current.run({ from: ME, to: ME, value: 0n }, 'q');
    });
    expect(r).toMatchObject({ ok: true, hash: HASH2 });
    // Signed anew, as itself (no removal in it).
    expect(mockSign).toHaveBeenCalledTimes(2);
    expect(mockSign.mock.calls[1][1].tx).toEqual({ from: ME, to: ME, value: 0n });
  });
});

/** geth's answers (core/txpool/errors.go) to a 2nd transaction from a delegated account while one is pending. */
const INFLIGHT = 'in-flight transaction limit reached for delegated accounts';
const GAPPED = 'gapped-nonce tx from delegated accounts';

describe('A3B-L12 geth\'s one-at-a-time answer for a delegated account is not a refusal: the bytes stay out', () => {
  it.each([INFLIGHT, GAPPED])('broadcast: "%s" from every RPC is unknown, never refused', async (words) => {
    mockClient.sendRawTransaction.mockImplementation(async () => {
      throw new Error(words);
    });
    expect((await broadcast('local' as never, RAW, HASH)).outcome).toBe('unknown');
  });

  it('a removal sent while another of the account\'s transactions waits on geth: kept, and the list keeps it out (sent, with its bytes) to be pushed again; said as waiting (D161)', async () => {
    const hook = await renderHook(() => useShopTx(network, account, '委任の取り消し'));
    mockClient.sendRawTransaction.mockImplementation(async () => {
      throw new Error(INFLIGHT);
    });
    let result: unknown;
    await act(async () => {
      result = await hook.result.current.run(removal(), 'q');
    });
    // Waiting for the earlier one, not a failure (D161): the hook says turn.
    expect(result).toEqual({ ok: false, reason: 'send', hash: HASH, turn: true });
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'send', turn: true });
    const rec = getActivityStore().get().find((x) => x.fn === '委任の取り消し');
    expect(rec?.state).toBe('sent');
    expect(rec?.raws?.[HASH]).toBeDefined();

    // Its turn comes (the earlier transaction is in): pressed again, the very same bytes go, nothing signed anew.
    mockClient.sendRawTransaction.mockImplementation(async () => HASH);
    await act(async () => {
      result = await hook.result.current.run(removal(), 'q');
    });
    expect(result).toMatchObject({ ok: true, hash: HASH });
    expect(mockSign).toHaveBeenCalledTimes(1);
  });

  it('「委任を取り消す」 says it waits (turn), not that it failed (D161)', async () => {
    mockClient.sendRawTransaction.mockImplementation(async () => {
      throw new Error(GAPPED);
    });
    const hook = await renderHook(() => useDelegationRemoval(network, account));
    await act(async () => {
      await hook.result.current.remove();
    });
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'turn' });
  });
});

describe('A3B-L12 sendErrors knows geth\'s one-at-a-time answer', () => {
  it.each([INFLIGHT, GAPPED])('"%s": waitsTurn, and never turned away, refused or a fee to raise', (words) => {
    const e = new Error(`rpc error: ${words}`);
    expect(waitsTurn(e)).toBe(true);
    expect(turnedAway(e)).toBe(false);
    expect(refused(e)).toBe(false);
    expect(feeTooLow(e)).toBe(false);
    expect(refusalOf([e])).toBe('other');
  });

  it('the other answers are sorted as before', () => {
    expect(waitsTurn(new Error('insufficient funds for gas * price + value'))).toBe(false);
    expect(turnedAway(new Error('insufficient funds for gas * price + value'))).toBe(true);
    expect(refused(new Error('execution reverted'))).toBe(true);
  });
});

describe('C257, C311 (audit A4): sent, slow and "could not be read" are not 「取り消せませんでした」', () => {
  const press = (hook: { result: { current: ReturnType<typeof useDelegationRemoval> } }) =>
    act(async () => {
      const p = hook.result.current.remove();
      await jest.runAllTimersAsync();
      await p;
    });
  /** The removal goes through, and the code cannot be read after it. */
  async function throughButUnread() {
    mockClient.getCode.mockImplementation(async () => {
      throw new Error('timeout');
    });
    const hook = await renderHook(() => useDelegationRemoval(network, account));
    await press(hook);
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'unread' });
    expect(removalNote(hook.result.current.phase)).toBe('取引は通りました。消えたかどうかは、まだ確かめられません。');
    return hook;
  }
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('through, but its code could not be read: said so; pressed again with the delegation gone at two RPCs: done, no second transaction, no second fee', async () => {
    const hook = await throughButUnread();
    mockClient.getCode.mockImplementation(async () => undefined);
    mockSecond.push({ getCode: async () => undefined });
    await press(hook);
    expect(hook.result.current.phase).toEqual({ kind: 'done' });
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
  });

  it('one RPC says it is gone, the other that it is there: a new removal is sent (never "gone" on one word)', async () => {
    const hook = await throughButUnread();
    mockClient.getCode.mockImplementation(async () => undefined);
    mockSecond.push({ getCode: async () => DRAINER_CODE });
    hashes = [HASH, HASH2];
    mockClient.waitForTransactionReceipt.mockImplementation(async () => ({ status: 'success', logs: [], blockNumber: 20n, transactionHash: HASH2 }));
    await press(hook);
    expect(mockSign).toHaveBeenCalledTimes(2);
  });

  it('no removal known to be in a block: sent, whatever the code is said to be (right after a clean-up turned back, an RPC behind says there is none)', async () => {
    const hook = await renderHook(() => useDelegationRemoval(network, account));
    await press(hook);
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(hook.result.current.phase).toEqual({ kind: 'done' });
  });

  it('out and slow, the screen closed and opened again: says it is sent, without a press; once it is in its block, that it is done', async () => {
    mockClient.getCode.mockImplementation(async () => DRAINER_CODE);
    const first = await slowFirstPress();
    await first.unmount();
    const hook = await renderHook(() => useDelegationRemoval(network, account));
    expect(hook.result.current.phase).toEqual({ kind: 'sent' });
    expect(removalNote(hook.result.current.phase)).toBe('送りました。ブロックに入るのを待っています');
    mockClient.getCode.mockImplementation(async () => undefined);
    await act(async () => {
      await checkAll();
      await jest.runAllTimersAsync();
    });
    expect(hook.result.current.phase).toEqual({ kind: 'done' });
    expect(mockSign).toHaveBeenCalledTimes(1);
  });

  it('pressed while another screen is at it: says it is sent, never nothing', async () => {
    let inBlock!: (r: R) => void;
    mockClient.waitForTransactionReceipt.mockImplementation(() => new Promise((ok) => (inBlock = ok)));
    const first = await renderHook(() => useDelegationRemoval(network, account));
    let p!: Promise<void>;
    await act(async () => {
      p = first.result.current.remove();
      await jest.advanceTimersByTimeAsync(100);
    });
    const hook = await renderHook(() => useDelegationRemoval(network, account));
    await press(hook);
    expect(hook.result.current.phase).toEqual({ kind: 'sent' });
    expect(mockSign).toHaveBeenCalledTimes(1);
    await act(async () => {
      inBlock({ status: 'success', logs: [], blockNumber: 12n, transactionHash: HASH });
      await p;
    });
  });

  it('no RPC said it has it: 「まだ確かめられません」, not that it was not sent', async () => {
    mockClient.sendRawTransaction.mockImplementation(async () => {
      throw new Error('network request failed');
    });
    const hook = await renderHook(() => useDelegationRemoval(network, account));
    await press(hook);
    expect(hook.result.current.phase).toEqual({ kind: 'sent', unsure: true });
    expect(removalNote(hook.result.current.phase)).toBe('送れたか、まだ確かめられません。');
  });

  it('refused by the chain: still 「取り消せませんでした」', async () => {
    mockClient.sendRawTransaction.mockImplementation(async () => {
      throw new Error('insufficient funds for gas * price + value');
    });
    const hook = await renderHook(() => useDelegationRemoval(network, account));
    await press(hook);
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'fee' });
    expect(removalNote(hook.result.current.phase)).toBeNull();
  });
});
