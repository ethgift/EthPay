import { open, seal } from '@/core/crypto/aead';

import { afterFailure, MAX_WAIT_MS, NO_FAILURES, onThisRun, parseAttempts, waitRemaining, type Clock } from '../attempts';
import { memoryStorage } from '../storage';
import { isValidPin, Vault } from '../vault';

// Tiny Argon2id settings keep the tests fast; the app uses PIN_KDF.
const FAST = { alg: 'argon2id' as const, m: 64, t: 1, p: 1 };
const PHRASE = 'test test test test test test test test test test test junk';

/**
 * A clock the test moves: `tick` lets time pass (both clocks), `setWall` sets the phone's clock only (the
 * monotonic one does not move), `restart` is another run of the app (the monotonic clock starts over).
 */
function testClock(wall = 1_000_000) {
  const c: Clock = { wall, boot: 'run-1', mono: 5_000 };
  let runs = 1;
  return {
    clock: () => ({ ...c }),
    tick: (ms: number) => {
      c.wall += ms;
      c.mono += ms;
    },
    setWall: (to: number) => void (c.wall = to),
    restart: () => {
      c.boot = `run-${++runs}`;
      c.mono = 0;
    },
  };
}

function setup() {
  const t = testClock();
  const storage = memoryStorage();
  const vault = new Vault({ storage, clock: t.clock, kdf: FAST });
  return { vault, storage, ...t };
}

describe('aead', () => {
  it('round-trips and rejects a wrong key, tampering or another slot', () => {
    const key = new Uint8Array(32).fill(7);
    const blob = seal(key, new TextEncoder().encode('hello'), new TextEncoder().encode('slot-a'));
    expect(new TextDecoder().decode(open(key, blob, new TextEncoder().encode('slot-a')))).toBe('hello');
    expect(() => open(new Uint8Array(32), blob, new TextEncoder().encode('slot-a'))).toThrow();
    expect(() => open(key, blob, new TextEncoder().encode('slot-b'))).toThrow();
    const bad = blob.slice();
    bad[bad.length - 1] ^= 1;
    expect(() => open(key, bad, new TextEncoder().encode('slot-a'))).toThrow();
  });
});

const at = (mono: number, boot = 'b', wall = 0): Clock => ({ wall, boot, mono });

describe('attempt limit (D53)', () => {
  it('gives 3 free tries, then 60 s, four times longer each time, up to one day', () => {
    let st = NO_FAILURES;
    const waits: number[] = [];
    for (let i = 0; i < 10; i++) {
      st = afterFailure(st, at(0));
      waits.push(waitRemaining(st, at(0)) / 1000);
    }
    expect(waits).toEqual([0, 0, 0, 60, 240, 960, 3840, 15360, 61440, 86400]);
  });

  it('counts a wait down on the monotonic clock only', () => {
    const st = afterFailure(afterFailure(afterFailure(afterFailure(NO_FAILURES, at(0)), at(0)), at(0)), at(100, 'b', 1_000));
    expect(waitRemaining(st, at(100, 'b', 1_000))).toBe(60_000);
    // The phone's clock a day ahead, the monotonic one not moved: still the whole wait.
    expect(waitRemaining(st, at(100, 'b', 1_000 + 86_400_000))).toBe(60_000);
    // The phone's clock set back: no longer either.
    expect(waitRemaining(st, at(100, 'b', -1e12))).toBe(60_000);
    expect(waitRemaining(st, at(30_100, 'b', 0))).toBe(30_000);
    expect(waitRemaining(st, at(60_100, 'b', 0))).toBe(0);
  });

  it('in another run, counts the wait again from its full length (never shorter)', () => {
    const st = { failures: 4, lockedUntil: 0, wait: { boot: 'b', startMono: 0, ms: 60_000 } };
    expect(waitRemaining(st, at(59_000, 'b'))).toBe(1_000);
    expect(waitRemaining(st, at(59_000, 'other'))).toBe(60_000);
    const moved = onThisRun(st, at(7, 'other', 500));
    expect(moved).toEqual({ failures: 4, lockedUntil: 500 + 60_000, wait: { boot: 'other', startMono: 7, ms: 60_000 } });
  });

  it('a record from before (by the phone clock) is held to one day and moved onto the monotonic clock (L2)', () => {
    const now = Date.UTC(2026, 11, 9);
    const far = { failures: 5, lockedUntil: Date.UTC(2090, 0, 1) };
    expect(waitRemaining(far, at(0, 'b', now))).toBe(MAX_WAIT_MS);
    expect(onThisRun(far, at(3, 'b', now))).toEqual({ failures: 5, lockedUntil: now + MAX_WAIT_MS, wait: { boot: 'b', startMono: 3, ms: MAX_WAIT_MS } });
    const over = { failures: 5, lockedUntil: now - 1 };
    expect(onThisRun(over, at(0, 'b', now))).toEqual({ failures: 5, lockedUntil: 0 });
  });

  it('treats a damaged record as over the limit', () => {
    const c = at(5, 'b', 5);
    expect(waitRemaining(parseAttempts('{not json', c), c)).toBe(60_000);
  });
});

