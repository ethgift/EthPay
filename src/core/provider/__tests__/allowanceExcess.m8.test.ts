/**
 * M8 (docs/security/AUDIT_2026-12-09.md; PoC docs/security/poc/tests/ts/signing/core.poc.test.ts, "M8"): an approve
 * just under 2^128 (or far above anything the owner holds) was a bounded, yellow allowance, measured like a send to
 * the spender: so under 「たしかめない」, or to a 「認証なしOK」 spender, it went with the swipe alone. The owner's
 * decision of 2026-12-11: no fixed threshold and no balance read; an allowance that is unlimited, or more than its
 * token's 送金認証の設定 (with the last 24 hours), is confirmed: always, and since the owner's decision D26 of 2026-12-25
 * under every choice but 「たしかめない」, where only an unlimited one is (alwaysAsked). These are the rule itself.
 */
import { encodeFunctionData, erc20Abi, parseAbi, type Address } from 'viem';

import type { Contact } from '@/core/contacts/contacts';
import { decodeTransaction, decodeTypedData, PERMIT2, type Decoded } from '@/core/decode/decode';
import type { SendRecord } from '@/core/history/history';
import type { Limits } from '@/core/limits/limits';
import { typesOf } from '@/test/signatures';

import { allowanceExcess, alwaysAsked, needsAuth, type SiteAuth } from '../authPolicy';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const FRIEND = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const ATTACKER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const COINU = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512' as Address;
const OTHER = '0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0' as Address;
const H = 3_600_000;
const now = { wall: 100 * H, boot: 'a1', ms: 100 * H };
const E18 = 10n ** 18n;

const tokens = [
  { id: 'local:ETH', address: null },
  { id: 'local:JPYC', address: JPYC },
  { id: 'local:COINU', address: COINU },
];
/** 10,000 JPYC with the swipe alone; COINU left at 0 (every time). */
const limits: Limits = { 'local:JPYC': (10_000n * E18).toString() };
/** The attacker is in the address book as 「認証なしOK」 (say, after a trade). */
const trustedAttacker: Contact[] = [{ id: 'c', address: ATTACKER, name: '取引先', icon: 'shop', color: 'blue', trusted: true, createdAt: 0 }];
const sent = (amount: bigint, hoursAgo: number, to = FRIEND): SendRecord => ({
  hash: `0x${String(hoursAgo).padStart(64, '0')}`,
  network: 'local',
  tokenId: 'local:JPYC',
  from: ME,
  to,
  amount: amount.toString(),
  at: now.wall - hoursAgo * H,
  stamp: { ...now, wall: now.wall - hoursAgo * H, ms: now.ms - hoursAgo * H },
  status: 'confirmed',
});
const excess = (d: Decoded, over: { history?: SendRecord[]; contacts?: Contact[]; limits?: Limits } = {}) =>
  allowanceExcess(d, { tokens, limits: over.limits ?? limits, history: over.history ?? [], contacts: over.contacts ?? [], now });

const erc20 = parseAbi(['function approve(address,uint256)', 'function increaseAllowance(address,uint256)']);
const approve = (amount: bigint, token: Address = JPYC, spender = ATTACKER) =>
  decodeTransaction({ to: token, data: encodeFunctionData({ abi: erc20, functionName: 'approve', args: [spender, amount] }) });

