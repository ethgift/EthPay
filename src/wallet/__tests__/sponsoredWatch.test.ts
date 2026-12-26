import { encodeEventTopics, encodeAbiParameters, erc20Abi, getAddress, type Address, type Hex } from 'viem';

import { inProgress, outWithNumber, parseActivity, type TxRecord } from '@/core/activity/activity';
import { parseHistory, type SendRecord } from '@/core/history/history';
import type { Token } from '@/core/tokens/registry';
import { CALIBUR_DESIGNATION } from '@/core/sponsored/calibur';

import { act, renderHook } from '@testing-library/react-native';

import { answerOf, rememberAnswer, resetSponsoredWatches, resumeSponsoredWatches, useWaitingPayments, watchedOf, watchSigned, watchState } from '../sponsoredWatch';

/**
 * D155 3 and D156 (audit A3B-M1, A3B-L4): a 「手数料はお店」 signature is watched outside any screen until it is used or
 * runs out, and is said paid only when this shop's deposit of this amount is found.
 */
const ME = getAddress('0x00000000000000000000000000000000000000Aa');
const SHOP = getAddress('0x00000000000000000000000000000000000000bB');
const OTHER = getAddress('0x00000000000000000000000000000000000000cC');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const DIGEST = `0x${'d1'.repeat(32)}` as Hex;
const PAID = `0x${'9a'.repeat(32)}` as Hex;
const token = { id: 'ethereum:JPYC', network: 'ethereum', address: JPYC, symbol: 'JPYC', decimals: 18 } as unknown as Token;
const order = { chainId: 1, token: JPYC, amount: 1000n, shop: SHOP };

const REGISTER = getAddress('0x00000000000000000000000000000000000000Dd');
const chain = { seq: 0n, time: 1_000n, head: 100n, code: CALIBUR_DESIGNATION as Hex | undefined, overrides: true, logs: [] as unknown[], senders: new Map<string, Address>(), asked: [] as { fromBlock: bigint; toBlock: bigint }[], offline: false, noLogs: false, noTx: false, reads: 0 };
const transfer = (to: Address, value: bigint, hash: Hex = PAID) => ({
  address: JPYC,
  topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: ME, to } }),
  data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  transactionHash: hash,
  blockNumber: 100n,
  logIndex: 0,
  transactionIndex: 0,
  blockHash: `0x${'00'.repeat(32)}`,
  removed: false,
});
const mockClient = {
  getBlock: async () => {
    chain.reads += 1;
    if (chain.offline) throw new Error('offline');
    return { timestamp: chain.time, number: chain.head };
  },
  getBlockNumber: async () => chain.head,
  getCode: async () => chain.code,
  readContract: async ({ stateOverride }: { stateOverride?: { address: Address; code: Hex }[] }) => {
    // Only Calibur's code answers getSeq: the account's own, or put there for the read, where the endpoint takes that.
    const put = stateOverride?.find((x) => x.address === ME)?.code;
    if (put ? !chain.overrides || put !== CALIBUR_DESIGNATION : chain.code !== CALIBUR_DESIGNATION) throw new Error('returned no data');
    return chain.seq;
  },
  getLogs: async (p: { fromBlock: bigint; toBlock: bigint }) => {
    if (chain.noLogs) throw new Error('offline');
    chain.asked.push({ fromBlock: p.fromBlock, toBlock: p.toBlock });
    return chain.logs;
  },
  getTransaction: async ({ hash }: { hash: Hex }) => {
    if (chain.noTx) throw new Error('offline');
    return { from: chain.senders.get(hash) ?? REGISTER };
  },
};
const mockHistory: { list: SendRecord[] } = { list: [] };
jest.mock('../chainState', () => ({
  getClient: () => mockClient,
  getHistoryStore: () => ({ get: () => mockHistory.list, update: (fn: (l: SendRecord[]) => SendRecord[]) => (mockHistory.list = fn(mockHistory.list)) }),
}));
/**
 * The public RPCs' newest block times (audit A4-L17); null: one that does not answer. Unless a test says otherwise, the
 * usual endpoint's, as the number and the logs are. `logs` null: its record cannot be read; `asked`: the ranges it was.
 */
