import { act, renderHook } from '@testing-library/react-native';
import { encodeAbiParameters, encodeEventTopics, erc20Abi, type Address, type Hex } from 'viem';

import { getNetwork, type Network } from '@/core/chain/networks';
import { setClockSource } from '@/core/guard/clock';
import { executeData, MAY_ARRIVE_MS, paymentBatch, type Order } from '@/core/sponsored/payment';
import type { SponsoredAnswer } from '@/core/sponsored/qr';
import { AnswerBook, type prepareSponsored } from '@/core/sponsored/submit';

import { forgetActivityStore, getActivityStore } from '../activityStore';
import { setOutcomePause } from '../outcome';
import { comingBefore, registerOrder } from '../registerOrder';
import { forgetKeptTransactions } from '../shopTx';
import { useSponsoredSend } from '../sponsoredSend';
import { checkAll, replaceTx, resetTxActivity, setTxSigner } from '../txActivity';

/**
 * Audit A4-J74 and A4-J75, found while the fix of A4-L139 was checked: the usual RPC makes up a receipt of the
 * register's transaction (gone through, without the money) while the public ones say that no block has it. The register
 * waits; that wait has to end, the same answer read again has to ask again, and the next order has to know of the
 * payment that may still come. The real useSponsoredSend, useShopTx, registerOrder and list of transactions, with
 * stand-ins for the chain and the key.
 */
const SHOP = '0xddDD2228d250A8928Aa397339EC081f66cb79aC6' as Address;
const CUSTOMER = '0x5626fb8F40340dA3D1747752f6468a46bC475278' as Address;
const TOKEN = '0x7476134e296435782E095EAB8F1eC868c91Fb622' as Address;
const HASH = `0x${'cd'.repeat(32)}` as Hex;

type Said = 'through' | 'none' | 'down' | 'paid';
const mockPaid: { value: object } = { value: {} };
const mockAnswer = async (s: Said, hash: Hex) => {
  if (s === 'none') throw Object.assign(new Error('Transaction receipt could not be found'), { name: 'TransactionReceiptNotFoundError' });
  if (s === 'down') throw new Error('timeout');
  if (s === 'paid') return mockPaid.value;
  return { transactionHash: hash, status: 'success' as const, logs: [], blockNumber: 12n };
};
const mockLie = { transactionHash: HASH, status: 'success', logs: [], blockNumber: 12n, gasUsed: 100n, effectiveGasPrice: 3n };
const mockCount: { value: number; others?: (number | null)[] } = { value: 7 };
const mockClient = {
  getBlock: async () => ({ timestamp: 1_000n }),
  getTransactionCount: async () => mockCount.value,
  sendRawTransaction: jest.fn(async () => HASH),
  waitForTransactionReceipt: jest.fn(async () => mockLie),
  getTransactionReceipt: jest.fn(async () => mockLie),
};
jest.mock('../chainState', () => ({ getClient: () => mockClient, getHistoryStore: () => ({ get: () => [], update: () => {} }) }));
const mockSay: { value: Said[] } = { value: [] };
const mockAsked = { looks: 0 };
/** The public RPCs: what each says of a receipt, of the number used (as the usual one, unless set apart), and that it is not sent to. */
const mockPublic = () =>
  mockSay.value.map((_, i) => ({
    getTransactionReceipt: ({ hash }: { hash: Hex }) => ((mockAsked.looks += i ? 0 : 1), mockAnswer(mockSay.value[i], hash)),
    getTransactionCount: async () => {
      const n = mockCount.others ? mockCount.others[i] : mockCount.value;
      if (n === null || mockSay.value[i] === 'down') throw new Error('timeout');
      return n;
    },
    sendRawTransaction: () => mockClient.sendRawTransaction(),
  }));
