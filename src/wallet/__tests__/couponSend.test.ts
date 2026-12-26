import { act, renderHook } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import { priced, TokenGasTooHigh } from '@/core/chain/feeGuard';
import type { FeeQuote } from '@/core/chain/fees';
import type { Network } from '@/core/chain/networks';
import { clockNow, setClockSource } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';
import type { FeeCap } from '@/core/sponsored/feeCap';
import type { Token } from '@/core/tokens/registry';

import { useCouponSend, usePayerKind } from '../couponSend';
import type { ConfirmProof } from '../humanCheck';
import { checkAll, getActivityStore, resetTxActivity, sendNow } from '../txActivity';
import { markUnlocked } from '../unlockClock';

/**
 * Handing out a coupon, with stand-ins for the chain, the key and Face ID:
 * that it follows 送金認証の設定, is recorded like any send, and can be
 * sent again without ever going out twice. The wallet's one line (txActivity, with its number allocator) is the
 * real one.
 */
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const RAW = '0x02abcdef' as Hex;
const HASH = `0x${'cd'.repeat(32)}` as Hex;

const mockClient = {
  getTransactionCount: jest.fn(async (_: { blockTag: 'pending' | 'latest' }) => 7),
  sendRawTransaction: jest.fn(async (_: { serializedTransaction: Hex }) => HASH),
  getTransactionReceipt: jest.fn(async (_: { hash: Hex }): Promise<unknown> => {
    throw new Error('not found');
  }),
};
/** How many records the history had when the coupon went out. */
const mockLine = { historyAtSend: 0 };
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
const mockHistory = { value: [] as SendRecord[] };
/** The phone is full: nothing more can be written. */
const mockFull = { value: false };
// The public endpoints asked again after a "turned back" agree with it (audit H3; outcome.test covers the rest), unless
// a test makes them answer otherwise (`mockPublic`).
type PublicRpc = { getTransactionReceipt: () => Promise<unknown>; getTransactionCount?: () => Promise<number> };
const mockPublic = { value: null as PublicRpc[] | null };
/** What each RPC says is the code at the payer's address: `null` for one that does not answer. */
const mockCodes = { value: [] as (Hex | undefined | null)[] };
jest.mock('../opinions', () => ({
  publicOpinions: () => mockPublic.value ?? [{ getTransactionReceipt: async () => ({ status: 'reverted' }) }],
  opinions: () =>
    mockCodes.value.map((code) => ({
      getCode: async () => {
        if (code === null) throw new Error('timeout');
        return code;
      },
    })),
}));
jest.mock('../chainState', () => ({
  getClient: () => mockClient,
  getHistoryStore: () => ({
    get: () => mockHistory.value,
    update: (fn: (l: SendRecord[]) => SendRecord[]) => {
      if (mockFull.value) throw new Error('database or disk is full');
      return (mockHistory.value = fn(mockHistory.value));
    },
  }),
}));
const mockLimits = { value: {} as Record<string, string> };
// The integrity key, made up for the tests: the seal of a sent call in the line (audit L30).
jest.mock('../protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return {
    getLimitsStore: () => ({ get: () => mockLimits.value }),
    getContactsStore: () => ({ get: () => [] }),
    macOf: (l: string, v: unknown) => valueMac(key, l, v),
    macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m),
  };
});
const mockAuthorize = jest.fn(async (_question: string) => true);
jest.mock('../AuthProvider', () => ({ useAuthorize: () => (q: string) => mockAuthorize(q) }));
const mockWallet = { withSigningKey: jest.fn() };
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockSign = jest.fn(async (_wallet: unknown, _p: { nonce: number; tx: { to: Address; data?: Hex } }) => ({ raw: RAW, hash: HASH }));
jest.mock('../requestFlow', () => ({ signForNonce: (wallet: unknown, p: { nonce: number; tx: { to: Address; data?: Hex } }) => mockSign(wallet, p), recordSent: jest.fn() }));
const mockQuote = jest.fn(async (): Promise<Omit<FeeQuote, 'likelyFee'> & { likelyFee?: bigint }> => ({ gas: 60000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 60000n }));
jest.mock('@/wallet/feeQuote', () => ({ guardedQuote: () => mockQuote() }));
const mockPrices = { value: { ethUsd: null, eurUsd: null, jpyUsd: null } as { ethUsd: bigint | null; eurUsd: bigint | null; jpyUsd: bigint | null }, read: 0 };
jest.mock('../prices', () => ({
  useFiatFee: () => () => null,
  pricesNow: async () => {
    mockPrices.read += 1;
    return mockPrices.value;
  },
}));
const mockOutcome = jest.fn(async () => 'confirmed' as 'confirmed' | 'failed' | 'pending');
jest.mock('@/core/tokens/transfer', () => ({ ...jest.requireActual('@/core/tokens/transfer'), waitForOutcome: () => mockOutcome() }));

