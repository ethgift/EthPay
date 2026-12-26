import { encodeJoin, encodePay, encodeTill, looksLikeShopPayload, parseShopPayload } from '../payload';
import { NATIVE, type Ticket } from '../ticket';

const SHOP = '0x1111111111111111111111111111111111111111';
const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const SIG = `0x${'ab'.repeat(65)}` as const;

const ticket: Ticket = { id: 0xfeedn, till: 3, token: TOKEN, amount: 1500n * 10n ** 18n, uses: [{ kind: 1, amount: 3n }, { kind: 12, amount: 40n }], deadline: 1800000600 };
const pay = (over: Partial<Ticket> = {}) => encodePay({ chainId: 31337, shop: SHOP, ticket: { ...ticket, ...over }, signature: SIG });

describe('the order QR', () => {
  it('reads back exactly what was written', () => {
    expect(parseShopPayload(pay())).toEqual({ kind: 'pay', chainId: 31337, shop: SHOP, ticket, signature: SIG });
    const native = { ...ticket, token: NATIVE, uses: [], amount: 0n };
    expect(parseShopPayload(pay(native))).toEqual({ kind: 'pay', chainId: 31337, shop: SHOP, ticket: native, signature: SIG });
  });

  it('carries the one customer who may pay, when the till named one (audit L19)', () => {
    const named = { ...ticket, payer: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as const };
    expect(parseShopPayload(pay(named))).toEqual({ kind: 'pay', chainId: 31337, shop: SHOP, ticket: named, signature: SIG });
    expect(pay()).not.toContain('p=');
    // The zero address is not a way to say "anyone": that is said by leaving it out.
    expect(parseShopPayload(pay(named).replace(named.payer, NATIVE))).toBeNull();
    expect(parseShopPayload(pay(named).replace(named.payer, named.payer.slice(0, 40)))).toBeNull();
  });

  it('is short enough for a QR code', () => {
    expect(pay({ id: 2n ** 128n - 1n, uses: Array.from({ length: 8 }, (_, i) => ({ kind: 200 + i, amount: 99999n })), payer: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }).length).toBeLessThan(530);
  });

  const text = pay();
  it.each([
    ['another version', text.replace('v=1', 'v=2')],
    ['no version', text.replace('v=1&', '')],
    ['a field twice', `${text}&a=1`],
    ['a field it does not know', `${text}&x=1`],
    ['a chain of nothing', text.replace('c=31337', 'c=0')],
    ['a short shop address', text.replace(SHOP, SHOP.slice(0, 40))],
    ['the zero address as the shop', text.replace(SHOP, NATIVE)],
    ['the zero address written out as the token', text.replace(TOKEN, NATIVE)],
    ['an amount with a sign', text.replace('a=1500', 'a=-1500')],
    ['an amount with a leading zero', text.replace('a=1500', 'a=01500')],
    ['an amount too large to keep', pay({ amount: 1n }).replace('a=1', `a=${2n ** 128n}`)],
    ['a short signature', text.slice(0, -2)],
    ['a signature that is not hex', `${text.slice(0, -2)}zz`],
    ['uses out of order', text.replace('u=1x3,12x40', 'u=12x40,1x3')],
    ['the same kind twice', text.replace('u=1x3,12x40', 'u=1x3,1x40')],
    ['a kind of nothing', text.replace('u=1x3', 'u=0x3')],
    ['nothing of a kind', text.replace('u=1x3', 'u=1x0')],
    ['an escape', text.replace('a=1500', 'a=%31500')],
    ['a line after it', `${text}\nethpay:pay?v=1`],
    ['another scheme', text.replace('ethpay:', 'ethereum:')],
    ['nothing', ''],
  ])('does not read %s', (_name, bad) => {
    expect(parseShopPayload(bad)).toBeNull();
  });

  it('knows a text that was meant for it, even when it cannot be read', () => {
    expect(looksLikeShopPayload(`${text}&x=1`)).toBe(true);
    expect(looksLikeShopPayload('ethereum:0x1111111111111111111111111111111111111111')).toBe(false);
  });
});

describe('the QR codes between a shop and its phones', () => {
  const K = '0123456789abcdef';
  it('a till shows its signing address, with a random value of its own (audit L23)', () => {
    expect(parseShopPayload(encodeTill('0x70997970c51812dc3a010c7d01b50e0d17dc79c8', K))).toEqual({ kind: 'till', signer: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', challenge: K });
    expect(parseShopPayload(`ethpay:till?v=1&a=${NATIVE}&k=${K}`)).toBeNull();
    expect(parseShopPayload('ethpay:till?v=1&a=0x70997970C51812dc3A010C7d01b50e0d17dc79C8&c=1')).toBeNull();
    // No value, or one not in shape, is not read.
    expect(parseShopPayload('ethpay:till?v=1&a=0x70997970C51812dc3A010C7d01b50e0d17dc79C8')).toBeNull();
    expect(parseShopPayload('ethpay:till?v=1&a=0x70997970C51812dc3A010C7d01b50e0d17dc79C8&k=0123')).toBeNull();
    expect(() => encodeTill('0x70997970c51812dc3a010c7d01b50e0d17dc79c8', 'xyz')).toThrow(RangeError);
  });

  it('the owner shows the shop and the till number, with the value the till showed', () => {
    expect(parseShopPayload(encodeJoin({ chainId: 137, shop: SHOP, till: 4, challenge: K }))).toEqual({ kind: 'join', chainId: 137, shop: SHOP, till: 4, challenge: K });
    expect(parseShopPayload(`ethpay:join?v=1&c=137&s=${SHOP}&k=${K}`)).toBeNull();
    expect(parseShopPayload(`ethpay:join?v=1&c=137&s=${SHOP}&n=4294967296&k=${K}`)).toBeNull();
    expect(parseShopPayload(`ethpay:join?v=1&c=137&s=${SHOP}&n=4`)).toBeNull();
  });
});
