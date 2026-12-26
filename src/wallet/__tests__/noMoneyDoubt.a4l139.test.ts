import { act, renderHook } from '@testing-library/react-native';
import { encodeAbiParameters, encodeEventTopics, erc20Abi, type Address, type Hex, type Log } from 'viem';

import type { Network } from '@/core/chain/networks';
import { AnswerBook, type prepareSponsored } from '@/core/sponsored/submit';
import type { Order } from '@/core/sponsored/payment';
import type { SponsoredAnswer } from '@/core/sponsored/qr';

import { getActivityStore } from '../activityStore';
import { setOutcomePause } from '../outcome';
import { registerOrder } from '../registerOrder';
import { forgetKeptTransactions } from '../shopTx';
import { useSponsoredSend } from '../sponsoredSend';
import { resetTxActivity } from '../txActivity';

/**
 * Audit A4-L139 (C377): the usual RPC makes up a receipt of the register's transaction, gone through and without the
 * money, before there is one. 「お金は届きませんでした。ふつうのQRで払ってもらってください。」 is said only when another says
 * so too; while they say that it is in no block yet it is waited for, and the same answer read again never signs a
 * second transaction. The real useSponsoredSend over the real useShopTx, with stand-ins for the chain and the key.
 */
const SHOP = '0xddDD2228d250A8928Aa397339EC081f66cb79aC6' as Address;
const CUSTOMER = '0x5626fb8F40340dA3D1747752f6468a46bC475278' as Address;
const TOKEN = '0x7476134e296435782E095EAB8F1eC868c91Fb622' as Address;
const HASH = `0x${'cd'.repeat(32)}` as Hex;

const noReceipt = () => Object.assign(new Error('Transaction receipt could not be found'), { name: 'TransactionReceiptNotFoundError' });
const PAID = {
  address: TOKEN,
  topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: CUSTOMER, to: SHOP } }),
  data: encodeAbiParameters([{ type: 'uint256' }], [615n]),
  blockNumber: 12n,
  logIndex: 0,
  removed: false,
} as unknown as Log;
type Said = 'paid' | 'through' | 'reverted' | 'none' | 'down' | 'another';
const mockAnswer = async (s: Said, hash: Hex) => {
  if (s === 'none') throw noReceipt();
  if (s === 'down') throw new Error('timeout');
  return { transactionHash: s === 'another' ? (`0x${'99'.repeat(32)}` as Hex) : hash, status: s === 'reverted' ? ('reverted' as const) : ('success' as const), logs: s === 'paid' || s === 'another' ? [PAID] : [], blockNumber: 12n };
};

const mockLie = { transactionHash: HASH, status: 'success', logs: [], blockNumber: 12n, gasUsed: 100n, effectiveGasPrice: 3n };
const mockClient = {
  getBlock: async () => ({ timestamp: 1_000n }),
  getTransactionCount: async () => 7,
  sendRawTransaction: jest.fn(async () => HASH),
  waitForTransactionReceipt: jest.fn(async () => mockLie),
  getTransactionReceipt: jest.fn(async () => mockLie),
};
jest.mock('../chainState', () => ({ getClient: () => mockClient, getHistoryStore: () => ({ get: () => [], update: () => {} }) }));
/** What each public RPC says, look after look (the last one again and again). */
const mockSay: { value: Said[][] } = { value: [] };
const mockAsked = { looks: 0 };
jest.mock('../opinions', () => ({
  opinions: () => [mockClient],
  publicOpinions: () => mockSay.value.map((says, i) => ({ getTransactionReceipt: ({ hash }: { hash: Hex }) => ((mockAsked.looks += i ? 0 : 1), mockAnswer(says.length > 1 ? says.shift()! : says[0], hash)) })),
}));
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
jest.mock('../feeQuote', () => ({ guardedQuote: async () => ({ gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 1n, likelyFee: 1n }) }));
jest.mock('../signedAs', () => ({ signedAs: async () => ({ nonce: 7, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }) }));
jest.mock('../prices', () => ({ pricesNow: async () => ({ ethUsd: 3000n * 10n ** 8n, eurUsd: 10n ** 8n, jpyUsd: 666_667n }) }));
const mockLost = jest.fn();
jest.mock('../lostFees', () => ({ lostToday: async () => 0n, recordLost: async (...a: unknown[]) => mockLost(...a) }));
const mockScanned: { take: ((r: { answer: SponsoredAnswer }) => void) | null } = { take: null };
jest.mock('../shopChain', () => ({
  useScanned: (_kind: string, take: (r: { answer: SponsoredAnswer }) => void) => {
    mockScanned.take = take;
  },
}));
const mockPrepared = { ok: true, prepared: { tx: { from: SHOP, to: CUSTOMER, value: 0n, data: '0x34fcd5be' }, batch: {}, digest: '0x', sendBy: { boot: 'another', ms: 0 } } };
jest.mock('@/core/sponsored/submit', () => ({ ...jest.requireActual<{ AnswerBook: typeof AnswerBook }>('@/core/sponsored/submit'), prepareSponsored: async (): Promise<Awaited<ReturnType<typeof prepareSponsored>>> => mockPrepared as never }));