/**
 * L1 and L2 (docs/security/AUDIT_2026-12-09.md), from the PoC with its expectations turned: moving the phone's
 * clock forward skipped a wait, and setting it forward before the mistakes and back after them left a wait of
 * decades. Now waits run on the monotonic clock.
 */
describe('wrong-PIN wait and the phone clock (L1, L2)', () => {
  const PIN = '135790';

  it('setting the clock 31 s, or a day, ahead does not end a wait', async () => {
    const { vault, setWall, tick } = setup();
    (await vault.create(PIN)).lock();
    for (let i = 0; i < 3; i++) expect(await vault.unlockWithPin('000000')).toEqual({ ok: false, reason: 'wrong', waitMs: 0 });
    expect(await vault.unlockWithPin('000000')).toEqual({ ok: false, reason: 'wrong', waitMs: 60_000 });
    setWall(1_000_000 + 31_000);
    expect(await vault.unlockWithPin(PIN)).toEqual({ ok: false, reason: 'wait', waitMs: 60_000 });
    setWall(1_000_000 + 86_400_000);
    expect(await vault.unlockWithPin(PIN)).toEqual({ ok: false, reason: 'wait', waitMs: 60_000 });
    tick(60_000);
    expect((await vault.unlockWithPin(PIN)).ok).toBe(true);
  });

  it('clock at 2090 for the mistakes, then back to 2026: the wait is the rules\' wait, and it counts down', async () => {
    const t = testClock(Date.UTC(2090, 0, 1));
    const vault = new Vault({ storage: memoryStorage(), clock: t.clock, kdf: FAST });
    (await vault.create(PIN)).lock();
    for (let i = 0; i < 4; i++) await vault.unlockWithPin('000000');
    t.setWall(Date.UTC(2026, 11, 9));
    const wait = await vault.waitMs();
    expect(wait).toBe(60_000);
    expect(wait).toBeLessThanOrEqual(MAX_WAIT_MS);
    t.tick(60_000);
    expect((await vault.unlockWithPin(PIN)).ok).toBe(true);
  });

  it('a record written before, ending in 2090, waits one day and counts down from there', async () => {
    const { vault, storage, tick, clock } = setup();
    (await vault.create(PIN)).lock();
    await storage.set('vault.attempts', JSON.stringify({ failures: 5, lockedUntil: Date.UTC(2090, 0, 1) }));
    expect(await vault.waitMs()).toBe(MAX_WAIT_MS);
    expect(JSON.parse((await storage.get('vault.attempts'))!).wait).toEqual({ boot: 'run-1', startMono: clock().mono, ms: MAX_WAIT_MS });
    tick(60 * 60 * 1000);
    expect(await vault.waitMs()).toBe(MAX_WAIT_MS - 60 * 60 * 1000);
    tick(MAX_WAIT_MS);
    expect((await vault.unlockWithPin(PIN)).ok).toBe(true);
  });

  it('another run counts the wait again from its full length, not shorter', async () => {
    const { vault, tick, restart } = setup();
    (await vault.create(PIN)).lock();
    for (let i = 0; i < 4; i++) await vault.unlockWithPin('000000');
    tick(50_000);
    expect(await vault.waitMs()).toBe(10_000);
    restart();
    expect(await vault.waitMs()).toBe(60_000);
    tick(30_000);
    expect(await vault.waitMs()).toBe(30_000);
    tick(30_000);
    expect((await vault.unlockWithPin(PIN)).ok).toBe(true);
  });

  it('a wait that ended is not served again after a restart', async () => {
    const { vault, tick, restart } = setup();
    (await vault.create(PIN)).lock();
    for (let i = 0; i < 4; i++) await vault.unlockWithPin('000000');
    tick(60_000);
    expect(await vault.waitMs()).toBe(0);
    restart();
    expect(await vault.waitMs()).toBe(0);
    // The count is kept: the next mistake waits four minutes.
    expect(await vault.unlockWithPin('000000')).toEqual({ ok: false, reason: 'wrong', waitMs: 240_000 });
  });
});

