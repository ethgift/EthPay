import { act, renderHook } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import { priced } from '@/core/chain/feeGuard';
import type { FeeQuote, TxRequest } from '@/core/chain/fees';
import type { Network } from '@/core/chain/networks';
import { setClockSource } from '@/core/guard/clock';

import { setOutcomePause } from '../outcome';
import { forgetKeptTransactions, reopenKeptTransactions, useFeeQuote, useShopTx } from '../shopTx';
import { getActivityStore, resetTxActivity, sendNow } from '../txActivity';

/**
 * One transaction of a contract shop, with stand-ins for the chain, the
 * key and Face ID: that it is signed once and can be sent again without
 * anything happening twice, and that it says truthfully how it went.
 */
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const SHOP = '0x1111111111111111111111111111111111111111' as Address;
const RAW = '0x02abcdef' as Hex;
const HASH = `0x${'cd'.repeat(32)}` as Hex;

const mockClient = {
  getTransactionCount: jest.fn(async () => 7),
  sendRawTransaction: jest.fn(async (_: { serializedTransaction: Hex }) => HASH),
  waitForTransactionReceipt: jest.fn(async () => ({ status: 'success' as 'success' | 'reverted', logs: [], blockNumber: 12n, transactionHash: `0x${'cd'.repeat(32)}` as Hex })),
  // Nothing is in a block unless a test says so.
  getTransactionReceipt: jest.fn(async (_: { hash: Hex }): Promise<{ status: 'success' | 'reverted'; logs: never[]; blockNumber: bigint; transactionHash: Hex }> => {
    throw noReceipt();
  }),
};
jest.mock('../chainState', () => ({ getClient: () => mockClient, getHistoryStore: () => ({ get: () => [], update: () => {} }) }));
// One RPC here unless a test adds more: the ordinary client is the only one asked (no public one: audit A2-L42's asks).
const mockOthers: { sendRawTransaction: jest.Mock; getTransactionReceipt: jest.Mock }[] = [];
const mockPublic: { getTransactionReceipt: jest.Mock }[] = [];
jest.mock('../opinions', () => ({ opinions: () => [mockClient, ...mockOthers], publicOpinions: () => mockPublic }));
/** Another RPC, that never answers a sending in time (and has no receipt). */
const slowRpc = () => ({
  sendRawTransaction: jest.fn(async () => {
    throw new Error('The request took too long to respond.');
  }),
  getTransactionReceipt: jest.fn(async () => {
    throw noReceipt();
  }),
});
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
let signs = 0;
const mockSign = jest.fn(async (_wallet: unknown, _p: { nonce: number; tx: TxRequest; fee: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } }) => ({ raw: `${RAW}${String(++signs).padStart(2, '0')}` as Hex, hash: HASH }));
const realNow = Date.now;
jest.mock('../requestFlow', () => ({ signForNonce: (wallet: unknown, p: { nonce: number; tx: TxRequest; fee: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } }) => mockSign(wallet, p) }));
const mockQuote = jest.fn(async (): Promise<FeeQuote> => ({ gas: 60000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 60000n, likelyFee: 60000n }));
jest.mock('@/wallet/feeQuote', () => ({ guardedQuote: () => mockQuote() }));

// The bytes here are made up: what real ones say of a kept row is signedAsA4I70.test.ts.
const mockBytes: { say: null | { nonce: number; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } } = { say: null };
jest.mock('../signedAs', () => ({ signedAs: async () => mockBytes.say }));

const network = { id: 'local', name: 'ローカル', chain: { id: 31337 } } as unknown as Network;
const account = { id: 'a1', address: ME };
const tx = (data: Hex = '0x01'): TxRequest => ({ from: ME, to: SHOP, value: 0n, data });

beforeEach(() => {
  jest.clearAllMocks();
  forgetKeptTransactions();
  resetTxActivity();
  getActivityStore().update(() => []);
  mockOthers.length = 0;
  mockPublic.length = 0;
  mockBytes.say = { nonce: 7, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n };
  signs = 0;
  mockClient.getTransactionReceipt.mockImplementation(async () => {
    throw noReceipt();
  });
  mockAuthorize.mockImplementation(async () => true);
  mockClient.sendRawTransaction.mockImplementation(async () => HASH);
  mockClient.waitForTransactionReceipt.mockImplementation(async () => ({ status: 'success', logs: [], blockNumber: 12n, transactionHash: HASH }));
  mockQuote.mockImplementation(async () => ({ gas: 60000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 60000n, likelyFee: 60000n }));
});

