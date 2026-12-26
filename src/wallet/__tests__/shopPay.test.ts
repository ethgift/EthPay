import { act, renderHook } from '@testing-library/react-native';
import { maxUint256, type Address } from 'viem';

import type { Kind, PaymentView, Rule } from '@/core/shop/contract/chain';
import type { KnownShop } from '@/core/shop/contract/known';
import type { PayPayload } from '@/core/shop/contract/payload';
import { NATIVE, signTicket, tillAddress, type Ticket } from '@/core/shop/contract/ticket';

import { checkOrder, useShopPay } from '../shopPay';

/**
 * What the customer's wallet makes sure of before it offers the swipe
 * (docs/SHOP_CONTRACT.md 危ない所): each test changes one thing about an
 * order that is otherwise good, and looks at whether it is still offered.
 * The chain is a stand-in; the ticket and its signature are real.
 */
const SHOP = '0x1111111111111111111111111111111111111111' as Address;
const OTHER_SHOP = '0x3333333333333333333333333333333333333333' as Address;
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
// anvil's public test keys: they hold nothing.
const TILL_KEY = '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a';
const OTHER_KEY = '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba';
const NOW = 1_800_000_000;

const mockNetwork = { id: 'local', name: 'ローカル', chain: { id: 31337 } };
const mockTokens = [
  { id: 'local:ETH', network: 'local', symbol: 'ETH', note: '', decimals: 18, address: null, mark: 'Ξ' },
  { id: 'local:JPYC', network: 'local', symbol: 'JPYC', note: '', decimals: 18, address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', mark: '¥' },
];
const HASH = `0x${'cd'.repeat(32)}` as const;
const mockChain = {
  /** Who the chain's record says paid the order, when it is paid. */
  paidBy: null as Address | null,
  /** What the record says was paid. */
  paidAmount: 500n * 10n ** 18n,
  factoryMade: true,
  view: null as PaymentView | null,
  allowance: 0n,
  balance: 10n ** 30n,
  permit: null as { name: string; version: string; chainId: number; verifyingContract: Address } | null,
  fails: false,
  /** The coin's balance cannot be read (no answer). */
  coinFails: false,
};
const mockKnown: { list: KnownShop[]; saved: KnownShop[] | null } = { list: [], saved: null };
const mockLimits: { value: Record<string, string> } = { value: {} };
const mockSpend = { ask: true };
const mockAuth = { calls: [] as unknown[][] };

jest.mock('../chainState', () => ({
  getClient: () => ({
    readContract: async () => mockChain.balance,
    getBalance: async () => {
      if (mockChain.coinFails) throw new Error('timeout');
      return mockChain.balance;
    },
    getTransactionReceipt: async () => ({ logs: [] }),
  }),
  getHistoryStore: () => ({ get: () => [], update: jest.fn() }),
}));
jest.mock('../extensionState', () => ({ networkOfChain: (id: number) => (id === 31337 ? mockNetwork : null) }));
/** The network's RPCs, each an opinion of its own (audit L22). `lies`: says the opposite about the factory. */
const mockOpinions: { list: { lies?: boolean; silent?: boolean }[] } = { list: [{}] };
jest.mock('../opinions', () => ({ opinions: () => mockOpinions.list }));
jest.mock('../tokenState', () => ({ allTokens: () => mockTokens }));
jest.mock('@/core/tokens/registry', () => ({ ...jest.requireActual('@/core/tokens/registry'), nativeToken: () => mockTokens[0] }));
jest.mock('../protectedStores', () => ({
  getKnownShopsStore: () => ({
    get: () => mockKnown.list,
    update: (f: (l: KnownShop[]) => KnownShop[]) => {
      mockKnown.saved = f(mockKnown.list);
    },
  }),
  getLimitsStore: () => ({ get: () => mockLimits.value }),
  getContactsStore: () => ({ get: () => [] }),
}));
jest.mock('../AuthProvider', () => ({
  useAuthorize:
    () =>
    async (...a: unknown[]) => {
      mockAuth.calls.push(a);
      return true;
    },
}));
jest.mock('../spending', () => ({ ...jest.requireActual('../spending'), needsAuthNow: () => mockSpend.ask }));
jest.mock('../WalletProvider', () => ({ useWallet: () => ({}) }));
/** How each transaction the payment asks for goes, in order; the default is that it goes through. */
type Sent = { to: Address; data?: `0x${string}`; value: bigint };
const mockRuns: { asked: Sent[]; results: unknown[]; staleAllowance: boolean } = { asked: [], results: [], staleAllowance: false };
jest.mock('../shopTx', () => ({
  useShopTx: () => ({
    phase: { kind: 'idle' },
    reset: jest.fn(),
    run: async (tx: Sent) => {
      mockRuns.asked.push(tx);
      const result = (mockRuns.results.shift() ?? { ok: true, hash: `0x${'cd'.repeat(32)}`, logs: [], blockNumber: 9n }) as { ok: boolean };
      // An allowance that went through is what the chain then shows.
      if (result.ok && tx.data?.startsWith('0x095ea7b3') && !mockRuns.staleAllowance) mockChain.allowance = BigInt(`0x${tx.data.slice(-64)}`);
      return result;
    },
  }),
  txBusy: () => false,
}));
jest.mock('@/core/shop/contract/chain', () => ({
  ...jest.requireActual('@/core/shop/contract/chain'),
  isFactoryShop: async (c?: { lies?: boolean; silent?: boolean }) => {
    if (mockChain.fails || c?.silent) throw new Error('offline');
    return c?.lies ? !mockChain.factoryMade : mockChain.factoryMade;
  },
  readPayment: async () => mockChain.view,
  readAllowance: async () => mockChain.allowance,
  readOrder: async () => (mockChain.paidBy ? { amount: 1n, blockNumber: 5n, till: 1, seq: 1 } : null),
  readPaid: async () => (mockChain.paidBy ? [{ id: 77n, payer: mockChain.paidBy, till: 1, token: '0x5FbDB2315678afecb367f032d93F642f64180aa3', amount: mockChain.paidAmount, seq: 1, blockNumber: 5n, hash: `0x${'cd'.repeat(32)}` }] : []),
}));
jest.mock('@/core/shop/contract/permit', () => ({ ...jest.requireActual('@/core/shop/contract/permit'), permitDomain: async () => mockChain.permit }));

const kind = (id: number, over: Partial<Kind> = {}): Kind => ({ id, name: `券${id}`, transferable: false, stopped: false, expiresAt: 0, ...over });
const rule: Rule = { kind: 1, min: 1n, per: 0n, fixedAmount: 1n, each: 0n, cap: 0n };
const view = (over: Partial<PaymentView> = {}): PaymentView => ({
  name: 'ことり珈琲',
  payout: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  closed: false,
  accepted: true,
  tillSigner: tillAddress(TILL_KEY),
  paid: false,
  rules: [rule],
  kinds: [kind(1), kind(2)],
  held: new Map(),
  payerHasCode: false,
  now: NOW,
  ...over,
});

async function order(over: Partial<Ticket> = {}, p: { key?: `0x${string}`; shop?: Address; chainId?: number } = {}): Promise<PayPayload> {
  const ticket: Ticket = { id: 77n, till: 1, token: JPYC, amount: 500n * 10n ** 18n, uses: [], deadline: NOW + 600, ...over };
  const chainId = p.chainId ?? 31337;
  const shop = p.shop ?? SHOP;
  return { kind: 'pay', chainId, shop, ticket, signature: await signTicket(p.key ?? TILL_KEY, chainId, shop, ticket) };
}

const reason = async (p: PayPayload) => {
  const c = await checkOrder(p, ME);
  return c.kind === 'refused' ? c.reason : c.kind;
};

beforeEach(() => {
  mockRuns.asked = [];
  mockRuns.results = [];
  mockRuns.staleAllowance = false;
  Object.assign(mockChain, { paidBy: null, paidAmount: 500n * 10n ** 18n, factoryMade: true, view: view(), allowance: 0n, balance: 10n ** 30n, permit: null, fails: false, coinFails: false });
  mockKnown.list = [];
  mockKnown.saved = null;
  mockLimits.value = {};
  mockSpend.ask = true;
  mockAuth.calls = [];
  mockOpinions.list = [{}];
});

describe('an order that is good', () => {
  it('is offered, with what the rules are expected to give and how it will be paid', async () => {
    const c = await checkOrder(await order(), ME);
    if (c.kind !== 'ready') throw new Error(c.kind === 'refused' ? c.reason : c.kind);
    expect(c.ready.token.symbol).toBe('JPYC');
    expect(c.ready.reward).toEqual([{ kind: 1, amount: 1n }]);
    expect(c.ready.route).toBe('approve');
    expect(c.ready.known).toBeUndefined();
    expect(c.ready.lookalike).toBeUndefined();
  });

  it('goes by a signed allowance when the token confirms how, and by nothing extra when the shop may already move the amount', async () => {
    mockChain.permit = { name: 'JPY Coin', version: '1', chainId: 31337, verifyingContract: JPYC };
    const a = await checkOrder(await order(), ME);
    expect(a.kind === 'ready' && a.ready.route).toBe('permit');
    mockChain.allowance = 500n * 10n ** 18n;
    const b = await checkOrder(await order(), ME);
    expect(b.kind === 'ready' && b.ready.route).toBe('allowed');
  });

  it('in the chain coin needs no allowance', async () => {
    const c = await checkOrder(await order({ token: NATIVE, amount: 10n ** 16n }), ME);
    expect(c.kind === 'ready' && [c.ready.route, c.ready.token.symbol]).toEqual(['coin', 'ETH']);
  });

  it('says whether this wallet has paid the shop before, and warns about a known name at another address', async () => {
    mockKnown.list = [{ chainId: 31337, address: SHOP, name: 'ことり珈琲', firstAt: 1, lastAt: 2, count: 3 }];
    const a = await checkOrder(await order(), ME);
    expect(a.kind === 'ready' && [a.ready.known?.count, a.ready.lookalike]).toEqual([3, undefined]);

    mockKnown.list = [{ chainId: 31337, address: OTHER_SHOP, name: 'ことり 珈琲', firstAt: 1, lastAt: 2, count: 1 }];
    const b = await checkOrder(await order(), ME);
    expect(b.kind === 'ready' && [b.ready.known, b.ready.lookalike?.address]).toEqual([undefined, OTHER_SHOP]);
  });

  it('does not show the mark for a shop paid before under another name, and says the name it had (audit L18)', async () => {
    mockKnown.list = [{ chainId: 31337, address: SHOP, name: 'やさしい店', firstAt: 1, lastAt: 2, count: 2 }];
    const c = await checkOrder(await order(), ME);
    expect(c.kind === 'ready' && [c.ready.known, c.ready.formerName]).toEqual([undefined, 'やさしい店']);
  });

  it('hands in coupons the payer holds', async () => {
    mockChain.view = view({ held: new Map([[2, 3n]]) });
    expect(await reason(await order({ uses: [{ kind: 2, amount: 3n }] }))).toBe('ready');
  });
});

describe('an order this account has already paid', () => {
  it('is shown as its payment (the answer to an earlier try was lost, or came late), not as one to pay', async () => {
    mockChain.view = view({ paid: true });
    mockChain.paidBy = ME;
    const c = await checkOrder(await order(), ME);
    expect(c.kind === 'ready' && c.ready.settled).toEqual({ hash: HASH, outcome: { payer: null, coupons: [], couponsSkipped: false } });
  });

  it('a record under the same number for another amount is not this payment', async () => {
    mockChain.view = view({ paid: true });
    mockChain.paidBy = ME;
    mockChain.paidAmount = 1n;
    expect(await reason(await order())).toBe('paid');
  });

  it('paid by someone else, it is refused', async () => {
    mockChain.view = view({ paid: true });
    mockChain.paidBy = OTHER_SHOP;
    expect(await reason(await order())).toBe('paid');
  });
});

describe('an order is not offered', () => {
  it('when its time is nearly up: a payment can take two transactions', async () => {
    mockChain.view = view({ now: NOW + 600 - 30 });
    expect(await reason(await order())).toBe('expired');
    mockChain.view = view({ now: NOW + 600 - 60 });
    expect(await reason(await order())).toBe('ready');
  });

  it('on a chain the wallet does not have', async () => {
    expect(await reason(await order({}, { chainId: 999 }))).toBe('network');
  });

  it('when the factory did not make the contract (nothing more is read from it)', async () => {
    mockChain.factoryMade = false;
    mockChain.view = null;
    expect(await reason(await order())).toBe('unverified');
  });

  it('when two RPCs do not both say the factory made it, where the network has two (audit L22)', async () => {
    mockOpinions.list = [{}, { lies: true }];
    expect(await reason(await order())).toBe('unverified');
    // One that lies about a contract the factory did not make is outvoted only by two that agree.
    mockOpinions.list = [{}, { lies: true }, {}];
    expect(await reason(await order())).toBe('ready');
    // One answer of two is not enough to go on.
    mockOpinions.list = [{}, { silent: true }];
    expect(await reason(await order())).toBe('offline');
  });

  it('in a token the wallet does not list', async () => {
    expect(await reason(await order({ token: OTHER_SHOP }))).toBe('token');
  });

  it('when another key signed it, when it was signed for another shop or chain, or when the till is not registered', async () => {
    expect(await reason(await order({}, { key: OTHER_KEY }))).toBe('signature');
    const elsewhere = await order({}, { shop: OTHER_SHOP });
    expect(await reason({ ...elsewhere, shop: SHOP })).toBe('signature');
    mockChain.view = view({ tillSigner: NATIVE });
    expect(await reason(await order())).toBe('signature');
  });

  it('when anything in it was changed after it was signed', async () => {
    const p = await order();
    expect(await reason({ ...p, ticket: { ...p.ticket, amount: 1n } })).toBe('signature');
    expect(await reason({ ...p, ticket: { ...p.ticket, token: NATIVE } })).toBe('signature');
    expect(await reason({ ...p, ticket: { ...p.ticket, deadline: p.ticket.deadline + 60 } })).toBe('signature');
  });

  it.each([
    ['it is paid already', { paid: true }, 'paid'],
    ['the shop is closed', { closed: true }, 'closed'],
    ['the shop does not take the token', { accepted: false }, 'not-accepted'],
    ['its time is up by the chain clock', { now: NOW + 601 }, 'expired'],
  ] as const)('when %s', async (_name, over, expected) => {
    mockChain.view = view(over);
    expect(await reason(await order())).toBe(expected);
  });

  it('when it claims to last for hours', async () => {
    expect(await reason(await order({ deadline: NOW + 3601 }))).toBe('expired');
  });

  it('when it hands in coupons the payer does not hold, or that are past their last day', async () => {
    mockChain.view = view({ held: new Map([[2, 1n]]) });
    expect(await reason(await order({ uses: [{ kind: 2, amount: 2n }] }))).toBe('coupons');
    mockChain.view = view({ held: new Map([[2, 5n]]), kinds: [kind(1), kind(2, { expiresAt: NOW - 1 })] });
    expect(await reason(await order({ uses: [{ kind: 2, amount: 1n }] }))).toBe('coupons');
  });

  it('when the till named another address as the one who may pay it (audit L19)', async () => {
    expect(await reason(await order({ payer: OTHER_SHOP }))).toBe('payer');
    expect(await reason(await order({ payer: ME }))).toBe('ready');
    // The name is signed: taking it off makes another ticket.
    const named = await order({ payer: ME });
    expect(await reason({ ...named, ticket: { ...named.ticket, payer: undefined } })).toBe('signature');
  });

  it('when the payer does not hold the amount', async () => {
    mockChain.balance = 1n;
    expect(await reason(await order())).toBe('balance');
  });

  it('for a shop the owner hid', async () => {
    mockKnown.list = [{ chainId: 31337, address: SHOP, name: 'x', firstAt: 1, lastAt: 1, count: 2, hidden: true }];
    expect(await reason(await order())).toBe('hidden');
  });

  it('when the chain cannot be reached', async () => {
    mockChain.fails = true;
    expect(await reason(await order())).toBe('offline');
  });
});

describe('the payment itself', () => {
  const account = { id: 'a1', address: ME };
  const APPROVE = '0x095ea7b3';
  const started = async (p: PayPayload) => {
    const hook = await renderHook(() => useShopPay(p, account));
    await act(async () => {});
    return hook;
  };
  const swipe = async (hook: Awaited<ReturnType<typeof started>>) => {
    await act(async () => {
      await hook.result.current.pay();
    });
  };
  const kinds = () => mockRuns.asked.map((t) => (t.data?.startsWith(APPROVE) ? `allow ${BigInt(`0x${t.data.slice(-64)}`)}` : t.to === SHOP ? 'pay' : 'other'));

  it('a shop paid before under another name is always confirmed, and is remembered by its new name from this payment (audit L18)', async () => {
    mockSpend.ask = false;
    mockKnown.list = [{ chainId: 31337, address: SHOP, name: 'やさしい店', firstAt: 1, lastAt: 2, count: 2 }];
    // (A payment is put in the records once per hash in a run of the app.)
    mockRuns.results = [{ ok: true, hash: `0x${'e1'.repeat(32)}`, logs: [], blockNumber: 9n }, { ok: true, hash: `0x${'e2'.repeat(32)}`, logs: [], blockNumber: 9n }];
    const hook = await started(await order({ id: 120n }));
    await swipe(hook);
    expect(hook.result.current.phase.kind).toBe('done');
    expect(mockAuth.calls).toHaveLength(1);
    expect(mockAuth.calls[0][2]).toEqual({ high: true });
    expect(mockKnown.saved?.[0]).toMatchObject({ name: 'ことり珈琲', count: 1 });
  });

  it('a payment under the confirmed amount, with the same name, is not confirmed', async () => {
    mockSpend.ask = false;
    mockKnown.list = [{ chainId: 31337, address: SHOP, name: 'ことり珈琲', firstAt: 1, lastAt: 2, count: 2 }];
    mockRuns.results = [{ ok: true, hash: `0x${'e3'.repeat(32)}`, logs: [], blockNumber: 9n }, { ok: true, hash: `0x${'e4'.repeat(32)}`, logs: [], blockNumber: 9n }];
    const hook = await started(await order({ id: 121n }));
    await swipe(hook);
    expect(mockAuth.calls).toHaveLength(0);
    expect(mockKnown.saved?.[0]).toMatchObject({ name: 'ことり珈琲', count: 3 });
  });

  it('a payment of very little does not make the shop known (audit L18)', async () => {
    mockLimits.value = { [mockTokens[1].id]: String(10n ** 24n) };
    mockRuns.results = [{ ok: true, hash: `0x${'e5'.repeat(32)}`, logs: [], blockNumber: 9n }, { ok: true, hash: `0x${'e6'.repeat(32)}`, logs: [], blockNumber: 9n }];
    const hook = await started(await order({ id: 122n, amount: 10n ** 18n }));
    await swipe(hook);
    expect(hook.result.current.phase.kind).toBe('done');
    expect(mockKnown.saved).toBeNull();
  });

  it('allows exactly the amount, then pays', async () => {
    const hook = await started(await order({ id: 101n }));
    await swipe(hook);
    expect(kinds()).toEqual([`allow ${500n * 10n ** 18n}`, 'pay']);
    expect(hook.result.current.phase.kind).toBe('done');
  });

  it('takes a leftover allowance away before the new one', async () => {
    mockChain.allowance = 7n;
    const hook = await started(await order({ id: 102n }));
    await swipe(hook);
    expect(kinds()).toEqual(['allow 0', `allow ${500n * 10n ** 18n}`, 'pay']);
  });

  it('an allowance that "went through" earlier, for another order, and is used up, is made again; one that will not stick stops there', async () => {
    mockRuns.results = [{ ok: true, hash: HASH, logs: [], blockNumber: 3n, earlier: true }];
    mockRuns.staleAllowance = true;
    const first = await started(await order({ id: 110n }));
    // The first answer was an old receipt (the chain shows no allowance); the second try is a real one.
    const real = { n: 0 };
    Object.defineProperty(mockRuns, 'staleAllowance', { configurable: true, get: () => ++real.n < 2 });
    await swipe(first);
    Object.defineProperty(mockRuns, 'staleAllowance', { configurable: true, writable: true, value: true });
    expect(kinds()).toEqual([`allow ${500n * 10n ** 18n}`, `allow ${500n * 10n ** 18n}`, 'pay']);
    await first.unmount();

    mockRuns.asked = [];
    mockChain.allowance = 0n;
    const second = await started(await order({ id: 111n }));
    await swipe(second);
    expect(kinds()).toEqual([`allow ${500n * 10n ** 18n}`, `allow ${500n * 10n ** 18n}`]);
    expect(second.result.current.phase).toEqual({ kind: 'failed', reason: 'send', step: 'allow' });
  });

  it('a slow allowance is not a payment: nothing is paid, and the swipe goes on from there', async () => {
    mockRuns.results = [{ ok: false, reason: 'slow', hash: HASH }];
    const hook = await started(await order({ id: 103n }));
    await swipe(hook);
    expect(hook.result.current.phase).toEqual({ kind: 'slow', hash: HASH, step: 'allow' });
    expect(kinds()).toEqual([`allow ${500n * 10n ** 18n}`]);
    // It went through meanwhile: the chain now shows the allowance, and only the payment is left.
    mockChain.allowance = 500n * 10n ** 18n;
    await swipe(hook);
    expect(kinds()).toEqual([`allow ${500n * 10n ** 18n}`, 'pay']);
    expect(hook.result.current.phase.kind).toBe('done');
  });

  it('does not send the payment when the order stopped being payable while the allowance went through', async () => {
    const p = await order({ id: 104n });
    const hook = await started(p);
    const checks = { n: 0 };
    const good = view();
    Object.defineProperty(mockChain, 'view', { configurable: true, get: () => (++checks.n > 1 ? view({ closed: true }) : good) });
    await swipe(hook);
    Object.defineProperty(mockChain, 'view', { configurable: true, writable: true, value: view() });
    expect(kinds()).toEqual([`allow ${500n * 10n ** 18n}`]);
    expect(hook.result.current.check).toMatchObject({ kind: 'refused', reason: 'closed' });
  });

  it('a payment that is out is gone on with as it is, whatever way the chain would suggest now', async () => {
    mockChain.allowance = 500n * 10n ** 18n;
    mockRuns.results = [{ ok: false, reason: 'send' }];
    const hook = await started(await order({ id: 105n }));
    await swipe(hook);
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'send', step: 'pay' });
    // The allowance reads as gone now (a lagging RPC): a fresh start would allow again and build another payment.
    mockChain.allowance = 0n;
    await swipe(hook);
    expect(kinds()).toEqual(['pay', 'pay']);
    expect(mockRuns.asked[1]).toBe(mockRuns.asked[0]);
    expect(hook.result.current.phase.kind).toBe('done');
  });

  it('a payment geth holds behind the account\'s earlier transaction is said as waiting, and gone on with as it is (D161)', async () => {
    mockChain.allowance = 500n * 10n ** 18n;
    mockRuns.results = [{ ok: false, reason: 'send', hash: HASH, turn: true }];
    const hook = await started(await order({ id: 106n }));
    await swipe(hook);
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'send', step: 'pay', turn: true });
    await swipe(hook);
    expect(kinds()).toEqual(['pay', 'pay']);
    expect(mockRuns.asked[1]).toBe(mockRuns.asked[0]);
    expect(hook.result.current.phase.kind).toBe('done');
  });

  it('when the payment is turned back because an earlier try had got through, shows the payment, not a failure', async () => {
    mockChain.allowance = 500n * 10n ** 18n;
    mockRuns.results = [{ ok: false, reason: 'reverted', hash: HASH }];
    const p = await order({ id: 77n });
    const hook = await started(p);
    // By the time it is turned back, the chain has the order as paid by this account.
    const paidAfter = { n: 0 };
    const good = view();
    Object.defineProperty(mockChain, 'view', { configurable: true, get: () => (++paidAfter.n > 1 ? view({ paid: true }) : good) });
    mockChain.paidBy = ME;
    await swipe(hook);
    Object.defineProperty(mockChain, 'view', { configurable: true, writable: true, value: view() });
    expect(hook.result.current.phase.kind).toBe('done');
  });
});