const STAMP: Token = { id: 'local:0xe7f1', network: 'local', symbol: 'STAMP', note: '', decimals: 0, address: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512', mark: 'S' };
const network = { id: 'local', name: 'ローカル', chain: { id: 31337 } } as unknown as Network;
const props = { network, account: { id: 'a1', address: ME }, token: STAMP, to: ALICE as Address | null, payer: ALICE as Address | null, amount: 2n, perDay: 0, held: false, order: 'o0' };
let orders = 0;
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
/** Another address of the same wallet. */
const OTHER_OF_MINE = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as Address;
const couponSent = (to: Address, agoMs: number, over: Partial<SendRecord> = {}): SendRecord => ({
  hash: `0x${(mockHistory.value.length + 1).toString(16).padStart(64, '0')}` as Hex,
  network: 'local',
  tokenId: STAMP.id,
  from: ME,
  to,
  amount: '2',
  at: Date.now() - agoMs,
  status: 'confirmed',
  ...over,
});

beforeEach(() => {
  // Unlocked a moment ago, with the clock untouched since (see spending.test.ts for the other case).
  markUnlocked(clockNow());
  jest.clearAllMocks();
  mockHistory.value = [];
  mockFull.value = false;
  mockLimits.value = {};
  resetTxActivity();
  getActivityStore().update(() => []);
  // No RPCs of their own: the network's client answers.
  mockCodes.value = [];
  mockPublic.value = null;
  mockClient.getTransactionCount.mockImplementation(async () => 7);
  mockClient.getTransactionReceipt.mockImplementation(async () => {
    throw new Error('not found');
  });
  mockAuthorize.mockImplementation(async () => true);
  mockClient.sendRawTransaction.mockImplementation(async () => HASH);
  mockOutcome.mockImplementation(async () => 'confirmed');
  mockQuote.mockImplementation(async () => ({ gas: 60000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 60000n }));
});

/** Each call is another payment unless it names one. */
const sent = async (over: Partial<typeof props> = {}) => {
  const p = { ...props, order: `o${++orders}`, ...over };
  const hook = await renderHook(() => useCouponSend(p));
  await act(async () => {
    await hook.result.current.send();
  });
  return hook;
};

it('asks for Face ID or the PIN while the shop lets no coupon go on the swipe alone, then signs once, sends and records', async () => {
  const hook = await sent();
  expect(mockAuthorize).toHaveBeenCalledWith('クーポン 2 STAMP を配ります。');
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockSign.mock.calls[0][1]).toMatchObject({ nonce: 7, tx: { to: STAMP.address } });
  expect(mockClient.sendRawTransaction).toHaveBeenCalledWith({ serializedTransaction: RAW });
  expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH });
  expect(mockHistory.value).toMatchObject([{ hash: HASH, tokenId: STAMP.id, to: ALICE, amount: '2', status: 'confirmed' }]);
});

it('goes with the swipe alone up to the shop’s coupons a day, not the token’s amount (audit R2-L17)', async () => {
  // The token's amount is not what decides.
  mockLimits.value = { [STAMP.id]: '1000' };
  await sent();
  expect(mockAuthorize).toHaveBeenCalledTimes(1);

  jest.clearAllMocks();
  mockLimits.value = {};
  mockHistory.value = [couponSent(BOB, 60_000), couponSent(BOB, 25 * 3600_000)];
  await sent({ perDay: 2 });
  expect(mockAuthorize).not.toHaveBeenCalled();
  expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(1);

  // Two in the last 24 hours now: the third asks.
  jest.clearAllMocks();
  await sent({ perDay: 2 });
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
});

it('counts the coupons of the whole wallet: another address of it does not begin at 0 again (audit A4-I82)', async () => {
  mockHistory.value = [couponSent(BOB, 60_000, { from: OTHER_OF_MINE }), couponSent(BOB, 120_000, { from: OTHER_OF_MINE.toLowerCase() as Address })];
  await sent({ perDay: 2 });
  expect(mockAuthorize).toHaveBeenCalledTimes(1);

  // Room left: the swipe alone, and a send of another amount is no coupon.
  jest.clearAllMocks();
  mockHistory.value = [couponSent(BOB, 60_000, { from: OTHER_OF_MINE }), couponSent(BOB, 60_000, { from: OTHER_OF_MINE, amount: '3' })];
  await sent({ perDay: 2 });
  expect(mockAuthorize).not.toHaveBeenCalled();
});

