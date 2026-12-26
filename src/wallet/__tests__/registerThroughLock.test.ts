/**
 * The register through the app's lock (owner's decision, 2026-12-15): the lock drops the register's screens but not
 * the register, the app goes back to it after the unlock, and its watch goes on from the block it had read, so a
 * payment made while the app was locked is shown, and nothing is read while it is locked.
 */
import { act, renderHook } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import type { Network } from '@/core/chain/networks';
import type { Shop } from '@/core/shop/shop';
import type { TxRecord } from '@/core/activity/activity';
import { monotonicNow } from '@/core/guard/clock';
import { executeData, paymentBatch } from '@/core/sponsored/payment';

import { forgetActivityStore, getActivityStore } from '../activityStore';
import { appDriver } from '../appDriver';
import { tellLocked, tellOpened } from '../lockSignal';
import { registerOrder } from '../registerOrder';
import { forgetTakenPayments, reopenTakenPayments, shopSession, usePaymentWatch } from '../shopState';

const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;

const mockNetwork = { id: 'local', name: 'ローカル', chain: { id: 31337 } };
const mockTokens = [
  { id: 'local:JPYC', network: 'local', symbol: 'JPYC', note: '', decimals: 18, address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', mark: '¥' },
  { id: 'local:0xe7f1', network: 'local', symbol: 'STAMP', note: '', decimals: 0, address: '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512', mark: 'S' },
];
jest.mock('../extensionState', () => ({ networkOfChain: (chainId: number) => (chainId === 31337 ? mockNetwork : null) }));
jest.mock('../tokenState', () => ({ allTokens: () => mockTokens }));
jest.mock('../protectedStores', () => ({ getShopsStore: jest.fn() }));
jest.mock('@/store/settings', () => ({ useSetting: () => [true, jest.fn()] }));
// What the app keeps (the payments already taken, audit A2-L60), in memory for this file.
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
jest.mock('@/core/tokens/registry', () => ({ ...jest.requireActual('@/core/tokens/registry'), nativeToken: () => ({ id: 'local:ETH', symbol: 'ETH', decimals: 18, address: null }) }));

/** A chain that the test moves along by hand, asked through the network's one RPC. */
const mockChain = { head: 100n, logs: [] as { from: Address; value: bigint; block: bigint }[], fail: false, looks: 0, receipts: true as boolean | 'down', logsHidden: false, slow: null as Promise<void> | null, used: 0, onCount: null as (() => void) | null };
/** Other hashes in every test: what one test's paid orders showed is not told of again (registerOrder). */
const mockRun = { n: 0 };
const mockHash = (i: number) => `0x${(mockRun.n * 1000 + i + 1).toString(16).padStart(64, '0')}`;
jest.mock('../opinions', () => {
  const { encodeAbiParameters, encodeEventTopics, parseAbiItem } = jest.requireActual('viem');
  const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
  const me = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
  const client = {
    getBlockNumber: async () => {
      mockChain.looks += 1;
      if (mockChain.fail) throw new Error('offline');
      return mockChain.head;
    },
    getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) =>
      mockChain.logsHidden ? [] : mockChain.logs.flatMap((l, i) => (l.block >= fromBlock && l.block <= toBlock ? [{ args: { from: l.from, value: l.value }, blockNumber: l.block, transactionHash: mockHash(i) }] : [])),
    getTransactionCount: async () => {
      if (mockChain.receipts === 'down') throw new Error('timeout');
      mockChain.onCount?.();
      return mockChain.used;
    },
    getTransactionReceipt: async ({ hash }: { hash: string }) => {
      await mockChain.slow;
      if (mockChain.receipts === 'down') throw new Error('timeout');
      const i = mockChain.logs.findIndex((_, j) => mockHash(j) === hash);
      if (i < 0 || !mockChain.receipts) throw Object.assign(new Error('none'), { name: 'TransactionReceiptNotFoundError' });
      const l = mockChain.logs[i];
      return {
        transactionHash: hash,
        status: 'success',
        blockNumber: l.block,
        blockHash: `0x${'b'.repeat(64)}`,
        logs: [{ address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', topics: encodeEventTopics({ abi: [transfer], eventName: 'Transfer', args: { from: l.from, to: me } }), data: encodeAbiParameters([{ type: 'uint256' }], [l.value]) }],
      };
    },
  };
  return { opinions: () => [client] };
});

const shop = (over: Partial<Shop> = {}): Shop => ({ version: 1, name: 'みせ', chainId: 31337, token: JPYC, items: [], locked: true, ...over });
const PAY = { id: 's1', amount: '450' };

const tick = async (ms = 4000) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};

/** The payment screen of the register: its watch, and where it says it is. */
const payScreen = async () => {
  shopSession.payScreen(PAY);
  const hook = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n));
  await tick(0);
  return hook;
};

