/**
 * A2-M8 (docs/security/AUDIT_2026-12-11.md; PoC docs/security/poc/2026-12-11/tests/F02-02-code/tokenForms.poc.test.ts,
 * turned around): DAI's push and move, transferAndCall, approveAndCall and authorizeOperator are held to the rules of
 * the send, the move or the allowance they are. They count toward 送金認証の設定 (and are reserved while
 * they wait, M11: the same rows), a move out of the holding is confirmed whatever its amount (H2; but not under
 * 「たしかめない」, D27 of 2026-12-25), an unlimited allowance is confirmed whatever the setting (M8), and a small send of
 * a listed token goes as a transfer of it goes. DAI and LINK
 * are listed here as tokens the owner added, with 100 of each going with the swipe alone in 24 hours. The real
 * decoder, authPolicy and requestFlow.
 */
import { encodeFunctionData, erc20Abi, getAddress, maxUint256, parseAbi, type Hex } from 'viem';

import { decodeTransaction, riskOf, type Decoded } from '@/core/decode/decode';
import { clockNow } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';
import { allowanceExcess, type SiteAuth } from '@/core/provider/authPolicy';

import { confirmation, spendRows } from '../requestFlow';
import { releaseAll } from '../reserved';
import { markUnlocked } from '../unlockClock';

// Public development addresses (Hardhat/Foundry), well-known token contracts and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
const LINK = getAddress('0x514910771AF9Ca656af840dff83E8264EcF986CA');
const UNLISTED = getAddress('0x00000000000000000000000000000000000000cc');
const E18 = 10n ** 18n;
const ALL = 50_000n * E18;

let mockSiteAuth: SiteAuth = 'never';
let mockHistory: SendRecord[] = [];
jest.mock('../chainState', () => ({
  getClient: () => ({}),
  getHistoryStore: () => ({ get: () => mockHistory, update: (fn: (l: SendRecord[]) => SendRecord[]) => (mockHistory = fn(mockHistory)) }),
}));
jest.mock('../protectedStores', () => ({
  getContactsStore: () => ({ get: () => [] }),
  getLimitsStore: () => ({ get: () => ({ 'ethereum:DAI-0x6B17': (100n * 10n ** 18n).toString(), 'ethereum:LINK-0x5149': (100n * 10n ** 18n).toString() }) }),
  getSiteAuthStore: () => ({ get: () => mockSiteAuth }),
}));
jest.mock('../tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:DAI-0x6B17', address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', symbol: 'DAI', decimals: 18 },
    { id: 'ethereum:LINK-0x5149', address: '0x514910771AF9Ca656af840dff83E8264EcF986CA', symbol: 'LINK', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));

const abi = parseAbi([
  'function push(address usr, uint256 wad)',
  'function move(address src, address dst, uint256 wad)',
  'function transferAndCall(address to, uint256 value, bytes data)',
  'function approveAndCall(address spender, uint256 value, bytes data)',
  'function authorizeOperator(address operator)',
]);
const call = (to: string, fn: string, args: readonly unknown[]) => decodeTransaction({ to, data: encodeFunctionData({ abi, functionName: fn, args } as never) as Hex });
const transfer = (token: string, amount: bigint) => decodeTransaction({ to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [ATTACKER, amount] }) });

/** What web.tsx approve() does after the swipe. */
const decide = (decoded: Decoded, policy: SiteAuth) => {
  mockSiteAuth = policy;
  return confirmation({ decoded, saw: { told: true, alike: false }, isTransaction: true, networkId: 'ethereum', plain: 'サイトの依頼を確認します。' });
};
const ctx = () => ({
  tokens: [
    { id: 'ethereum:DAI-0x6B17', address: DAI as string },
    { id: 'ethereum:LINK-0x5149', address: LINK as string },
  ],
  limits: { 'ethereum:DAI-0x6B17': (100n * E18).toString(), 'ethereum:LINK-0x5149': (100n * E18).toString() },
  history: [] as SendRecord[],
  contacts: [],
  now: clockNow(),
});

beforeEach(() => {
  markUnlocked(clockNow());
  mockHistory = [];
  releaseAll();
});

