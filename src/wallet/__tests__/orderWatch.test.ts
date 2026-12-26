import { act, renderHook } from '@testing-library/react-native';
import type { Address } from 'viem';

import type { Network } from '@/core/chain/networks';
import type { OrderRecord } from '@/core/shop/contract/chain';

import { useOrderWatch, type Issued } from '../shopChain';

/**
 * When the register says 「受け取りました」 (docs/SHOP_CONTRACT.md 危ない所):
 * with stand-ins for the RPCs, each of which answers what a test tells it.
 */
const SHOP = '0x1111111111111111111111111111111111111111' as Address;
const network = { id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, rpcs: ['https://a.example', 'https://b.example'] } as unknown as Network;
const single = { ...network, id: 'local', rpcs: ['http://127.0.0.1:8545'] } as unknown as Network;

type Answer = OrderRecord | null | 'silent';
/** What each RPC says about each order number. */
const mockSays: Record<string, Record<string, Answer>> = {};
const says = (rpc: string, id: bigint, answer: Answer) => {
  mockSays[rpc] = { ...mockSays[rpc], [id.toString()]: answer };
};

/** The newest block each RPC has (100 when a test does not say). */
const mockHead: Record<string, bigint> = {};
jest.mock('@/core/chain/client', () => ({
  createChainClient: (_n: unknown, _extra: unknown, transport: { url: string }) => ({ rpc: transport.url, getBlockNumber: async () => mockHead[transport.url] ?? 100n }),
}));
jest.mock('viem', () => ({ ...jest.requireActual('viem'), http: (url: string) => ({ url }) }));
jest.mock('../chainState', () => ({ getClient: () => ({ rpc: 'main' }) }));
jest.mock('../rpcKeys', () => ({ rpcUrlFor: () => null }));
jest.mock('../protectedStores', () => ({ getShopsStore: () => ({ get: () => [], update: jest.fn() }) }));
jest.mock('../tillKeys', () => ({ tillAddressOf: jest.fn(), withTillKey: jest.fn() }));
jest.mock('@/core/shop/contract/chain', () => ({
  ...jest.requireActual('@/core/shop/contract/chain'),
  readOrder: async (client: { rpc: string }, _shop: Address, id: bigint) => {
    const answer = mockSays[client.rpc]?.[id.toString()] ?? null;
    if (answer === 'silent') throw new Error('timeout');
    return answer;
  },
  readPaid: async () => [],
}));

const record = (over: Partial<OrderRecord> = {}): OrderRecord => ({ amount: 500n, blockNumber: 10n, till: 1, seq: 4, ...over });
const ticket = (over: Partial<Issued> = {}): Issued => ({ id: 77n, deadline: Math.floor(Date.now() / 1000) + 600, amount: 500n, till: 1, ...over });
const A = 'https://a.example';
const B = 'https://b.example';

const watch = async (current: Issued, others: Issued[] = [], on: Network = network) => {
  const hook = await renderHook(() => useOrderWatch(on, SHOP, current, others));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  return hook;
};
const later = async (ms: number) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  for (const k of Object.keys(mockSays)) delete mockSays[k];
  for (const k of Object.keys(mockHead)) delete mockHead[k];
});
afterEach(() => {
  jest.useRealTimers();
});

it('waits while nothing is recorded', async () => {
  const hook = await watch(ticket());
  expect(hook.result.current).toMatchObject({ phase: 'waiting', order: null, offline: false });
});

it('is paid when two RPCs have the same record, for this ticket’s amount and till', async () => {
  says(A, 77n, record());
  says(B, 77n, record());
  const hook = await watch(ticket());
  expect(hook.result.current).toMatchObject({ phase: 'paid', single: false, order: record() });
});

it('one RPC alone does not make it paid while another says it is not', async () => {
  says(A, 77n, record());
  const hook = await watch(ticket());
  expect(hook.result.current.phase).toBe('checking');
  await later(60_000);
  expect(hook.result.current.phase).toBe('checking');
  // The other catches up.
  says(B, 77n, record());
  await later(4000);
  expect(hook.result.current.phase).toBe('paid');
});

it('two RPCs that give different records are not agreement', async () => {
  says(A, 77n, record());
  says(B, 77n, record({ blockNumber: 11n }));
  const hook = await watch(ticket());
  expect(hook.result.current.phase).toBe('checking');
});

it('when the other RPC stays silent, takes the one’s word after half a minute, and says so', async () => {
  says(A, 77n, record());
  says(B, 77n, 'silent');
  const hook = await watch(ticket());
  expect(hook.result.current.phase).toBe('checking');
  await later(4000 * 6);
  expect(hook.result.current.phase).toBe('checking');
  await later(4000 * 2);
  expect(hook.result.current).toMatchObject({ phase: 'paid', single: true });
});