/** Other public RPCs in their place, for what each is asked by the register. */
const mockOwn: { value: object[] | null } = { value: null };
jest.mock('../opinions', () => ({ opinions: () => [mockClient, ...(mockOwn.value ?? mockPublic())], publicOpinions: () => mockPublic() }));
jest.mock('../protectedStores', () => ({ macOf: () => 'm', macHolds: () => true, getShopsStore: jest.fn() }));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
jest.mock('../AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('../WalletProvider', () => ({ useWallet: () => ({ withSigningKey: jest.fn() }) }));
const mockSign = jest.fn(async () => ({ raw: '0x02abcdef' as Hex, hash: HASH }));
jest.mock('../requestFlow', () => ({ signForNonce: () => mockSign() }));
const mockQuote = { down: false };
jest.mock('../feeQuote', () => ({
  guardedQuote: async () => {
    if (mockQuote.down) throw new Error('timeout');
    return { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 1n, likelyFee: 1n };
  },
}));
jest.mock('../signedAs', () => ({ signedAs: async () => ({ nonce: 7, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }) }));
jest.mock('../prices', () => ({ pricesNow: async () => ({ ethUsd: 3000n * 10n ** 8n, eurUsd: 10n ** 8n, jpyUsd: 666_667n }) }));
jest.mock('../lostFees', () => ({ lostToday: async () => 0n, recordLost: async () => {} }));
const mockScanned: { take: ((r: { answer: SponsoredAnswer }) => void) | null } = { take: null };
jest.mock('../shopChain', () => ({
  useScanned: (_kind: string, take: (r: { answer: SponsoredAnswer }) => void) => {
    mockScanned.take = take;
  },
}));
const mockPrepared: { ok: true; prepared: object } = { ok: true, prepared: {} };
jest.mock('@/core/sponsored/submit', () => ({ ...jest.requireActual<{ AnswerBook: typeof AnswerBook }>('@/core/sponsored/submit'), prepareSponsored: async () => mockPrepared as Awaited<ReturnType<typeof prepareSponsored>> }));

const network = { id: 'local', name: 'ローカル', chain: { id: 31337 } } as unknown as Network;
const account = { id: 'a1', address: SHOP };
const order: Order = { chainId: 31337, token: TOKEN, amount: 615n, shop: SHOP };
const cap = { currency: 'jpy' as const, value: '1000000000' };
const KEY = `local:${SHOP}:${TOKEN}:615`.toLowerCase();
let n = 0;
const answer = (): SponsoredAnswer => ({ chainId: 31337, from: CUSTOMER, nonce: 0n, deadline: 2_000n + BigInt(++n), signature: `0x${'ab'.repeat(65)}`, cleanup: { keys: [], spenders: [], resetEntryPoint: false } });

let waits: (() => void)[] = [];
const settle = () => act(async () => new Promise<void>((ok) => setImmediate(() => ok())));
const look = async () => {
  waits.splice(0).forEach((go) => go());
  await settle();
};
const screen = async () => {
  const hook = await renderHook(() => useSponsoredSend(network, account, order, cap, true));
  await settle();
  return hook;
};
const read = async (a: SponsoredAnswer) => {
  await act(async () => mockScanned.take?.({ answer: a }));
  await settle();
};
const states = () => getActivityStore().get().map((r) => r.state);
/** The phone's clock and the monotonic one, moved together. */
let gone = 0;
const later = async (ms: number) => {
  gone += ms;
  const o = registerOrder.get();
  // The watch has read the chain just now.
  if (o) await act(async () => registerOrder.update(o.id, { watch: { state: null, misses: 0, noCoin: false, single: false, read: 1_000 + gone } }));
};

beforeEach(() => {
  jest.clearAllMocks();
  gone = 0;
  mockCount.value = 7;
  delete mockCount.others;
  mockOwn.value = null;
  mockClient.sendRawTransaction.mockReset().mockImplementation(async () => HASH);
  setClockSource({ wall: () => Date.now(), mono: () => ({ boot: 'b', ms: 1_000 + gone }) });
  const data = executeData(paymentBatch({ account: CUSTOMER, order: { ...order, chainId: 11155111 }, seq: 0n, deadline: 2_000n }), `0x${'ab'.repeat(65)}`);
  mockPrepared.prepared = { tx: { from: SHOP, to: CUSTOMER, value: 0n, data }, batch: {}, digest: '0x', sendBy: { boot: 'another', ms: 0 } };
  registerOrder.forget();
  forgetKeptTransactions();
  resetTxActivity();
  getActivityStore().update(() => []);
  mockAsked.looks = 0;
  waits = [];
  setOutcomePause(() => new Promise<void>((ok) => waits.push(ok)));
});
afterAll(() => {
  setOutcomePause(null);
  setClockSource(null);
});

/** Sent, and the public RPCs have no receipt of it for half a minute. */
const waiting = async () => {
  mockSay.value = ['none', 'none'];
  const hook = await screen();
  const a = answer();
  await read(a);
  for (let i = 0; i < 8; i++) await look();
  expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
  return { hook, a };
};

it('J75: the list does not take one RPC’s word that it is done, and the next order knows of it', async () => {
  await waiting();
  await act(async () => checkAll());
  expect(states()).toEqual(['sent']);
  registerOrder.forget();
  registerOrder.begin(KEY);
  expect(comingBefore(registerOrder.get()!)).toEqual([{ payer: CUSTOMER, token: TOKEN, amount: 615n }]);
});

describe('a customer’s first payment, which carries their authorization (audit A4-J185)', () => {
  beforeEach(() => {
    const { tx } = mockPrepared.prepared as { tx: object };
    const authorization = { address: TOKEN, chainId: 31337, nonce: 0, r: `0x${'1'.repeat(64)}`, s: `0x${'2'.repeat(64)}`, yParity: 0 };
    mockPrepared.prepared = { ...mockPrepared.prepared, tx: { ...tx, authorizationList: [authorization] } };
  });
  /** The next order, which has nothing in memory of the one before: the app was closed. */
  const reopened = () => {
    forgetActivityStore();
    let coming: unknown;
    jest.isolateModules(() => {
      jest.doMock('../activityStore', () => ({ getActivityStore }));
      const fresh = jest.requireActual<typeof import('../registerOrder')>('../registerOrder');
      fresh.registerOrder.begin(KEY);
      coming = fresh.comingBefore(fresh.registerOrder.get()!);
      jest.dontMock('../activityStore');
    });
    return coming;
  };
  const COMING = [{ payer: CUSTOMER, token: TOKEN, amount: 615n }];

  it('the next order knows of it, also after the app was closed; it is still not kept as a call to sign again', async () => {
    await waiting();
    expect(getActivityStore().get()[0]).not.toHaveProperty('call');
    expect(getActivityStore().get()[0]).toMatchObject({ pays: { payer: CUSTOMER, token: TOKEN, amount: '615' } });
    expect(reopened()).toEqual(COMING);
  });

  it('nor does the list take one RPC’s word that it is done', async () => {
    await waiting();
    await act(async () => checkAll());
    expect(states()).toEqual(['sent']);
    mockSay.value = ['none', 'through'];
    await act(async () => checkAll());
    expect(states()).toEqual(['done']);
    // Done by two: still known to the next order, until its own watch has it (audit A4-J218).
    expect(getActivityStore().get()[0]).toMatchObject({ pays: { payer: CUSTOMER } });
    expect(reopened()).toEqual(COMING);
  });

  it('given up by the list, it is still known after the app was closed', async () => {
    await waiting();
    mockSay.value = ['down', 'down'];
    mockCount.value = 8;
    mockClient.getTransactionReceipt.mockRejectedValue(Object.assign(new Error('Transaction receipt could not be found'), { name: 'TransactionReceiptNotFoundError' }));
    for (let i = 0; i < 3; i++) await act(async () => checkAll());
    mockClient.getTransactionReceipt.mockResolvedValue(mockLie);
    expect(states()).toEqual(['lost']);
    expect(reopened()).toEqual(COMING);
  });
});

it.each([20, -20])('J188: the phone’s clock is set %i minutes on: what was sent just now may still come, and one RPC’s word does not end it', async (minutes) => {
  await waiting();
  registerOrder.forget();
  registerOrder.begin(KEY);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + minutes * 60_000);
  try {
    expect(comingBefore(registerOrder.get()!)).toHaveLength(1);
    await act(async () => checkAll());
    expect(states()).toEqual(['sent']);
    // And its time is over when it is, whatever that clock says.
    await later(MAY_ARRIVE_MS + 5_000);
    expect(comingBefore(registerOrder.get()!)).toEqual([]);
    await act(async () => checkAll());
    expect(states()).toEqual(['done']);
  } finally {
    clock.mockRestore();
  }
});