/** The app's lock: told first, then every screen of the wallet goes, and the register's layout lets go unless it is kept. */
const lock = async (screen: { unmount: () => unknown }) => {
  tellLocked();
  await screen.unmount();
  shopSession.payScreen(null);
  if (!shopSession.isAway()) shopSession.close();
};

/** The unlock: the app goes back to the register, which opens the payment screen again. */
const unlock = () => {
  tellOpened();
  const id = shopSession.comeBack();
  return { id, pay: id ? shopSession.takePayAgain(id) : null };
};

beforeEach(() => {
  jest.useFakeTimers();
  mockRun.n += 1;
  mockChain.head = 100n;
  mockChain.logs = [];
  mockChain.fail = false;
  mockChain.looks = 0;
  mockChain.receipts = true;
  mockChain.logsHidden = false;
  mockChain.used = 0;
  mockChain.slow = null;
  mockChain.onCount = null;
  forgetTakenPayments();
  tellOpened();
  shopSession.close();
  shopSession.open('s1', shop());
  shopSession.setCart({ a: 2 });
});
afterEach(() => {
  shopSession.close();
  jest.useRealTimers();
});

describe('the register through the app\'s lock', () => {
  it('keeps the register and its order, and goes back to it and to the payment screen once, after the unlock', async () => {
    const screen = await payScreen();
    await lock(screen);
    expect(shopSession.get()).toMatchObject({ shopId: 's1', cart: { a: 2 }, held: true });
    expect(unlock()).toEqual({ id: 's1', pay: PAY });
    // Once: a later unlock does not go there again.
    expect(unlock()).toEqual({ id: null, pay: null });
  });

  it('finds a payment made while the app was locked', async () => {
    const screen = await payScreen();
    expect(screen.result.current.phase).toBe('waiting');
    await lock(screen);
    // Paid while the lock screen was up; the chain has gone on since.
    mockChain.head = 103n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 102n });
    expect(unlock().pay).toEqual(PAY);
    const again = await payScreen();
    await tick();
    expect(again.result.current).toMatchObject({ phase: 'found', found: { payer: ALICE, amount: 450n, block: 102n } });
  });

  it('a payment it had found before the lock is shown at once after it, still as this order\'s', async () => {
    const screen = await payScreen();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    expect(screen.result.current.phase).toBe('found');
    await lock(screen);
    unlock();
    shopSession.payScreen(PAY);
    const again = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n));
    // Before any look: no 「待っています」 first.
    expect(again.result.current).toMatchObject({ phase: 'found', found: { block: 101n } });
    await tick();
    expect(again.result.current).toMatchObject({ phase: 'found', gone: false });
  });

  it('the lock comes in the middle of a look: the payment that look found is still this order\'s after the unlock (audit A4 C251)', async () => {
    const screen = await payScreen();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    let answer = () => {};
    mockChain.slow = new Promise((ok) => (answer = ok));
    await tick();
    expect(screen.result.current.phase).toBe('waiting');
    await lock(screen);
    // The RPC answers only now, with the screen gone.
    answer();
    await tick(0);
    mockChain.slow = null;
    expect(unlock().pay).toEqual(PAY);
    const again = await payScreen();
    await tick();
    expect(again.result.current).toMatchObject({ phase: 'found', found: { payer: ALICE, block: 101n } });
  });

  it('reads nothing while the app is locked', async () => {
    const screen = await payScreen();
    await lock(screen);
    const looks = mockChain.looks;
    await tick();
    await tick();
    expect(mockChain.looks).toBe(looks);
  });

  it('a register closed by its own button is not gone back to, and its watch is not kept', async () => {
    const screen = await payScreen();
    await screen.unmount();
    shopSession.payScreen(null);
    shopSession.close();
    tellLocked();
    expect(unlock()).toEqual({ id: null, pay: null });
    // A watch for the same amount starts afresh: a payment before it is not this order's.
    mockChain.head = 103n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 102n });
    const next = await payScreen();
    await tick();
    expect(next.result.current).toMatchObject({ phase: 'waiting', found: null });
  });

  it('closing the register after the lock forgets what was kept', async () => {
    const screen = await payScreen();
    await lock(screen);
    shopSession.close();
    expect(shopSession.isAway()).toBe(false);
    expect(unlock()).toEqual({ id: null, pay: null });
  });

  it('the payment screen is not opened again over another shop\'s register', async () => {
    const screen = await payScreen();
    await lock(screen);
    tellOpened();
    expect(shopSession.comeBack()).toBe('s1');
    expect(shopSession.takePayAgain('s2')).toBeNull();
    expect(shopSession.takePayAgain('s1')).toBeNull();
  });

  /** The lock comes a second time before the unlock: as the app is left and comes back (「すぐ」), or after 60 s away again. */
  const lockAgain = () => {
    tellLocked();
    if (!shopSession.isAway()) shopSession.close();
  };

  it('locked twice before the unlock, it still goes back to the payment screen, and finds what was paid meanwhile (audit A4-L1)', async () => {
    const screen = await payScreen();
    await lock(screen);
    mockChain.head = 103n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 102n });
    lockAgain();
    lockAgain();
    expect(unlock()).toEqual({ id: 's1', pay: PAY });
    const again = await payScreen();
    await tick();
    expect(again.result.current).toMatchObject({ phase: 'found', found: { payer: ALICE, amount: 450n, block: 102n } });
  });

  it('locked twice, the payment of the order before is not the next customer\'s of the same amount (audit A4-L1)', async () => {
    const screen = await payScreen();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    expect(screen.result.current.phase).toBe('found');
    await lock(screen);
    lockAgain();
    // Back to the first customer's 「受け取りました」, then 「つぎの会計へ」.
    expect(unlock().pay).toEqual(PAY);
    const again = await payScreen();
    expect(again.result.current.phase).toBe('found');
    shopSession.nextOrder();
    await again.unmount();
    shopSession.payScreen(null);
    const next = await payScreen();
    await tick();
    expect(next.result.current).toMatchObject({ phase: 'waiting', found: null });
  });

  it('locked again after the unlock, before the payment screen was opened again, it is still gone back to (audit A4-L1)', async () => {
    const screen = await payScreen();
    await lock(screen);
    tellOpened();
    expect(shopSession.comeBack()).toBe('s1');
    lockAgain();
    expect(unlock()).toEqual({ id: 's1', pay: PAY });
  });

  it('the payment screen opened again and left before its address was checked, then 「会計をやり直す」: nothing is kept for another order (audit A4-L1)', async () => {
    const screen = await payScreen();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    await lock(screen);
    expect(unlock().pay).toEqual(PAY);
    // 「アドレスを確かめています…」: the watch has not started, and 「戻る」 is pressed.
    shopSession.payScreen(PAY);
    shopSession.payScreen(null);
    shopSession.clearCart();
    const next = await payScreen();
    await tick();
    expect(next.result.current).toMatchObject({ phase: 'waiting', found: null });
  });

  it('locked on the register\'s menu, after 「つぎの会計へ」: no payment screen, and nothing kept', async () => {
    const screen = await payScreen();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    shopSession.nextOrder();
    await screen.unmount();
    shopSession.payScreen(null);
    lockAgain();
    lockAgain();
    expect(unlock()).toEqual({ id: 's1', pay: null });
    const next = await payScreen();
    await tick();
    expect(next.result.current).toMatchObject({ phase: 'waiting', found: null });
  });

  it('with the register not open, the lock keeps nothing', async () => {
    shopSession.close();
    tellLocked();
    expect(shopSession.isAway()).toBe(false);
    expect(unlock()).toEqual({ id: null, pay: null });
  });

  it('the address known only after the unlock: what was found is shown the moment it is (audit A4 C333)', async () => {
    const screen = await payScreen();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    await lock(screen);
    unlock();
    shopSession.payScreen(PAY);
    const shown: string[] = [];
    const again = await renderHook(
      ({ to }: { to: Address | undefined }) => {
        const w = usePaymentWatch(mockNetwork as unknown as Network, to, JPYC, 450n);
        if (to) shown.push(w.phase);
        return w;
      },
      { initialProps: { to: undefined as Address | undefined } },
    );
    expect(again.result.current.phase).toBe('starting');
    await again.rerender({ to: ME });
    // Never 「お客さまの支払いを待っています」, not for one draw.
    expect(shown[0]).toBe('found');
    expect(new Set(shown)).toEqual(new Set(['found']));
  });
});

