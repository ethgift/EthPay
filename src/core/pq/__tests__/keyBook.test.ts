import {
  distrustKeyBook,
  EMPTY_BOOK,
  forgetPhrase,
  knownKey,
  knownKeys,
  markUsed,
  parseKeyBook,
  phraseKeys,
  rememberFingerprint,
  rememberKey,
  unmarkUsed,
  usedMarks,
} from '../keyBook';
import { farAheadCaution, FAR_AHEAD, isFarAhead, ordinal, shortKey } from '../picker';
import { memoryKeyRegistry, sameKey } from '../registry';
import { firstUnused, nextToDerive, readRegistered, usedView } from '../scan';

const T = 'SLH-DSA-SHA2-128s';
const key = (n: number) => `0x${n.toString(16).padStart(2, '0').repeat(32)}`;
// Public development addresses (Hardhat/Foundry), no real funds.
const A0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const A1 = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const A2 = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

describe('key book: what the phone remembers about a phrase', () => {
  it('remembers public keys by number and key type, and does not mutate', () => {
    const a = rememberKey(EMPTY_BOOK, 'w1', { number: 0, keyType: T, publicKey: key(1) });
    const b = rememberKey(a, 'w1', { number: 2, keyType: T, publicKey: key(3) });
    const c = rememberKey(b, 'w1', { number: 0, keyType: 'SLH-DSA-SHAKE-128s', publicKey: key(9) });
    expect(EMPTY_BOOK.phrases).toEqual({});
    expect(knownKey(c, 'w1', T, 0)).toBe(key(1));
    expect(knownKey(c, 'w1', T, 1)).toBeNull();
    expect(knownKey(c, 'w2', T, 0)).toBeNull();
    expect(knownKeys(c, 'w1', T).map((k) => k.number)).toEqual([0, 2]);
    // The same number again replaces, never doubles.
    expect(knownKeys(rememberKey(c, 'w1', { number: 0, keyType: T, publicKey: key(7) }), 'w1', T)).toHaveLength(2);
    expect(() => rememberKey(c, 'w1', { number: -1, keyType: T, publicKey: key(1) })).toThrow();
    expect(() => rememberKey(c, 'w1', { number: 0, keyType: T, publicKey: 'abcd' })).toThrow();
  });

  it('keeps one mark from each source on a number, with where it came from', () => {
    let b = markUsed(EMPTY_BOOK, 'w1', { number: 1, keyType: T, by: 'user', at: 10 });
    b = markUsed(b, 'w1', { number: 1, keyType: T, by: 'device', at: 11, address: A0 });
    b = markUsed(b, 'w1', { number: 1, keyType: T, by: 'user', at: 12 });
    expect(usedMarks(b, 'w1', T)).toEqual([
      { number: 1, keyType: T, by: 'device', at: 11, address: A0 },
      { number: 1, keyType: T, by: 'user', at: 12 },
    ]);
    expect(usedMarks(b, 'w1', 'other/type')).toEqual([]);
    b = unmarkUsed(b, 'w1', T, 1, 'user');
    expect(usedMarks(b, 'w1', T).map((m) => m.by)).toEqual(['device']);
    expect(() => markUsed(b, 'w1', { number: 2 ** 32, keyType: T, by: 'user', at: 1 })).toThrow();
  });

  it('survives a save and load, and drops what it cannot read', () => {
    let b = rememberKey(EMPTY_BOOK, 'w1', { number: 0, keyType: T, publicKey: key(1) });
    b = rememberFingerprint(b, 'w1', '35d10f26');
    b = markUsed(b, 'w1', { number: 0, keyType: T, by: 'chain', at: 5, address: A1 });
    expect(parseKeyBook(JSON.parse(JSON.stringify(b)))).toEqual(b);

    const damaged = JSON.parse(JSON.stringify(b)) as { phrases: Record<string, { keys: unknown[]; used: unknown[]; fingerprint: unknown }> };
    damaged.phrases.w1.keys.push({ number: 'x', keyType: T, publicKey: key(2) }, null);
    damaged.phrases.w1.used.push({ number: 3, keyType: T, by: 'someone' }, { number: 4, keyType: T, by: 'user', address: 'nope' });
    damaged.phrases.w1.fingerprint = 'zz';
    const loaded = parseKeyBook(damaged);
    expect(knownKeys(loaded, 'w1', T)).toHaveLength(1);
    expect(usedMarks(loaded, 'w1', T).map((m) => [m.number, m.by, m.address])).toEqual([
      [0, 'chain', A1],
      [4, 'user', undefined],
    ]);
    expect(phraseKeys(loaded, 'w1').fingerprint).toBeUndefined();

    expect(parseKeyBook(null)).toEqual(EMPTY_BOOK);
    expect(parseKeyBook({ derivation: 'HBKD/v2', phrases: b.phrases })).toEqual(EMPTY_BOOK);
  });

  it('after tampering, forgets the public keys and keeps the marks', () => {
    let b = rememberKey(EMPTY_BOOK, 'w1', { number: 0, keyType: T, publicKey: key(1) });
    b = markUsed(b, 'w1', { number: 0, keyType: T, by: 'user', at: 5 });
    const d = distrustKeyBook(b);
    expect(knownKeys(d, 'w1', T)).toEqual([]);
    expect(usedMarks(d, 'w1', T)).toHaveLength(1);
  });

  it('forgets a phrase', () => {
    const b = rememberKey(rememberKey(EMPTY_BOOK, 'w1', { number: 0, keyType: T, publicKey: key(1) }), 'w2', { number: 0, keyType: T, publicKey: key(2) });
    expect(Object.keys(forgetPhrase(b, 'w1').phrases)).toEqual(['w2']);
  });
});