const others = { times: null as (bigint | null)[] | null, seqs: null as bigint[] | null, logs: undefined as unknown[] | null | undefined, asked: [] as [bigint, bigint][], down: false };
const mockOthers = () =>
  (others.times ?? [chain.time, chain.time]).map((at, i) => ({
    ...mockClient,
    getBlock: async () => {
      if (at === null || others.down) throw new Error('offline');
      return { timestamp: at, number: chain.head };
    },
    readContract: async (p: Parameters<typeof mockClient.readContract>[0]) => {
      const seq = await mockClient.readContract(p);
      return others.seqs?.[i] ?? seq;
    },
    getLogs: async (p: { fromBlock: bigint; toBlock: bigint }) => {
      others.asked.push([p.fromBlock, p.toBlock]);
      if (others.logs === null || p.toBlock - p.fromBlock >= 100n) throw new Error('ranges over 100 blocks are not supported');
      return (others.logs ?? chain.logs).filter((l) => (l as { blockNumber: bigint }).blockNumber >= p.fromBlock && (l as { blockNumber: bigint }).blockNumber <= p.toBlock);
    },
  }));
jest.mock('../opinions', () => ({ publicOpinions: () => mockOthers() }));
const mockActivity: { list: TxRecord[] } = { list: [] };
jest.mock('../activityStore', () => ({
  getActivityStore: () => ({ get: () => mockActivity.list, update: (fn: (l: TxRecord[]) => TxRecord[]) => (mockActivity.list = fn(mockActivity.list)) }),
}));
jest.mock('../spending', () => ({ sentAt: () => ({ at: Date.now() }) }));
jest.mock('../tokenState', () => ({ findAnyToken: () => mockToken() }));
const mockToken = () => token;

const row = (over: Partial<SendRecord> = {}): SendRecord => ({
  hash: DIGEST,
  network: 'ethereum',
  tokenId: token.id,
  from: ME,
  to: SHOP,
  amount: '1000',
  at: Date.now(),
  status: 'confirmed',
  kind: 'signed',
  sponsored: { seq: '0', deadline: '1600' },
  ...over,
});
const watched = () => ({ order, token, from: ME, digest: DIGEST, seq: 0n, deadline: 1_600n });
const run = async (ms: number) => {
  await jest.advanceTimersByTimeAsync(ms);
};

beforeEach(() => {
  jest.useFakeTimers();
  resetSponsoredWatches();
  chain.seq = 0n;
  chain.time = 1_000n;
  chain.head = 100n;
  chain.code = CALIBUR_DESIGNATION;
  chain.overrides = true;
  chain.logs = [];
  chain.senders = new Map();
  chain.asked = [];
  chain.offline = chain.noLogs = chain.noTx = false;
  chain.reads = 0;
  Object.assign(others, { times: null, seqs: null, logs: undefined, asked: [], down: false });
  mockHistory.list = [row()];
  mockActivity.list = [];
});
afterEach(() => jest.useRealTimers());

it('used, with this shop’s deposit of this amount: paid, listed among sends, the signature’s row replaced', async () => {
  watchSigned(watched());
  await run(4_000);
  expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
  chain.seq = 1n;
  chain.logs = [transfer(SHOP, 1000n)];
  await run(4_000);
  expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
  expect(mockHistory.list.find((x) => x.hash === PAID)).toMatchObject({ to: SHOP, amount: '1000', status: 'confirmed' });
  expect(mockHistory.list.find((x) => x.hash === DIGEST)?.status).toBe('replaced');
});

it('2026-12-16: the home screen’s 「お店への支払いが進行中です」 lists it while it waits, and no longer once paid or run out', async () => {
  const { result } = await renderHook(() => useWaitingPayments());
  expect(result.current).toEqual([]);
  await act(async () => watchSigned(watched()));
  expect(result.current.map((w) => w.digest)).toEqual([DIGEST]);
  await act(async () => run(4_000));
  expect(result.current).toHaveLength(1);
  chain.seq = 1n;
  chain.logs = [transfer(SHOP, 1000n)];
  await act(async () => run(4_000));
  expect(result.current).toEqual([]);
  await act(async () => resetSponsoredWatches());
  chain.seq = 0n;
  chain.time = 1_601n;
  await act(async () => watchSigned(watched()));
  expect(result.current).toHaveLength(1);
  await act(async () => run(4_000));
  expect(result.current).toEqual([]);
});