const network = { id: 'local', name: 'ローカル', chain: { id: 31337 } } as unknown as Network;
const account = { id: 'a1', address: SHOP };
const order: Order = { chainId: 31337, token: TOKEN, amount: 615n, shop: SHOP };
const cap = { currency: 'jpy' as const, value: '1000000000' };
let n = 0;
const answer = (): SponsoredAnswer => ({ chainId: 31337, from: CUSTOMER, nonce: 0n, deadline: 2_000n + BigInt(++n), signature: `0x${'ab'.repeat(65)}`, cleanup: { keys: [], spenders: [], resetEntryPoint: false } });

/** The pauses between looks at the public RPCs, let go one by one. */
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

beforeEach(() => {
  jest.clearAllMocks();
  registerOrder.forget();
  forgetKeptTransactions();
  resetTxActivity();
  getActivityStore().update(() => []);
  mockAsked.looks = 0;
  waits = [];
  setOutcomePause(() => new Promise<void>((ok) => waits.push(ok)));
});
afterAll(() => setOutcomePause(null));

const NO_MONEY = { phase: { kind: 'no-money', hash: HASH }, arriving: false };
const WAITS = { phase: { kind: 'slow', hash: HASH }, arriving: true };

it('the others say that it is in no block yet: waited for from the first look on, then for good; the fee counts at once', async () => {
  mockSay.value = [['none'], ['down']];
  const hook = await screen();
  await read(answer());
  expect(hook.result.current).toMatchObject(WAITS);
  expect(mockLost).toHaveBeenCalledWith(31337, SHOP, HASH, 1n);
  for (let i = 0; i < 10; i++) await look();
  expect(mockAsked.looks).toBe(6);
  expect(hook.result.current).toMatchObject(WAITS);
});

it('and the same answer read again signs no second transaction, while it is asked and after', async () => {
  mockSay.value = [['none'], ['none']];
  const hook = await screen();
  const a = answer();
  await read(a);
  await read(a);
  expect(hook.result.current).toMatchObject({ phase: { kind: 'earlier' }, arriving: true });
  for (let i = 0; i < 6; i++) await look();
  expect(hook.result.current).toMatchObject(WAITS);
  // Its block comes while it is read once more: the money is in it.
  mockSay.value = [['none'], ['none', 'paid']];
  await read(a);
  expect(hook.result.current).toMatchObject(WAITS);
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(1);
  await look();
  expect(hook.result.current.phase).toEqual({ kind: 'sent', hash: HASH });
});

it.each<[string, Said[][], object]>([
  ['shows it with the money', [['none', 'paid'], ['none']], { phase: { kind: 'sent', hash: HASH } }],
  ['shows it without the money', [['none', 'none', 'through'], ['none']], NO_MONEY],
])('one %s a little later: said then', async (_, say, then) => {
  mockSay.value = say;
  const hook = await screen();
  await read(answer());
  expect(hook.result.current).toMatchObject(WAITS);
  await look();
  await look();
  expect(hook.result.current).toMatchObject(then);
});

it.each<[string, Said[][], object]>([
  ['one shows the money', [['through'], ['paid']], { phase: { kind: 'sent', hash: HASH } }],
  ['one shows it without the money', [['through'], ['none']], NO_MONEY],
  ['one shows it turned back', [['reverted'], ['none']], NO_MONEY],
  ['none of them answers', [['down'], ['down']], NO_MONEY],
  ['one answers with another transaction', [['another'], ['down']], NO_MONEY],
  ['there is nobody else to ask', [], NO_MONEY],
])('%s: said at once, as before', async (_, say, then) => {
  mockSay.value = say;
  const hook = await screen();
  await read(answer());
  expect(hook.result.current).toMatchObject(then);
  expect(waits).toHaveLength(0);
});

it('the usual RPC shows the money: said at once, and nobody else is asked', async () => {
  mockClient.waitForTransactionReceipt.mockResolvedValueOnce({ ...mockLie, logs: [PAID] as never[] });
  mockSay.value = [['none'], ['none']];
  const hook = await screen();
  await read(answer());
  expect(hook.result.current.phase).toEqual({ kind: 'sent', hash: HASH });
  expect(mockAsked.looks).toBe(0);
  expect(mockLost).not.toHaveBeenCalled();
});