const hookOf = () => renderHook(() => useShopTx(network, account));
const run = async (hook: Pick<Awaited<ReturnType<typeof hookOf>>, 'result'>, t: TxRequest, ask: string | null = 'よろしいですか？') => {
  let result: Awaited<ReturnType<typeof hook.result.current.run>> | undefined;
  await act(async () => {
    result = await hook.result.current.run(t, ask);
  });
  return result!;
};

it('asks, signs once for the next transaction number, sends, and reports the block', async () => {
  const hook = await hookOf();
  const result = await run(hook, tx());
  expect(mockAuthorize).toHaveBeenCalledWith('よろしいですか？');
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockSign.mock.calls[0][1]).toMatchObject({ nonce: 7, tx: tx() });
  expect(result).toEqual({ ok: true, hash: HASH, logs: [], blockNumber: 12n });
  expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH });
});

it('does not ask when the caller says the swipe is enough', async () => {
  const hook = await hookOf();
  await run(hook, tx(), null);
  expect(mockAuthorize).not.toHaveBeenCalled();
  expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(1);
});

it('looks once more right before signing whether it is still wanted (audit A4 J24)', async () => {
  const hook = await hookOf();
  let result: unknown;
  await act(async () => {
    result = await hook.result.current.run(tx(), 'よろしいですか？', undefined, undefined, undefined, () => mockAuthorize.mock.calls.length === 0);
  });
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
  expect(result).toEqual({ ok: false, reason: 'cancelled' });
  expect(mockSign).not.toHaveBeenCalled();
  expect(hook.result.current.phase).toEqual({ kind: 'idle' });
});

it('sends nothing when the owner does not confirm, or when the chain would refuse it', async () => {
  const hook = await hookOf();
  mockAuthorize.mockImplementation(async () => false);
  expect(await run(hook, tx())).toEqual({ ok: false, reason: 'cancelled' });
  expect(hook.result.current.phase).toEqual({ kind: 'idle' });

  mockQuote.mockImplementation(async () => {
    throw new Error('execution reverted');
  });
  expect(await run(hook, tx())).toEqual({ ok: false, reason: 'fee' });
  expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'fee' });
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockClient.sendRawTransaction).not.toHaveBeenCalled();
});

it('after a dropped connection sends the very same bytes again, without asking or signing again', async () => {
  const hook = await hookOf();
  mockClient.sendRawTransaction.mockImplementationOnce(async () => {
    throw new Error('network request failed');
  });
  // No answer came back: it may be out, and is not said to have failed (audit A4 C286).
  expect(await run(hook, tx())).toEqual({ ok: false, reason: 'unknown', hash: HASH });
  expect(hook.result.current.phase).toEqual({ kind: 'unknown', hash: HASH });
  expect(await run(hook, tx())).toMatchObject({ ok: true });
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
  const sent = mockClient.sendRawTransaction.mock.calls.map((c) => c[0].serializedTransaction);
  expect(sent).toEqual([`${RAW}01`, `${RAW}01`]);
});

it('takes "already known" for the answer to bytes that did arrive', async () => {
  const hook = await hookOf();
  mockClient.sendRawTransaction.mockImplementation(async () => {
    throw new Error('already known');
  });
  expect(await run(hook, tx())).toMatchObject({ ok: true });
});

it('signs anew for another transaction, and after one that reached a block', async () => {
  const hook = await hookOf();
  mockClient.sendRawTransaction.mockImplementationOnce(async () => {
    throw new Error('network request failed');
  });
  await run(hook, tx('0x01'));
  // Another change was asked for instead: the kept bytes are not sent for it.
  await run(hook, tx('0x02'));
  expect(mockSign).toHaveBeenCalledTimes(2);
  expect(mockClient.sendRawTransaction.mock.calls[1][0].serializedTransaction).toBe(`${RAW}02`);
  // The same change asked for a second time is a second transaction.
  await run(hook, tx('0x02'));
  expect(mockSign).toHaveBeenCalledTimes(3);
});

