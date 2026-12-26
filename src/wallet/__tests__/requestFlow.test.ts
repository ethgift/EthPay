import { encodeFunctionData, parseAbi, type Hex } from 'viem';

import { decodeTransaction } from '@/core/decode/decode';
import { clockNow } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';
import type { SiteAuth } from '@/core/provider/authPolicy';

import { confirmation, recordSent } from '../requestFlow';
import { markUnlocked } from '../unlockClock';

const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SPENDER = '0x1111111111111111111111111111111111111111';
const HASH = `0x${'ab'.repeat(32)}` as Hex;

let mockHistory: SendRecord[] = [];
let mockSiteAuth: SiteAuth = 'large';
let mockChanged = false;

jest.mock('../chainState', () => ({
  getClient: () => ({}),
  getHistoryStore: () => ({
    get: () => mockHistory,
    changedWithin: () => mockChanged,
    update: (fn: (l: SendRecord[]) => SendRecord[]) => (mockHistory = fn(mockHistory)),
  }),
}));
jest.mock('../protectedStores', () => ({
  getContactsStore: () => ({ get: () => [] }),
  getLimitsStore: () => ({ get: () => ({ 'local:JPYC': (1000n * 10n ** 18n).toString() }) }),
  getSiteAuthStore: () => ({ get: () => mockSiteAuth }),
}));
jest.mock('../tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'local:JPYC', address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', symbol: 'JPYC', decimals: 18 },
    { id: 'local:ETH', address: null, symbol: 'ETH', decimals: 18 },
    // One the owner added.
    { id: 'local:0x7777777777777777777777777777777777777777', network: 'local', address: '0x7777777777777777777777777777777777777777', symbol: 'OWN\u202e', decimals: 6 },
  ],
}));
jest.mock('@/core/tokens/transfer', () => ({
  waitForOutcome: jest.fn(async () => 'confirmed'),
}));

const word = (v: string | bigint) => (typeof v === 'bigint' ? v.toString(16) : v.slice(2).toLowerCase()).padStart(64, '0');
const approve = (token: string, amount: bigint) => decodeTransaction({ to: token, data: `0x095ea7b3${word(SPENDER)}${word(amount)}` });
const transfer = (token: string, amount: bigint) => decodeTransaction({ to: token, data: `0xa9059cbb${word(SPENDER)}${word(amount)}` });
const other = decodeTransaction({ to: SPENDER, data: '0x12345678' });

/** What txActivity does with a site's transaction as it writes it down, before it goes (sendNow's `record`). */
const send = async (decoded: ReturnType<typeof decodeTransaction>) => {
  recordSent({ account: { id: 'a', address: ME }, networkId: 'local', decoded }, HASH);
  return HASH;
};

beforeEach(() => {
  // Unlocked a moment ago, with the clock untouched since (see spending.test.ts for the other case).
  markUnlocked(clockNow());
  mockHistory = [];
  mockSiteAuth = 'large';
  mockChanged = false;
});