describe('A2-M8: counted toward 送金認証の設定 (and reserved while waiting, M11)', () => {
  it('DAI push(attacker, all) and move(me, attacker, all) are one counted send each, as transfer and transferFrom are', () => {
    for (const d of [call(DAI, 'push', [ATTACKER, ALL]), call(DAI, 'move', [ME, ATTACKER, ALL])]) {
      expect(spendRows({ from: ME, networkId: 'ethereum', decoded: d }, '0x01')).toEqual([
        expect.objectContaining({ tokenId: 'ethereum:DAI-0x6B17', from: ME, to: ATTACKER, amount: ALL.toString(), status: 'pending' }),
      ]);
    }
    // Someone else's tokens moved with an allowance given to the owner do not leave the owner's holding.
    expect(spendRows({ from: ME, networkId: 'ethereum', decoded: call(DAI, 'move', [ATTACKER, ME, ALL]) }, '0x02')).toEqual([]);
  });

  it('LINK transferAndCall is a counted send, and a bounded approveAndCall a counted allowance', () => {
    expect(spendRows({ from: ME, networkId: 'ethereum', decoded: call(LINK, 'transferAndCall', [ATTACKER, 7n * E18, '0x']) }, '0x03')).toEqual([
      expect.objectContaining({ tokenId: 'ethereum:LINK-0x5149', to: ATTACKER, amount: (7n * E18).toString() }),
    ]);
    const rows = spendRows({ from: ME, networkId: 'ethereum', decoded: call(LINK, 'approveAndCall', [ATTACKER, 7n * E18, '0x']) }, '0x04');
    expect(rows).toEqual([expect.objectContaining({ tokenId: 'ethereum:LINK-0x5149', to: ATTACKER, amount: (7n * E18).toString(), kind: 'allowance' })]);
  });
});

describe('A2-M8: confirmed as the send, move or allowance they are', () => {
  it('a move out of the holding is red (H2), as transferFrom is, and asks by the choice: a known amount (D27 of 2026-12-25)', () => {
    const d = call(DAI, 'move', [ME, ATTACKER, ALL]);
    expect(riskOf(d)).toBe('danger');
    for (const p of ['always', 'money', 'large'] as SiteAuth[]) expect(decide(d, p).ask).toBe(true);
    expect(decide(d, 'never').ask).toBe(false);
  });

  it('under たしかめない, approveAndCall(max) and authorizeOperator are unlimited allowances: always confirmed, and named (M8)', () => {
    for (const d of [call(LINK, 'approveAndCall', [ATTACKER, maxUint256, '0x']), call(LINK, 'authorizeOperator', [ATTACKER])]) {
      expect(allowanceExcess(d, ctx())).toBe('unlimited');
      expect(decide(d, 'never')).toEqual({ ask: true, question: 'LINK を全部、0xBAd0…0Bad が使える許可を出します。' });
    }
  });

  it('a bounded approveAndCall past the amount asks (M8), but not under たしかめない (D26); within it, it goes as approve does', () => {
    const over = call(LINK, 'approveAndCall', [ATTACKER, 1_000n * E18, '0x']);
    expect(allowanceExcess(over, ctx())).toBe('over');
    expect(decide(over, 'large')).toEqual({ ask: true, question: '1,000 LINK まで、0xBAd0…0Bad が使える許可を出します。' });
    expect(decide(over, 'never').ask).toBe(false);
    expect(decide(call(LINK, 'approveAndCall', [ATTACKER, 5n * E18, '0x']), 'large').ask).toBe(false);
  });

  it('under 金額をこえる送金, a push past the amount asks and a small one goes with the swipe, as a transfer of the same', () => {
    expect(decide(call(DAI, 'push', [ATTACKER, ALL]), 'large')).toEqual({ ask: true, question: 'サイトの依頼を確認します。' });
    expect(decide(transfer(DAI, ALL), 'large')).toEqual({ ask: true, question: 'サイトの依頼を確認します。' });
    expect(decide(call(DAI, 'push', [ATTACKER, 5n * E18]), 'large').ask).toBe(false);
    expect(decide(transfer(DAI, 5n * E18), 'large').ask).toBe(false);
    // Of a token the wallet does not list: the unregistered question, as for transfer.
    expect(decide(call(UNLISTED, 'transferAndCall', [ATTACKER, 1n, '0x']), 'large')).toEqual({ ask: true, question: '未登録のトークン を送ります。' });
  });
});