it('says so when it was turned back in its block, and when it is slow', async () => {
  const hook = await hookOf();
  mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => ({ status: 'reverted', logs: [], blockNumber: 12n, transactionHash: HASH }));
  expect(await run(hook, tx())).toEqual({ ok: false, reason: 'reverted', hash: HASH });
  expect(hook.result.current.phase).toEqual({ kind: 'reverted', hash: HASH });

  mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => {
    throw new Error('timed out');
  });
  expect(await run(hook, tx('0x03'))).toEqual({ ok: false, reason: 'slow', hash: HASH });
  expect(hook.result.current.phase).toEqual({ kind: 'slow', hash: HASH });
});

it('D159: tells the fee its block says it came to, gone through or turned back, when the receipt has it', async () => {
  const hook = await hookOf();
  const paid = { gasUsed: 51_192n, effectiveGasPrice: 3n * 10n ** 9n };
  mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => ({ status: 'success', logs: [], blockNumber: 12n, transactionHash: HASH, ...paid }));
  expect(await run(hook, tx())).toEqual({ ok: true, hash: HASH, logs: [], blockNumber: 12n, fee: 153_576n * 10n ** 9n });
  mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => ({ status: 'reverted', logs: [], blockNumber: 13n, transactionHash: HASH, ...paid }));
  expect(await run(hook, tx('0x02'))).toEqual({ ok: false, reason: 'reverted', hash: HASH, fee: 153_576n * 10n ** 9n });
});

it('a slow one is not signed again for the same change: the same bytes go out', async () => {
  const hook = await hookOf();
  mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => {
    throw new Error('timed out');
  });
  await run(hook, tx());
  await run(hook, tx());
  expect(mockSign).toHaveBeenCalledTimes(1);
});

it('asked for again from another screen, the same change is the same bytes, not a second transaction', async () => {
  const first = await hookOf();
  mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => {
    throw new Error('timed out');
  });
  expect(await run(first, tx())).toMatchObject({ ok: false, reason: 'slow' });
  await first.unmount();
  // The sheet was closed and opened again: a new hook, the same change.
  const second = await hookOf();
  expect(await run(second, tx())).toMatchObject({ ok: true });
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
  expect(mockClient.sendRawTransaction.mock.calls.map((c) => c[0].serializedTransaction)).toEqual([`${RAW}01`, `${RAW}01`]);
});

it('does not send again what is already in a block', async () => {
  const hook = await hookOf();
  mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => {
    throw new Error('timed out');
  });
  await run(hook, tx());
  mockClient.getTransactionReceipt.mockImplementation(async () => ({ status: 'success', logs: [], blockNumber: 20n, transactionHash: HASH }));
  // Said as what it is: nothing was sent now.
  expect(await run(hook, tx())).toEqual({ ok: true, hash: HASH, logs: [], blockNumber: 20n, earlier: true });
  expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH, earlier: true });
  expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(1);
  // Asked for once more after that, it is a new transaction.
  mockClient.getTransactionReceipt.mockImplementation(async () => {
    throw noReceipt();
  });
  expect(await run(hook, tx())).toEqual({ ok: true, hash: HASH, logs: [], blockNumber: 12n });
  expect(mockSign).toHaveBeenCalledTimes(2);
});

it('when the answer to a send is lost but the transaction is in a block, says it went through', async () => {
  const hook = await hookOf();
  mockClient.sendRawTransaction.mockImplementationOnce(async () => {
    throw new Error('network request failed');
  });
  mockClient.getTransactionReceipt.mockImplementation(async () => ({ status: 'success', logs: [], blockNumber: 21n, transactionHash: HASH }));
  expect(await run(hook, tx())).toEqual({ ok: true, hash: HASH, logs: [], blockNumber: 21n });
});

it('when the chain says the transaction number is used up and no RPC has a receipt after a while, signs anew the next time', async () => {
  jest.useFakeTimers();
  try {
    const hook = await hookOf();
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('nonce too low');
    });
    let first: unknown;
    await act(async () => {
      const going = hook.result.current.run(tx(), 'よろしいですか？');
      await jest.advanceTimersByTimeAsync(10_000);
      first = await going;
    });
    expect(first).toEqual({ ok: false, reason: 'send' });
    // It was looked for more than once before being given up.
    expect(mockClient.getTransactionReceipt.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(await run(hook, tx())).toMatchObject({ ok: true });
    expect(mockSign).toHaveBeenCalledTimes(2);
    expect(mockClient.sendRawTransaction.mock.calls.map((c) => c[0].serializedTransaction)).toEqual([`${RAW}01`, `${RAW}02`]);
  } finally {
    jest.useRealTimers();
  }
});