it('2026-12-16: the answer QR is kept in memory while it waits, to be opened again; dropped once paid or run out', async () => {
  const { result } = await renderHook(() => useWaitingPayments());
  // Not kept for a signature that is not watched.
  rememberAnswer(DIGEST, 'ethpay:sponsored?x');
  expect(answerOf(DIGEST)).toBeNull();
  await act(async () => watchSigned(watched()));
  expect(result.current[0].reopen).toBe(false);
  await act(async () => rememberAnswer(DIGEST, 'ethpay:sponsored?x'));
  expect(answerOf(DIGEST)).toBe('ethpay:sponsored?x');
  expect(result.current[0].reopen).toBe(true);
  expect(watchedOf(DIGEST)?.order).toEqual(order);
  chain.seq = 1n;
  chain.logs = [transfer(SHOP, 1000n)];
  await act(async () => run(4_000));
  expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
  expect(answerOf(DIGEST)).toBeNull();
  // Still known, for the reopened screen to say it was paid.
  expect(watchedOf(DIGEST)).not.toBeNull();

  await act(async () => resetSponsoredWatches());
  expect(answerOf(DIGEST)).toBeNull();
  chain.seq = 0n;
  chain.time = 1_601n;
  await act(async () => watchSigned(watched()));
  await act(async () => rememberAnswer(DIGEST, 'ethpay:sponsored?y'));
  await act(async () => run(4_000));
  expect(watchState(DIGEST)).toEqual({ kind: 'expired' });
  expect(answerOf(DIGEST)).toBeNull();
});

it('D156: used, but the deposit is to another address or of another amount: looked for a few more times, then 「使えなくなりました」', async () => {
  watchSigned(watched());
  chain.seq = 1n;
  chain.logs = [transfer(OTHER, 1000n), transfer(SHOP, 999n)];
  await run(4_000 * 3);
  expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
  await run(4_000 * 3);
  expect(watchState(DIGEST)).toEqual({ kind: 'gone' });
  // Still counted toward the 24 hours, and no longer said to be one the shop may send.
  expect(mockHistory.list.find((x) => x.hash === DIGEST)?.status).toBe('failed');
  expect(mockHistory.list.some((x) => x.hash === PAID)).toBe(false);
});

it('D156: the deposit found on a later look (an RPC a block behind): paid', async () => {
  watchSigned(watched());
  chain.seq = 1n;
  await run(4_000 * 2);
  chain.logs = [transfer(SHOP, 1000n)];
  await run(4_000);
  expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
});

it('a block past the deadline and not used: run out, marked so', async () => {
  watchSigned(watched());
  chain.time = 1_601n;
  await run(4_000);
  expect(watchState(DIGEST)).toEqual({ kind: 'expired' });
  expect(mockHistory.list[0].status).toBe('failed');
});

it('D155 3: taken up again at a start from the history (not ones paid or run out)', async () => {
  mockHistory.list = [row(), row({ hash: `0x${'e1'.repeat(32)}`, status: 'replaced' }), row({ hash: `0x${'e2'.repeat(32)}`, status: 'failed' })];
  resumeSponsoredWatches();
  chain.seq = 1n;
  chain.logs = [transfer(SHOP, 1000n)];
  await run(4_000);
  expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
  expect(watchedOf(`0x${'e1'.repeat(32)}`)).toBeNull();
  expect(watchedOf(`0x${'e2'.repeat(32)}`)).toBeNull();
});