it('at a register facing customers, asks before a second coupon to the same payer within the hour (audit R2-L16)', async () => {
  mockHistory.value = [couponSent(ALICE, 30 * 60_000)];
  await sent({ perDay: 50, held: true });
  expect(mockAuthorize).toHaveBeenCalledTimes(1);

  jest.clearAllMocks();
  mockHistory.value = [couponSent(ALICE, 61 * 60_000)];
  await sent({ perDay: 50, held: true });
  expect(mockAuthorize).not.toHaveBeenCalled();

  // Not held: the hour does not matter.
  jest.clearAllMocks();
  mockHistory.value = [couponSent(ALICE, 30 * 60_000)];
  await sent({ perDay: 50, held: false });
  expect(mockAuthorize).not.toHaveBeenCalled();
});

it('at a register facing customers, the hour goes by who paid too: another address shown each time asks (audit A4-I83)', async () => {
  const SAFE = '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65' as Address;
  const held = { perDay: 50, held: true, payer: SAFE };
  await sent({ ...held, to: ALICE });
  expect(mockAuthorize).not.toHaveBeenCalled();
  expect(mockHistory.value[0]).toMatchObject({ to: ALICE, payer: SAFE });

  await sent({ ...held, to: BOB });
  expect(mockAuthorize).toHaveBeenCalledTimes(1);

  // Paid from the address the first coupon went to: the same customer.
  jest.clearAllMocks();
  mockHistory.value = [couponSent(ALICE, 30 * 60_000, { payer: SAFE })];
  await sent({ perDay: 50, held: true, payer: ALICE, to: ALICE });
  expect(mockAuthorize).toHaveBeenCalledTimes(1);

  // Another customer, or an hour later: the swipe alone.
  jest.clearAllMocks();
  mockHistory.value = [couponSent(ALICE, 30 * 60_000, { payer: SAFE }), couponSent(ALICE, 61 * 60_000, { payer: OTHER_OF_MINE })];
  await sent({ perDay: 50, held: true, payer: BOB, to: BOB });
  await sent({ perDay: 50, held: true, payer: OTHER_OF_MINE, to: OTHER_OF_MINE });
  expect(mockAuthorize).not.toHaveBeenCalled();
  // Paid from the address it went to: nothing more to keep.
  expect(mockHistory.value[0].payer).toBeUndefined();
});

it('sends nothing when Face ID or the PIN is cancelled', async () => {
  mockAuthorize.mockImplementation(async () => false);
  const hook = await sent();
  expect(hook.result.current.phase).toEqual({ kind: 'idle' });
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockClient.sendRawTransaction).not.toHaveBeenCalled();
});

it('says so when the fee cannot be worked out (not enough coupons, or no coin for the fee)', async () => {
  mockQuote.mockImplementation(async () => {
    throw new Error('execution reverted');
  });
  const hook = await sent();
  expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'fee' });
  expect(mockAuthorize).not.toHaveBeenCalled();
});

it.each([
  ['a balance that is short, in viem’s words', 'The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.', 'fee'],
  ['too few coupons, in the token’s words', 'execution reverted: ERC20: transfer amount exceeds balance', 'fee'],
  ['a time-out', 'The request took too long to respond.', 'send'],
  ['no connection', 'HTTP request failed.\n\nURL: https://rpc.example\nDetails: Network request failed', 'send'],
  ['too many requests', 'HTTP request failed.\n\nStatus: 429\nDetails: Too Many Requests', 'send'],
])('A4-I48: %s while the fee is worked out is said for what it is', async (_, words, reason) => {
  mockQuote.mockImplementation(async () => {
    throw new Error(words);
  });
  const hook = await sent();
  expect(hook.result.current.phase).toEqual({ kind: 'failed', reason });
  expect(mockAuthorize).not.toHaveBeenCalled();
  expect(mockSign).not.toHaveBeenCalled();
  // The next swipe, with the connection back, hands it out once.
  mockQuote.mockImplementation(async () => ({ gas: 60000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 60000n }));
  await act(async () => {
    await hook.result.current.send();
  });
  expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH });
  expect(mockSign).toHaveBeenCalledTimes(1);
});

it('says a token that needs too much gas to be sent for what it is, not as coupons or a balance that is short (audit A4-M10)', async () => {
  mockQuote.mockImplementation(async () => {
    throw new TokenGasTooHigh(900_000n);
  });
  const hook = await sent();
  expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'gas' });
  expect(mockAuthorize).not.toHaveBeenCalled();
  expect(mockSign).not.toHaveBeenCalled();
});