it('when the chain says the number is used up but a receipt turns up a moment later, it went through', async () => {
  jest.useFakeTimers();
  try {
    const hook = await hookOf();
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('nonce too low');
    });
    let looks = 0;
    mockClient.getTransactionReceipt.mockImplementation(async () => {
      if (++looks < 3) throw noReceipt();
      return { status: 'success', logs: [], blockNumber: 33n, transactionHash: HASH };
    });
    let result: unknown;
    await act(async () => {
      const going = hook.result.current.run(tx(), 'よろしいですか？');
      await jest.advanceTimersByTimeAsync(10_000);
      result = await going;
    });
    expect(result).toEqual({ ok: true, hash: HASH, logs: [], blockNumber: 33n });
    expect(mockSign).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

describe('the wallet’s one line of transactions (audit R2-L19, M10)', () => {
  const line = () => getActivityStore().get();

  it('is written in the line, with its number, hash and bytes, before it goes out', async () => {
    let atSend: unknown[] = [];
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      atSend = line();
      return HASH;
    });
    const hook = await hookOf();
    await run(hook, tx());
    expect(atSend).toMatchObject([{ state: 'sent', kind: 'shop', fn: 'お店', nonce: 7, hashes: [HASH], raws: { [HASH]: `${RAW}01` } }]);
  });

  it('takes the next number while another transaction of the account is out, though the chain has not counted it yet', async () => {
    const OTHER = `0x${'ab'.repeat(32)}` as Hex;
    mockSign.mockImplementationOnce(async () => ({ raw: '0x02dead' as Hex, hash: OTHER }));
    await sendNow({ signer: {} as never, accountId: 'a1', from: ME, networkId: 'local', tx: { from: ME, to: SHOP, value: 1n }, fee: { gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 1n, likelyFee: 1n }, fn: '送金', site: null, kind: 'send' });
    const hook = await hookOf();
    await run(hook, tx());
    expect(mockSign.mock.calls.map((c) => c[1].nonce)).toEqual([7, 8]);
  });

  it('turned away by every RPC when first signed: in no pool, not kept, and the next try is signed anew with the number the line gives', async () => {
    const hook = await hookOf();
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('insufficient funds for gas * price + value');
    });
    expect(await run(hook, tx())).toEqual({ ok: false, reason: 'fee' });
    expect(line()[0]).toMatchObject({ state: 'lost', hashes: [] });
    expect(await run(hook, tx())).toMatchObject({ ok: true });
    expect(mockSign.mock.calls.map((c) => c[1].nonce)).toEqual([7, 7]);
    expect(mockAuthorize).toHaveBeenCalledTimes(2);
    expect(mockClient.sendRawTransaction.mock.calls.map((c) => c[0].serializedTransaction)).toEqual([`${RAW}01`, `${RAW}02`]);
  });
});