describe('reviewed (2026-12-14): the shop’s payment, not the customer’s own', () => {
  const MINE = `0x${'7b'.repeat(32)}` as Hex;

  it('the customer’s payment again by the ordinary QR (in the history) is not taken for the shop’s; the shop’s is', async () => {
    mockHistory.list = [row(), row({ hash: MINE, kind: undefined, sponsored: undefined })];
    watchSigned(watched());
    chain.seq = 1n;
    chain.logs = [transfer(SHOP, 1000n, PAID), transfer(SHOP, 1000n, MINE)];
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    expect(mockHistory.list.filter((x) => x.hash === PAID)).toHaveLength(1);
  });

  it('one the account sent itself (another wallet with the same words) is not the shop’s: 「使えなくなりました」', async () => {
    chain.senders.set(PAID, ME);
    watchSigned(watched());
    chain.seq = 1n;
    chain.logs = [transfer(SHOP, 1000n)];
    await run(4_000 * 6);
    expect(watchState(DIGEST)).toEqual({ kind: 'gone' });
  });

  it('looked for from the block it was signed at, so a start long after still finds it', async () => {
    watchSigned({ ...watched(), block: 40n });
    chain.seq = 1n;
    chain.logs = [transfer(SHOP, 1000n)];
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    expect(chain.asked[0]).toEqual({ fromBlock: 40n, toBlock: 100n });
  });

  it('A4-I31: looked for as long as the longest signature lives, an hour and ten minutes (350 blocks), and no further', async () => {
    watchSigned({ ...watched(), block: 100n });
    chain.head = 450n;
    chain.seq = 1n;
    chain.logs = [transfer(SHOP, 1000n)];
    await run(4_000);
    expect(chain.asked[0]).toEqual({ fromBlock: 100n, toBlock: 450n });
    resetSponsoredWatches();
    chain.asked = [];
    chain.head = 9_000n;
    watchSigned({ ...watched(), block: 100n });
    await run(4_000);
    expect(chain.asked[0]).toEqual({ fromBlock: 100n, toBlock: 500n });
  });

  it('the signing block is kept in the history and used again at a start', async () => {
    mockHistory.list = [row({ sponsored: { seq: '0', deadline: '1600', block: '20' } })];
    resumeSponsoredWatches();
    chain.seq = 1n;
    chain.logs = [transfer(SHOP, 1000n)];
    await run(4_000);
    expect(chain.asked[0]).toEqual({ fromBlock: 20n, toBlock: 100n });
  });
});

describe('A4-L17: 「期限が切れました」 is not said on one endpoint’s word', () => {
  const MIN = 60_000;

  it('the usual endpoint is once eleven minutes ahead: waited for as before, and the shop’s payment is still found', async () => {
    others.times = [1_000n, 1_000n];
    watchSigned(watched());
    await run(4_000);
    chain.time = 1_660n;
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
    expect(mockHistory.list[0].status).toBe('confirmed');
    chain.time = 1_010n;
    chain.seq = 1n;
    chain.logs = [transfer(SHOP, 1000n)];
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    expect(mockHistory.list.find((x) => x.hash === PAID)?.status).toBe('confirmed');
  });

  it('one public RPC with a block past the deadline too is enough', async () => {
    others.times = [null, 1_601n];
    watchSigned(watched());
    chain.time = 1_601n;
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'expired' });
  });

  it('none of them answers: over once the ten minutes are on the phone’s own clock and a few more looks, not before; marked as said by nobody else (audit A4 C367)', async () => {
    others.times = [null, null];
    watchSigned(watched());
    chain.time = 1_660n;
    await run(9 * MIN);
    expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
    await run(MIN + 8_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'checking' });
    await run(4 * 4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'expired', unsettled: true });
    expect(mockHistory.list[0]).toMatchObject({ status: 'failed', unsettled: true });
  });

  it('a signature with a longer life (a block time an hour ahead when it was signed) is waited for to its own end', async () => {
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 40 * 60);
    mockHistory.list = [row({ sponsored: { seq: '0', deadline: String(deadline) } })];
    others.times = [null, null];
    chain.time = deadline + 1n;
    watchSigned({ ...watched(), deadline });
    await run(39 * MIN);
    expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
    await run(2 * MIN);
    expect(watchState(DIGEST)).toMatchObject({ kind: 'expired' });
  });
});

