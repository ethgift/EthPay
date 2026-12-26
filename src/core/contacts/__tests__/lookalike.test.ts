/**
 * Address swaps (audit M16): an address that shares its head and tail with one the owner knows is not that one.
 */
import { encodeFunctionData, erc20Abi, getAddress, zeroAddress, type Address } from 'viem';

import { decodeTransaction, PERMIT2, type Decoded } from '@/core/decode/decode';
import type { SendRecord } from '@/core/history/history';

import { addressHere, alikeRows, countsAsKnown, grouped, groupedLines, isKnown, knownAddresses, lookalikeOf, recipientKind, recipientsOf, strangenessOf, worstRecipient, type KnownAddress } from '../lookalike';

// Public development address (Hardhat/Foundry), no real funds; the others are made up for the comparison.
const REAL = getAddress('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc');
const at = (hex40: string) => getAddress(`0x${hex40}`);
const known = (address: Address, kind: KnownAddress['kind'] = 'sent', name?: string): KnownAddress => ({ address, kind, ...(name ? { name } : {}) });

const send = (to: Address, patch: Partial<SendRecord> = {}): SendRecord => ({
  hash: `0x${'11'.repeat(32)}`,
  network: 'ethereum',
  tokenId: 'ethereum:ETH',
  from: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  to,
  amount: String(10n ** 18n),
  at: 1,
  status: 'confirmed',
  ...patch,
});