describe('while a transaction only waits for its block (audit A4 J50)', () => {
  const OTHER = { id: 'a2', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address };
  type Run = Awaited<ReturnType<Awaited<ReturnType<typeof hookOf>>['result']['current']['run']>>;
  /** `tx()` is out, by `account`, and its block does not come until `lands`. */
  const waiting = async () => {
    let lands: () => void = () => {};
    mockClient.waitForTransactionReceipt.mockImplementationOnce(() => new Promise((ok) => (lands = () => ok({ status: 'success', logs: [], blockNumber: 12n, transactionHash: HASH }))));
    const hook = await renderHook((p: { by: typeof account }) => useShopTx(network, p.by), { initialProps: { by: account } });
    let first: Promise<Run> | undefined;
    await act(async () => {
      first = hook.result.current.run(tx(), null);
    });
    expect(hook.result.current.phase).toEqual({ kind: 'waiting', hash: HASH });
    return { hook, lands, first: first! };
  };

  it('another account’s goes at once, with its own number', async () => {
    const { hook, lands, first } = await waiting();
    await hook.rerender({ by: OTHER });
    expect(await run(hook, { ...tx('0x02'), from: OTHER.address }, null)).toMatchObject({ ok: true });
    expect(mockSign.mock.calls.map((c) => [c[1].tx.from, c[1].nonce])).toEqual([[ME, 7], [OTHER.address, 7]]);
    // The first still has its answer.
    await act(async () => lands());
    expect(await first).toMatchObject({ ok: true });
  });

  it('another one of the same account goes too, with the next number, and the screen is told of the newer one', async () => {
    const { hook, lands } = await waiting();
    mockQuote.mockImplementationOnce(async () => {
      throw new Error('execution reverted');
    });
    expect(await run(hook, tx('0x02'), null)).toEqual({ ok: false, reason: 'fee' });
    expect(await run(hook, tx('0x02'), null)).toMatchObject({ ok: true });
    expect(mockSign.mock.calls.map((c) => c[1].nonce)).toEqual([7, 8]);
    await act(async () => hook.result.current.reset());
    await act(async () => lands());
    expect(hook.result.current.phase).toEqual({ kind: 'idle' });
  });

  it('the same change is still never sent twice, and the wait is not reset', async () => {
    const { hook, lands, first } = await waiting();
    expect(await run(hook, tx(), null)).toEqual({ ok: false, reason: 'busy' });
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(1);
    await act(async () => hook.result.current.reset());
    expect(hook.result.current.phase).toEqual({ kind: 'waiting', hash: HASH });
    await act(async () => lands());
    expect(await first).toMatchObject({ ok: true });
  });

  it('one that is still being asked about keeps another out, as before', async () => {
    const hook = await hookOf();
    let answer: (yes: boolean) => void = () => {};
    mockAuthorize.mockImplementationOnce(() => new Promise((ok) => (answer = ok)));
    let first: Promise<Run> | undefined;
    await act(async () => {
      first = hook.result.current.run(tx(), 'よろしいですか？');
    });
    expect(await run(hook, tx('0x02'), null)).toEqual({ ok: false, reason: 'busy' });
    await act(async () => answer(true));
    expect(await first).toMatchObject({ ok: true });
    expect(mockSign).toHaveBeenCalledTimes(1);
  });
});

it('a connection that fails while the fee is worked out is not "the chain would refuse it"', async () => {
  const hook = await hookOf();
  mockQuote.mockImplementation(async () => {
    throw new Error('fetch failed');
  });
  expect(await run(hook, tx())).toEqual({ ok: false, reason: 'send' });
});

