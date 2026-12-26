/**
 * Audit L1 (docs/security/AUDIT_2026-12-09.md): any six digits were taken as a PIN, 000000 and 123456 included.
 * Made from the PoC (docs/security/poc/tests/ts/lock/l1l2-pin.test.ts on docs/design-plan) with its
 * expectations turned: easy PINs are refused when a PIN is chosen; a vault made with one still opens.
 */
import { memoryStorage } from '../storage';
import { pinWeakness } from '../pinRules';
import { isValidPin, Vault } from '../vault';

const FAST = { alg: 'argon2id' as const, m: 64, t: 1, p: 1 };

describe('L1: PINs that are easy to guess', () => {
  it('refuses the same digit, runs, repeats, dates and well-known ones', () => {
    const weak = ['123456', '000000', '111111', '654321', '121212', '199001', '500304', '123123', '112233', '147258', '890123', '987654', '111222', '201512', '122599', '310899', '314159'];
    expect(weak.map((p) => [p, pinWeakness(p) !== null])).toEqual(weak.map((p) => [p, true]));
    expect(pinWeakness('000000')).toBe('same');
    expect(pinWeakness('890123')).toBe('sequence');
    expect(pinWeakness('123123')).toBe('repeat');
    // A Japanese-era birthday (Showa 50, March 4th) reads as YYMMDD.
    expect(pinWeakness('500304')).toBe('date');
  });

  it('takes ordinary PINs, the ones the tests use among them', () => {
    for (const p of ['135790', '482913', '730561', '869247', '596817']) expect([p, pinWeakness(p)]).toEqual([p, null]);
  });

  it('refuses about one in ten six-digit PINs, mostly dates', () => {
    let weak = 0;
    let dates = 0;
    for (let i = 0; i < 1_000_000; i++) {
      const w = pinWeakness(String(i).padStart(6, '0'));
      if (w) weak++;
      if (w === 'date') dates++;
    }
    expect(weak / 1_000_000).toBeGreaterThan(0.08);
    expect(weak / 1_000_000).toBeLessThan(0.11);
    expect(dates / weak).toBeGreaterThan(0.9);
  });
});

describe('L1: the vault holds the rule too', () => {
  it('will not be made, nor changed, with an easy PIN', async () => {
    const v = new Vault({ storage: memoryStorage(), kdf: FAST });
    await expect(v.create('000000')).rejects.toThrow('too easy');
    const s = await v.create('135790');
    await expect(v.changePin(s, '123456')).rejects.toThrow('too easy');
    s.lock();
    expect((await v.unlockWithPin('135790')).ok).toBe(true);
  });

  it('a vault made with an easy PIN before the rule still opens with it', async () => {
    const storage = memoryStorage();
    let Before!: typeof Vault;
    jest.isolateModules(() => {
      jest.doMock('../pinRules', () => ({ pinWeakness: () => null }));
      Before = jest.requireActual<typeof import('../vault')>('../vault').Vault;
    });
    (await new Before({ storage, kdf: FAST }).create('123456')).lock();
    expect(isValidPin('123456')).toBe(true);
    const r = await new Vault({ storage, kdf: FAST }).unlockWithPin('123456');
    expect(r.ok).toBe(true);
  });
});