describe('lookalikeOf', () => {
  const list = [known(REAL)];

  it('the same first 4 and last 4 hex characters, a different middle', () => {
    expect(lookalikeOf(at(`3c44${'0'.repeat(32)}93bc`), list)).toEqual(known(REAL));
  });

  it('the same first 6, or the same last 6', () => {
    expect(lookalikeOf(at(`3c44cd${'0'.repeat(34)}`), list)).toBeDefined();
    expect(lookalikeOf(at(`${'0'.repeat(34)}4293bc`), list)).toBeDefined();
  });

  it('not with only 4 at one end, or 5 at one end', () => {
    expect(lookalikeOf(at(`3c44${'0'.repeat(36)}`), list)).toBeUndefined();
    expect(lookalikeOf(at(`3c44c${'0'.repeat(35)}`), list)).toBeUndefined();
    expect(lookalikeOf(at(`${'0'.repeat(35)}293bc`), list)).toBeUndefined();
    expect(lookalikeOf(at(`3c4${'0'.repeat(32)}293bc`), list)).toBeUndefined();
  });

  it('not a different address altogether', () => {
    expect(lookalikeOf(getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8'), list)).toBeUndefined();
  });

  it('not the same address, in another letter case', () => {
    expect(lookalikeOf(REAL.toLowerCase() as Address, list)).toBeUndefined();
  });

  it('names the first match: named ones are put first', () => {
    const fake = at(`3c44${'0'.repeat(32)}93bc`);
    const real2 = at(`3c44${'1'.repeat(32)}93bc`);
    expect(lookalikeOf(fake, [known(real2, 'contact', 'お店'), known(REAL)])?.name).toBe('お店');
  });
});

describe('knownAddresses', () => {
  const C = at(`c0${'0'.repeat(38)}`);
  const OWN = at(`0e${'0'.repeat(38)}`);
  const S = at(`5e${'0'.repeat(38)}`);

  it('contacts, own accounts, then those sent to: each once, the named entry kept', () => {
    const list = knownAddresses({
      contacts: [{ address: C, name: 'お店' }],
      own: [{ address: OWN, name: 'メイン' }],
      history: [send(S), send(C.toLowerCase() as Address), send(S)],
    });
    expect(list).toEqual([known(C, 'contact', 'お店'), known(OWN, 'own', 'メイン'), known(S)]);
  });

  it('only sends that may have arrived: not failed or turned back ones, allowances or signatures', () => {
    const list = knownAddresses({
      contacts: [],
      own: [],
      history: [send(S, { status: 'failed' }), send(S, { status: 'replaced' }), send(S, { status: 'unsure' }), send(S, { kind: 'allowance' }), send(S, { kind: 'signed' })],
    });
    expect(list).toEqual([]);
  });

  // Audit A2-L2, D126: one paid look-alike made the real address "the swap". A send counts only once it is in a block,
  // from the app's own send screens, and more than a trifle.
  it('A2-L2: a send still on its way does not count (it did before)', () => {
    expect(knownAddresses({ contacts: [], own: [], history: [send(S, { status: 'pending' })] })).toEqual([]);
  });

  it("A2-L2: a site's send does not count, however much and in a block", () => {
    expect(knownAddresses({ contacts: [], own: [], history: [send(S, { fromSite: true })] })).toEqual([]);
  });

  it.each([
    // [token, network, least that counts, in its smallest unit] (KNOWN_AFTER: Claude's call of 2026-12-13, D126)
    ['JPYC', 'ethereum', 'ethereum:JPYC', 1000n * 10n ** 18n],
    ['JPYC on Polygon', 'polygon', 'polygon:JPYC', 1000n * 10n ** 18n],
    ['COINU', 'ethereum', 'ethereum:COINU', 1000n * 10n ** 18n],
    ['ETH', 'ethereum', 'ethereum:ETH', 3n * 10n ** 15n],
    ['ETH on Base', 'base', 'base:ETH', 3n * 10n ** 15n],
    ['Sepolia ETH', 'sepolia', 'sepolia:ETH', 3n * 10n ** 15n],
    ['POL', 'polygon', 'polygon:POL', 30n * 10n ** 18n],
  ] as const)('A2-L2: %s counts from its least on (one smallest unit under it does not)', (_l, network, tokenId, least) => {
    const k = (amount: bigint) => knownAddresses({ contacts: [], own: [], history: [send(S, { network, tokenId, amount: amount.toString() })] });
    expect(isKnown(S, k(least - 1n))).toBe(false);
    expect(k(least)).toEqual([known(S)]);
  });

  it('A2-L2: a trial send of 1 JPYC (1 yen) or 0.001 ETH does not count', () => {
    expect(countsAsKnown(send(S, { tokenId: 'ethereum:JPYC', amount: String(10n ** 18n) }))).toBe(false);
    expect(countsAsKnown(send(S, { amount: String(10n ** 15n) }))).toBe(false);
    expect(countsAsKnown(send(S, { tokenId: 'ethereum:JPYC', amount: String(999n * 10n ** 18n) }))).toBe(false);
  });

  it('A2-L2: an added token, an added network\'s currency or one the app does not know never counts, however much', () => {
    const huge = String(10n ** 40n);
    expect(countsAsKnown(send(S, { tokenId: 'ethereum:0x5fbdb2315678afecb367f032d93f642f64180aa3', amount: huge }))).toBe(false);
    expect(countsAsKnown(send(S, { network: 'custom:7777777', tokenId: 'custom:7777777:ETH', amount: huge }))).toBe(false);
    expect(countsAsKnown(send(S, { tokenId: 'ethereum:XYZ', amount: huge }))).toBe(false);
  });

  it('A2-L2: countsAsKnown says the same', () => {
    expect(countsAsKnown(send(S))).toBe(true);
    expect(countsAsKnown(send(S, { status: 'pending' }))).toBe(false);
    expect(countsAsKnown(send(S, { fromSite: true }))).toBe(false);
    expect(countsAsKnown(send(S, { amount: 'x' }))).toBe(false);
  });

  it('A2-L2: a pair warned about is listed last, never known for that', () => {
    const FAKE = at(`3c44${'0'.repeat(32)}93bc`);
    const list = knownAddresses({ contacts: [], own: [], history: [send(S)], warned: [[FAKE, REAL]] });
    expect(list).toEqual([known(S), { ...known(FAKE, 'warned'), of: [REAL] }, { ...known(REAL, 'warned'), of: [FAKE] }]);
    expect(isKnown(FAKE, list)).toBe(false);
    expect(isKnown(S, list)).toBe(true);
  });
});

describe('A4-L48: someone paid from the send screen is compared with, whatever the token and the amount', () => {
  const FAKE = at(`3c44${'0'.repeat(32)}93bc`);
  const USDC = 'ethereum:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  const after = (o: Partial<SendRecord>) => knownAddresses({ contacts: [], own: [], history: [send(REAL, { tokenId: USDC, amount: '5000000000', ...o })] });

  it('paid in USDC: the look-alike is one, and the one paid is still a first-time recipient (D126)', () => {
    const list = after({});
    expect(recipientKind(FAKE, list)).toEqual({ kind: 'lookalike', like: known(REAL, 'paid') });
    expect(recipientKind(REAL, list)).toEqual({ kind: 'first' });
    expect(isKnown(REAL, list)).toBe(false);
  });

  it('a small trial send too', () => {
    expect(recipientKind(FAKE, after({ tokenId: 'ethereum:JPYC', amount: String(10n ** 18n) })).kind).toBe('lookalike');
  });

  it('never a send a site asked for, a record in doubt, or one that did not arrive', () => {
    for (const o of [{ fromSite: true }, { doubt: true }, { status: 'pending' }, { status: 'failed' }, { status: 'unsure' }, { status: 'replaced' }, { kind: 'signed' }, { kind: 'allowance' }] as Partial<SendRecord>[]) {
      expect(after(o)).toEqual([]);
    }
  });
});

describe('A2-L2: a pair warned about stays a pair while the app is open', () => {
  const FAKE = at(`3c44${'0'.repeat(32)}93bc`);

  it('the one paid before is a look-alike of the real one once the pair was warned about (it was plain known before)', () => {
    const history = [send(FAKE)];
    // Before any warning: the one paid is known, the real one the look-alike.
    const before = knownAddresses({ contacts: [], own: [], history });
    expect(recipientKind(FAKE, before)).toEqual({ kind: 'known' });
    expect(recipientKind(REAL, before)).toMatchObject({ kind: 'lookalike', like: { address: FAKE } });
    // After the warning on REAL: both are look-alikes, each of the other.
    const after = knownAddresses({ contacts: [], own: [], history, warned: [[REAL, FAKE]] });
    expect(recipientKind(FAKE, after)).toMatchObject({ kind: 'lookalike', like: { address: REAL, kind: 'warned' } });
    expect(recipientKind(REAL, after)).toMatchObject({ kind: 'lookalike', like: { address: FAKE, kind: 'sent' } });
  });

  it('a warned address alone is first-time, not known', () => {
    expect(recipientKind(REAL, [known(REAL, 'warned')])).toEqual({ kind: 'first' });
  });
});

describe('A2-L2: alikeRows (さいきん送った相手)', () => {
  const FAKE = at(`3c44${'0'.repeat(32)}93bc`);
  const OTHER = at(`70${'0'.repeat(38)}`);

  it('marks rows like a known address or like another row', () => {
    expect(alikeRows([FAKE, OTHER], [known(REAL, 'contact', 'お店')])).toEqual(new Set([FAKE.toLowerCase()]));
    expect(alikeRows([FAKE, REAL, OTHER], [])).toEqual(new Set([FAKE.toLowerCase(), REAL.toLowerCase()]));
    expect(alikeRows([OTHER], [known(REAL)])).toEqual(new Set());
  });
});

describe('recipientKind', () => {
  const FAKE = at(`3c44${'0'.repeat(32)}93bc`);

  it('first: known nowhere', () => {
    expect(recipientKind(REAL, [])).toEqual({ kind: 'first' });
  });

  it('lookalike: like someone sent to, or a contact, or an own account', () => {
    for (const kind of ['sent', 'contact', 'own'] as const) {
      expect(recipientKind(FAKE, [known(REAL, kind, kind === 'sent' ? undefined : 'x')])).toMatchObject({ kind: 'lookalike', like: { address: REAL } });
    }
  });

  it('lookalike: a contact or an own account too, when it looks like another known address, and that one as well (audit A2-M5, D91)', () => {
    // Of the two, the app cannot tell which is real: both follow the look-alike rule while both are known.
    expect(recipientKind(FAKE, [known(FAKE, 'contact', 'お店'), known(REAL)])).toMatchObject({ kind: 'lookalike', like: { address: REAL } });
    expect(recipientKind(REAL, [known(FAKE, 'contact', 'お店'), known(REAL)])).toMatchObject({ kind: 'lookalike', like: { name: 'お店' } });
    expect(recipientKind(FAKE, [known(REAL), known(FAKE, 'own', 'サブ')])).toMatchObject({ kind: 'lookalike', like: { address: REAL } });
    expect(recipientKind(FAKE, [known(FAKE, 'contact', 'お店'), known(REAL, 'own', 'メイン')])).toMatchObject({ kind: 'lookalike', like: { name: 'メイン' } });
    // Two contacts alike: each is named as like the other.
    const both = [known(REAL, 'contact', '本物'), known(FAKE, 'contact', 'お店')];
    expect(recipientKind(REAL, both)).toMatchObject({ kind: 'lookalike', like: { name: 'お店' } });
    expect(recipientKind(FAKE, both)).toMatchObject({ kind: 'lookalike', like: { name: '本物' } });
  });

  it('known: a contact or an own account that looks like no other known address', () => {
    const other = at(`70${'0'.repeat(38)}`);
    expect(recipientKind(FAKE, [known(FAKE, 'contact', 'お店'), known(other)])).toEqual({ kind: 'known' });
    expect(recipientKind(FAKE, [known(other, 'contact', 'x'), known(FAKE, 'own', 'サブ')])).toEqual({ kind: 'known' });
  });

  it('someone sent to before is known, unless it looks like another known address', () => {
    expect(recipientKind(REAL, [known(REAL)])).toEqual({ kind: 'known' });
    expect(recipientKind(FAKE, [known(REAL, 'contact', 'お店'), known(FAKE)])).toMatchObject({ kind: 'lookalike', like: { name: 'お店' } });
  });
});

describe('the recipients of a request', () => {
  const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
  const transfer = (to: Address) => encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, 1n] });

  it('a token send, a coin send, and every send inside a batch', () => {
    expect(recipientsOf(decodeTransaction({ to: JPYC, data: transfer(REAL) }))).toEqual([REAL]);
    expect(recipientsOf(decodeTransaction({ to: REAL, value: 1n, data: '0x' }))).toEqual([REAL]);
    expect(recipientsOf(decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [REAL, 1n] }) }))).toEqual([]);
  });

  it('the least known one counts', () => {
    const FAKE = at(`3c44${'0'.repeat(32)}93bc`);
    const d: Decoded = { kind: 'batch', to: JPYC, value: 0n, selector: '0xac9650d8', calls: [decodeTransaction({ to: JPYC, data: transfer(REAL) }), decodeTransaction({ to: JPYC, data: transfer(FAKE) })] };
    expect(worstRecipient(d, [known(REAL)])).toMatchObject({ address: FAKE, kind: 'lookalike' });
    expect(worstRecipient(decodeTransaction({ to: JPYC, data: transfer(REAL) }), [known(REAL)])).toMatchObject({ kind: 'known' });
    expect(worstRecipient(decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [REAL, 1n] }) }), [])).toBeNull();
  });
});