it.each<[string, Said[]]>([
  ['one of them shows it', ['none', 'through']],
  ['none of them answers', ['down', 'down']],
  ['there is nobody else to ask', []],
])('and it is done when %s, as before', async (_, say) => {
  await waiting();
  mockSay.value = say;
  await act(async () => checkAll());
  expect(states()).toEqual(['done']);
});

it('or once the customer’s signature has run out: a public RPC that goes on saying so does not hold up the account', async () => {
  await waiting();
  const at = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(at + MAY_ARRIVE_MS + 5_000);
  await later(MAY_ARRIVE_MS + 5_000);
  await act(async () => checkAll());
  clock.mockRestore();
  expect(states()).toEqual(['done']);
});

it('J166: of one the list still has as sent, what it brought is known: it is coming no more', async () => {
  await waiting();
  const [r] = getActivityStore().get();
  registerOrder.forget();
  registerOrder.begin(KEY);
  const o = registerOrder.get()!;
  expect(comingBefore(o)).toHaveLength(1);
  const watch = { state: null, misses: 0, noCoin: false, single: false };
  expect(comingBefore({ ...o, watch: { ...watch, before: { [r.id]: [{ token: TOKEN, amount: 615n, hash: HASH }] } } })).toEqual([]);
  expect(comingBefore({ ...o, watch: { ...watch, before: {} } })).toHaveLength(1);
});