describe('registry stand-in', () => {
  it('reads null for an address on its old key, and what was registered otherwise', async () => {
    const r = memoryKeyRegistry();
    expect(r.standIn).toBe(true);
    expect(await r.readRegisteredKey(A0)).toBeNull();
    await r.registerKey(A0, { keyType: T, publicKey: key(1).toUpperCase().replace('0X', '0x') });
    expect(await r.readRegisteredKey(A0.toLowerCase() as typeof A0)).toEqual({ keyType: T, publicKey: key(1) });
    r.plant(A0, null);
    expect(await r.readRegisteredKey(A0)).toBeNull();
  });

  it('tells a caller about every change, so a copy can be kept', () => {
    const seen: number[] = [];
    const r = memoryKeyRegistry([{ address: A0, key: { keyType: T, publicKey: key(1) } }], (e) => seen.push(e.length));
    r.plant(A1, { keyType: T, publicKey: key(2) });
    r.plant(A0, null);
    expect(seen).toEqual([2, 1]);
    expect(r.entries()).toEqual([{ address: A1, key: { keyType: T, publicKey: key(2) } }]);
  });

  it('compares keys by type and bytes', () => {
    expect(sameKey(null, null)).toBe(true);
    expect(sameKey({ keyType: T, publicKey: key(1) }, null)).toBe(false);
    expect(sameKey({ keyType: T, publicKey: '0xAB' }, { keyType: T, publicKey: '0xab' })).toBe(true);
    expect(sameKey({ keyType: T, publicKey: '0xab' }, { keyType: 'other/type', publicKey: '0xab' })).toBe(false);
  });
});

describe('which numbers are used', () => {
  const keys = [0, 1, 2, 3].map((n) => ({ number: n, keyType: T, publicKey: key(n + 1) }));

  it('reads the addresses in order and leaves out the ones on their old key', async () => {
    const r = memoryKeyRegistry([{ address: A1, key: { keyType: T, publicKey: key(2) } }]);
    const asked: string[] = [];
    const spy = { ...r, readRegisteredKey: (a: typeof A0) => (asked.push(a), r.readRegisteredKey(a)) };
    expect(await readRegistered(spy, [A0, A1, A2])).toEqual([{ address: A1, key: { keyType: T, publicKey: key(2) } }]);
    expect(asked).toEqual([A0, A1, A2]);
  });

  it('puts the chain, the phone and the person together', () => {
    const v = usedView({
      keyType: T,
      keys,
      found: [
        { address: A1, key: { keyType: T, publicKey: key(2).toUpperCase().replace('0X', '0x') } }, // number 1
        { address: A2, key: { keyType: T, publicKey: key(99) } }, // a key not derived here
        { address: A0, key: { keyType: 'other/type', publicKey: key(1) } }, // same bytes, another key type
      ],
      marks: [
        { number: 1, keyType: T, by: 'user', at: 1 },
        { number: 3, keyType: T, by: 'user', at: 1 },
        { number: 0, keyType: 'other/type', by: 'user', at: 1 },
      ],
      inUseHere: [{ number: 2, address: A0 }],
    });
    expect([...v.used.keys()].sort()).toEqual([1, 2, 3]);
    expect(v.used.get(1)).toEqual({ by: ['chain', 'user'], address: A1 });
    expect(v.used.get(2)).toEqual({ by: ['device'], address: A0 });
    expect(v.used.get(3)).toEqual({ by: ['user'], address: undefined });
    expect(v.unmatched.map((f) => f.address)).toEqual([A2, A0]);
    expect(firstUnused(v.used)).toBe(0);
  });

  it('recommends the smallest number nothing says is used', () => {
    expect(firstUnused(new Map())).toBe(0);
    expect(firstUnused(new Map([[0, 1], [1, 1], [3, 1]]))).toBe(2);
    expect(firstUnused(new Map([[0, 1], [1, 1], [2, 1]]))).toBe(3);
    expect(firstUnused(new Map([[5, 1]]), 5)).toBe(6);
  });

  it('says which key has to be derived before it can recommend', () => {
    // Nothing known: number 0 needs its key, to compare it with the chain.
    expect(nextToDerive(new Map(), [], T)).toBe(0);
    // 0 is used (found on the chain), so 1 is next.
    expect(nextToDerive(new Map([[0, 1]]), keys.slice(0, 1), T)).toBe(1);
    // Numbers the person marked need no key of their own.
    expect(nextToDerive(new Map([[0, 1], [1, 1]]), [], T)).toBe(2);
    // The recommended number has its key: nothing left to derive.
    expect(nextToDerive(new Map([[0, 1]]), keys.slice(0, 2), T)).toBeNull();
    // Keys of another key type do not count.
    expect(nextToDerive(new Map(), [{ number: 0, keyType: 'other/type', publicKey: key(1) }], T)).toBe(0);
  });
});

describe('picking a number', () => {
  it('asks once more from 20 past the first pick', () => {
    expect(FAR_AHEAD).toBe(20);
    expect(isFarAhead(19, 0)).toBe(false);
    expect(isFarAhead(20, 0)).toBe(true);
    expect(isFarAhead(24, 5)).toBe(false);
    expect(isFarAhead(25, 5)).toBe(true);
    expect(isFarAhead(0, 5)).toBe(false);
  });

  it("uses the owner's wording, with the number as people count it", () => {
    expect(ordinal(0)).toBe(1);
    expect(farAheadCaution(20)).toBe('鍵を見失うリスクがあるため、小さい番号から詰めて使うことが推奨されています。この21番目の鍵でよろしいですか？');
  });

  it('shortens a public key for a row', () => {
    expect(shortKey('0x9feb56347e8b95e5c18e1879d3ecf3bd8aa1a5ce8e63e5240b7521b3648b8298')).toBe('9feb5634 ・・ 8b8298');
  });
});