describe('one order, kept outside its screens (audit A4 C252)', () => {
  const leave = async (screen: { unmount: () => unknown }) => {
    await screen.unmount();
    shopSession.payScreen(null);
  };
  const paidIn = (block: bigint, from = ALICE) => {
    mockChain.head = block;
    mockChain.logs.push({ from, value: 450n, block });
    return mockHash(mockChain.logs.length - 1) as Hex;
  };

  it('left with 「戻る」 and put up again, it shows what came meanwhile, as from its first QR', async () => {
    const screen = await payScreen();
    await leave(screen);
    // The customer paid while the register's menu was up.
    paidIn(102n);
    mockChain.head = 104n;
    const again = await payScreen();
    await tick();
    expect(again.result.current).toMatchObject({ phase: 'found', found: { payer: ALICE, block: 102n } });
  });

  it('on two screens at once both show it, and it is taken once', async () => {
    const one = await payScreen();
    const two = await payScreen();
    paidIn(101n);
    await tick();
    expect([one.result.current.phase, two.result.current.phase]).toEqual(['found', 'found']);
  });

  it.each([
    ['「つぎの会計へ」', () => shopSession.nextOrder()],
    ['「会計をやり直す」', () => shopSession.clearCart()],
    ['an order emptied by hand', () => shopSession.setCart({})],
    ['the register closed and opened', () => (shopSession.close(), shopSession.open('s1', shop()))],
  ])('ended by %s: the next one of the same amount neither shows nor takes its payment, also after two locks and a restart', async (_, end) => {
    const screen = await payScreen();
    paidIn(101n);
    await tick();
    expect(screen.result.current.phase).toBe('found');
    end();
    await leave(screen);
    const shown: string[] = [];
    shopSession.payScreen(PAY);
    const next = await renderHook(() => {
      const w = usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n);
      shown.push(w.phase);
      return w;
    });
    await tick();
    expect(shown).not.toContain('found');
    await lock(next);
    lockTwice();
    unlock();
    const after = await payScreen();
    await tick();
    expect(after.result.current).toMatchObject({ phase: 'waiting', found: null });
    // The app closed and opened again: the RPC answers from before that payment, and its block is read once more.
    await leave(after);
    shopSession.close();
    reopenTakenPayments();
    shopSession.open('s1', shop());
    mockChain.head = 100n;
    const restarted = await payScreen();
    mockChain.head = 103n;
    await tick();
    expect(restarted.result.current).toMatchObject({ phase: 'waiting', found: null });
  });
  const lockTwice = () => {
    tellLocked();
    tellLocked();
  };

  /** A transaction the register sent itself (「手数料はお店」), as the list of transactions has it. */
  const record = (id: string, hashes: Hex[]): TxRecord => ({ id, network: 'local', from: ME, fn: 'お店', site: null, at: 1, state: 'sent', nonce: 1, hashes, kind: 'shop' });

  it('what the register sent for the order before is said apart, and is not the next one\'s payment, under any hash it was signed again with (audit A4 C276)', async () => {
    getActivityStore().update(() => []);
    const screen = await payScreen();
    const id = registerOrder.get()!.id;
    registerOrder.update(id, { sent: [{ record: 'r1', hash: `0x${'1'.repeat(64)}`, answer: 'a', tx: { from: ME, to: ALICE, value: 0n }, sendBy: { boot: 'b', ms: 0 }, at: { boot: 'b', ms: 0 } }] });
    await tick();
    expect(screen.result.current.phase).toBe('waiting');
    shopSession.nextOrder();
    await leave(screen);

    const next = await payScreen();
    // Made faster from the history since: its first hash is not the one that arrives.
    const late = paidIn(101n);
    getActivityStore().update(() => [record('r1', [`0x${'1'.repeat(64)}`, late])]);
    await tick();
    expect(next.result.current).toMatchObject({ phase: 'waiting', found: null, others: [], earlier: [{ amount: 450n, payer: ALICE }] });
    // The customer at the counter pays: that is found.
    paidIn(102n, BOB);
    await tick();
    expect(next.result.current).toMatchObject({ phase: 'found', found: { payer: BOB } });
    getActivityStore().update(() => []);
  });

  it('sent for the order on screen, it is its payment; after a restart it is another\'s (audit A4 C276)', async () => {
    const screen = await payScreen();
    const id = registerOrder.get()!.id;
    registerOrder.update(id, { sent: [{ record: 'r1', hash: `0x${'1'.repeat(64)}`, answer: 'a', tx: { from: ME, to: ALICE, value: 0n }, sendBy: { boot: 'b', ms: 0 }, at: { boot: 'b', ms: 0 } }] });
    const late = mockHash(0) as Hex;
    getActivityStore().update(() => [record('r1', [`0x${'1'.repeat(64)}`, late])]);
    await leave(screen);
    // The app is closed before it arrives.
    shopSession.close();
    forgetActivityStore();
    shopSession.open('s1', shop());
    const restarted = await payScreen();
    paidIn(101n);
    await tick();
    expect(restarted.result.current).toMatchObject({ phase: 'waiting', earlier: [{ amount: 450n }] });
    // The same without the restart.
    shopSession.close();
    forgetTakenPayments();
    shopSession.open('s1', shop());
    await leave(restarted);
    mockChain.head = 100n;
    const own = await payScreen();
    registerOrder.update(registerOrder.get()!.id, { sent: [{ record: 'r1', hash: `0x${'1'.repeat(64)}`, answer: 'a', tx: { from: ME, to: ALICE, value: 0n }, sendBy: { boot: 'b', ms: 0 }, at: { boot: 'b', ms: 0 } }] });
    mockChain.head = 101n;
    await tick();
    expect(own.result.current).toMatchObject({ phase: 'found', earlier: [] });
    getActivityStore().update(() => []);
  });

  it('a second payment of the same amount belongs to this order: said, and not the next one\'s (audit A4 C277)', async () => {
    const screen = await payScreen();
    paidIn(101n);
    await tick();
    paidIn(102n, BOB);
    await tick();
    expect(screen.result.current).toMatchObject({ phase: 'found', found: { payer: ALICE }, again: [{ payer: BOB }] });
    shopSession.nextOrder();
    await leave(screen);
    mockChain.head = 100n;
    const next = await payScreen();
    mockChain.head = 103n;
    await tick();
    expect(next.result.current).toMatchObject({ phase: 'waiting', found: null });
  });
});