it('J74: the same answer read again asks again, and says what is known by now; nothing is signed anew', async () => {
  const { hook, a } = await waiting();
  mockSay.value = ['none', 'through'];
  await act(async () => checkAll());
  expect(states()).toEqual(['done']);
  expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
  mockSay.value = ['through', 'through'];
  await read(a);
  expect(hook.result.current).toMatchObject({ phase: { kind: 'no-money', hash: HASH }, arriving: false });
  expect(mockSign).toHaveBeenCalledTimes(1);
  // Once, to each of the three.
  expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(3);
});

it('J74: and the wait ends by itself once nothing can come any more', async () => {
  const { hook, a } = await waiting();
  mockSay.value = ['none', 'through'];
  await act(async () => checkAll());
  // Another customer’s answer is not taken meanwhile.
  await read(answer());
  expect(hook.result.current).toMatchObject({ phase: { kind: 'earlier' }, arriving: true });
  await later(MAY_ARRIVE_MS + 5_000);
  await settle();
  expect(hook.result.current).toMatchObject({ phase: { kind: 'no-money', hash: HASH }, arriving: false });
  expect(a.from).toBe(CUSTOMER);
});

describe('in its block only after the two minutes it is waited for (audit A4-J91, J94 to J98)', () => {
  const PAID = { ...mockLie, logs: [{ address: TOKEN, topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: CUSTOMER, to: SHOP } }), data: encodeAbiParameters([{ type: 'uint256' }], [615n]) }] };
  const NONE = Object.assign(new Error('Transaction receipt could not be found'), { name: 'TransactionReceiptNotFoundError' });
  type Usual = 'paid' | 'through' | 'none' | 'down';
  /** What the usual RPC and the public ones say of the transaction from now on. */
  const say = (usual: Usual, ...others: Said[]) => {
    mockSay.value = others;
    if (usual === 'none' || usual === 'down') mockClient.getTransactionReceipt.mockRejectedValue(usual === 'none' ? NONE : new Error('timeout'));
    else mockClient.getTransactionReceipt.mockResolvedValue((usual === 'paid' ? PAID : mockLie) as typeof mockLie);
  };
  /** Sent, and given up on after the two minutes: no RPC has it in a block. */
  const slow = async () => {
    mockPaid.value = PAID;
    say('none', 'none', 'none');
    mockClient.waitForTransactionReceipt.mockRejectedValueOnce(Object.assign(new Error('Timed out'), { name: 'WaitForTransactionReceiptTimeoutError' }));
    const hook = await screen();
    const a = answer();
    await read(a);
    for (let i = 0; i < 8; i++) await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
    return { hook, a };
  };
  /** The twelve minutes are over, and the chain was read since. */
  const over = async () => {
    await later(MAY_ARRIVE_MS + 5_000);
    await settle();
  };
  /** Then in a block, as the list of transactions has it; the watch goes by an RPC that is behind, and sees no money. */
  const late = async (usual: Usual, ...others: Said[]) => {
    const { hook, a } = await slow();
    say(usual, ...others);
    await act(async () => checkAll());
    return { hook, a };
  };
  beforeEach(() => (mockQuote.down = false));
  afterEach(() => mockClient.getTransactionReceipt.mockResolvedValue(mockLie));

  it('J91: the money that came with it is never said not to have come', async () => {
    const { hook } = await late('paid', 'through', 'through');
    expect(states()).toEqual(['done']);
    await over();
    // J94: said with the ordinary QR up too, which 「お客さま負担に切り替える」 puts there.
    expect(hook.result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
    await act(async () => hook.result.current.reset());
    expect(hook.result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
  });
  it('J91: while an RPC does not answer it is still waited for, for half a minute; none came: said then', async () => {
    const { hook } = await late('through', 'through', 'through');
    say('down', 'through', 'through');
    await over();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
    for (let i = 0; i < 4; i++) await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
    await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'no-money', hash: HASH }, arriving: false });
  });
  it('J91: nobody answers: waited for until somebody does', async () => {
    const { hook } = await late('through', 'through', 'through');
    say('down', 'down', 'down');
    await over();
    for (let i = 0; i < 8; i++) await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
    say('through', 'through', 'through');
    await hook.unmount();
    const again = await screen();
    await settle();
    expect(again.result.current).toMatchObject({ phase: { kind: 'no-money', hash: HASH }, arriving: false });
  });
  it('J95: the same answer read again meanwhile, without a fee to be had: neither the wait nor what came of it is lost', async () => {
    const { hook, a } = await slow();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
    mockQuote.down = true;
    await read(a);
    expect(hook.result.current).toMatchObject({ phase: { kind: 'earlier' }, arriving: true });
    say('down', 'down', 'down');
    clock.mockRestore();
    await over();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'earlier' }, arriving: true });
    say('paid', 'paid', 'paid');
    for (let i = 0; i < 2; i++) await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
  });
  it('J95: and when nothing came of it, the last answer’s own failure is said', async () => {
    const { hook, a } = await slow();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
    mockQuote.down = true;
    await read(a);
    clock.mockRestore();
    await over();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'failed', reason: 'send' }, arriving: false });
  });
  it.each<[string, Usual, Said[]]>([
    ['the usual RPC hides the receipt', 'none', ['paid', 'paid']],
    ['a public one is behind and the other down', 'paid', ['none', 'down']],
  ])('J96, J97: still 「送った」 in the list, as %s: the customer is not asked to sign again', async (_name, usual, others) => {
    const { hook } = await late(usual, ...others);
    await over();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
  });
  it('in no block by the end, as everyone says: the customer signs again', async () => {
    const { hook } = await slow();
    await over();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'refused', reason: 'expired' }, arriving: false });
    mockPrepared.prepared = { ...mockPrepared.prepared, tx: { ...(mockPrepared.prepared as { tx: object }).tx, data: '0x1234' } };
    await read(answer());
    expect(mockSign).toHaveBeenCalledTimes(2);
  });
  it('J98: once the money is known to have come, no other answer is sent', async () => {
    const { hook } = await late('paid', 'paid', 'paid');
    // Nor while everyone is still asked.
    say('down', 'down', 'down');
    await over();
    mockPrepared.prepared = { ...mockPrepared.prepared, tx: { ...(mockPrepared.prepared as { tx: object }).tx, data: '0x1234' } };
    await read(answer());
    expect(hook.result.current).toMatchObject({ phase: { kind: 'earlier' }, arriving: true });
    say('paid', 'paid', 'paid');
    for (let i = 0; i < 2; i++) await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
    await read(answer());
    expect(hook.result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
    expect(mockSign).toHaveBeenCalledTimes(1);
  });

  /** Another answer of the customer's, made into another transaction (its own in each test: one may still be waited for). */
  const readAnother = async () => {
    const a = answer();
    mockPrepared.prepared = { ...mockPrepared.prepared, tx: { ...(mockPrepared.prepared as { tx: object }).tx, data: `0x${a.deadline.toString(16).padStart(8, '0')}` } };
    await read(a);
  };
  /** Everyone is asked again, as after some seconds. */
  const again = async (hook: { unmount: () => Promise<void> | void }) => {
    await hook.unmount();
    const next = await screen();
    for (let i = 0; i < 8; i++) await look();
    return next;
  };
  it('J126: one RPC alone that has no receipt of it is not believed, while the others are silent', async () => {
    const { hook } = await late('paid', 'down', 'down');
    expect(states()).toEqual(['done']);
    say('down', 'none', 'down');
    await over();
    for (let i = 0; i < 20; i++) await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
    say('paid', 'none', 'down');
    expect((await again(hook)).result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
  });
  it('J126: two that say so are', async () => {
    const { hook } = await late('paid', 'down', 'down');
    say('down', 'none', 'none');
    await over();
    for (let i = 0; i < 8; i++) await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'no-money', hash: HASH }, arriving: false });
  });
  /** The usual RPC says that the number was used, by a transaction it does not know: the list gives it up after three looks. */
  const givenUp = async (...others: Said[]) => {
    const { hook } = await slow();
    mockCount.value = 8;
    say('none', ...others);
    for (let i = 0; i < 3; i++) await act(async () => checkAll());
    expect(states()).toEqual(['lost']);
    await later(4_000);
    return hook;
  };
  it('J127: given up by the list on one RPC’s word: everyone is asked at once, and nothing else is sent meanwhile', async () => {
    const hook = await givenUp('down', 'down');
    for (let i = 0; i < 8; i++) await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
    await readAnother();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'earlier' }, arriving: true });
    expect(mockSign).toHaveBeenCalledTimes(1);
    say('none', 'paid', 'paid');
    expect((await again(hook)).result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
  });
  it('J127: and given up rightly: said at once, and the customer may sign again', async () => {
    const hook = await givenUp('none', 'none');
    await settle();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'failed', reason: 'send' }, arriving: false });
    await readAnother();
    expect(mockSign).toHaveBeenCalledTimes(2);
  });
  it('J165: given up on one RPC’s word while it still waits in a pool: not over, until two count its number as used or its time is over', async () => {
    const { hook } = await slow();
    // The usual RPC says that the number was used; the public ones have no receipt, and do not answer that question.
    mockCount.value = 8;
    mockCount.others = [null, null];
    for (let i = 0; i < 3; i++) await act(async () => checkAll());
    expect(states()).toEqual(['lost']);
    await later(4_000);
    for (const others of [[null, null], [7, 7], [7, null]]) {
      mockCount.others = others;
      for (let i = 0; i < 4; i++) await look();
      expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
    }
    await readAnother();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'earlier' }, arriving: true });
    expect(mockSign).toHaveBeenCalledTimes(1);
    mockCount.others = [8, 7];
    expect((await again(hook)).result.current).toMatchObject({ phase: { kind: 'failed', reason: 'send' }, arriving: false });
  });
  it('J187: it gets in while everyone is being asked: never said not to have come', async () => {
    const { hook } = await slow();
    mockCount.value = 8;
    mockCount.others = [null, null];
    for (let i = 0; i < 3; i++) await act(async () => checkAll());
    expect(states()).toEqual(['lost']);
    // The usual RPC goes on saying that the number was used; the block comes as soon as one of the others was asked anything.
    let block = 0;
    const one = { getTransactionCount: async () => (block++ ? 8 : 7), getTransactionReceipt: async ({ hash }: { hash: Hex }) => mockAnswer(block++ ? 'paid' : 'none', hash), sendRawTransaction: jest.fn() };
    const behind = { getTransactionCount: async () => 7, getTransactionReceipt: async ({ hash }: { hash: Hex }) => mockAnswer('none', hash), sendRawTransaction: jest.fn() };
    mockOwn.value = [one, behind];
    await later(4_000);
    for (let i = 0; i < 4; i++) {
      expect(registerOrder.get()!.sent[0]).not.toHaveProperty('over', true);
      await look();
    }
    expect((await again(hook)).result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
  });
  it('J186: cancelled by one RPC’s word alone: waited for, and nothing else is sent, until two count its number as used', async () => {
    const { hook } = await slow();
    const CANCEL = `0x${'ce'.repeat(32)}` as Hex;
    // A network with other RPCs to ask.
    const rpcs = jest.replaceProperty(getNetwork('local'), 'rpcs', ['http://one', 'http://two', 'http://three']);
    const [r] = getActivityStore().get();
    setTxSigner({ accountIdOf: () => 'a1', withSigningKey: jest.fn() } as never);
    mockSign.mockResolvedValueOnce({ raw: '0x02ce', hash: CANCEL });
    await act(async () => void (await replaceTx(r.id, 'cancel', { gas: 21_000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 2n, maxFee: 42_000n })));
    setTxSigner(null);
    // Only the usual RPC has it in a block.
    mockClient.getTransactionReceipt.mockImplementation((async ({ hash }: { hash: Hex }) => mockAnswer(hash === CANCEL ? 'through' : 'none', hash)) as never);
    for (let i = 0; i < 4; i++) await act(async () => checkAll());
    expect(getActivityStore().get()[0]).toMatchObject({ state: 'cancelled', oneSaid: true });
    await later(4_000);
    expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
    await readAnother();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'earlier' }, arriving: true });
    // Its first signing, and the cancel's.
    expect(mockSign).toHaveBeenCalledTimes(2);
    // For the next order too.
    const order = registerOrder.get()!;
    expect(comingBefore({ ...order, id: 'next', sent: [] })).toHaveLength(1);
    mockCount.value = 8;
    expect((await again(hook)).result.current).toMatchObject({ phase: { kind: 'failed', reason: 'send' }, arriving: false });
    rpcs.restore();
  });
  it('J165: nor by its time alone is it held any longer', async () => {
    const { hook } = await slow();
    mockCount.value = 8;
    mockCount.others = [null, null];
    for (let i = 0; i < 3; i++) await act(async () => checkAll());
    expect(states()).toEqual(['lost']);
    await over();
    expect(hook.result.current).toMatchObject({ arriving: false });
  });
  it('J164: refused by every RPC, it is out nowhere: said at once, and the same customer may sign again, for this order and the next', async () => {
    say('none', 'none', 'none');
    mockClient.sendRawTransaction.mockRejectedValue(Object.assign(new Error('insufficient funds for gas * price + value: balance 1, tx cost 2'), { name: 'InsufficientFundsError' }) as never);
    const hook = await screen();
    await read(answer());
    expect(getActivityStore().get()).toMatchObject([{ state: 'lost', hashes: [] }]);
    // Nobody can be asked about it: not even when an RPC does not answer.
    say('none', 'down', 'down');
    await later(4_000);
    for (let i = 0; i < 4; i++) await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'failed', reason: 'fee' }, arriving: false });
    registerOrder.forget();
    registerOrder.begin(KEY);
    expect(comingBefore(registerOrder.get()!)).toEqual([]);
    mockClient.sendRawTransaction.mockResolvedValue(HASH as never);
    say('none', 'none', 'none');
    mockClient.waitForTransactionReceipt.mockRejectedValueOnce(Object.assign(new Error('Timed out'), { name: 'WaitForTransactionReceiptTimeoutError' }));
    const next = await screen();
    await readAnother();
    expect(mockSign).toHaveBeenCalledTimes(2);
    expect(next.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
  });
  /** Gone through with the money, by the usual RPC's receipt only. */
  const madeUp = async () => {
    mockPaid.value = PAID;
    mockClient.waitForTransactionReceipt.mockResolvedValueOnce(PAID as typeof mockLie);
    say('paid', 'none', 'none');
    const hook = await screen();
    await read(answer());
    expect(hook.result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
    return hook;
  };
  it('J128: money that one RPC made up, and nobody has once it can come no more: said, and the customer may pay', async () => {
    const hook = await madeUp();
    say('none', 'none', 'none');
    await later(60_000);
    await settle();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
    await over();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'refused', reason: 'expired' }, arriving: false });
    await readAnother();
    expect(mockSign).toHaveBeenCalledTimes(2);
  });
  it('J128: while one still shows it, it is waited for', async () => {
    const hook = await madeUp();
    await over();
    for (let i = 0; i < 8; i++) await look();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
    await readAnother();
    expect(mockSign).toHaveBeenCalledTimes(1);
  });
  it('J128: nor is anybody asked once the watch has it in a block', async () => {
    const hook = await madeUp();
    say('none', 'none', 'none');
    gone += MAY_ARRIVE_MS + 5_000;
    const watch = { state: { start: 1n, scanned: 2n, candidates: [], refused: [], found: null, confirmations: { have: 1, need: 2 }, gone: false, others: [] }, misses: 0, noCoin: false, single: false, read: 1_000 + gone };
    await act(async () => registerOrder.update(registerOrder.get()!.id, { watch }));
    await settle();
    expect(hook.result.current).toMatchObject({ phase: { kind: 'sent', hash: HASH }, arriving: true });
  });
});
