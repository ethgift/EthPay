/**
 * M8 (docs/security/AUDIT_2026-12-09.md; PoC docs/security/poc/tests/ts/signing/core.poc.test.ts, "M8", turned
 * around): JPYC approve(attacker, 2^128-1) was a yellow, bounded allowance, and under 「たしかめない」 it went with the
 * swipe alone. Now an allowance that is unlimited or past its token's 送金認証の設定 (with the last 24
 * hours, the site's waiting transactions too) asks Face ID or the PIN whoever is allowed (the owner's decision of
 * 2026-12-11). Not under 「たしかめない」, where only an unlimited one asks (the owner's decision D26 of
 * 2026-12-25: the PoC goes with the swipe alone there, and the owner knows). The real confirmation() that web.tsx and
 * extensions call.
 */
import { encodeFunctionData, getAddress, parseAbi, type Address } from 'viem';

import { decodeTransaction, riskOf, type Decoded } from '@/core/decode/decode';
import { clockNow } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';
import type { SiteAuth } from '@/core/provider/authPolicy';

import { confirmation } from '../requestFlow';
import { releaseAll, reserve } from '../reserved';
import { markUnlocked } from '../unlockClock';

const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29' as Address;
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const E18 = 10n ** 18n;

let mockSiteAuth: SiteAuth = 'large';
let mockHistory: SendRecord[] = [];
const mockContacts: { id: string; address: string; name: string; trusted: boolean }[] = [];
jest.mock('../chainState', () => ({
  getClient: () => ({}),
  getHistoryStore: () => ({ get: () => mockHistory, update: (fn: (l: SendRecord[]) => SendRecord[]) => (mockHistory = fn(mockHistory)) }),
}));
// 10,000 JPYC goes with the swipe alone in 24 hours.
jest.mock('../protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts }),
  getLimitsStore: () => ({ get: () => ({ 'ethereum:JPYC': (10_000n * 10n ** 18n).toString() }) }),
  getSiteAuthStore: () => ({ get: () => mockSiteAuth }),
}));
jest.mock('../tokenState', () => ({
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));

const erc20 = parseAbi(['function approve(address,uint256)']);
const approve = (amount: bigint, spender: Address = ATTACKER) =>
  decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20, functionName: 'approve', args: [spender, amount] }) });
/** What web.tsx approve() does after the swipe. */
const asks = (decoded: Decoded, policy: SiteAuth = mockSiteAuth) => {
  mockSiteAuth = policy;
  return confirmation({ decoded, saw: { told: true, alike: false }, isTransaction: true, networkId: 'ethereum', plain: 'サイトの依頼を確認します。' }).ask;
};
const sent = (amount: bigint, to: Address): SendRecord => {
  const now = clockNow();
  return { hash: `0x${'01'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: ATTACKER, to, amount: amount.toString(), at: now.wall, stamp: now, status: 'confirmed' };
};

beforeEach(() => {
  markUnlocked(clockNow());
  mockSiteAuth = 'large';
  mockHistory = [];
  mockContacts.length = 0;
  releaseAll();
});

describe('M8: an allowance past the amount, or unlimited, asks', () => {
  it('the PoC: JPYC approve(attacker, 2^128-2) stays yellow, and asks under every setting but たしかめない (D26)', () => {
    const d = approve(2n ** 128n - 2n);
    expect(riskOf(d)).toBe('caution');
    for (const p of ['always', 'money', 'large'] as SiteAuth[]) expect(asks(d, p)).toBe(true);
    expect(asks(d, 'never')).toBe(false);
  });

  it('one unit more, the largest of a uint128, is unlimited: red, and it asks under たしかめない too; so is that of a uint96', () => {
    for (const d of [2n ** 128n - 1n, 2n ** 128n, 2n ** 96n - 1n].map((x) => approve(x))) {
      expect(riskOf(d)).toBe('danger');
      for (const p of ['always', 'money', 'large', 'never'] as SiteAuth[]) expect(asks(d, p)).toBe(true);
    }
  });

  it('to a 「認証なしOK」 spender too (the setting and the address book do not let it through)', () => {
    mockContacts.push({ id: 'c', address: ATTACKER, name: '取引先', trusted: true });
    expect(asks(approve(20_000n * E18), 'large')).toBe(true);
    expect(asks(approve(20_000n * E18), 'money')).toBe(true);
    // Within the amount, the rule for 「認証なしOK」 people stands as before.
    expect(asks(approve(1_000n * E18), 'large')).toBe(false);
  });

  it('up to the amount it is the swipe alone, and with たしかめない past it too', () => {
    expect(asks(approve(10_000n * E18))).toBe(false);
    expect(asks(approve(10_000n * E18 + 1n))).toBe(true);
    expect(asks(approve(10_000n * E18 + 1n), 'never')).toBe(false);
  });

  it('counts the last 24 hours, and the site\'s transactions waiting their turn', () => {
    mockHistory = [sent(9_000n * E18, getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'))];
    expect(asks(approve(1_000n * E18))).toBe(false);
    expect(asks(approve(1_001n * E18))).toBe(true);
    mockHistory = [];
    reserve('w1', [{ ...sent(9_500n * E18, ATTACKER), kind: 'allowance' }]);
    expect(asks(approve(600n * E18))).toBe(true);
    expect(asks(approve(500n * E18))).toBe(false);
  });

  it('with the clock set since the unlock (the window not trusted), any allowance of something asks', () => {
    markUnlocked({ ...clockNow(), wall: clockNow().wall - 25 * 3_600_000 });
    expect(asks(approve(1n))).toBe(true);
    // (Of nothing too, as every transaction does then: it says nothing about its size.)
    expect(asks(approve(0n))).toBe(true);
    // What the app says then is that it asks about every send: with たしかめない an allowance is none.
    expect(asks(approve(1n), 'never')).toBe(false);
  });

  it('an allowance the owner lowered on the sheet is judged as lowered (web.tsx passes it so)', () => {
    const shown = approve(2n ** 256n - 1n);
    const lowered = { ...(shown as Extract<Decoded, { kind: 'approve' }>), amount: 5_000n * E18, unlimited: false };
    // (The sheet is still red for what the site asked for; that asks nothing by itself: D27 of 2026-12-25.)
    expect([asks(shown), asks(lowered), asks({ ...lowered, amount: 10_001n * E18 })]).toEqual([true, false, true]);
    for (const p of ['always', 'money', 'large', 'never'] as SiteAuth[]) expect(asks(shown, p)).toBe(true);
  });
});