// Of several who get something by a request, whom the sheet shows first and the question after its swipe names (the owner's
// decision D8 of 2026-12-24): a site adds one of the first three at will, to stand before the one who may take everything.
describe('strangenessOf', () => {
  const ME = at('70997970c51812dc3a010c7d01b50e0d17dc79c8');
  const STRANGER = at('bad0000000000000000000000000000000000bad'.padStart(40, '0'));
  it('the account that signs and nobody, then who is known, then a stranger, and most of all a look-alike', () => {
    const strange = strangenessOf([known(REAL, 'contact')], ME);
    const inOrder = [ME, REAL, STRANGER, at(`3c44${'0'.repeat(32)}93bc`)].map(strange);
    expect(inOrder).toEqual([...inOrder].sort((a, b) => a - b));
    expect(new Set(inOrder).size).toBe(4);
    expect(strange(zeroAddress)).toBe(strange(ME));
    expect(strange(PERMIT2)).toBe(strange(REAL));
    expect([strange(ME) < 0, strange(REAL), strange(STRANGER) > 0]).toEqual([true, 0, true]);
  });
  it('letter case is no matter, and the same answer comes the second time', () => {
    const strange = strangenessOf([known(REAL)], ME.toLowerCase());
    for (const a of [ME, REAL, STRANGER, PERMIT2]) expect([strange(a), strange(a.toLowerCase())]).toEqual([strange(a.toLowerCase()), strange(a)]);
    expect(strange(ME)).toBeLessThan(0);
  });
  it('one who was only paid a trifle, or warned about, is a stranger still; without an account that signs nobody is the owner', () => {
    const strange = strangenessOf([known(REAL, 'paid'), known(STRANGER, 'warned')]);
    expect([strange(REAL) > 0, strange(STRANGER) > 0, strange(ME) > 0]).toEqual([true, true, true]);
  });
});

describe('grouped', () => {
  it('by fours, the 0x on the first group, in two lines of five', () => {
    expect(grouped(REAL)).toBe('0x3C44 CdDd B6a9 00fa 2b58 5dd2 99e0 3d12 FA42 93BC');
    expect(groupedLines(REAL)).toEqual(['0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC']);
  });

  it('a bitcoin address from its start, as bitcoin wallets group it (A4-J172); and no address of this network', () => {
    const bitcoin = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' as Address;
    expect(groupedLines(bitcoin)).toEqual(['bc1q w508 d6qe jxtd g4y5', 'r3za rvar y0c5 xw7k v8f3', 't4']);
    expect([REAL, REAL.toLowerCase(), bitcoin, `0x${'ab'.repeat(32)}`].map(addressHere)).toEqual([true, true, false, false]);
  });
});