/**
 * A2-L18, round 5: the payer's balance of the coin is read on its own, and viem takes whatever the node answers. One
 * no chain can hold ('-5' was not enough, 2^256 was plenty) is now what a read that fails is: the order is not
 * offered, with the same answer as when the chain does not answer (offline: try again). The honest edges are read as
 * balances, as before.
 */
describe('A2-L18 round 5: a coin balance no chain can hold is a read that failed', () => {
  const inCoin = () => order({ token: NATIVE, amount: 10n ** 16n });

  it.each([
    ['-5', -5n],
    ['2^256', 2n ** 256n],
    ['a 66,000-digit hex', BigInt(`0x${'f'.repeat(66_000)}`)],
  ])('%s: refused as when the balance cannot be read', async (_label, balance) => {
    mockChain.coinFails = true;
    const failed = await reason(await inCoin());
    expect(failed).toBe('offline');
    mockChain.coinFails = false;
    mockChain.balance = balance;
    expect(await reason(await inCoin())).toBe(failed);
  });

  it.each([
    ['0', 0n, 'balance'],
    ['1 wei', 1n, 'balance'],
    ['the amount itself', 10n ** 16n, 'ready'],
    ['maxUint256', maxUint256, 'ready'],
  ])('%s is the balance the payer holds, as before', async (_label, balance, expected) => {
    mockChain.balance = balance;
    expect(await reason(await inCoin())).toBe(expected);
  });
});