describe('the network fee of a coupon (audit A4-L75)', () => {
  const quote = (maxFee: bigint) => ({ gas: 60000n, maxFeePerGas: maxFee / 60000n, maxPriorityFeePerGas: 1n, maxFee, likelyFee: (maxFee * 5n) / 6n });
  const LOW = 2n * 10n ** 14n;
  const HIGH = 225n * 10n ** 14n;
  const swipes = { perDay: 5, estimate: true };
  /** 3,000 USD for 1 ETH, 150 yen for 1 USD: 450,000 yen. */
  const PRICES = { ethUsd: 3000n * 10n ** 8n, eurUsd: 11n * 10n ** 7n, jpyUsd: 666_667n };
  const yen = (n: number): FeeCap => ({ currency: 'jpy', value: `${n}00000000` });
  const on = async (over: Partial<Parameters<typeof useCouponSend>[0]> = {}) => {
    const p = { ...props, ...swipes, order: `o${++orders}`, ...over };
    const hook = await renderHook(() => useCouponSend(p));
    await act(async () => {});
    return hook;
  };
  const go = (hook: Awaited<ReturnType<typeof on>>, proof?: ConfirmProof) =>
    act(async () => {
      await hook.result.current.send(proof);
    });
  beforeEach(() => {
    mockPrices.value = { ethUsd: null, eurUsd: null, jpyUsd: null };
    mockPrices.read = 0;
  });

  it('is there before the swipe; within the app’s number the swipe is enough, with no price read', async () => {
    mockQuote.mockImplementation(async () => quote(LOW));
    const hook = await on();
    expect(hook.result.current).toMatchObject({ fee: { maxFee: LOW }, feeError: false, question: 'クーポン 2 STAMP を配ります。', phase: { kind: 'idle' } });
    await go(hook, { via: 'swipe' });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockPrices.read).toBe(0);
  });

  it('over it, asks for Face ID or the PIN with the amount, inside the coupons a day too; turned down, nothing is signed', async () => {
    mockQuote.mockImplementation(async () => quote(HIGH));
    mockAuthorize.mockImplementation(async () => false);
    const hook = await on();
    await go(hook, { via: 'swipe' });
    expect(mockAuthorize.mock.calls).toEqual([['クーポン 2 STAMP を配ります。\nネットワーク手数料が、最大 0.0225 ETH かかります。']]);
    expect(mockSign).not.toHaveBeenCalled();
    expect(hook.result.current.phase).toEqual({ kind: 'idle' });
  });

  it('gone up between the card and the swipe, the fee signed is the one asked about, and the card shows it', async () => {
    mockQuote.mockImplementation(async () => quote(LOW));
    const hook = await on();
    mockQuote.mockImplementation(async () => quote(HIGH));
    mockAuthorize.mockImplementation(async () => false);
    await go(hook, { via: 'swipe' });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(hook.result.current.fee?.maxFee).toBe(HIGH);
  });

  it('a screen reader’s swipe is asked once, with the fee: again only when the fee it said has gone up since', async () => {
    mockQuote.mockImplementation(async () => quote(HIGH));
    const hook = await on();
    expect(hook.result.current.question).toBe('クーポン 2 STAMP を配ります。\nネットワーク手数料が、最大 0.0225 ETH かかります。');
    await go(hook, { via: 'assist', authed: true });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSign).toHaveBeenCalledTimes(1);

    const later = await on();
    mockQuote.mockImplementation(async () => quote(2n * HIGH));
    await go(later, { via: 'assist', authed: true });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
  });

  it('goes by the shop’s own cap for 「手数料はお店」 where it set one; asks too when no price of ETH is known', async () => {
    // At most 90 yen.
    mockQuote.mockImplementation(async () => quote(LOW));
    mockPrices.value = PRICES;
    await go(await on({ feeCap: yen(100) }), { via: 'swipe' });
    expect(mockAuthorize).not.toHaveBeenCalled();
    await go(await on({ feeCap: yen(50) }), { via: 'swipe' });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    mockPrices.value = { ethUsd: null, eurUsd: null, jpyUsd: null };
    await go(await on({ feeCap: yen(100) }), { via: 'swipe' });
    expect(mockAuthorize).toHaveBeenCalledTimes(2);
  });

  it('on Polygon it is told in POL', async () => {
    const polygon = { id: 'polygon', name: 'Polygon', chain: { id: 137 } } as unknown as Network;
    mockQuote.mockImplementation(async () => quote(3n * 10n ** 16n));
    await go(await on({ network: polygon }), { via: 'swipe' });
    expect(mockAuthorize).not.toHaveBeenCalled();
    mockQuote.mockImplementation(async () => quote(2n * 10n ** 18n));
    await go(await on({ network: polygon }), { via: 'swipe' });
    expect(mockAuthorize.mock.calls).toEqual([['クーポン 2 STAMP を配ります。\nネットワーク手数料が、最大 2 POL かかります。']]);
  });

  it('that cannot be worked out is said, and can be tried again; nothing is worked out where no coupon can go', async () => {
    mockQuote.mockImplementation(async () => {
      throw new Error('timeout');
    });
    const hook = await on();
    expect(hook.result.current).toMatchObject({ fee: null, feeError: true });
    mockQuote.mockImplementation(async () => quote(LOW));
    await act(async () => hook.result.current.estimateAgain());
    expect(hook.result.current).toMatchObject({ fee: { maxFee: LOW }, feeError: false });
    mockQuote.mockClear();
    await on({ estimate: false });
    await on({ to: null });
    expect(mockQuote).not.toHaveBeenCalled();
  });
});