describe('what was sent for the order before, on a new one (audit A4 J23)', () => {
  const BOBS = `0x${'2'.repeat(64)}` as Hex;
  /** ALICE's payment of 450 that the register sent, as the list of transactions has it: its call is kept only while it is out. */
  const sent = (over: Partial<TxRecord> = {}): TxRecord => ({
    id: 'r1',
    network: 'local',
    from: ME,
    fn: 'お店',
    site: null,
    at: Date.now(),
    state: 'sent',
    nonce: 1,
    hashes: [mockHash(0) as Hex],
    kind: 'shop',
    call: { to: ALICE, value: '0', data: executeData(paymentBatch({ account: ALICE, order: { chainId: 1, token: JPYC, amount: 450n, shop: ME }, seq: 0n, deadline: 1n }), `0x${'ab'.repeat(65)}`) },
    ...over,
  });
  const PAYS = { payer: ALICE, token: JPYC, amount: '450' };
  const list = (...r: TxRecord[]) => getActivityStore().update(() => r);
  const isIn = () => {
    mockChain.head += 1n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: mockChain.head });
    // As the list lets it go: its call dropped, and what it pays kept for a while (audit A4-J218).
    const { call: _, ...rest } = sent();
    list({ ...rest, state: 'done', mined: mockHash(0) as Hex, pays: PAYS });
  };
  /** The payment screen for another amount, token or address. */
  const screenFor = async (amount: bigint, token = JPYC, to = ME) => {
    const hook = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, to, token, amount));
    await tick(0);
    return hook;
  };
  const money = { amount: 450n, token: { symbol: 'JPYC' } };
  /** An order of 450 the register sent ALICE's payment for, not in a block yet; its screen is left. */
  const sentOnce = async () => {
    const screen = await payScreen();
    list(sent());
    registerOrder.update(registerOrder.get()!.id, { sent: [{ record: 'r1', hash: mockHash(0) as Hex, answer: 'a', tx: { from: ME, to: ALICE, value: 0n }, sendBy: { boot: 'b', ms: 0 }, at: { boot: 'b', ms: 0 } }] });
    await tick();
    // Its own order says so itself (sponsoredSend), not as another's.
    expect(screen.result.current.coming).toEqual([]);
    await screen.unmount();
  };
  beforeEach(() => list());
  afterEach(() => list());

  it.each<[string, () => Promise<Awaited<ReturnType<typeof screenFor>>>]>([
    ['one more thing added', () => screenFor(1050n)],
    ['「会計をやり直す」, the same amount', async () => (shopSession.clearCart(), screenFor(450n))],
    ['another token', () => screenFor(6n, '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512')],
    ['another receiving address', () => screenFor(450n, JPYC, BOB)],
    ['the register closed and opened', async () => (shopSession.close(), shopSession.open('s1', shop()), screenFor(1050n))],
    ['the app closed and opened', async () => (shopSession.close(), forgetActivityStore(), reopenTakenPayments(), shopSession.open('s1', shop()), screenFor(1050n))],
  ])('%s: says that it may still come, how much, then that it came, and once', async (_, next) => {
    await sentOnce();
    const screen = await next();
    expect(screen.result.current).toMatchObject({ coming: [money], earlier: [], found: null });
    isIn();
    await tick();
    await tick();
    expect(screen.result.current).toMatchObject({ coming: [], found: null });
    expect(screen.result.current.earlier).toHaveLength(1);
    expect(screen.result.current.earlier[0].amount).toBe(450n);
  });

  it('the lock on the new order: still said after it', async () => {
    await sentOnce();
    const screen = await screenFor(1050n);
    await lock(screen);
    unlock();
    expect((await screenFor(1050n)).result.current.coming).toMatchObject([money]);
  });

  it('it came while the register was at its menu: said on the new order, on what two looks at the receipt say, not the list', async () => {
    await sentOnce();
    isIn();
    mockChain.receipts = false;
    const screen = await screenFor(1050n);
    await tick();
    expect(screen.result.current.earlier).toEqual([]);
    mockChain.receipts = true;
    await tick();
    expect(screen.result.current).toMatchObject({ earlier: [money], coming: [], found: null });
  });

  it('its time runs out while there is no connection: still said until the chain was read (audit A4 J25)', async () => {
    await sentOnce();
    const screen = await screenFor(1050n);
    mockChain.fail = true;
    await tick(13 * 60_000);
    expect(screen.result.current).toMatchObject({ coming: [money], offline: true });
    mockChain.fail = false;
    await tick();
    expect(screen.result.current).toMatchObject({ coming: [], offline: false });
  });

  it('one that brought nothing, was turned back, or whose time is up is not said', async () => {
    await sentOnce();
    // In its block, with money for somebody else.
    isIn();
    mockChain.logs[0].value = 0n;
    const screen = await screenFor(1050n);
    await tick();
    expect(screen.result.current).toMatchObject({ earlier: [], coming: [] });
    list(sent({ state: 'failed' }));
    expect((await screenFor(1051n)).result.current).toMatchObject({ earlier: [], coming: [] });
    list(sent({ at: Date.now() - 13 * 60_000 }));
    expect((await screenFor(1052n)).result.current).toMatchObject({ earlier: [], coming: [] });
  });

  it('a payment an order was paid by, or that a paid order told of, is said on no later one', async () => {
    const own = await payScreen();
    list(sent());
    registerOrder.update(registerOrder.get()!.id, { sent: [{ record: 'r1', hash: mockHash(0) as Hex, answer: 'a', tx: { from: ME, to: ALICE, value: 0n }, sendBy: { boot: 'b', ms: 0 }, at: { boot: 'b', ms: 0 } }] });
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    expect(own.result.current.phase).toBe('found');
    shopSession.nextOrder();
    await own.unmount();
    // The list still has it as sent, then as done.
    const next = await screenFor(1050n);
    expect(next.result.current).toMatchObject({ coming: [], earlier: [] });
    const { call: _, ...rest } = sent();
    list({ ...rest, state: 'done', mined: mockHash(0) as Hex, pays: PAYS });
    await tick();
    expect(next.result.current).toMatchObject({ coming: [], earlier: [] });
    // The app closed and opened: it is known by what was taken.
    await next.unmount();
    shopSession.close();
    reopenTakenPayments();
    shopSession.open('s1', shop());
    const restarted = await screenFor(1050n);
    await tick();
    expect(restarted.result.current).toMatchObject({ coming: [], earlier: [] });
  });

  it('J218: one an order was paid by before the app was closed is not said to be coming, from the first draw on, while an RPC is silent', async () => {
    isIn();
    // As the app had kept it: nothing in memory has shown it.
    appDriver().set('shopTaken.v1', JSON.stringify({ [`local:${ME.toLowerCase()}`]: [[mockHash(0), `0x${'b'.repeat(64)}`]] }));
    reopenTakenPayments();
    mockChain.slow = new Promise(() => {});
    const seen: unknown[] = [];
    const screen = await renderHook(() => {
      const watch = usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 1050n);
      seen.push(...watch.coming, ...watch.earlier);
      return watch;
    });
    await tick();
    expect(screen.result.current.phase).toBe('waiting');
    expect(seen).toEqual([]);
  });

  it.each<[string, number]>([
    ['in its time', 0],
    ['after it', 13 * 60_000],
  ])('J129: the list goes on having it as sent, as its RPC hides the receipt: that it came is said all the same (%s)', async (_, gone) => {
    await sentOnce();
    const screen = await screenFor(1050n);
    // The record of transfers that the watch reads leaves it out too.
    mockChain.logsHidden = true;
    await tick(gone);
    mockChain.head += 1n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: mockChain.head });
    await tick();
    expect(getActivityStore().get()[0].state).toBe('sent');
    expect(screen.result.current).toMatchObject({ earlier: [money], coming: [], found: null });
  });

  it('J127, J165: the list gave it up while the RPCs were silent: it may still come, until they say that it is in no block and that its number is used', async () => {
    const own = await payScreen();
    list(sent());
    const { call, ...rest } = sent();
    registerOrder.update(registerOrder.get()!.id, { sent: [{ record: 'r1', hash: mockHash(0) as Hex, answer: 'a', tx: { from: ME, to: ALICE, value: 0n, data: call!.data }, sendBy: { boot: 'b', ms: 0 }, at: { boot: 'b', ms: 0 } }] });
    await own.unmount();
    mockChain.receipts = 'down';
    // The list lets the call go with the end of the record, and keeps what it pays (audit A4-J185).
    list({ ...rest, state: 'lost', pays: { payer: ALICE, token: JPYC, amount: '450' } });
    const screen = await screenFor(1050n);
    await tick();
    expect(screen.result.current).toMatchObject({ coming: [money], earlier: [] });
    // In no block, but its number (1) is not used yet: it may be waiting in a pool.
    mockChain.receipts = true;
    await tick();
    expect(screen.result.current).toMatchObject({ coming: [money], earlier: [] });
    mockChain.used = 2;
    await tick();
    expect(screen.result.current).toMatchObject({ coming: [], earlier: [] });
  });

  it('J186: cancelled by one RPC\'s word alone: it may still come, until its number is known to be used', async () => {
    const { call: _, ...rest } = sent();
    const cancelled: TxRecord = { ...rest, state: 'cancelled', hashes: [mockHash(0) as Hex, BOBS], cancelHash: BOBS, mined: BOBS, pays: { payer: ALICE, token: JPYC, amount: '450' } };
    list({ ...cancelled, oneSaid: true });
    const screen = await screenFor(1050n);
    await tick();
    expect(screen.result.current).toMatchObject({ coming: [money], earlier: [] });
    mockChain.used = 2;
    await tick();
    expect(screen.result.current).toMatchObject({ coming: [], earlier: [] });
    // By more than one: it is over, as before.
    mockChain.used = 0;
    list(cancelled);
    expect((await screenFor(1051n)).result.current).toMatchObject({ coming: [], earlier: [] });
  });

  it('J187: it gets in between the look at its receipt and the count of its number: said to have come, not let go', async () => {
    const { call: _, ...rest } = sent();
    list({ ...rest, state: 'lost', pays: { payer: ALICE, token: JPYC, amount: '450' } });
    const screen = await screenFor(1050n);
    mockChain.logsHidden = true;
    // Its block comes as the count is asked for.
    mockChain.onCount = () => {
      mockChain.onCount = null;
      mockChain.used = 2;
      mockChain.head += 1n;
      mockChain.logs.push({ from: ALICE, value: 450n, block: mockChain.head });
    };
    await tick();
    expect(mockChain.onCount).toBeNull();
    expect(screen.result.current).toMatchObject({ coming: [money], earlier: [] });
    await tick();
    expect(screen.result.current).toMatchObject({ coming: [], earlier: [money] });
  });

  it('J203: the QR is up before it is known what came of the order before, whose RPC is silent', async () => {
    list(sent());
    let answer = () => {};
    mockChain.slow = new Promise((ok) => (answer = ok));
    const screen = await screenFor(1050n);
    expect(screen.result.current).toMatchObject({ phase: 'waiting', coming: [money] });
    mockChain.head += 1n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: mockChain.head });
    mockChain.slow = null;
    answer();
    await tick(0);
    expect(screen.result.current).toMatchObject({ phase: 'waiting', coming: [], earlier: [money] });
  });

  it('J218: nor is one that the list has as done passed over meanwhile: it may still come, until this order\'s own look has it', async () => {
    await sentOnce();
    isIn();
    let answer = () => {};
    mockChain.slow = new Promise((ok) => (answer = ok));
    const screen = await screenFor(1050n);
    expect(screen.result.current).toMatchObject({ phase: 'waiting', coming: [money], earlier: [] });
    mockChain.slow = null;
    answer();
    await tick(0);
    expect(screen.result.current).toMatchObject({ phase: 'waiting', coming: [], earlier: [money] });
  });

  it('J218: and it is not said for ever, when no RPC but the list\'s ever has it', async () => {
    await sentOnce();
    isIn();
    mockChain.receipts = false;
    const screen = await screenFor(1050n);
    await tick(60_000);
    expect(screen.result.current).toMatchObject({ coming: [money], earlier: [] });
    await tick(12 * 60_000);
    expect(screen.result.current).toMatchObject({ coming: [], earlier: [] });
  });

  it('J188: the phone\'s clock is set forward: what this run of the app sent may still come', async () => {
    const own = await payScreen();
    list(sent());
    registerOrder.update(registerOrder.get()!.id, { sent: [{ record: 'r1', hash: mockHash(0) as Hex, answer: 'a', tx: { from: ME, to: ALICE, value: 0n }, sendBy: { boot: 'b', ms: 0 }, at: monotonicNow() }] });
    await own.unmount();
    jest.setSystemTime(Date.now() + 20 * 60_000);
    expect((await screenFor(1050n)).result.current.coming).toMatchObject([money]);
  });

  it('J188: and after a payment, a second one of the same amount is still looked for', async () => {
    const screen = await payScreen();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    expect(screen.result.current.phase).toBe('found');
    jest.setSystemTime(Date.now() + 20 * 60_000);
    mockChain.head = 102n;
    mockChain.logs.push({ from: BOB, value: 450n, block: 102n });
    await tick();
    expect(screen.result.current.again).toMatchObject([{ payer: BOB }]);
  });

  it('a shop\'s own transaction of another kind is not a payment', async () => {
    list(sent({ hashes: [BOBS], call: { to: ALICE, value: '0', data: '0x12345678' } }));
    expect((await screenFor(1050n)).result.current).toMatchObject({ coming: [], earlier: [] });
  });
});