describe('after the swipe: is Face ID or the PIN asked for?', () => {
  // (The sheet could tell what each is, and nobody in it looks like an address that is known.)
  const saw = { told: true, alike: false };
  const ask = (decoded: ReturnType<typeof decodeTransaction>) => confirmation({ decoded, isTransaction: true, networkId: 'local', plain: 'plain', saw });

  it('follows 送金認証の設定 for sends and allowances of a listed token', () => {
    expect(ask(transfer(JPYC, 10n ** 18n))).toEqual({ ask: false, question: 'plain' });
    expect(ask(transfer(JPYC, 2000n * 10n ** 18n)).ask).toBe(true);
    expect(ask(approve(JPYC, 10n ** 18n)).ask).toBe(false);
    expect(ask(approve(JPYC, 2000n * 10n ** 18n)).ask).toBe(true);
  });

  it('L5, A4-I26: an allowance always says how much it lets the spender use (as the owner may have lowered it), and who that is', () => {
    expect(ask(approve(JPYC, 2000n * 10n ** 18n)).question).toBe('2,000 JPYC まで、0x1111…1111 が使える許可を出します。');
    expect(ask(approve(JPYC, 2n ** 256n - 1n)).question).toBe('JPYC を全部、0x1111…1111 が使える許可を出します。');
    expect(ask(approve(SPENDER, 2n ** 256n - 1n)).question).toBe('未登録のトークン 全部 を、0x1111…1111 が動かせる許可を出します。');
  });

  it('A4-C313: 「たしかめない」 asks about every send too, for 24 hours after the history was changed and after the clock was set', () => {
    mockSiteAuth = 'never';
    const small = transfer(JPYC, 1n);
    const coin = decodeTransaction({ to: SPENDER, value: 1n });
    const inside = decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), args: [[`0xa9059cbb${word(SPENDER)}${word(1n)}`]] }) });
    const withCoin = decodeTransaction({ to: SPENDER, value: 1n, data: '0x12345678' });
    const sends = [small, coin, inside, withCoin];
    expect(sends.map((d) => ask(d).ask)).toEqual([false, false, false, false]);
    mockChanged = true;
    expect(sends.map((d) => ask(d).ask)).toEqual([true, true, true, true]);
    // A call that sends nothing, and a signature, go by the owner's choice as before.
    expect(ask(other).ask).toBe(false);
    expect(confirmation({ decoded: { kind: 'message', text: 'hi' }, isTransaction: false, networkId: 'local', plain: 'plain', saw }).ask).toBe(false);
    mockChanged = false;
    const at = clockNow();
    markUnlocked({ ...at, wall: at.wall - 25 * 3_600_000 });
    expect(ask(small).ask).toBe(true);
    markUnlocked(at);
    expect(ask(small).ask).toBe(false);
  });

  it('asks about a call it cannot size and an unlisted token, but not under たしかめない; about an unlimited allowance and what cannot be read there too (D27)', () => {
    expect(ask(other)).toEqual({ ask: true, question: 'plain' });
    expect(ask(transfer(SPENDER, 1n))).toEqual({ ask: true, question: '未登録のトークン を送ります。' });
    expect(ask(approve(SPENDER, 1n))).toEqual({ ask: true, question: '未登録のトークン を、0x1111…1111 が動かせる許可を出します。' });
    mockSiteAuth = 'never';
    expect([other, transfer(SPENDER, 1n), approve(SPENDER, 1n)].map((d) => ask(d).ask)).toEqual([false, false, false]);
    expect(ask(approve(JPYC, 2n ** 256n - 1n)).ask).toBe(true);
    expect(confirmation({ decoded: undefined, isTransaction: false, networkId: 'local', plain: 'plain', saw }).ask).toBe(true);
    // What the sheet could not tell; and nothing said of what it saw counts as that.
    for (const seen of [{ told: false, alike: false }, undefined]) expect(confirmation({ decoded: transfer(JPYC, 1n), isTransaction: true, networkId: 'local', plain: 'plain', saw: seen }).ask).toBe(true);
  });
});

describe('keeping the record of what a transaction sends', () => {
  it('keeps a send, and an allowance marked as one, so both count toward the 24-hour amount', async () => {
    expect(await send(transfer(JPYC, 5n))).toBe(HASH);
    expect(mockHistory).toHaveLength(1);
    expect(mockHistory[0]).toMatchObject({ hash: HASH, network: 'local', tokenId: 'local:JPYC', from: ME, to: SPENDER, amount: '5' });
    expect(mockHistory[0].kind).toBeUndefined();
    // A site's send is marked so: its recipient is not counted as someone the owner sent to (audit A2-L2, D126).
    expect(mockHistory[0].fromSite).toBe(true);
    mockHistory = [];
    await send(approve(JPYC, 7n));
    expect(mockHistory[0]).toMatchObject({ tokenId: 'local:JPYC', to: SPENDER, amount: '7', kind: 'allowance' });
    expect(mockHistory[0].named).toBeUndefined();
    // Of an added token its name and decimals are kept, for when it is off the list (audit A4-J200).
    mockHistory = [];
    await send(transfer('0x7777777777777777777777777777777777777777', 9n));
    expect(mockHistory[0]).toMatchObject({ amount: '9', named: { symbol: 'OWN', decimals: 6 } });
  });

  it('keeps no record of other calls, unlisted tokens, or nothing moved', async () => {
    await send(other);
    await send(transfer(SPENDER, 5n));
    await send(approve(JPYC, 0n));
    await send(undefined as never);
    expect(mockHistory).toEqual([]);
  });
});
