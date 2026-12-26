import { ClocksApart, NATIVE, newTicket, signTicket, TICKET_LIMITS, ticketDigest, ticketSigner, ticketStart, tillAddress, validTicket, type Ticket } from '../ticket';

const SHOP = '0x1111111111111111111111111111111111111111';
const TOKEN = '0x2222222222222222222222222222222222222222';
// anvil's public test keys: they hold nothing.
const TILL_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const OTHER_KEY = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';

const plain: Ticket = { id: 7n, till: 1, token: NATIVE, amount: 10n ** 16n, uses: [], deadline: 1800000600 };
const withCoupons: Ticket = { id: 0x1234567890abcdefn, till: 4000000000, token: TOKEN, amount: 1500n * 10n ** 18n, uses: [{ kind: 1, amount: 3n }, { kind: 2, amount: 4n }], deadline: 1800000600 };

describe('the ticket a till signs', () => {
  it('hashes to the value the contract checks (contracts/test/Shop.t.sol holds the contract to the same values)', () => {
    expect(ticketDigest(1, SHOP, plain)).toBe('0x02efc4e0cc234d6066259c85c09a7c6c1a2a2bbc2673a3f54a339570e166e57c');
    expect(ticketDigest(1, SHOP, withCoupons)).toBe('0xb6354bb5fb2e48e411930fe5d389fba0f0313d109a1478db345e897863dca065');
    // Naming the one customer who may pay it (audit L19).
    expect(ticketDigest(1, SHOP, { ...withCoupons, payer: '0x3333333333333333333333333333333333333333' })).toBe('0x26fb76a45ee4d95d02e1e7841e48dafc1a42590857a6ddb688bf0c2ccd4962b8');
  });

  it('is another hash on another chain or for another shop', () => {
    expect(ticketDigest(137, SHOP, plain)).not.toBe(ticketDigest(1, SHOP, plain));
    expect(ticketDigest(1, TOKEN, plain)).not.toBe(ticketDigest(1, SHOP, plain));
  });

  it('is signed by the till key, and the signer can be read back', async () => {
    const sig = await signTicket(TILL_KEY, 1, SHOP, withCoupons);
    expect(sig).toMatch(/^0x[0-9a-f]{130}$/);
    expect(await ticketSigner(1, SHOP, withCoupons, sig)).toBe(tillAddress(TILL_KEY));
    expect(await ticketSigner(1, SHOP, withCoupons, await signTicket(OTHER_KEY, 1, SHOP, withCoupons))).toBe(tillAddress(OTHER_KEY));
  });

  it('a signature does not carry over to a changed ticket, another shop or another chain', async () => {
    const sig = await signTicket(TILL_KEY, 1, SHOP, plain);
    const till = tillAddress(TILL_KEY);
    expect(await ticketSigner(1, SHOP, { ...plain, amount: plain.amount - 1n }, sig)).not.toBe(till);
    expect(await ticketSigner(1, SHOP, { ...plain, token: TOKEN }, sig)).not.toBe(till);
    expect(await ticketSigner(1, SHOP, { ...plain, till: 2 }, sig)).not.toBe(till);
    expect(await ticketSigner(1, SHOP, { ...plain, deadline: plain.deadline + 1 }, sig)).not.toBe(till);
    expect(await ticketSigner(1, SHOP, { ...plain, uses: [{ kind: 1, amount: 1n }] }, sig)).not.toBe(till);
    expect(await ticketSigner(1, SHOP, { ...plain, payer: '0x3333333333333333333333333333333333333333' }, sig)).not.toBe(till);
    expect(await ticketSigner(1, TOKEN, plain, sig)).not.toBe(till);
    expect(await ticketSigner(5, SHOP, plain, sig)).not.toBe(till);
  });

  it('reads no signer from what is not a signature', async () => {
    expect(await ticketSigner(1, SHOP, plain, '0x')).toBeNull();
    expect(await ticketSigner(1, SHOP, plain, `0x${'00'.repeat(65)}`)).toBeNull();
    expect(await ticketSigner(1, SHOP, plain, `0x${'11'.repeat(64)}`)).toBeNull();
  });
});