describe('A4 C367: nor that the shop was not paid', () => {
  const MIN = 60_000;
  /** Paid; the usual endpoint says its blocks’ time as it is, but neither the number nor the deposit. */
  const paidBehindItsBack = (logs?: unknown[] | null) => {
    chain.time = 1_601n;
    others.seqs = [0n, 1n];
    others.logs = logs;
  };

  it('a public RPC says the number moved: the payment is found in its record, in small ranges, and listed', async () => {
    chain.head = 350n;
    watchSigned({ ...watched(), block: 40n });
    paidBehindItsBack([transfer(SHOP, 1000n)]);
    await run(11 * MIN);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    expect(others.asked).toEqual([[40n, 139n], [140n, 239n], [240n, 339n], [340n, 350n]]);
    expect(mockHistory.list.find((x) => x.hash === DIGEST)?.status).toBe('replaced');
  });

  it.each([
    ['shows no payment', []],
    ['does not let its record be read', null],
  ])('and %s: 「使えなくなりました」 after a few looks, never that it did not reach the shop', async (_, logs) => {
    watchSigned(watched());
    paidBehindItsBack(logs);
    await run(12_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
    await run(5 * 4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'gone' });
    // It may well have arrived: it counts as paid for the notice about paying twice, past the signature's own time.
    expect(mockHistory.list[0]).toMatchObject({ status: 'failed', unsettled: true });
  });

  it('and then answers no more: the same', async () => {
    watchSigned(watched());
    paidBehindItsBack();
    await run(4_000);
    others.down = true;
    await run(6 * 4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'gone' });
  });

  it('they answer, but have no block past the deadline yet: looked at a few times more, then over as said by nobody else', async () => {
    others.times = [1_590n, 1_590n];
    chain.time = 1_601n;
    mockHistory.list = [row({ at: Date.now() - 11 * MIN })];
    watchSigned(watched());
    await run(4 * 4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'checking' });
    others.times = [1_602n, null];
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'expired' });
    expect(mockHistory.list[0]).not.toHaveProperty('unsettled');
  });

  it('nobody else to ask (a network with one endpoint): over by the phone’s clock, as before', async () => {
    others.times = [];
    chain.time = 1_601n;
    mockHistory.list = [row({ at: Date.now() - 11 * MIN })];
    watchSigned(watched());
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'expired' });
  });
});

describe('A4-L140: 「使えなくなりました」 is not said on the usual endpoint’s word while the public ones know better', () => {
  const MIN = 60_000;
  /** Five looks: the usual endpoint says the number has moved, and shows no payment. */
  const FIVE = 5 * 4_000;

  it('it hides the payment, a public RPC shows it: paid, and listed', async () => {
    chain.head = 350n;
    watchSigned({ ...watched(), block: 40n });
    chain.seq = 1n;
    others.logs = [transfer(SHOP, 1000n)];
    await run(FIVE - 4_000);
    expect(others.asked).toEqual([]);
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    // In small ranges, by each of the two.
    expect(others.asked).toHaveLength(8);
    expect(mockHistory.list.find((x) => x.hash === PAID)).toMatchObject({ to: SHOP, status: 'confirmed' });
    expect(mockHistory.list.find((x) => x.hash === DIGEST)?.status).toBe('replaced');
  });

  it('they say that it is not used: waited for on, and paid once the shop has sent it', async () => {
    others.seqs = [0n, 0n];
    others.logs = [];
    watchSigned(watched());
    chain.seq = 1n;
    await run(3 * MIN);
    expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
    expect(mockHistory.list[0].status).toBe('confirmed');
    others.seqs = null;
    others.logs = [transfer(SHOP, 1000n)];
    await run(FIVE);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
  });

  it.each([
    ['still says that it is used', 1n],
    ['says now that it is not either', 0n],
  ])('they say so until the time is over, and the usual one %s: 「使えなくなりました」, never that it did not reach the shop', async (_, seq) => {
    others.seqs = [0n, 0n];
    watchSigned(watched());
    chain.seq = 1n;
    await run(MIN);
    chain.seq = seq;
    await run(MIN);
    expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
    chain.time = 1_601n;
    await run(2 * FIVE);
    expect(watchState(DIGEST)).toEqual({ kind: 'gone' });
    expect(mockHistory.list[0]).toMatchObject({ status: 'failed', unsettled: true });
  });

  it('the public ones’ blocks stand still: over by the phone’s own clock', async () => {
    others.seqs = [0n, 0n];
    others.times = [1_000n, 1_000n];
    watchSigned(watched());
    chain.seq = 1n;
    await run(10 * MIN);
    expect(open()).toBe(true);
    await run(2 * FIVE);
    expect(watchState(DIGEST)).toEqual({ kind: 'gone' });
  });
  const open = () => ['waiting', 'checking'].includes(watchState(DIGEST).kind);

  it.each<[string, () => void]>([
    ['one says that it is used, and there is no payment', () => (others.seqs = [0n, 1n])],
    ['none of them answers', () => (others.down = true)],
    ['there is nobody else to ask', () => (others.times = [])],
  ])('%s: over after the usual looks, marked as one nobody can settle', async (_, say) => {
    say();
    watchSigned(watched());
    chain.seq = 1n;
    await run(FIVE - 4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'gone' });
    expect(mockHistory.list[0]).toMatchObject({ status: 'failed', unsettled: true });
  });
});