describe('the line of the account’s transactions (audit R2-L19, M10)', () => {
  const line = () => getActivityStore().get();

  it('is written in the history and the activity list, with its number, hash and bytes, before it goes out', async () => {
    let atSend: unknown[] = [];
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      mockLine.historyAtSend = mockHistory.value.length;
      atSend = line();
      return HASH;
    });
    await sent();
    expect(mockLine.historyAtSend).toBe(1);
    expect(atSend).toMatchObject([{ state: 'sent', kind: 'coupon', fn: 'クーポン', nonce: 7, hashes: [HASH], raws: { [HASH]: RAW }, site: null }]);
    expect(line()[0]).toMatchObject({ state: 'sent', delivery: 'accepted' });
  });

  it('an answer of "nonce too low" (it went out through another endpoint) is not a failure: it is watched for by its hash', async () => {
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('nonce too low');
    });
    const hook = await sent();
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH });
    expect(mockHistory.value).toMatchObject([{ hash: HASH, status: 'confirmed' }]);
    expect(line()[0]).toMatchObject({ state: 'sent', hashes: [HASH], delivery: 'unknown' });
  });

  it('an answer that never comes back is not a failure either (audit M10)', async () => {
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('The request took too long to respond.');
    });
    const hook = await sent();
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH });
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockHistory.value).toHaveLength(1);
  });

  it('turned away by the endpoint (not enough to pay for it), did not go out: said so, and its number is free again', async () => {
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('insufficient funds for gas * price + value');
    });
    const hook = await sent();
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'fee' });
    expect(line()[0]).toMatchObject({ state: 'lost', hashes: [] });
    // Counted all the same (it was signed), and the next one takes the same number.
    expect(mockHistory.value).toMatchObject([{ hash: HASH, status: 'failed' }]);
    await sent();
    expect(mockSign.mock.calls.map((c) => c[1].nonce)).toEqual([7, 7]);
  });

  it('A4-I48: turned away for its fee (the block’s base fee went up), not for what the account holds: to be swiped again', async () => {
    mockClient.sendRawTransaction.mockImplementationOnce(async () => {
      throw new Error('max fee per gas less than block base fee');
    });
    const hook = await sent();
    expect(hook.result.current.phase).toEqual({ kind: 'failed', reason: 'send' });
    expect(line()[0]).toMatchObject({ state: 'lost', hashes: [] });
  });

  it('takes the next number while another transaction of the account is on its way, and does not wait for it', async () => {
    mockOutcome.mockImplementation(async () => 'pending');
    await sent();
    const SECOND = `0x${'ef'.repeat(32)}` as Hex;
    mockSign.mockImplementationOnce(async () => ({ raw: '0x02beef' as Hex, hash: SECOND }));
    mockOutcome.mockImplementation(async () => 'confirmed');
    // The chain has not counted the first yet: the line has.
    const hook = await sent();
    expect(mockSign.mock.calls.map((c) => c[1].nonce)).toEqual([7, 8]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: SECOND });
    // On another network the number is that network's own.
    mockSign.mockImplementationOnce(async () => ({ raw: '0x02cafe' as Hex, hash: `0x${'aa'.repeat(32)}` }));
    await sent({ network: { ...network, id: 'ethereum' } as Network });
    expect(mockSign.mock.calls[2][1]).toMatchObject({ nonce: 7 });
  });

  it('sent at the same moment as a site’s transaction, gets another number than it (audit R2-L19)', async () => {
    const OTHER = `0x${'ee'.repeat(32)}` as Hex;
    mockSign.mockImplementation(async (_w, p) => (p.tx.to === STAMP.address ? { raw: RAW, hash: HASH } : { raw: '0x02dead' as Hex, hash: OTHER }));
    const hook = await renderHook(() => useCouponSend({ ...props, order: `o${++orders}` }));
    await act(async () => {
      await Promise.all([
        hook.result.current.send(),
        sendNow({ signer: mockWallet as never, accountId: 'a1', from: ME, networkId: 'local', tx: { from: ME, to: ALICE, value: 1n }, fee: { gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 21000n, likelyFee: 1n }, fn: 'stake', site: 'example.org', kind: 'site' }),
      ]);
    });
    expect(mockSign.mock.calls.map((c) => c[1].nonce).sort()).toEqual([7, 8]);
    expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(2);
    expect(line().map((x) => x.nonce).sort()).toEqual([7, 8]);
  });

  it('looked at again while slow, sends the same bytes: never a second coupon', async () => {
    mockOutcome.mockImplementation(async () => 'pending');
    const hook = await sent();
    expect(hook.result.current.phase).toEqual({ kind: 'slow', hash: HASH });
    mockOutcome.mockImplementation(async () => 'confirmed');
    await act(async () => {
      await hook.result.current.send();
    });
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockClient.sendRawTransaction.mock.calls.map((c) => c[0].serializedTransaction)).toEqual([RAW, RAW]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH });
    expect(mockHistory.value).toHaveLength(1);
  });

  it('even from a new screen for the same payment', async () => {
    mockOutcome.mockImplementation(async () => 'pending');
    await sent({ order: 'the same' });
    mockOutcome.mockImplementation(async () => 'confirmed');
    const again = await sent({ order: 'the same' });
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(again.result.current.phase).toEqual({ kind: 'done', hash: HASH });
  });

  it('in a block already, is not sent again', async () => {
    mockOutcome.mockImplementation(async () => 'pending');
    const hook = await sent();
    mockClient.getTransactionReceipt.mockImplementation(async () => ({ status: 'success' }));
    mockOutcome.mockImplementation(async () => 'confirmed');
    await act(async () => {
      await hook.result.current.send();
    });
    expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(1);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH });
  });

  /** The first coupon of `sent()` has lost its number to another transaction, and the line has given it up. */
  const lostItsNumber = async () => {
    mockClient.getTransactionCount.mockImplementation(async ({ blockTag }) => (blockTag === 'latest' ? 8 : 8));
    // The RPC says plainly that it has no receipt, and the line has given it up after its looks (audit A2-L63). The
    // public RPCs, where the line asks them too (audit A2-L42), answer as the chain does: no receipt, the number used.
    const noneHere = async () => {
      throw Object.assign(new Error('not found'), { name: 'TransactionReceiptNotFoundError' });
    };
    mockClient.getTransactionReceipt.mockImplementation(noneHere);
    mockPublic.value = [{ getTransactionReceipt: noneHere, getTransactionCount: async () => 8 }];
    await act(async () => {
      for (let i = 0; i < 3; i++) await checkAll();
    });
  };

  it('whose number was taken by another transaction, is in no block, and is signed anew; the first is not counted', async () => {
    mockOutcome.mockImplementation(async () => 'pending');
    const hook = await sent();
    const SECOND = `0x${'ef'.repeat(32)}` as Hex;
    await lostItsNumber();
    expect(line()[0].state).toBe('lost');
    mockSign.mockImplementationOnce(async () => ({ raw: '0x02beef' as Hex, hash: SECOND }));
    mockOutcome.mockImplementation(async () => 'confirmed');
    // From the screen that came back after the lock, where another address was read: it goes where the first was to go (C364).
    const after = await renderHook(() => useCouponSend({ ...props, order: `o${orders}`, to: BOB }));
    await act(async () => {
      await after.result.current.send();
    });
    expect(mockSign).toHaveBeenCalledTimes(2);
    expect(mockSign.mock.calls[1][1]).toMatchObject({ nonce: 8, tx: { data: mockSign.mock.calls[0][1].tx.data } });
    expect(mockHistory.value).toMatchObject([
      { hash: SECOND, status: 'confirmed' },
      { hash: HASH, status: 'replaced' },
    ]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: SECOND });
  });

  it('so too on a full phone: it does not stand at 「配っています」 for good, with no way on (the phase outlives the screen, C364)', async () => {
    mockOutcome.mockImplementation(async () => 'pending');
    const hook = await sent();
    await lostItsNumber();
    mockFull.value = true;
    await act(async () => void (await hook.result.current.send()));
    expect(hook.result.current.phase).toEqual({ kind: 'slow', hash: HASH });
    expect(mockSign).toHaveBeenCalledTimes(1);
    // With room again, the second one goes out.
    mockFull.value = false;
    const SECOND = `0x${'ef'.repeat(32)}` as Hex;
    mockSign.mockImplementationOnce(async () => ({ raw: '0x02beef' as Hex, hash: SECOND }));
    mockOutcome.mockImplementation(async () => 'confirmed');
    await act(async () => void (await hook.result.current.send()));
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: SECOND });
  });
});

