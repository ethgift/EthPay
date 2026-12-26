import { act, renderHook } from '@testing-library/react-native';
import type { Address } from 'viem';

import type { Network } from '@/core/chain/networks';
import type { Shop } from '@/core/shop/shop';

import { appDriver } from '../appDriver';
import { forgetTakenPayments, heldMayShow, reopenTakenPayments, shopParts, shopSession, usePaymentWatch } from '../shopState';

const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const STAMP = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512' as Address;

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
const mockChain = { head: 100n, logs: [] as { from: Address; value: bigint; block: bigint }[], fail: false, looks: 0, receipts: true };
const mockHash = (i: number) => `0x${(i + 1).toString(16).padStart(64, '0')}`;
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
      mockChain.logs.flatMap((l, i) => (l.block >= fromBlock && l.block <= toBlock ? [{ args: { from: l.from, value: l.value }, blockNumber: l.block, transactionHash: mockHash(i) }] : [])),
    getTransactionReceipt: async ({ hash }: { hash: string }) => {
      const i = mockChain.logs.findIndex((_, j) => mockHash(j) === hash);
      if (i < 0 || !mockChain.receipts) throw Object.assign(new Error('none'), { name: 'TransactionReceiptNotFoundError' });
      const l = mockChain.logs[i];
      return {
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

describe('shopParts', () => {
  it('finds the network, the token and the coupon among what the wallet lists', () => {
    const found = shopParts(shop({ coupon: { token: STAMP, amount: '2' } }));
    expect(found.ok && [found.parts.network.id, found.parts.token.symbol, found.parts.coupon?.token.symbol, found.parts.coupon?.amount]).toEqual(['local', 'JPYC', 'STAMP', 2n]);
    const coin = shopParts(shop({ token: null }));
    expect(coin.ok && [coin.parts.token.symbol, coin.parts.coupon]).toEqual(['ETH', null]);
  });

  it('says what is missing', () => {
    expect(shopParts(shop({ chainId: 1 }))).toEqual({ ok: false, problem: 'network' });
    expect(shopParts(shop({ token: ALICE }))).toEqual({ ok: false, problem: 'token' });
    expect(shopParts(shop({ coupon: { token: ALICE, amount: '1' } }))).toEqual({ ok: false, problem: 'coupon' });
  });
});

describe('the register while it is open', () => {
  beforeEach(() => shopSession.close());

  it('is held from the moment a locked shop is opened, and forgets the order when closed', () => {
    shopSession.open('aaaaaaaa', shop({ locked: false }));
    expect(shopSession.get().held).toBe(false);
    shopSession.open('aaaaaaaa', shop());
    shopSession.setCart({ a: 2 });
    expect(shopSession.get()).toEqual({ shopId: 'aaaaaaaa', cart: { a: 2 }, token: null, uses: {}, issued: [], orderNo: 0, held: true });
    shopSession.clearCart();
    expect(shopSession.get()).toEqual({ shopId: 'aaaaaaaa', cart: {}, token: null, uses: {}, issued: [], orderNo: 0, held: true });
    shopSession.close();
    expect(shopSession.get()).toEqual({ shopId: null, cart: {}, token: null, uses: {}, issued: [], orderNo: 0, held: false });
  });

  it('does not carry one shop\'s order over to another', () => {
    shopSession.open('aaaaaaaa', shop({ locked: false }));
    shopSession.setCart({ a: 2 });
    shopSession.open('aaaaaaaa', shop({ locked: false }));
    expect(shopSession.get().cart).toEqual({ a: 2 });
    shopSession.open('bbbbbbbb', shop());
    expect(shopSession.get()).toEqual({ shopId: 'bbbbbbbb', cart: {}, token: null, uses: {}, issued: [], orderNo: 0, held: true });
  });
});

describe('usePaymentWatch', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockChain.head = 100n;
    mockChain.logs = [];
    mockChain.fail = false;
    mockChain.looks = 0;
    mockChain.receipts = true;
    forgetTakenPayments();
    shopSession.close();
  });
  afterEach(() => jest.useRealTimers());

  const tick = async () => {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(4000);
    });
  };

  it('looks every few seconds until the payment is in a block, then for ten minutes more, then stops', async () => {
    const hook = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current.phase).toBe('waiting');

    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 400n, block: 101n });
    await tick();
    expect(hook.result.current).toMatchObject({ phase: 'waiting', found: null, others: [{ payer: ALICE, amount: 400n }] });

    mockChain.head = 102n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 102n });
    await tick();
    expect(hook.result.current).toMatchObject({ phase: 'found', found: { payer: ALICE, amount: 450n, block: 102n }, gone: false, single: true });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(605_000);
    });
    const looks = mockChain.looks;
    await tick();
    await tick();
    expect(mockChain.looks).toBe(looks);
  });

  it('says a payment went away when its receipt does after it was found (audit L20)', async () => {
    const hook = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n));
    await tick();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    expect(hook.result.current).toMatchObject({ phase: 'found', gone: false });
    mockChain.receipts = false;
    await tick();
    expect(hook.result.current).toMatchObject({ phase: 'found', gone: true });
  });

  it('a transfer without a receipt yet is not found (audit H4)', async () => {
    mockChain.receipts = false;
    const hook = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n));
    await tick();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    expect(hook.result.current).toMatchObject({ phase: 'waiting', found: null });
  });

  it('keeps looking while the chain does not answer, and says so', async () => {
    mockChain.fail = true;
    const hook = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n));
    await tick();
    await tick();
    expect(hook.result.current).toMatchObject({ phase: 'starting', offline: true });
    mockChain.fail = false;
    await tick();
    expect(hook.result.current).toMatchObject({ phase: 'waiting', offline: false });
  });

  /** The first order is paid in block 101; its screen then goes away (「つぎの会計へ」). */
  const firstOrderPaid = async () => {
    const first = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n));
    await tick();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    expect(first.result.current.phase).toBe('found');
    shopSession.nextOrder();
    await first.unmount();
  };

  /** The next order at the same price, begun while the RPC answers from before that payment, reads block 101 again. */
  const nextOrderReadsItAgain = async () => {
    mockChain.head = 100n;
    const next = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n));
    await tick();
    mockChain.head = 102n;
    await tick();
    await tick();
    return next;
  };

  const AT = `local:${ME.toLowerCase()}`;
  const BLOCK = `0x${'b'.repeat(64)}`;

  it('does not take for the next order a payment an earlier one took, even when its block is read again (audit A2-L60)', async () => {
    await firstOrderPaid();
    const next = await nextOrderReadsItAgain();
    expect(next.result.current).toMatchObject({ phase: 'waiting', found: null });
    mockChain.head = 103n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 103n });
    await tick();
    expect(next.result.current).toMatchObject({ phase: 'found', found: { block: 103n } });
  });

  it('keeps a payment it took across a restart of the app, with the block hash of its receipt (audit A2-L60)', async () => {
    await firstOrderPaid();
    expect(JSON.parse(appDriver().get('shopTaken.v1') ?? 'null')).toEqual({ [AT]: [[mockHash(0), BLOCK]] });
    reopenTakenPayments();
    const next = await nextOrderReadsItAgain();
    expect(next.result.current).toMatchObject({ phase: 'waiting', found: null });
  });

  it('reads back only pairs of 32-byte hashes, and keeps the newest 200 of an address (audit A2-L60)', async () => {
    const earlier = Array.from({ length: 199 }, (_, i) => [`0x${'c'.repeat(32)}${(i + 1).toString(16).padStart(32, '0')}`, BLOCK]);
    // The payment of block 101 was taken before, among others. What is not a pair of 32-byte hashes is dropped.
    const kept = { [AT]: [['0x12', BLOCK], 'junk', [mockHash(0)], [mockHash(0), BLOCK, BLOCK], ...earlier, [mockHash(0), BLOCK]], 'local:me': [[mockHash(0), BLOCK]], [`${AT}x`]: 1 };
    appDriver().set('shopTaken.v1', JSON.stringify(kept));
    reopenTakenPayments();
    const hook = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n));
    await tick();
    mockChain.head = 101n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 101n });
    await tick();
    await tick();
    expect(hook.result.current).toMatchObject({ phase: 'waiting', found: null });
    mockChain.head = 102n;
    mockChain.logs.push({ from: ALICE, value: 450n, block: 102n });
    await tick();
    expect(hook.result.current).toMatchObject({ phase: 'found', found: { block: 102n } });
    // The newest last; the oldest is let go.
    expect(JSON.parse(appDriver().get('shopTaken.v1') ?? 'null')).toEqual({ [AT]: [...earlier.slice(1), [mockHash(0), BLOCK], [mockHash(1), BLOCK]] });
  });

  it('starts empty when what was kept cannot be read, and keeps a payment it took for this run when it cannot be written (audit A2-L60)', async () => {
    appDriver().set('shopTaken.v1', '{not json');
    reopenTakenPayments();
    const failing = jest.spyOn(appDriver(), 'set').mockImplementation(() => {
      throw new Error('disk full');
    });
    try {
      await firstOrderPaid();
      const next = await nextOrderReadsItAgain();
      expect(next.result.current).toMatchObject({ phase: 'waiting', found: null });
    } finally {
      failing.mockRestore();
    }
  });

  it('watches nothing without an amount, and stops when the screen goes away', async () => {
    const idle = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, null));
    await tick();
    expect(idle.result.current.phase).toBe('starting');
    expect(mockChain.looks).toBe(0);

    const hook = await renderHook(() => usePaymentWatch(mockNetwork as unknown as Network, ME, JPYC, 450n));
    await tick();
    await hook.unmount();
    const looks = mockChain.looks;
    await tick();
    await tick();
    expect(mockChain.looks).toBe(looks);
  });
});

describe('a held register (audit I1)', () => {
  const ID = '1111111111111111';
  it.each([
    [['register'], ID, true],
    [['register', 'index'], ID, true],
    [['register', 'pay'], ID, true],
    [['scan'], undefined, true],
    // Another shop's register or payment, by a link.
    [['register'], '2222222222222222', false],
    [['register', 'pay'], '2222222222222222', false],
    [['register', 'pay'], undefined, false],
    // Setting up, making a register, joining a shop, the shop's contract: not while held.
    [['register', 'setup'], ID, false],
    [['register', 'join'], undefined, false],
    [['register', 'open'], undefined, false],
    [['register', 'contract'], ID, false],
    [['(tabs)', 'shop'], undefined, false],
    [['register'], [ID, ID], false],
  ] as const)('%j with id %j: %s', (segments, id, shown) => {
    expect(heldMayShow(segments, id as string | string[] | undefined, ID)).toBe(shown);
  });
});