describe('A4-I32: paid, and another wallet put its own code in Calibur’s place before the next look', () => {
  const OTHER_CODE = `0xef0100${'77'.repeat(20)}` as Hex;
  const paidThenReplaced = () => {
    chain.seq = 1n;
    chain.logs = [transfer(SHOP, 1000n)];
    chain.code = OTHER_CODE;
  };

  it.each([
    ['another wallet’s', OTHER_CODE],
    ['no', undefined],
  ])('with %s code now, the number is still read, and the payment is found at once', async (_, code) => {
    watchSigned(watched());
    await run(4_000);
    paidThenReplaced();
    chain.code = code;
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
  });

  it('an endpoint that cannot read it so: looked for once before 「期限が切れました」, found, and listed', async () => {
    chain.overrides = false;
    watchSigned(watched());
    paidThenReplaced();
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
    chain.time = 1_601n;
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    expect(mockHistory.list.find((x) => x.hash === PAID)).toMatchObject({ to: SHOP, amount: '1000', status: 'confirmed' });
    expect(mockHistory.list.find((x) => x.hash === DIGEST)?.status).toBe('replaced');
  });

  it('a first payment that was never sent: not used while the code is not there, and run out at its end', async () => {
    chain.code = undefined;
    watchSigned(watched());
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'waiting' });
    chain.time = 1_601n;
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'expired' });
  });

  it('the customer’s own payment of the same amount is not taken for the shop’s at the end either', async () => {
    chain.senders.set(PAID, ME);
    chain.logs = [transfer(SHOP, 1000n)];
    watchSigned(watched());
    chain.time = 1_601n;
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'expired' });
  });
});