describe('a change that was signed and is still not in a block', () => {
  afterEach(() => {
    Date.now = realNow;
  });

  it('when its fee has become too low, is signed again for the same transaction number, after asking again', async () => {
    const hook = await hookOf();
    // One RPC turns it away for its fee; another does not answer in time: it may be out.
    mockOthers.push(slowRpc());
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('max fee per gas less than block base fee');
    });
    expect(await run(hook, tx())).toEqual({ ok: false, reason: 'unknown', hash: HASH });
    mockClient.getTransactionCount.mockImplementation(async () => 9);
    expect(await run(hook, tx())).toMatchObject({ ok: true });
    expect(mockSign).toHaveBeenCalledTimes(2);
    expect(mockSign.mock.calls.map((c) => c[1].nonce)).toEqual([7, 7]);
    // The second signing outbids the first, or the nodes would keep the first.
    expect(mockSign.mock.calls[1][1].fee.maxFeePerGas).toBeGreaterThan(mockSign.mock.calls[0][1].fee.maxFeePerGas);
    expect(mockAuthorize).toHaveBeenCalledTimes(2);
    mockClient.getTransactionCount.mockImplementation(async () => 7);
  });

  it.each([
    ['after a long wait', 6 * 60_000],
    ['with the phone’s clock set back six hours since (audit C336)', -6 * 3_600_000],
  ])('%s is signed again for the same number rather than sent as it was', async (_when, by) => {
    const hook = await hookOf();
    mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => {
      throw new Error('timed out');
    });
    await run(hook, tx());
    const t0 = realNow();
    Date.now = () => t0 + by;
    expect(await run(hook, tx())).toMatchObject({ ok: true });
    expect(mockSign.mock.calls.map((c) => c[1].nonce)).toEqual([7, 7]);
  });

  it('after a long wait, but no longer to be signed: neither asked about nor signed anew, the same bytes are waited for (audit A4 C363)', async () => {
    const hook = await hookOf();
    mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => {
      throw new Error('timed out');
    });
    await run(hook, tx());
    const t0 = realNow();
    Date.now = () => t0 + 6 * 60_000;
    let result: unknown;
    await act(async () => {
      result = await hook.result.current.run(tx(), 'よろしいですか？', undefined, undefined, undefined, () => false);
    });
    expect(result).toMatchObject({ ok: true });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockClient.sendRawTransaction.mock.calls.map((c) => c[0].serializedTransaction)).toEqual([`${RAW}01`, `${RAW}01`]);
  });

  it('does not take "the chain cannot be asked" for "it is not in a block"', async () => {
    const hook = await hookOf();
    mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => {
      throw new Error('timed out');
    });
    await run(hook, tx());
    mockClient.getTransactionReceipt.mockImplementation(async () => {
      throw new Error('fetch failed');
    });
    expect(await run(hook, tx())).toEqual({ ok: false, reason: 'unknown', hash: HASH });
    // Nothing new was signed or sent while the chain could not be asked.
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it('is still known after the app was closed and opened again', async () => {
    const hook = await hookOf();
    mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => {
      throw new Error('timed out');
    });
    await run(hook, tx());
    expect(mockSaved.get('shopTx.v1')).toContain(`${RAW}01`);
    await hook.unmount();
    reopenKeptTransactions();
    const again = await hookOf();
    expect(await run(again, tx())).toMatchObject({ ok: true });
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockClient.sendRawTransaction.mock.calls.map((c) => c[0].serializedTransaction)).toEqual([`${RAW}01`, `${RAW}01`]);
    expect(mockSaved.get('shopTx.v1')).toBe('{}');
  });

  it('kept rows are not signed: number and fees are the signed bytes’ own, and a row that is not this change is as if never kept (A4-I70)', async () => {
    const hook = await hookOf();
    mockClient.waitForTransactionReceipt.mockImplementation(async () => {
      throw new Error('timed out');
    });
    await run(hook, tx());
    await hook.unmount();
    /** The row as somebody else wrote it: 10 minutes old, so that it is signed again, with a fee of 0.02 ETH a gas. */
    const written = () => {
      const rows = JSON.parse(mockSaved.get('shopTx.v1')!) as Record<string, object>;
      const [key, row] = Object.entries(rows)[0];
      mockSaved.set('shopTx.v1', JSON.stringify({ [key]: { ...row, at: Date.now() - 600_000, nonce: 3, maxFeePerGas: `${2n * 10n ** 16n}`, maxPriorityFeePerGas: `${2n * 10n ** 16n}` } }));
      reopenKeptTransactions();
    };
    written();
    const again = await hookOf();
    await run(again, tx());
    expect(mockSign.mock.calls[1][1]).toMatchObject({ nonce: 7, fee: { maxFeePerGas: 2n, maxPriorityFeePerGas: 2n } });
    await again.unmount();

    // Not this account's bytes for this change: signed as the first time, at the usual fee and the next number.
    written();
    mockBytes.say = null;
    const third = await hookOf();
    await run(third, tx());
    expect(mockSign.mock.calls[2][1]).toMatchObject({ nonce: 8, fee: { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n } });
  });

  it('when what was signed before is still waiting and the new signing does not outbid it, says it is slow, not that it failed', async () => {
    const hook = await hookOf();
    mockOthers.push(slowRpc());
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('max fee per gas less than block base fee');
    });
    await run(hook, tx());
    // (The second signing has a hash of its own.)
    mockSign.mockImplementationOnce(async () => ({ raw: `${RAW}99` as Hex, hash: `0x${'ee'.repeat(32)}` as Hex }));
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('replacement transaction underpriced');
    });
    expect(await run(hook, tx())).toEqual({ ok: false, reason: 'slow', hash: HASH });
  });

  it('when another transaction took its number, says it did not happen', async () => {
    const hook = await hookOf();
    mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => ({ status: 'success', logs: [], blockNumber: 12n, transactionHash: `0x${'ee'.repeat(32)}` as Hex }));
    expect(await run(hook, tx())).toEqual({ ok: false, reason: 'send' });
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'send' });
  });
});