describe('M8: which allowances are past their amount', () => {
  it('the PoC: JPYC approve(attacker, 2^128-2) is bounded to the decoder, and far past the amount', () => {
    const d = approve(2n ** 128n - 2n);
    expect(d).toMatchObject({ kind: 'approve', unlimited: false });
    expect(excess(d)).toBe('over');
    // To a 「認証なしOK」 spender too: sizeRequest would not count it, this does.
    expect(excess(d, { contacts: trustedAttacker })).toBe('over');
  });

  it('the max-uint forms are unlimited: of a uint96 (UNI and COMP keep an allowance in one), of a uint128 and all above', () => {
    for (const most of [2n ** 96n - 1n, 2n ** 128n - 1n, 2n ** 128n, 2n ** 160n - 1n]) expect(excess(approve(most))).toBe('unlimited');
    for (const amount of [2n ** 96n - 2n, 2n ** 96n]) expect(excess(approve(amount))).toBe('over');
    expect(excess(approve(2n ** 256n - 1n))).toBe('unlimited');
    expect(excess(approve(2n ** 256n - 1n, OTHER))).toBe('unlimited');
  });

  it('at or under the amount nothing is forced; one more is', () => {
    expect(excess(approve(10_000n * E18))).toBeNull();
    expect(excess(approve(10_000n * E18 + 1n))).toBe('over');
  });

  it('with the last 24 hours, as a send is counted (sends to 「認証なしOK」 people left out, as there)', () => {
    expect(excess(approve(2_000n * E18), { history: [sent(9_000n * E18, 2)] })).toBe('over');
    expect(excess(approve(2_000n * E18), { history: [sent(9_000n * E18, 25)] })).toBeNull();
    expect(excess(approve(2_000n * E18), { history: [sent(9_000n * E18, 2, ATTACKER)], contacts: trustedAttacker })).toBeNull();
    // An earlier allowance counts like a send.
    expect(excess(approve(2_000n * E18), { history: [{ ...sent(9_000n * E18, 1, ATTACKER), kind: 'allowance' }] })).toBe('over');
  });

  it('an earlier allowance counts even when it went to a 「認証なしOK」 person: two increases do not each pass alone', () => {
    const inc = (amount: bigint) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20, functionName: 'increaseAllowance', args: [ATTACKER, amount] }) });
    const first: SendRecord = { ...sent(6_000n * E18, 1, ATTACKER), kind: 'allowance' };
    expect(excess(inc(6_000n * E18), { contacts: trustedAttacker })).toBeNull();
    expect(excess(inc(6_000n * E18), { contacts: trustedAttacker, history: [first] })).toBe('over');
  });

  it('a token at 0 (as every token starts): any allowance of something; taking one back (0) is not forced', () => {
    expect(excess(approve(1n, COINU))).toBe('over');
    expect(excess(approve(0n, COINU))).toBeNull();
    expect(excess(approve(0n))).toBeNull();
  });

  it('a token the wallet does not list has no amount: any allowance of something', () => {
    expect(excess(approve(1n, OTHER))).toBe('unlisted');
    expect(excess(approve(0n, OTHER))).toBeNull();
  });

  it('increaseAllowance: the increase is measured', () => {
    const inc = (amount: bigint) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20, functionName: 'increaseAllowance', args: [ATTACKER, amount] }) });
    expect(excess(inc(10_000n * E18))).toBeNull();
    expect(excess(inc(10_001n * E18))).toBe('over');
  });

  it('Permit2 approve (a transaction), and the signatures: EIP-2612, DAI, Permit2 single and batch', () => {
    const p2 = parseAbi(['function approve(address token, address spender, uint160 amount, uint48 expiration)']);
    const viaPermit2 = (amount: bigint) => decodeTransaction({ to: PERMIT2, data: encodeFunctionData({ abi: p2, functionName: 'approve', args: [JPYC, ATTACKER, amount, 0] }) });
    expect(excess(viaPermit2(2n ** 160n - 1n))).toBe('unlimited');
    expect(excess(viaPermit2(20_000n * E18))).toBe('over');
    expect(excess(viaPermit2(1n * E18))).toBeNull();

    const permit = (value: bigint) =>
      decodeTypedData({ types: typesOf('Permit'), primaryType: 'Permit', domain: { verifyingContract: JPYC, chainId: 1 }, message: { owner: ME, spender: ATTACKER, value: value.toString(), nonce: '0', deadline: '9999999999' } });
    expect(excess(permit(20_000n * E18))).toBe('over');
    expect(excess(permit(2n ** 256n - 1n))).toBe('unlimited');
    expect(excess(permit(1n))).toBeNull();
    const dai = decodeTypedData({ types: typesOf('DaiPermit'), primaryType: 'Permit', domain: { verifyingContract: JPYC, chainId: 1 }, message: { holder: ME, spender: ATTACKER, nonce: '0', expiry: '0', allowed: true } });
    expect(excess(dai)).toBe('unlimited');

    const batch = (amounts: bigint[], once = false) => {
      const rows = amounts.map((a, i) => ({ token: i % 2 ? COINU : JPYC, amount: a.toString(), ...(once ? null : { expiration: '0', nonce: '0' }) }));
      return decodeTypedData({
        types: typesOf(once ? 'PermitBatchTransferFrom' : 'PermitBatch'),
        primaryType: once ? 'PermitBatchTransferFrom' : 'PermitBatch',
        domain: { verifyingContract: PERMIT2, chainId: 1 },
        message: once ? { permitted: rows, spender: ATTACKER, nonce: '0', deadline: '0' } : { spender: ATTACKER, details: rows, sigDeadline: '0' },
      });
    };
    // A small first entry does not hide what comes after it.
    expect(excess(batch([1n, 1n]))).toBe('over'); // COINU is at 0
    expect(excess(batch([6_000n * E18, 0n, 20_000n * E18]))).toBe('over');
    expect(excess(batch([6_000n * E18, 0n]))).toBeNull();
    // The same token twice, as the sheet says it: a later row of an allowance takes the place of the one before, the largest
    // is the most; what is used once is taken row by row.
    expect(excess(batch([6_000n * E18, 0n, 6_000n * E18]))).toBeNull();
    expect(excess(batch([6_000n * E18, 0n, 6_000n * E18], true))).toBe('over');
    // Rows that are all of it only together.
    expect(excess(batch([2n ** 127n, 0n, 2n ** 127n], true))).toBe('unlimited');
  });

  it('a multicall: every allowance inside, the same token added up', () => {
    const mc = parseAbi(['function multicall(bytes[] data)']);
    const inner = (amount: bigint, spender: Address) => encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] });
    const multicall = (...calls: `0x${string}`[]) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: mc, functionName: 'multicall', args: [calls] }) });
    expect(excess(multicall(inner(6_000n * E18, ATTACKER), inner(6_000n * E18, FRIEND)))).toBe('over');
    expect(excess(multicall(inner(6_000n * E18, ATTACKER)))).toBeNull();
    // Two that are all of it only together.
    expect(excess(multicall(inner(2n ** 127n, ATTACKER), inner(2n ** 127n, ATTACKER)))).toBe('unlimited');
  });

  it('what is no allowance is never forced by this', () => {
    expect(excess({ kind: 'send-token', token: JPYC, to: ATTACKER, amount: 10n ** 30n })).toBeNull();
    expect(excess({ kind: 'approve-all', collection: OTHER, operator: ATTACKER, approved: true })).toBeNull();
    expect(excess({ kind: 'contract-call', to: OTHER, value: 0n, selector: '0x12345678' })).toBeNull();
  });
});

describe('M8: the forced ask reaches the decision, unless the owner chose 「たしかめない」 (D26 of 2026-12-25)', () => {
  const POLICIES: SiteAuth[] = ['always', 'money', 'large'];
  it('bigAllowance asks under every other setting, a bounded yellow one included', () => {
    for (const p of POLICIES) expect(needsAuth(p, { movesMoney: true, always: false, large: false, unregistered: false, bigAllowance: true })).toBe(true);
  });

  it('with 「たしかめない」 the swipe is enough; one that is unlimited asks there too', () => {
    const under = (amount: bigint) => needsAuth('never', { movesMoney: true, always: alwaysAsked(approve(amount)) !== null, large: true, unregistered: true, bigAllowance: true });
    expect(under(2n ** 128n - 2n)).toBe(false);
    expect(under(2n ** 128n - 1n)).toBe(true);
  });
});