describe('A4-I88: one order signed twice, for the same number, and paid once', () => {
  const SECOND = `0x${'d2'.repeat(32)}` as Hex;
  const second = (over: Partial<ReturnType<typeof watched>> = {}) => ({ ...watched(), digest: SECOND, ...over });
  const both = (over: Partial<SendRecord> = {}) => (mockHistory.list = [row({ hash: SECOND, ...over }), row()]);
  const pay = () => {
    chain.seq = 1n;
    chain.logs = [transfer(SHOP, 1000n)];
  };

  it('both are paid, by the same transaction, listed once; neither signature counts apart', async () => {
    both();
    watchSigned(watched());
    await run(1_000);
    watchSigned(second());
    pay();
    await run(30_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    expect(watchState(SECOND)).toEqual({ kind: 'done', hash: PAID });
    expect(mockHistory.list.filter((x) => x.hash === PAID)).toHaveLength(1);
    expect(mockHistory.list.filter((x) => x.kind === 'signed').map((x) => x.status)).toEqual(['replaced', 'replaced']);
  });

  it('the app closed right after the first was found: the second is not watched again, to be said used up', async () => {
    both();
    watchSigned(watched());
    await run(1_000);
    watchSigned(second());
    pay();
    await run(3_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    expect(watchState(SECOND)).toEqual({ kind: 'waiting' });
    resetSponsoredWatches();
    resumeSponsoredWatches();
    await run(30_000);
    expect(watchState(SECOND)).toEqual({ kind: 'waiting' });
    expect(mockHistory.list.find((x) => x.hash === SECOND)?.status).toBe('replaced');
  });

  it('one that ran out before stays counted, as any signature does (H3)', async () => {
    both({ status: 'failed' });
    watchSigned(watched());
    pay();
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    expect(mockHistory.list.find((x) => x.hash === SECOND)?.status).toBe('failed');
  });

  it.each([
    ['another number', { seq: 1n }, { sponsored: { seq: '1', deadline: '1600' } }],
    ['another amount', { order: { ...order, amount: 999n } }, { amount: '999' }],
    ['another shop', { order: { ...order, shop: OTHER } }, { to: OTHER }],
  ])('%s is another payment: not paid by it', async (_label, over, kept) => {
    both(kept);
    watchSigned(watched());
    await run(1_000);
    watchSigned(second(over));
    pay();
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    chain.seq = 2n;
    await run(30_000);
    expect(watchState(SECOND)).toEqual({ kind: 'gone' });
    expect(mockHistory.list.find((x) => x.hash === SECOND)?.status).toBe('failed');
  });
});

describe('A4-I86: a payment the shop sent is also a finished row of the 履歴 screen', () => {
  const NAME = 'ことり珈琲';
  const paid = async () => {
    chain.seq = 1n;
    chain.logs = [transfer(SHOP, 1000n)];
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
  };

  const SIGNED_AT = 1_700_000_000_000;

  it('with the shop’s name, without a number; nothing that counts numbers looks at it, and it is read back as written', async () => {
    jest.setSystemTime(SIGNED_AT + 60_000);
    mockHistory.list = [row({ at: SIGNED_AT })];
    watchSigned({ ...watched(), order: { ...order, name: NAME } });
    await run(4_000);
    expect(mockActivity.list).toEqual([]);
    await paid();
    expect(mockActivity.list).toEqual([
      { id: `shop-${PAID}`, network: 'ethereum', from: ME, fn: 'お店への支払い', site: null, at: SIGNED_AT, state: 'done', hashes: [PAID], mined: PAID, shop: { to: SHOP, name: NAME } },
    ]);
    expect(outWithNumber(mockActivity.list, ME, 'ethereum')).toEqual([]);
    expect(inProgress(mockActivity.list, ME, 'ethereum')).toEqual([]);
    expect(parseActivity(JSON.stringify(mockActivity.list))).toEqual(mockActivity.list);
  });

  it('taken up again after a restart: the name was kept with the signature', async () => {
    mockHistory.list = parseHistory(JSON.stringify([row({ sponsored: { seq: '0', deadline: '1600', name: NAME } })]));
    resumeSponsoredWatches();
    await paid();
    expect(mockActivity.list.map((x) => x.shop)).toEqual([{ to: SHOP, name: NAME }]);
  });

  it('a QR without a name: the row has the shop’s address only', async () => {
    watchSigned(watched());
    await paid();
    expect(mockActivity.list.map((x) => x.shop)).toEqual([{ to: SHOP }]);
  });

  it('an order signed twice makes one row; one that ran out or was used up makes none', async () => {
    const second = `0x${'d2'.repeat(32)}` as Hex;
    mockHistory.list = [row({ hash: second }), row()];
    watchSigned(watched());
    await run(1_000);
    watchSigned({ ...watched(), digest: second });
    await paid();
    await run(8_000);
    expect(watchState(second)).toEqual({ kind: 'done', hash: PAID });
    expect(mockActivity.list).toHaveLength(1);
    resetSponsoredWatches();
    mockActivity.list = [];
    chain.logs = [];
    mockHistory.list = [row()];
    watchSigned(watched());
    await run(30_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'gone' });
    expect(mockActivity.list).toEqual([]);
  });

  it('a name no QR may carry is left out when the lists are read', () => {
    const bad = `a${String.fromCodePoint(0x200b)}b`;
    expect(parseHistory(JSON.stringify([row({ sponsored: { seq: '0', deadline: '1600', name: bad } })]))[0].sponsored).toEqual({ seq: '0', deadline: '1600' });
    const r = { id: 'x', network: 'ethereum', from: ME, fn: 'お店への支払い', site: null, at: 5, state: 'done', hashes: [PAID], mined: PAID };
    expect(parseActivity(JSON.stringify([{ ...r, shop: { to: SHOP, name: bad } }, { ...r, shop: { to: 'x', name: NAME } }])).map((x) => x.shop)).toEqual([{ to: SHOP }, undefined]);
  });
});

describe('A4-L84: used while the app was closed, and the app opened hours or days later', () => {
  const HOUR = 60 * 60_000;
  const LATER = `0x${'9b'.repeat(32)}` as Hex;
  const paidByShop = () => {
    chain.seq = 1n;
    chain.time = 200_000n;
    chain.logs = [transfer(SHOP, 1000n)];
  };

  it.each([3, 20, 72])('%i hours later: found, and listed with the time of the signature, in its place; no 「進行中」', async (hours) => {
    const { result } = await renderHook(() => useWaitingPayments());
    const at = Date.now() - hours * HOUR;
    const newer = row({ hash: LATER, kind: undefined, sponsored: undefined, to: OTHER });
    mockHistory.list = [newer, row({ at, stamp: undefined, sponsored: { seq: '0', deadline: '1600', block: '20' } })];
    paidByShop();
    await act(async () => resumeSponsoredWatches());
    expect(result.current).toEqual([]);
    expect(watchState(DIGEST)).toEqual({ kind: 'checking' });
    await act(async () => run(4_000));
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
    expect(mockHistory.list.map((x) => [x.hash, x.at, x.status])).toEqual([
      [LATER, newer.at, 'confirmed'],
      [PAID, at, 'confirmed'],
      [DIGEST, at, 'replaced'],
    ]);
    expect(mockActivity.list).toMatchObject([{ hashes: [PAID], at }]);
  });

  it('never used: closed as run out after one look', async () => {
    mockHistory.list = [row({ at: Date.now() - 20 * HOUR })];
    chain.time = 200_000n;
    resumeSponsoredWatches();
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'expired' });
    expect(mockHistory.list[0].status).toBe('failed');
  });

  it.each(['noLogs', 'noTx'] as const)('the payment could not be read (%s): not 「none」; left as it was after a minute, and looked at again at the next unlock', async (what) => {
    mockHistory.list = [row({ at: Date.now() - 20 * HOUR })];
    paidByShop();
    chain[what] = true;
    resumeSponsoredWatches();
    await run(70_000);
    expect(mockHistory.list.map((x) => x.status)).toEqual(['confirmed']);
    const reads = chain.reads;
    await run(10 * 60_000);
    expect(chain.reads).toBe(reads);
    chain[what] = false;
    resumeSponsoredWatches();
    await run(4_000);
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
  });

  it('two payments of the same amount to the same shop: each has its own transaction', async () => {
    const second = `0x${'d2'.repeat(32)}` as Hex;
    const at = Date.now() - 20 * HOUR;
    mockHistory.list = [row({ hash: second, at: at + HOUR / 2, sponsored: { seq: '1', deadline: '1600' } }), row({ at })];
    chain.seq = 2n;
    chain.time = 200_000n;
    chain.logs = [transfer(SHOP, 1000n, PAID), transfer(SHOP, 1000n, LATER)];
    resumeSponsoredWatches();
    await run(30_000);
    expect(mockHistory.list.filter((x) => x.kind !== 'signed').map((x) => [x.hash, x.at])).toEqual([[LATER, at + HOUR / 2], [PAID, at]]);
    expect(mockHistory.list.filter((x) => x.kind === 'signed').map((x) => x.status)).toEqual(['replaced', 'replaced']);
  });

  it('its time over while the chain cannot be read: no QR and no 「進行中」 any more; what came of it is still found', async () => {
    const { result } = await renderHook(() => useWaitingPayments());
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    mockHistory.list = [row({ sponsored: { seq: '0', deadline: String(deadline) } })];
    await act(async () => watchSigned({ ...watched(), deadline }));
    await act(async () => rememberAnswer(DIGEST, 'ethpay:sponsored?x'));
    chain.offline = true;
    await act(async () => run(9 * 60_000));
    expect(result.current).toHaveLength(1);
    await act(async () => run(2 * 60_000));
    expect(result.current).toEqual([]);
    expect(watchState(DIGEST)).toEqual({ kind: 'checking' });
    expect(answerOf(DIGEST)).toBeNull();
    // The phone slept for hours, and the first read after it fails: the watch is not over.
    await act(async () => jest.setSystemTime(Date.now() + 3 * HOUR));
    await act(async () => run(4_000));
    chain.offline = false;
    paidByShop();
    await act(async () => run(4_000));
    expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
  });
});

it('J15: a payment found keeps every send of the last 24 hours, not 300; the 24 hours go by now, not by the old payment', async () => {
  const day = 24 * 60 * 60_000;
  const send = (n: number, ago: number) => row({ hash: `0x${n.toString(16).padStart(64, '0')}`, kind: undefined, sponsored: undefined, to: OTHER, at: Date.now() - ago });
  mockHistory.list = [...Array.from({ length: 500 }, (_, i) => send(i + 1, 60_000)), row({ at: Date.now() - 2 * day }), ...Array.from({ length: 5 }, (_, i) => send(i + 1000, 2 * day + 60_000))];
  chain.seq = 1n;
  chain.time = 200_000n;
  chain.logs = [transfer(SHOP, 1000n)];
  resumeSponsoredWatches();
  await run(4_000);
  expect(watchState(DIGEST)).toEqual({ kind: 'done', hash: PAID });
  expect(mockHistory.list.map((x) => x.to)).toEqual(Array.from({ length: 500 }, () => OTHER));
});