it('tells a coupon turned back in its block from one still on its way', async () => {
  mockOutcome.mockImplementation(async () => 'failed');
  expect((await sent()).result.current.phase).toEqual({ kind: 'reverted', hash: HASH });
  expect(mockHistory.value[0].status).toBe('failed');

  mockHistory.value = [];
  mockOutcome.mockImplementation(async () => 'pending');
  expect((await sent()).result.current.phase).toEqual({ kind: 'slow', hash: HASH });
  expect(mockHistory.value[0].status).toBe('pending');
});

it('C302: what came of it is said also when the phone is full and it cannot be written', async () => {
  mockOutcome.mockImplementation(async () => {
    mockFull.value = true;
    return 'confirmed';
  });
  expect((await sent()).result.current.phase).toEqual({ kind: 'done', hash: HASH });
  expect(mockHistory.value[0].status).toBe('pending');
});

it('does nothing without someone to send to', async () => {
  const hook = await sent({ to: null });
  expect(hook.result.current.phase).toEqual({ kind: 'idle' });
  expect(mockQuote).not.toHaveBeenCalled();
});

describe('the payer a coupon goes to (audit R2-L18)', () => {
  const kind = async (codes: (Hex | undefined | null)[], on = true) => {
    mockCodes.value = codes;
    const hook = await renderHook(() => usePayerKind(network, ALICE, on));
    await act(async () => {});
    return hook.result.current;
  };

  it('is a plain account when the RPCs find no code', async () => {
    expect(await kind([undefined, '0x'])).toBe('plain');
  });

  it('is not when any RPC finds code: a contract, or an account delegated by EIP-7702', async () => {
    expect(await kind([undefined, '0xef0100aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'])).toBe('code');
    expect(await kind([null, '0x6080'])).toBe('code');
  });

  it('is unknown when no RPC answers, and not asked when off', async () => {
    expect(await kind([null, null])).toBe('unknown');
    expect(await kind([undefined], false)).toBe('checking');
  });
});

