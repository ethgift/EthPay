/**
 * Audit A2-L22 (PoC docs/security/poc/2026-12-11/tests/F05-02-impact/coinWithData.poc.test.tsx, turned around): a
 * site's call that carries coin to a contract placed at an address that looks like one the owner knows is weighed as a
 * look-alike recipient: red, the look-alike rows, and Face ID or the PIN whatever the amount and whatever is chosen in
 * Settings (D91, D28 of 2026-12-26). Any other contract is no one's recipient, as before (never a first-time one). A head
 * or tail the two share only as a run of one character is no likeness for such a target: vanity contracts share their
 * zeros with 0x…dEaD, or their ones with 0x1111…1111.
 */
import { encodeFunctionData, erc20Abi, getAddress, parseAbi, type Address, type Hex } from 'viem';

import { decodeTransaction, riskOf } from '@/core/decode/decode';

import { recipientKind, worstRecipient, type KnownAddress } from '../lookalike';

// Public development addresses (Hardhat/Foundry), no real funds; FAKE is made up: the same first 4 and last 4.
const REAL = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const FAKE = getAddress('0x3C44000000000000000000000000000000c093BC');
const RANDOM = getAddress('0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc');
// The burn address and a test address many have sent to; and contracts at vanity addresses that share their runs.
const DEAD = getAddress('0x000000000000000000000000000000000000dead');
const ONES = getAddress('0x1111111111111111111111111111111111111111');
const SEAPORT = getAddress('0x0000000000000068f116a894984e2db1123eb395');
const BLUR = getAddress('0x000000000000ad05ccc4f10045630fb830b95127');
const PERMIT2 = getAddress('0x000000000022d473030f116ddee9f6b43ac78ba3');
const ONEINCH = getAddress('0x111111125421ca6dc452d289314280a0f8842a65');

const shop: KnownAddress = { address: REAL, kind: 'contact', name: 'お店' };
const sent = (address: Address): KnownAddress => ({ address, kind: 'sent' });
/** A site's call with 1 ETH and 4 bytes of data, as the audit's attack sends it. */
const coinCall = (to: Address, value = 10n ** 18n, data: Hex = '0xdeadbeef') => decodeTransaction({ to, value, data });

describe('A2-L22: the contract a call carries coin to, weighed when it looks like a known address', () => {
  it('a call with coin to a look-alike of a contact is that look-alike: red, and always asked', () => {
    const d = coinCall(FAKE);
    expect(d).toMatchObject({ kind: 'contract-call', to: FAKE, value: 10n ** 18n, selector: '0xdeadbeef' });
    expect(worstRecipient(d, [shop])).toEqual({ address: FAKE, kind: 'lookalike', like: shop });
    // So is a multicall with coin to it.
    const multicall = encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), functionName: 'multicall', args: [['0xdeadbeef']] });
    const batch = coinCall(FAKE, 1n, multicall);
    expect(batch.kind).toBe('batch');
    expect(riskOf(batch)).toBe('caution');
    expect(worstRecipient(batch, [shop])).toMatchObject({ address: FAKE, kind: 'lookalike', like: shop });
  });

  it('weighed with the recipients the call names: the least known counts', () => {
    // A multicall to FAKE with coin whose call sends a token to someone new: FAKE, the look-alike, is the worst.
    const transfer = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [RANDOM, 1n] });
    const multicall = encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), functionName: 'multicall', args: [[transfer]] });
    expect(worstRecipient(coinCall(FAKE, 1n, multicall), [shop])).toMatchObject({ address: FAKE, kind: 'lookalike' });
    expect(worstRecipient(coinCall(REAL, 1n, multicall), [shop])).toEqual({ address: RANDOM, kind: 'first' });
  });

  it('a contract that looks like nothing, the contact itself, or a call with no coin: no recipient, as before', () => {
    expect(worstRecipient(coinCall(RANDOM), [shop])).toBeNull();
    expect(worstRecipient(coinCall(REAL), [shop])).toBeNull();
    expect(worstRecipient(coinCall(FAKE, 0n), [shop])).toBeNull();
    // A plain send is weighed as before: the look-alike, and someone new.
    expect(worstRecipient(decodeTransaction({ to: FAKE, value: 1n }), [shop])).toMatchObject({ kind: 'lookalike', like: shop });
    expect(worstRecipient(decodeTransaction({ to: RANDOM, value: 1n }), [shop])).toEqual({ address: RANDOM, kind: 'first' });
  });

  it('vanity contracts are no look-alikes of 0x…dEaD or 0x1111…1111 for it, while a 4+4 FAKE still is', () => {
    const known = [shop, sent(DEAD), sent(ONES)];
    for (const to of [SEAPORT, BLUR, PERMIT2, ONEINCH]) expect(worstRecipient(coinCall(to), known)).toBeNull();
    // (The rule for a recipient is unchanged: as the one a send goes to, each looks like one of them.)
    expect(recipientKind(SEAPORT, known)).toMatchObject({ kind: 'lookalike', like: { address: DEAD } });
    expect(recipientKind(ONEINCH, known)).toMatchObject({ kind: 'lookalike', like: { address: ONES } });
    expect(worstRecipient(coinCall(FAKE), known)).toEqual({ address: FAKE, kind: 'lookalike', like: shop });
  });

  it('a run counts for nothing only when it is all the two share at that end', () => {
    // Zeros, then dEaD: a tail of more than a run.
    const tailDead = getAddress(`0xabcd${'0'.repeat(32)}dead`);
    expect(worstRecipient(coinCall(tailDead), [sent(DEAD)])).toMatchObject({ address: tailDead, kind: 'lookalike', like: { address: DEAD } });
    // Zeros alone at the head, and a tail that is no likeness.
    const headZeros = getAddress(`0x${'0'.repeat(36)}1234`);
    expect(worstRecipient(coinCall(headZeros), [sent(DEAD)])).toBeNull();
    // A run that both a contact and the contract start with, and a tail of 4 they share: whoever copies such an address
    // copies its zeros too (changed 2026-12-25: it was no likeness before).
    const vanity = getAddress(`0x00000000a1b2${'5'.repeat(24)}c3d4`);
    const swapped = getAddress(`0x00000000ffff${'6'.repeat(24)}c3d4`);
    expect(worstRecipient(coinCall(swapped), [{ address: vanity, kind: 'contact', name: '店' }])).toMatchObject({ kind: 'lookalike', like: { name: '店' } });
    // And with a tail of 3 it is none.
    const other = getAddress(`0x00000000ffff${'6'.repeat(24)}a3d4`);
    expect(worstRecipient(coinCall(other), [{ address: vanity, kind: 'contact', name: '店' }])).toBeNull();
  });
});
