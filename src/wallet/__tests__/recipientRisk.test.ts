/**
 * Who a site's request pays (audit M16): someone the owner does not know turns the sheet yellow, an address that looks
 * like a known one without being it turns it red, and is confirmed with Face ID or the PIN whatever the amount, as in the
 * app's own send, and whatever is chosen in Settings: 「似ているアドレスへの送金」 there (the owner's decision D28 of
 * 2026-12-26; for a day, D27, not under 「たしかめない」).
 */
import { encodeFunctionData, erc20Abi, getAddress, parseAbi, type Address, type Hex } from 'viem';

import { decodeTransaction, riskOf, type Decoded } from '@/core/decode/decode';
import type { SendRecord } from '@/core/history/history';

import { confirmation, RECIPIENT_RISK, recipientRisk } from '../requestFlow';
import { markUnlocked } from '../unlockClock';
import { clockNow } from '@/core/guard/clock';

let mockSiteAuth: 'large' | 'never' = 'large';
jest.mock('../chainState', () => ({ getClient: () => ({}), getHistoryStore: () => ({ get: () => [] }) }));
jest.mock('../protectedStores', () => ({
  getContactsStore: () => ({ get: () => [] }),
  getLimitsStore: () => ({ get: () => ({ 'local:JPYC': (1000n * 10n ** 18n).toString() }) }),
  getSiteAuthStore: () => ({ get: () => mockSiteAuth }),
}));
jest.mock('../tokenState', () => ({
  allTokens: () => [{ id: 'local:JPYC', address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', symbol: 'JPYC', decimals: 18 }],
}));

// Public development addresses (Hardhat/Foundry), no real funds; FAKE is made up: the same head and tail as REAL.
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const REAL = getAddress('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc');
const FAKE = getAddress(`0x3c44${'d'.repeat(32)}93bc`);
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const pay = (to: Address) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, 10n ** 18n] }) });
// 1,000 JPYC: a send that makes someone known (KNOWN_AFTER, D126).
const sentTo = (to: Address): SendRecord => ({ hash: `0x${'11'.repeat(32)}`, network: 'local', tokenId: 'local:JPYC', from: ME, to, amount: String(1000n * 10n ** 18n), at: 1, status: 'confirmed' });
const nobody = { contacts: [], history: [], own: [] };

beforeEach(() => markUnlocked(clockNow()));

/** Whether a payment asks, by 送金認証の設定 (1,000 JPYC there) and with 「たしかめない」, as web.tsx decides after the swipe. */
const asks = (decoded: Decoded, alike: boolean): [large: boolean, never: boolean] => {
  const under = (policy: typeof mockSiteAuth) => {
    mockSiteAuth = policy;
    return confirmation({ decoded, saw: { told: true, alike }, isTransaction: true, networkId: 'local', plain: 'plain' }).ask;
  };
  return [under('large'), under('never')];
};

describe('recipientRisk (audit M16)', () => {
  it('first: someone never sent to, nor in the address book, nor one of the own accounts', () => {
    expect(recipientRisk(pay(REAL), nobody)).toBe('first');
    expect(RECIPIENT_RISK.first).toBe('caution');
  });

  it('known: a contact, an own account, or someone sent to before', () => {
    expect(recipientRisk(pay(REAL), { ...nobody, contacts: [{ address: REAL, name: 'お店' }] })).toBe('known');
    expect(recipientRisk(pay(REAL), { ...nobody, own: [{ address: REAL, name: 'サブ' }] })).toBe('known');
    expect(recipientRisk(pay(REAL), { ...nobody, history: [sentTo(REAL)] })).toBe('known');
  });

  // A send to the account that signs, beside anything else, is on no sheet: it made one red without a word why.
  it('what a multicall sends to the owner beside other calls is no reason for a colour', () => {
    const transfer = (to: Address) => encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, 5n] });
    const approve = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [REAL, 5n] });
    const both = (...calls: Hex[]) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: parseAbi(['function multicall(bytes[])']), args: [calls] }) });
    // While the accounts are still being checked, and one that looks like this one was warned about before.
    const from = { ...nobody, self: ME as Address, warned: [[ME as Address, getAddress(`0x7099${'d'.repeat(32)}79c8`)]] as const };
    expect(recipientRisk(both(transfer(ME as Address), approve), from)).toBe('known');
    expect(recipientRisk(both(transfer(REAL), approve), from)).toBe('first');
    expect(recipientRisk(both(transfer(ME as Address), transfer(FAKE)), { ...from, history: [sentTo(REAL)] })).toBe('lookalike');
  });

  it('lookalike: the same head and tail as someone sent to, and so red, and confirmed whatever the amount', () => {
    const decoded = pay(FAKE);
    const kind = recipientRisk(decoded, { ...nobody, history: [sentTo(REAL)] });
    expect(kind).toBe('lookalike');
    // The decoder alone sees nothing wrong with it (riskOf is left as it is): the sheet draws by the stronger.
    expect(riskOf(decoded)).toBe('safe');
    expect(RECIPIENT_RISK[kind]).toBe('danger');
    expect(asks(decoded, true)).toEqual([true, true]);
    // The same payment to someone known goes with the swipe alone, being within the amount.
    expect(asks(pay(REAL), false)).toEqual([false, false]);
  });

  it('lookalike: a contact too, when it looks like someone sent to, and the one sent to as well (audit A2-M5)', () => {
    const o = { ...nobody, contacts: [{ address: FAKE, name: '相手 1' }], history: [sentTo(REAL)] };
    for (const to of [FAKE, REAL]) {
      const decoded = pay(to);
      expect(recipientRisk(decoded, o)).toBe('lookalike');
      expect(asks(decoded, true)).toEqual([true, true]);
    }
  });

  it('a request that pays no one is not judged by it, but for somebody who only looks like one the owner knows', () => {
    const approve = (to: Address) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [to, 1n] }) });
    expect(recipientRisk(approve(REAL), nobody)).toBe('known');
    expect(recipientRisk(approve(REAL), { ...nobody, history: [sentTo(REAL)] })).toBe('known');
    expect(recipientRisk(approve(FAKE), { ...nobody, history: [sentTo(REAL)] })).toBe('lookalike');
  });
});