describe('one coupon for a payment, also when the lock comes while it goes out (audit A4 J19)', () => {
  /** The endpoint answers only when it is told to. */
  const slowAnswer = () => {
    let answer: (r: Hex | Error) => void = () => {};
    mockClient.sendRawTransaction.mockImplementationOnce(() => new Promise<Hex>((ok, no) => (answer = (r) => (r instanceof Error ? no(r) : ok(r)))));
    return (r: Hex | Error = HASH) => act(async () => answer(r));
  };
  const at = async () => {
    const p = { ...props, order: `o${orders}`, perDay: 5 };
    return await renderHook(() => useCouponSend(p));
  };

  it('a swipe on the screen that comes back waits for the first, and signs nothing', async () => {
    orders += 1;
    const answer = slowAnswer();
    const before = await at();
    await act(async () => void before.result.current.send());
    expect(mockSign).toHaveBeenCalledTimes(1);
    await before.unmount();

    const after = await at();
    await act(async () => void after.result.current.send());
    expect(after.result.current.phase.kind).toBe('sending');
    await answer();
    await act(async () => {});
    expect(after.result.current.phase).toEqual({ kind: 'done', hash: HASH });
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockHistory.value).toHaveLength(1);
  });

  it('the first turned away by every endpoint: the swipe that waited signs its own', async () => {
    orders += 1;
    const answer = slowAnswer();
    const before = await at();
    await act(async () => void before.result.current.send());
    const after = await at();
    await act(async () => void after.result.current.send());
    await answer(new Error('insufficient funds for gas * price + value'));
    await act(async () => {});
    // One coupon for the payment: every screen that shows it says the same of it (C364).
    expect(before.result.current.phase).toEqual({ kind: 'done', hash: HASH });
    expect(after.result.current.phase).toEqual({ kind: 'done', hash: HASH });
    expect(mockSign).toHaveBeenCalledTimes(2);
  });

  describe('what the screen that comes back shows (audit A4 C364)', () => {
    const back = async (to: Address | null = null) => {
      const p = { ...props, order: `o${orders}`, perDay: 5, to };
      return await renderHook(() => useCouponSend(p));
    };

    it('the recipient of the signed coupon and how it goes on, with nothing sent or asked; another one read there changes nothing', async () => {
      orders += 1;
      const answer = slowAnswer();
      const before = await at();
      await act(async () => void before.result.current.send());
      await before.unmount();
      const after = await back(BOB);
      expect(after.result.current).toMatchObject({ to: ALICE, signed: true, phase: { kind: 'sending' } });
      await answer();
      await act(async () => {});
      expect(after.result.current).toMatchObject({ to: ALICE, signed: true, phase: { kind: 'done', hash: HASH } });
      expect((await back()).result.current).toMatchObject({ to: ALICE, phase: { kind: 'done' } });
      expect(mockSign).toHaveBeenCalledTimes(1);
      expect(mockAuthorize).not.toHaveBeenCalled();
      expect(mockClient.sendRawTransaction).toHaveBeenCalledTimes(1);
    });

    it('is told when it is signed only after it came back', async () => {
      orders += 1;
      let quoted: () => void = () => {};
      mockQuote.mockImplementationOnce(() => new Promise((ok) => (quoted = () => ok({ gas: 60000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 60000n }))));
      const before = await at();
      await act(async () => void before.result.current.send());
      await before.unmount();
      const after = await back();
      expect(after.result.current).toMatchObject({ to: null, signed: false, phase: { kind: 'preparing' } });
      await act(async () => quoted());
      await act(async () => {});
      expect(after.result.current).toMatchObject({ to: ALICE, signed: true, phase: { kind: 'done' } });
    });

    it('turned away by every endpoint: nobody is its recipient any more', async () => {
      orders += 1;
      mockClient.sendRawTransaction.mockImplementationOnce(async () => {
        throw new Error('insufficient funds for gas * price + value');
      });
      const before = await at();
      await act(async () => void (await before.result.current.send()));
      await before.unmount();
      expect((await back()).result.current).toMatchObject({ to: null, signed: false, phase: { kind: 'failed' } });
    });
  });
});