describe('D161 (audit A3B-L12): geth\'s one at a time for a delegated account is waiting, not 送れませんでした', () => {
  const INFLIGHT = 'in-flight transaction limit reached for delegated accounts';
  const GAPPED = 'gapped-nonce tx from delegated accounts';
  const saying = (words: string) => ({
    sendRawTransaction: jest.fn(async () => {
      throw new Error(words);
    }),
    getTransactionReceipt: jest.fn(async () => {
      throw noReceipt();
    }),
  });

  it.each([INFLIGHT, GAPPED])('"%s": the phase and the result say turn; the bytes stay in the list, out, to be sent again', async (words) => {
    const hook = await hookOf();
    mockClient.sendRawTransaction.mockImplementation(async () => {
      throw new Error(`rpc error: ${words}`);
    });
    expect(await run(hook, tx())).toEqual({ ok: false, reason: 'send', hash: HASH, turn: true });
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'send', turn: true });
    const rec = getActivityStore().get()[0];
    expect(rec.state).toBe('sent');
    expect(rec.raws?.[HASH]).toBeDefined();

    // The earlier one is in: swiped again, the very same bytes go (nothing signed anew).
    mockClient.sendRawTransaction.mockImplementation(async () => HASH);
    expect(await run(hook, tx())).toMatchObject({ ok: true, hash: HASH });
    expect(mockSign).toHaveBeenCalledTimes(1);
  });

  it('with another RPC that does not answer, still turn', async () => {
    mockOthers.push(slowRpc());
    const hook = await hookOf();
    mockClient.sendRawTransaction.mockImplementation(async () => {
      throw new Error(INFLIGHT);
    });
    expect(await run(hook, tx())).toMatchObject({ ok: false, reason: 'send', turn: true });
  });

  it('when another RPC turns the bytes away for what they are, that is said as before (no turn)', async () => {
    mockOthers.push(saying('insufficient funds for gas * price + value'));
    const hook = await hookOf();
    mockClient.sendRawTransaction.mockImplementation(async () => {
      throw new Error(INFLIGHT);
    });
    const r = await run(hook, tx());
    expect(r).toMatchObject({ ok: false, reason: 'send' });
    expect('turn' in r && r.turn).toBeFalsy();
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'send' });
  });

  it('no answer in time is neither a turn nor 送れませんでした: it may be out (audit A4 C286)', async () => {
    const hook = await hookOf();
    mockClient.sendRawTransaction.mockImplementation(async () => {
      throw new Error('The request took too long to respond.');
    });
    expect(await run(hook, tx())).toEqual({ ok: false, reason: 'unknown', hash: HASH });
    expect(hook.result.current.phase).toEqual({ kind: 'unknown', hash: HASH });
  });
});

describe('A4-L18: 「取り消された」 is not said on one RPC’s word', () => {
  const PAID_LOG = { address: SHOP } as never;
  const says = (status: 'success' | 'reverted' | null) => ({
    getTransactionReceipt: jest.fn(async () => {
      if (!status) throw new Error('offline');
      return { status, logs: status === 'success' ? [PAID_LOG] : [], blockNumber: 14n, transactionHash: HASH };
    }),
  });
  const turnedBack = () => mockClient.waitForTransactionReceipt.mockImplementationOnce(async () => ({ status: 'reverted', logs: [], blockNumber: 12n, transactionHash: HASH }));
  beforeAll(() => setOutcomePause(async () => {}));
  afterAll(() => setOutcomePause(null));

  it('a public RPC says it went through: gone through, with that receipt’s record, and marked as doubted', async () => {
    mockPublic.push(says(null), says('success'));
    turnedBack();
    const hook = await hookOf();
    expect(await run(hook, tx())).toEqual({ ok: true, hash: HASH, logs: [PAID_LOG], blockNumber: 14n, doubted: true });
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH });
  });

  it('a public RPC says the same: turned back, as before', async () => {
    mockPublic.push(says(null), says('reverted'));
    turnedBack();
    const hook = await hookOf();
    expect(await run(hook, tx())).toEqual({ ok: false, reason: 'reverted', hash: HASH });
    expect(hook.result.current.phase).toEqual({ kind: 'reverted', hash: HASH });
  });

  it('none of them can say: still waited for, and kept, so that asking again sends no second one', async () => {
    mockPublic.push(says(null), says(null));
    turnedBack();
    const hook = await hookOf();
    expect(await run(hook, tx())).toEqual({ ok: false, reason: 'slow', hash: HASH, doubted: true });
    expect(hook.result.current.phase).toEqual({ kind: 'slow', hash: HASH });
    // Asked for again: the kept one is looked for, on every RPC; one that says it went through comes first.
    mockClient.getTransactionReceipt.mockImplementation(async () => ({ status: 'reverted', logs: [], blockNumber: 12n, transactionHash: HASH }));
    mockOthers.push({ sendRawTransaction: jest.fn(), getTransactionReceipt: jest.fn(async () => ({ status: 'success', logs: [], blockNumber: 12n, transactionHash: HASH })) });
    expect(await run(hook, tx())).toEqual({ ok: true, hash: HASH, logs: [], blockNumber: 12n, earlier: true });
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(1);
  });
});

