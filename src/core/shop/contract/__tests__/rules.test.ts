import { addKindTx, allowTx, contractText, payTx, payWithPermitTx, validRule } from '../calls';
import { kindIssued, kindUsable, rewardFor, shownName, type Kind, type Rule } from '../chain';
import { NATIVE, type Ticket } from '../ticket';

const kind = (id: number, over: Partial<Kind> = {}): Kind => ({ id, name: `k${id}`, transferable: false, stopped: false, expiresAt: 0, ...over });
const rule = (over: Partial<Rule> = {}): Rule => ({ kind: 1, min: 100n, per: 0n, fixedAmount: 1n, each: 0n, cap: 0n, ...over });

describe('rewardFor: the contract’s own arithmetic', () => {
  const kinds = [kind(1), kind(2), kind(3, { stopped: true }), kind(4, { expiresAt: 1000 })];

  it('gives nothing under the least amount, and the fixed number from it on', () => {
    expect(rewardFor([rule()], kinds, 99n, 0)).toEqual([]);
    expect(rewardFor([rule()], kinds, 100n, 0)).toEqual([{ kind: 1, amount: 1n }]);
  });

  it('gives for every full step paid, up to the cap', () => {
    const r = rule({ kind: 2, min: 1n, per: 100n, fixedAmount: 0n, each: 2n, cap: 7n });
    expect(rewardFor([r], kinds, 99n, 0)).toEqual([]);
    expect(rewardFor([r], kinds, 250n, 0)).toEqual([{ kind: 2, amount: 4n }]);
    expect(rewardFor([r], kinds, 1000n, 0)).toEqual([{ kind: 2, amount: 7n }]);
  });

  it('skips a kind that is stopped or past its last day, and adds up two rules for one kind', () => {
    const rules = [rule({ kind: 3 }), rule({ kind: 4 }), rule({ kind: 1 }), rule({ kind: 1, fixedAmount: 2n })];
    expect(rewardFor(rules, kinds, 100n, 1001)).toEqual([{ kind: 1, amount: 3n }]);
    expect(rewardFor(rules, kinds, 100n, 1000)).toEqual([{ kind: 1, amount: 3n }, { kind: 4, amount: 1n }]);
  });

  it('a stopped kind can still be handed in; one past its last day cannot', () => {
    expect(kindUsable(kinds[2], 5)).toBe(true);
    expect(kindIssued(kinds[2], 5)).toBe(false);
    expect(kindUsable(kinds[3], 1001)).toBe(false);
  });
});

describe('names from a contract', () => {
  it('are shown on one line, without anything unseen, and cut to length', () => {
    expect(shownName('  ことり\n珈琲   店  ')).toBe('ことり珈琲 店');
    expect(shownName('a‮b​c')).toBe('abc');
    expect(shownName('あ'.repeat(50)).length).toBe(40);
    expect(shownName(7)).toBe('');
  });
});

describe('what the contract takes', () => {
  it('a name: 1 to 120 bytes, no quotation mark, backslash or control character', () => {
    expect(contractText('10%引き #1')).toBe(true);
    expect(contractText('あ'.repeat(40))).toBe(true);
    expect(contractText('あ'.repeat(41))).toBe(false);
    expect(contractText('')).toBe(false);
    expect(contractText('a"b')).toBe(false);
    expect(contractText('a\\b')).toBe(false);
    expect(contractText('a\nb')).toBe(false);
  });

  it('a rule: a kind that exists, a least amount, and something to give', () => {
    expect(validRule(rule(), 1)).toBe(true);
    expect(validRule(rule({ kind: 2 }), 1)).toBe(false);
    expect(validRule(rule({ min: 0n }), 1)).toBe(false);
    expect(validRule(rule({ fixedAmount: 0n }), 1)).toBe(false);
    expect(validRule(rule({ fixedAmount: 0n, per: 10n, each: 1n }), 1)).toBe(true);
    expect(validRule(rule({ cap: 2n ** 64n }), 1)).toBe(false);
  });
});

describe('the payment as a transaction', () => {
  const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
  const SHOP = '0x1111111111111111111111111111111111111111';
  const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
  const SIG = `0x${'ab'.repeat(65)}` as const;
  const t: Ticket = { id: 7n, till: 1, token: NATIVE, amount: 5n, uses: [], deadline: 10 };

  it('sends the coin with the call, and never with a token payment', () => {
    expect(payTx(ME, SHOP, t, SIG)).toMatchObject({ from: ME, to: SHOP, value: 5n });
    expect(payTx(ME, SHOP, { ...t, token: TOKEN }, SIG)).toMatchObject({ to: SHOP, value: 0n });
    expect(payWithPermitTx(ME, SHOP, { ...t, token: TOKEN }, SIG, { deadline: 1n, v: 27, r: `0x${'00'.repeat(32)}`, s: `0x${'00'.repeat(32)}` })).toMatchObject({ to: SHOP, value: 0n });
    expect(() => payWithPermitTx(ME, SHOP, t, SIG, { deadline: 1n, v: 27, r: `0x${'00'.repeat(32)}`, s: `0x${'00'.repeat(32)}` })).toThrow(RangeError);
  });

  it('an allowance goes to the token, for the shop, of exactly the amount', () => {
    const tx = allowTx(ME, TOKEN, SHOP, 5n);
    expect(tx.to).toBe(TOKEN);
    expect(tx.data).toBe(`0x095ea7b3${'0'.repeat(24)}${SHOP.slice(2)}${'0'.repeat(63)}5`);
  });

  it('the owner’s calls go to the shop', () => {
    expect(addKindTx(ME, SHOP, { name: 'x', transferable: false, expiresAt: 0 })).toMatchObject({ from: ME, to: SHOP, value: 0n });
  });
});