// Audit A4-J195: the card, and the PIN behind the swipe, left open for minutes.
describe('a fee that got old (audit A4-J195)', () => {
  const at = (base: bigint) => priced({ gas: 60_000n, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, maxFee: 0n, likelyFee: 0n, market: { baseFee: base, tip: 10n, tipCap: 20n } }, 1);
  let ms = 0;
  beforeEach(() => {
    ms = 1_000_000;
    setClockSource({ wall: () => Date.now(), mono: () => ({ boot: 'a', ms }) });
    markUnlocked(clockNow());
    mockQuote.mockImplementation(async () => at(100n));
  });
  afterEach(() => setClockSource(null));
  const signedCap = () => (mockSign.mock.calls[0][1] as unknown as { fee: FeeQuote }).fee.maxFeePerGas;
  const lateYes = (base: bigint) =>
    mockAuthorize.mockImplementationOnce(async () => {
      ms += 300_000;
      mockQuote.mockImplementation(async () => at(base));
      return true;
    });

  it('the question answered after minutes: the same fee while it is still enough', async () => {
    lateYes(105n);
    await sent();
    expect(signedCap()).toBe(130n);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
  });

  it('else the one of now, asked about only when it is high', async () => {
    lateYes(200n);
    await sent();
    expect(signedCap()).toBe(250n);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
  });

  it('high by then: asked with it, and a no sends nothing', async () => {
    const HUGE = 10n ** 18n;
    lateYes(HUGE);
    mockAuthorize.mockImplementationOnce(async () => false);
    const hook = await sent();
    expect(mockAuthorize).toHaveBeenCalledTimes(2);
    expect(mockAuthorize.mock.calls[1][0]).toContain('ネットワーク手数料が、最大');
    expect(mockSign).not.toHaveBeenCalled();
    expect(hook.result.current.phase).toEqual({ kind: 'idle' });
  });

  it('the card keeps up with the price while it waits, and keeps what it shows when nothing answers', async () => {
    jest.useFakeTimers();
    try {
      const p = { ...props, order: `o${++orders}`, perDay: 5, estimate: true };
      const hook = await renderHook(() => useCouponSend(p));
      await act(async () => {});
      expect(hook.result.current.fee?.maxFeePerGas).toBe(130n);
      const later = async () => {
        ms += 65_000;
        await act(async () => {
          jest.advanceTimersByTime(5_000);
        });
      };
      mockQuote.mockImplementation(async () => at(200n));
      await later();
      expect(hook.result.current.fee?.maxFeePerGas).toBe(250n);
      mockQuote.mockImplementation(async () => {
        throw new Error('offline');
      });
      await later();
      expect(hook.result.current).toMatchObject({ feeError: false, fee: { maxFeePerGas: 250n } });
      await hook.unmount();
    } finally {
      jest.useRealTimers();
    }
  });
});