describe('Vault', () => {
  it('only accepts 6-digit PINs', () => {
    expect(isValidPin('123456')).toBe(true);
    expect(isValidPin('12345')).toBe(false);
    expect(isValidPin('12345a')).toBe(false);
  });

  it('stores a secret that only the right PIN can read', async () => {
    const { vault, storage } = setup();
    const s = await vault.create('482913');
    await vault.putSecret(s, 'w1', { kind: 'mnemonic', words: PHRASE });
    s.lock();
    expect(s.locked).toBe(true);

    // Nothing in storage contains the phrase or the PIN in the clear.
    const everything = JSON.stringify(storage.dump());
    expect(everything).not.toContain('junk');
    expect(everything).not.toContain('482913');

    const bad = await vault.unlockWithPin('000000');
    expect(bad).toEqual({ ok: false, reason: 'wrong', waitMs: 0 });

    const good = await vault.unlockWithPin('482913');
    if (!good.ok) throw new Error('should unlock');
    expect(await vault.getSecret(good.session, 'w1')).toEqual({ kind: 'mnemonic', words: PHRASE });
    expect(await vault.ids()).toEqual(['w1']);
  });

  it('makes the user wait after four wrong PINs and resets on success', async () => {
    const { vault, tick } = setup();
    (await vault.create('482913')).lock();
    for (let i = 0; i < 3; i++) expect((await vault.unlockWithPin('111111')).ok).toBe(false);
    const fourth = await vault.unlockWithPin('111111');
    expect(fourth).toEqual({ ok: false, reason: 'wrong', waitMs: 60_000 });

    // Even the right PIN is refused while waiting.
    expect(await vault.unlockWithPin('482913')).toEqual({ ok: false, reason: 'wait', waitMs: 60_000 });
    tick(60_000);
    expect((await vault.unlockWithPin('482913')).ok).toBe(true);
    expect(await vault.waitMs()).toBe(0);
  });

  it('unlocks with biometrics and turns them off when the OS drops the key', async () => {
    const { vault, storage } = setup();
    const s = await vault.create('482913');
    await vault.putSecret(s, 'w1', { kind: 'privateKey', hex: 'ab'.repeat(32) });
    expect(await vault.unlockWithBiometrics()).toEqual({ ok: false, reason: 'off' });
    await vault.enableBiometrics(s);
    s.lock();

    const bio = await vault.unlockWithBiometrics();
    if (!bio.ok) throw new Error('should unlock');
    expect((await vault.getSecret(bio.session, 'w1')).kind).toBe('privateKey');

    await storage.delete('vault.bio'); // what the OS does when biometrics change
    expect(await vault.unlockWithBiometrics()).toEqual({ ok: false, reason: 'invalidated' });
    expect(await vault.biometricsEnabled()).toBe(false);
  });

  it('changes the PIN and keeps the secrets', async () => {
    const { vault } = setup();
    const s = await vault.create('482913');
    await vault.putSecret(s, 'w1', { kind: 'mnemonic', words: PHRASE });
    await vault.changePin(s, '730561');
    s.lock();
    expect((await vault.unlockWithPin('482913')).ok).toBe(false);
    const r = await vault.unlockWithPin('730561');
    if (!r.ok) throw new Error('should unlock');
    expect((await vault.getSecret(r.session, 'w1')).kind).toBe('mnemonic');
  });

  it('refuses a locked session, bad ids and a second create', async () => {
    const { vault } = setup();
    const s = await vault.create('482913');
    await expect(vault.create('482913')).rejects.toThrow();
    await expect(vault.putSecret(s, '../x', { kind: 'mnemonic', words: PHRASE })).rejects.toThrow();
    s.lock();
    await expect(vault.putSecret(s, 'w1', { kind: 'mnemonic', words: PHRASE })).rejects.toThrow('locked');
  });

  it('deletes secrets and destroys everything', async () => {
    const { vault, storage } = setup();
    const s = await vault.create('482913');
    await vault.putSecret(s, 'w1', { kind: 'mnemonic', words: PHRASE });
    await vault.putSecret(s, 'w2', { kind: 'mnemonic', words: PHRASE });
    await vault.deleteSecret('w1');
    expect(await vault.ids()).toEqual(['w2']);
    await vault.enableBiometrics(s);
    await vault.destroy();
    expect(storage.dump()).toEqual({});
    expect(await vault.exists()).toBe(false);
  });
});

describe('the steps of an unlock (timing in development builds: wallet/unlockTiming)', () => {
  // A test PIN.
  const PIN = '135790';

  it('names each step as it ends, and nothing else', async () => {
    const { vault } = setup();
    (await vault.create(PIN)).lock();
    const told: unknown[][] = [];
    const r = await vault.unlockWithPin(PIN, (...args: unknown[]) => void told.push(args));
    expect(r.ok).toBe(true);
    expect(told).toEqual([['vault-attempts-read'], ['vault-attempt-counted'], ['vault-meta-read'], ['vault-kdf-and-unwrap'], ['vault-attempts-cleared']]);
  });

  it('stops naming them where a wrong PIN or a wait stops the unlock', async () => {
    const { vault } = setup();
    (await vault.create(PIN)).lock();
    const told: string[] = [];
    expect((await vault.unlockWithPin('000001', (n) => void told.push(n))).ok).toBe(false);
    expect(told).toEqual(['vault-attempts-read', 'vault-attempt-counted', 'vault-meta-read', 'vault-kdf-and-unwrap']);
    // Until the wait (three wrong PINs are free, D53): then nothing is checked.
    for (let i = 0; i < 5 && (await vault.waitMs()) === 0; i++) await vault.unlockWithPin('000001');
    expect(await vault.waitMs()).toBeGreaterThan(0);
    told.length = 0;
    const r = await vault.unlockWithPin(PIN, (n) => void told.push(n));
    expect(r.ok).toBe(false);
    expect(told).toEqual(['vault-attempts-read']);
  });
});