it('on a network with one RPC, that one decides', async () => {
  says('http://127.0.0.1:8545', 77n, record());
  const hook = await watch(ticket(), [], single);
  expect(hook.result.current).toMatchObject({ phase: 'paid', single: false });
});

it('a record under this number for another amount, or from another till, is not this order’s payment', async () => {
  says(A, 77n, record({ amount: 1n }));
  says(B, 77n, record({ amount: 1n }));
  const hook = await watch(ticket());
  expect(hook.result.current.phase).toBe('mismatch');
  await hook.unmount();

  says(A, 78n, record({ till: 2 }));
  says(B, 78n, record({ till: 2 }));
  const other = await watch(ticket({ id: 78n }));
  expect(other.result.current.phase).toBe('mismatch');
});

it('goes by the record most RPCs agree on, whichever of them answers first', async () => {
  const three = { ...network, id: 'polygon', rpcs: [A, B, 'https://c.example'] } as unknown as Network;
  says(A, 77n, record({ blockNumber: 99n }));
  says(B, 77n, record());
  says('https://c.example', 77n, record());
  const hook = await watch(ticket(), [], three);
  expect(hook.result.current).toMatchObject({ phase: 'paid', order: record() });
});

it('sees a payment on a QR that was shown earlier', async () => {
  says(A, 70n, record({ amount: 300n }));
  const hook = await watch(ticket(), [ticket({ id: 70n, amount: 300n }), ticket({ id: 71n })]);
  // One RPC's word is not enough for an earlier ticket either.
  expect(hook.result.current).toMatchObject({ phase: 'waiting', othersPaid: [] });
  says(B, 70n, record({ amount: 300n }));
  await later(4000);
  expect(hook.result.current).toMatchObject({ phase: 'waiting', othersPaid: [{ id: 70n, amount: 300n }] });
});

it('says the time is up by the phone’s clock, and still turns to paid if the payment comes', async () => {
  const hook = await watch(ticket({ deadline: Math.floor(Date.now() / 1000) - 60 }));
  expect(hook.result.current.phase).toBe('expired');
  says(A, 77n, record());
  says(B, 77n, record());
  await later(10_000);
  expect(hook.result.current.phase).toBe('paid');
});

it('says so when no RPC answers', async () => {
  says(A, 77n, 'silent');
  says(B, 77n, 'silent');
  const hook = await watch(ticket());
  await later(4000);
  expect(hook.result.current).toMatchObject({ phase: 'waiting', offline: true });
});

describe('confirmations (audit L20)', () => {
  it('a record in the newest block is not yet paid on Ethereum: it waits for a second block', async () => {
    says(A, 77n, record({ blockNumber: 100n }));
    says(B, 77n, record({ blockNumber: 100n }));
    const hook = await watch(ticket());
    expect(hook.result.current).toMatchObject({ phase: 'checking', confirmations: { have: 1, need: 2 } });
    mockHead[A] = 101n;
    // The least advanced RPC counts.
    await later(4000);
    expect(hook.result.current.phase).toBe('checking');
    mockHead[B] = 101n;
    await later(4000);
    expect(hook.result.current).toMatchObject({ phase: 'paid', confirmations: null, gone: false });
  });

  it('on the local chain one block is enough', async () => {
    says('http://127.0.0.1:8545', 77n, record({ blockNumber: 100n }));
    const hook = await watch(ticket(), [], single);
    expect(hook.result.current.phase).toBe('paid');
  });

  it('keeps looking after it is paid, and says so when the record goes away', async () => {
    says(A, 77n, record());
    says(B, 77n, record());
    const hook = await watch(ticket());
    expect(hook.result.current.phase).toBe('paid');
    says(A, 77n, null);
    says(B, 77n, null);
    await later(4000);
    expect(hook.result.current).toMatchObject({ phase: 'paid', gone: true });
  });

  it('one RPC that loses the record is not enough to say it went away', async () => {
    says(A, 77n, record());
    says(B, 77n, record());
    const hook = await watch(ticket());
    says(A, 77n, null);
    await later(4000);
    expect(hook.result.current).toMatchObject({ phase: 'paid', gone: false });
  });

  it('stops looking two minutes after it is paid', async () => {
    says(A, 77n, record());
    says(B, 77n, record());
    const hook = await watch(ticket());
    await later(130_000);
    says(A, 77n, null);
    says(B, 77n, null);
    await later(8000);
    expect(hook.result.current.gone).toBe(false);
  });
});