it('tells whoever sends it of each signing before it goes out (audit A4 C276)', async () => {
  const hook = await hookOf();
  const signed = jest.fn(() => expect(mockClient.sendRawTransaction).not.toHaveBeenCalled());
  await act(async () => {
    await hook.result.current.run(tx(), null, undefined, undefined, signed);
  });
  expect(signed).toHaveBeenCalledTimes(1);
  expect(signed).toHaveBeenCalledWith(getActivityStore().get()[0].id, HASH);
});

// Audit A4-J195: the PIN left open for minutes, and then the fee of before it was signed.
describe('a fee that got old (audit A4-J195)', () => {
  const at = (base: bigint) => priced({ gas: 60_000n, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, maxFee: 0n, likelyFee: 0n, market: { baseFee: base, tip: 10n, tipCap: 20n } }, 1);
  let ms = 0;
  beforeEach(() => {
    ms = 1_000_000;
    setClockSource({ wall: () => 0, mono: () => ({ boot: 'a', ms }) });
    mockQuote.mockImplementation(async () => at(100n));
  });
  afterEach(() => setClockSource(null));
  /** The question answered with yes after five minutes, the base fee being `base` by then. */
  const lateYes = (base: bigint) =>
    mockAuthorize.mockImplementationOnce(async () => {
      ms += 300_000;
      mockQuote.mockImplementation(async () => at(base));
      return true;
    });

  it('still enough: signed as it was; not enough: the one of now', async () => {
    const hook = await hookOf();
    lateYes(105n);
    await run(hook, tx('0x01'));
    expect(mockSign.mock.calls[0][1].fee.maxFeePerGas).toBe(130n);
    mockQuote.mockImplementation(async () => at(100n));
    lateYes(200n);
    await run(hook, tx('0x02'));
    expect(mockSign.mock.calls[1][1].fee.maxFeePerGas).toBe(250n);
  });

  it('where the question goes by the fee, it is asked again with the new one, and a no sends nothing', async () => {
    const hook = await hookOf();
    lateYes(200n);
    mockAuthorize.mockImplementationOnce(async () => false);
    await act(async () => {
      await hook.result.current.run(tx(), async (fee) => `最大 ${fee.maxFeePerGas}`);
    });
    expect(mockAuthorize.mock.calls.map(([q]) => q)).toEqual(['最大 130', '最大 250']);
    expect(mockSign).not.toHaveBeenCalled();
  });

  it('the fee shown before the swipe is worked out anew about once a minute', async () => {
    jest.useFakeTimers();
    try {
      const t = tx();
      const hook = await renderHook(() => useFeeQuote(network, t));
      await act(async () => {});
      expect(hook.result.current.fee?.maxFeePerGas).toBe(130n);
      mockQuote.mockImplementation(async () => at(200n));
      for (const [step, want] of [[30_000, 130n], [35_000, 250n]] as const) {
        ms += step;
        await act(async () => {
          jest.advanceTimersByTime(5_000);
        });
        expect(hook.result.current.fee?.maxFeePerGas).toBe(want);
      }
      // Nothing answers: what is shown stays.
      mockQuote.mockImplementation(async () => {
        throw new Error('offline');
      });
      ms += 65_000;
      await act(async () => {
        jest.advanceTimersByTime(5_000);
      });
      expect(hook.result.current).toMatchObject({ error: false, fee: { maxFeePerGas: 250n } });
      await hook.unmount();
    } finally {
      jest.useRealTimers();
    }
  });
});