describe('newTicket', () => {
  it('makes a ticket with a random number, the uses in order, and ten minutes to pay', () => {
    const t = newTicket({ till: 3, token: null, amount: 5n, uses: [{ kind: 9, amount: 1n }, { kind: 2, amount: 2n }], now: 1000.9 });
    expect(t.token).toBe(NATIVE);
    expect(t.deadline).toBe(1000 + TICKET_LIMITS.ttl);
    expect(t.uses.map((u) => u.kind)).toEqual([2, 9]);
    expect(t.id > 0n && t.id < 2n ** 128n).toBe(true);
    expect(newTicket({ till: 3, token: null, amount: 5n, now: 1000 }).id).not.toBe(t.id);
  });

  it('writes the token in checksum form', () => {
    expect(newTicket({ till: 0, token: '0x5fbdb2315678afecb367f032d93f642f64180aa3', amount: 0n, now: 1 }).token).toBe('0x5FbDB2315678afecb367f032d93F642f64180aa3');
  });

  it.each([
    ['an amount the contract cannot keep', { amount: 2n ** 128n }],
    ['a negative amount', { amount: -1n }],
    ['the same kind twice', { uses: [{ kind: 1, amount: 1n }, { kind: 1, amount: 1n }] }],
    ['a kind that cannot be', { uses: [{ kind: 0, amount: 1n }] }],
    ['a kind past the last', { uses: [{ kind: 256, amount: 1n }] }],
    ['nothing of a kind', { uses: [{ kind: 1, amount: 0n }] }],
    ['more kinds than one payment hands in', { uses: Array.from({ length: 9 }, (_, i) => ({ kind: i + 1, amount: 1n })) }],
    ['a till number that is not one', { till: 2 ** 32 }],
  ])('refuses %s', (_name, over) => {
    expect(() => newTicket({ till: 1, token: null, amount: 1n, now: 1, ...over })).toThrow(RangeError);
  });

  it('validTicket refuses an id of nothing and a deadline of nothing', () => {
    expect(validTicket({ ...plain, id: 0n })).toBe(false);
    expect(validTicket({ ...plain, deadline: 0 })).toBe(false);
    expect(validTicket(plain)).toBe(true);
  });

  it('names a payer only when one is given, and never as the zero address (audit L19)', () => {
    expect(newTicket({ till: 1, token: null, amount: 1n, now: 1 }).payer).toBeUndefined();
    expect(newTicket({ till: 1, token: null, amount: 1n, now: 1, payer: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8' }).payer).toBe('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
    expect(validTicket({ ...plain, payer: NATIVE })).toBe(false);
    expect(validTicket({ ...plain, payer: '0x1234' as `0x${string}` })).toBe(false);
  });
});

describe('ticketStart (audit L21)', () => {
  const chain = 1_800_000_000;

  it('takes the phone clock when it is near the chain clock', () => {
    expect(ticketStart(chain, chain + 20)).toBe(chain + 20);
    expect(ticketStart(chain, chain + 20.9)).toBe(chain + 20);
  });

  it('never starts before the chain clock', () => {
    expect(ticketStart(chain, chain - 500)).toBe(chain);
  });

  it('does not let a phone clock set years ahead make a ticket that lasts for years', () => {
    const start = ticketStart(chain, chain + 5 * 365 * 86_400);
    expect(start + TICKET_LIMITS.ttl).toBe(chain + TICKET_LIMITS.maxTtl);
    // What the contract would still take, and what a customer's wallet would still take.
    expect(newTicket({ till: 1, token: null, amount: 1n, now: start }).deadline - chain).toBeLessThanOrEqual(TICKET_LIMITS.maxTtl);
  });

  it('makes no ticket when the chain clock is far ahead of the phone (an RPC that says another year)', () => {
    expect(() => ticketStart(chain + 5 * 365 * 86_400, chain)).toThrow(ClocksApart);
    expect(ticketStart(chain + TICKET_LIMITS.maxTtl, chain)).toBe(chain + TICKET_LIMITS.maxTtl);
  });

  it('makes no ticket without the chain clock', () => {
    expect(() => ticketStart(0, chain)).toThrow(RangeError);
    expect(() => ticketStart(Number.NaN, chain)).toThrow(RangeError);
  });
});
