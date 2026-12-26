/**
 * docs/DEVICE_LOCK.md: the vault opened by the phone's own lock, its spare key (1.4, 1.5), and the change between that and the
 * app's own passcode (3.3). The phone is a stand-in: Android's memory and file apart (D110), a screen lock that can be
 * taken off and put back, a prompt that can be cancelled, and a stop at any write.
 */
import { base64 } from '@scure/base';

import type { ScreenLock } from '@/core/guard/screenLock';

import type { Clock } from '../attempts';
import type { ItemOptions, SecretStorage } from '../storage';
import { STORAGE_FULL_CODE } from '../storageFull';
import { Vault, type Secret, type VaultSession } from '../vault';

const FAST = { alg: 'argon2id' as const, m: 64, t: 1, p: 1 };
const PIN = '482913';
const OTHER = '730561';
const SECRET: Secret = { kind: 'privateKey', hex: 'ab'.repeat(32) };
const clock = (): Clock => ({ wall: 1_000_000, boot: 'b1', mono: 5_000 });

class Stopped extends Error {}

class PromptClosed extends Error {}

class NotPassed extends Error {}

function phone() {
  let memory = new Map<string, string>();
  let file = new Map<string, string>();
  const p = {
    lock: 'set' as ScreenLock,
    /** What the system says of the lock; a wrong answer when it differs. */
    lockSays: null as ScreenLock | null,
    cancel: false,
    /** The phone says no more than that nobody passed it (iPhone: too many tries, or a key it does not take). */
    notPassed: false,
    /** The prompt is passed, and the key does not open. */
    stuck: false,
    /** What the phone's own question answers (openStuck). */
    owner: true,
    confirms: 0,
    room: true,
    probeFails: false,
    deviceReadFails: false,
    spareFails: false,
    prompts: 0,
    biometricOnly: [] as boolean[],
    spareReads: 0,
    /** Writes and removals left before the app is stopped; the one it stops at does not happen. */
    left: Infinity,
    changes: 0,
    /** After each answer of the store, before the vault hears it. */
    answered: () => {},
    keys: () => [...file.keys()].sort(),
    file: () => new Map(file),
    memory: () => memory,
    put: (key: string, value: string) => {
      memory.set(key, value);
      file = new Map(memory);
    },
    remove: (key: string) => {
      memory.delete(key);
      file = new Map(memory);
    },
    restart: () => {
      memory = new Map(file);
      p.left = Infinity;
    },
    removeLock: () => {
      p.lock = 'none';
      p.remove('vault.device');
      p.remove('vault.bio');
    },
  };
  const change = (fn: () => void, removal = false) => {
    if (p.left <= 0) throw new Stopped();
    p.left--;
    p.changes++;
    fn();
    if (p.room) file = new Map(memory);
    else throw Object.assign(new Error('no room'), removal ? {} : { code: STORAGE_FULL_CODE });
  };
  const ask = (o?: ItemOptions) => {
    if (o?.place !== 'device' && !o?.biometric) return;
    if (p.lock !== 'set') throw new Error('no screen lock');
    p.prompts++;
    p.biometricOnly.push(o.biometricOnly ?? false);
    if (p.cancel) throw new PromptClosed('cancelled');
    if (p.notPassed) throw new NotPassed('Authentication failed.');
    if (p.stuck) throw new Error('did not open');
  };
  const storage: SecretStorage = {
    async get(key, o) {
      if (o?.place === 'spare') p.spareReads++;
      if (o?.place === 'device') {
        if (p.deviceReadFails) throw new Error('no answer');
        if (memory.has(key)) ask(o);
        else return null;
      } else if (o?.biometric && memory.has(key)) ask(o);
      return memory.get(key) ?? null;
    },
    async set(key, value, o) {
      if (o?.place === 'spare' && p.spareFails) throw new Error('no answer');
      if (o?.biometric) ask(o);
      change(() => memory.set(key, value));
    },
    async delete(key) {
      if (memory.has(key)) change(() => memory.delete(key), true);
    },
    places: {
      async probe(key) {
        if (p.probeFails) throw new Error('no answer');
        return memory.has(key) ? 'present' : 'gone';
      },
      async clear(key) {
        if (memory.has(key)) change(() => memory.delete(key), true);
      },
      closed: (e) => e instanceof PromptClosed,
      notPassed: (e) => e instanceof NotPassed,
    },
  };
  for (const name of ['get', 'set', 'delete'] as const) {
    const plain = storage[name] as (...args: unknown[]) => Promise<unknown>;
    (storage as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      const answer = await plain(...args);
      p.answered();
      return answer;
    };
  }
  const vault = (deps: { keepSpare?: boolean } = {}) =>
    new Vault({
      storage,
      clock,
      kdf: FAST,
      lockOfPhone: () => p.lockSays ?? p.lock,
      confirm: async () => {
        p.confirms++;
        return p.owner;
      },
      ...deps,
    });
  return { p, storage, vault };
}

const opensSecret = async (v: Vault, s: VaultSession) => expect(await v.getSecret(s, 'w1')).toEqual(SECRET);

async function deviceVault() {
  const it = phone();
  const v = it.vault();
  const s = await v.createWithDevice();
  await v.putSecret(s, 'w1', SECRET);
  return { ...it, v, s };
}

async function appVault() {
  const it = phone();
  const v = it.vault();
  const s = await v.create(PIN);
  await v.putSecret(s, 'w1', SECRET);
  return { ...it, v, s };
}

describe('opened by the phone lock', () => {
  it('the first set-up asks nothing, and each opening after it asks once', async () => {
    const { p, v } = await deviceVault();
    expect(p.prompts).toBe(0);
    expect(p.confirms).toBe(0);
    // Behind the phone's lock from the first moment, not in the spare only.
    expect(p.keys()).toEqual(['vault.device', 'vault.meta', 'vault.secret.w1', 'vault.spare']);
    expect(await v.mode()).toBe('device');
    expect(await v.biometricsEnabled()).toBe(false);
    expect(await v.deviceState()).toBe('ready');
    const r = await v.unlockWithDevice('open');
    expect(p.prompts).toBe(1);
    if (!r.ok) throw new Error(r.reason);
    await opensSecret(v, r.session);
    expect(p.spareReads).toBe(1); // The one that checked it when it was made.
  });

  it('keeps nothing a passcode could be tried on', async () => {
    const { p } = await deviceVault();
    const meta = JSON.parse(p.file().get('vault.meta') as string) as object;
    expect(meta).toEqual({ v: 2, mode: 'device', spare: true, ids: ['w1'] });
  });

  it('asks for the biometric alone when told to', async () => {
    const { p, v } = await deviceVault();
    await v.unlockWithDevice('open', { biometricOnly: true });
    expect(p.biometricOnly).toEqual([true]);
  });

  it('a set-up on a phone without a screen lock, or that does not say, is refused and leaves nothing', async () => {
    const { p, vault } = phone();
    for (const lock of ['none', 'unknown'] as const) {
      p.lockSays = lock;
      await expect(vault().createWithDevice()).rejects.toThrow('no screen lock');
    }
    expect(p.keys()).toEqual([]);
  });

  it('a set-up whose key is not there afterwards, or that has no spare, is none', async () => {
    const { p, storage, vault } = phone();
    const probe = storage.places!.probe;
    storage.places!.probe = async (key, place) => (place === 'device' ? 'gone' : probe(key, place));
    await expect(vault().createWithDevice()).rejects.toThrow('not there');
    expect(p.keys()).toEqual([]);
    storage.places!.probe = probe;
    p.spareFails = true;
    await expect(vault().createWithDevice()).rejects.toThrow('no answer');
    expect(p.keys()).toEqual([]);
    p.spareFails = false;
    (await vault().createWithDevice()).lock();
  });

  it('a set-up without room leaves nothing, in memory either', async () => {
    const { p, vault } = phone();
    p.room = false;
    await expect(vault().createWithDevice()).rejects.toMatchObject({ code: STORAGE_FULL_CODE });
    expect([...p.memory().keys()]).toEqual([]);
  });

  it('does not take the place of a vault that is there', async () => {
    const { p, v } = await appVault();
    const before = p.file();
    await expect(v.createWithDevice()).rejects.toThrow('already exists');
    expect(p.file()).toEqual(before);
  });

  it('has no passcode to try, change or put a biometric copy beside', async () => {
    const { p, v, s } = await deviceVault();
    await expect(v.unlockWithPin(PIN)).rejects.toThrow('no passcode');
    await expect(v.changePin(s, OTHER)).rejects.toThrow('no passcode');
    await expect(v.enableBiometrics(s)).rejects.toThrow('no passcode');
    expect(await v.unlockWithBiometrics()).toEqual({ ok: false, reason: 'off' });
    await v.tidy();
    expect(p.keys()).toEqual(['vault.device', 'vault.meta', 'vault.secret.w1', 'vault.spare']);
  });

  it('a build without the patch refuses it', async () => {
    const { storage } = phone();
    const v = new Vault({ storage: { ...storage, places: undefined }, clock, kdf: FAST });
    await expect(v.createWithDevice()).rejects.toThrow('cannot use the phone lock');
  });
});

describe('the key behind the phone lock is never removed by itself', () => {
  it('a cancel, a key that does not open and no answer: said apart, nothing changed, the spare not read', async () => {
    const { p, v } = await deviceVault();
    const before = p.file();
    const reads = p.spareReads;
    p.cancel = true;
    expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason: 'cancelled' });
    p.cancel = false;
    p.deviceReadFails = true;
    expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason: 'stuck' });
    p.probeFails = true;
    expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason: 'unread' });
    expect(await v.deviceState()).toBe('retry');
    expect(p.file()).toEqual(before);
    expect(p.spareReads).toBe(reads);
    p.deviceReadFails = false;
    p.probeFails = false;
    expect((await v.unlockWithDevice('open')).ok).toBe(true);
  });

  it('"nobody passed it" is a closed prompt at first, and the other way is offered from the third time in a row', async () => {
    const { p, v } = await deviceVault();
    p.notPassed = true;
    for (const reason of ['cancelled', 'cancelled']) expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason });
    await expect(v.openStuck('open')).rejects.toThrow('not tried');
    p.notPassed = false;
    expect((await v.unlockWithDevice('open')).ok).toBe(true);
    p.notPassed = true;
    for (const reason of ['cancelled', 'cancelled', 'stuck']) expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason });
    // The phone's own question all the same.
    p.owner = false;
    await expect(v.openStuck('open')).rejects.toThrow('Not confirmed');
    p.owner = true;
    await opensSecret(v, await v.openStuck('open'));
  });

  it('gone without a spare: said to be lost, and nothing is removed', async () => {
    const { p, vault } = phone();
    const v = vault({ keepSpare: false });
    await v.createWithDevice();
    await v.unlockWithDevice('open');
    p.removeLock();
    const before = p.file();
    expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason: 'gone' });
    expect(await v.deviceState()).toBe('lost');
    await expect(v.recoverToApp(PIN)).rejects.toThrow('no spare');
    expect(p.file()).toEqual(before);
  });

  it('a record that cannot be read, or of a mode not known, removes nothing', async () => {
    const { p, storage, vault } = phone();
    (await vault().createWithDevice()).lock();
    const get = storage.get;
    storage.get = async () => {
      throw new Error('no answer');
    };
    await expect(vault().tidy()).rejects.toThrow('no answer');
    storage.get = get;
    p.put('vault.meta', JSON.stringify({ v: 3, mode: 'later', ids: [] }));
    await expect(vault().tidy()).rejects.toThrow('Unknown');
    expect(p.keys()).toEqual(['vault.device', 'vault.meta', 'vault.spare']);
  });
});

describe('the spare key (1.4)', () => {
  it('the lock was taken off: a passcode of the app opens the wallet, and the spare is gone', async () => {
    const { p, v } = await deviceVault();
    p.removeLock();
    p.restart();
    expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason: 'gone' });
    expect(await v.deviceState()).toBe('toApp');
    await opensSecret(v, await v.recoverToApp(PIN));
    expect(p.keys()).toEqual(['vault.attempts', 'vault.meta', 'vault.secret.w1']);
    expect(await v.mode()).toBe('app');
    const r = await v.unlockWithPin(PIN);
    if (!r.ok) throw new Error(r.reason);
    await opensSecret(v, r.session);
    expect((await v.unlockWithPin(OTHER)).ok).toBe(false);
  });

  it('the lock was put back: one question, and the phone lock opens it again', async () => {
    const { p, v } = await deviceVault();
    p.removeLock();
    p.lock = 'set';
    expect(await v.deviceState()).toBe('toDevice');
    p.cancel = true;
    await expect(v.recoverToDevice('open')).rejects.toThrow('cancelled');
    // The new key is there: from here on it opens as usual, with the phone's question.
    expect(await v.deviceState()).toBe('ready');
    p.cancel = false;
    p.remove('vault.device');
    const asked = p.prompts;
    await opensSecret(v, await v.recoverToDevice('open'));
    expect(p.prompts).toBe(asked + 1);
    expect(await v.deviceState()).toBe('ready');
    expect((await v.unlockWithDevice('open')).ok).toBe(true);
    expect(p.keys()).toContain('vault.spare');
  });

  it('opens nothing while the phone still has its key, whatever is said of the lock', async () => {
    const { p, v } = await deviceVault();
    const reads = p.spareReads;
    for (const says of ['none', 'set', 'unknown'] as const) {
      p.lockSays = says;
      expect(await v.deviceState()).toBe('ready');
      await expect(v.recoverToApp(PIN)).rejects.toThrow('still there');
      await expect(v.recoverToDevice('open')).rejects.toThrow('still there');
    }
    expect(p.spareReads).toBe(reads);
    expect(await v.mode()).toBe('device');
  });

  it('opens nothing while the phone does not say, of its key or of its lock', async () => {
    const { p, v } = await deviceVault();
    p.removeLock();
    const reads = p.spareReads;
    p.probeFails = true;
    await expect(v.recoverToApp(PIN)).rejects.toThrow('no answer');
    p.probeFails = false;
    p.lockSays = 'unknown';
    expect(await v.deviceState()).toBe('retry');
    await expect(v.recoverToApp(PIN)).rejects.toThrow('not as expected');
    await expect(v.recoverToDevice('open')).rejects.toThrow('not as expected');
    // Each way only with its own answer.
    p.lockSays = 'set';
    await expect(v.recoverToApp(PIN)).rejects.toThrow('not as expected');
    p.lockSays = 'none';
    await expect(v.recoverToDevice('open')).rejects.toThrow('not as expected');
    expect(p.spareReads).toBe(reads);
  });

  it('a weak passcode is refused before the spare is read', async () => {
    const { p, v } = await deviceVault();
    p.removeLock();
    const reads = p.spareReads;
    await expect(v.recoverToApp('111111')).rejects.toThrow('too easy');
    expect(p.spareReads).toBe(reads);
  });

  it('one that could not be written, or went missing, is made at the next opening', async () => {
    const { p, v, s } = await appVault();
    p.spareFails = true;
    await v.disableAppPasscode(s, 'open');
    expect(p.keys()).toEqual(['vault.device', 'vault.meta', 'vault.secret.w1']);
    p.spareFails = false;
    await v.unlockWithDevice('open');
    expect(p.keys()).toEqual(['vault.device', 'vault.meta', 'vault.secret.w1', 'vault.spare']);
    p.remove('vault.spare');
    await v.unlockWithDevice('open');
    expect(p.file().get('vault.spare')).toBe(p.file().get('vault.device'));
  });

  it('where none is to be kept, there is one until the key has opened, and then no more', async () => {
    const { p, vault } = phone();
    const v = vault({ keepSpare: false });
    await v.createWithDevice();
    expect(p.keys()).toContain('vault.spare');
    expect(await v.unlockWithDevice('open')).toMatchObject({ ok: true });
    expect(p.keys()).not.toContain('vault.spare');
    expect(await v.unlockWithDevice('open')).toMatchObject({ ok: true });
  });
});

describe('a key that is there and does not open (1.5)', () => {
  it('at the first opening: the phone’s own question, then the spare, and a passcode of the app', async () => {
    const { p, v } = await deviceVault();
    p.stuck = true;
    const before = p.file();
    expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason: 'stuck' });
    const session = await v.openStuck('open');
    expect(p.confirms).toBe(1);
    await opensSecret(v, session);
    expect(p.file()).toEqual(before); // Stopped here, all is as it was.
    await v.enableAppPasscode(session, PIN);
    expect(p.keys()).toEqual(['vault.attempts', 'vault.meta', 'vault.secret.w1']);
    const r = await v.unlockWithPin(PIN);
    if (!r.ok) throw new Error(r.reason);
    await opensSecret(v, r.session);
  });

  it('is no way round the lock: not without a yes, not after a cancel, not before the key was tried', async () => {
    const { p, v } = await deviceVault();
    const reads = p.spareReads;
    await expect(v.openStuck('open')).rejects.toThrow('not tried');
    p.cancel = true;
    await v.unlockWithDevice('open');
    await expect(v.openStuck('open')).rejects.toThrow('not tried');
    p.cancel = false;
    p.stuck = true;
    // The biometric alone failing says nothing of the key.
    expect(await v.unlockWithDevice('open', { biometricOnly: true })).toEqual({ ok: false, reason: 'cancelled' });
    await expect(v.openStuck('open')).rejects.toThrow('not tried');
    expect(p.confirms).toBe(0);
    await v.unlockWithDevice('open');
    p.owner = false;
    await expect(v.openStuck('open')).rejects.toThrow('Not confirmed');
    p.owner = true;
    p.lockSays = 'none';
    await expect(v.openStuck('open')).rejects.toThrow('not as expected');
    p.lockSays = null;
    expect(p.spareReads).toBe(reads);
    // It opened after all: the way is closed again.
    p.stuck = false;
    expect((await v.unlockWithDevice('open')).ok).toBe(true);
    await expect(v.openStuck('open')).rejects.toThrow('not tried');
    expect(p.spareReads).toBe(reads);
  });

  it('the same way where the phone never says whether the key is there, and not where it says it is gone', async () => {
    const { p, v } = await deviceVault();
    p.deviceReadFails = true;
    p.probeFails = true;
    expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason: 'unread' });
    await opensSecret(v, await v.openStuck('open'));
    p.probeFails = false;
    p.remove('vault.device');
    const reads = p.spareReads;
    await expect(v.openStuck('open')).rejects.toThrow('not there');
    expect(p.spareReads).toBe(reads);
    expect(await v.deviceState()).toBe('toDevice');
  });

  it('in Settings the new key is opened before the passcode goes: one that does not open changes nothing', async () => {
    const { p, v, s } = await appVault();
    p.stuck = true;
    const before = p.file();
    await expect(v.disableAppPasscode(s, 'open')).rejects.toThrow('did not open');
    expect(p.file()).toEqual(before);
    expect((await v.unlockWithPin(PIN)).ok).toBe(true);
  });
});

describe('the passcode turned on and off (3.3)', () => {
  it('on: the passcode opens it, and neither the phone lock nor the spare does', async () => {
    const { p, v, s } = await deviceVault();
    await v.enableAppPasscode(s, PIN);
    expect(p.keys()).toEqual(['vault.attempts', 'vault.meta', 'vault.secret.w1']);
    expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason: 'off' });
    await expect(v.recoverToApp(OTHER)).rejects.toThrow('no spare');
    expect((await v.unlockWithPin(PIN)).ok).toBe(true);
  });

  it('off: the phone lock opens it, after one question', async () => {
    const { p, v, s } = await appVault();
    await v.enableBiometrics(s);
    const asked = p.prompts;
    await v.disableAppPasscode(s, 'open');
    expect(p.prompts).toBe(asked + 1);
    expect(p.keys()).toEqual(['vault.device', 'vault.meta', 'vault.secret.w1', 'vault.spare']);
    const r = await v.unlockWithDevice('open');
    if (!r.ok) throw new Error(r.reason);
    await opensSecret(v, r.session);
  });

  it('off is refused without a screen lock, and a cancel changes nothing', async () => {
    const { p, v, s } = await appVault();
    const before = p.file();
    for (const lock of ['none', 'unknown'] as const) {
      p.lockSays = lock;
      await expect(v.disableAppPasscode(s, 'open')).rejects.toThrow('no screen lock');
    }
    p.lockSays = null;
    p.cancel = true;
    await expect(v.disableAppPasscode(s, 'open')).rejects.toThrow('cancelled');
    expect(p.file()).toEqual(before);
  });

  it('a wallet from before (v 1) is one with the passcode on, and can turn it off', async () => {
    const { p, v } = await appVault();
    const { mode: _mode, ...old } = JSON.parse(p.file().get('vault.meta') as string) as Record<string, unknown>;
    p.put('vault.meta', JSON.stringify({ ...old, v: 1 }));
    expect(await v.mode()).toBe('app');
    expect(await v.deviceState()).toBe('ready');
    await v.tidy();
    const r = await v.unlockWithPin(PIN);
    if (!r.ok) throw new Error(r.reason);
    await v.changePin(r.session, OTHER);
    expect((await v.unlockWithPin(OTHER)).ok).toBe(true);
    await v.disableAppPasscode(r.session, 'open');
    const d = await v.unlockWithDevice('open');
    if (!d.ok) throw new Error(d.reason);
    await opensSecret(v, d.session);
  });

  it('a forgotten passcode is set anew with the biometric, and the wait is over', async () => {
    const { v, s } = await appVault();
    await v.enableBiometrics(s);
    for (let i = 0; i < 4; i++) await v.unlockWithPin('135790');
    expect(await v.waitMs()).toBeGreaterThan(0);
    const b = await v.unlockWithBiometrics();
    if (!b.ok) throw new Error(b.reason);
    await v.changePin(b.session, OTHER);
    expect(await v.waitMs()).toBe(0);
    expect((await v.unlockWithPin(OTHER)).ok).toBe(true);
  });

  it('a secret saved during the change does not put the old mode back', async () => {
    const { p, v, s } = await deviceVault();
    await Promise.all([v.enableAppPasscode(s, PIN), v.putSecret(s, 'w2', SECRET), v.deleteSecret('w1')]);
    expect(await v.mode()).toBe('app');
    expect(await v.ids()).toEqual(['w2']);
    expect(p.keys()).toEqual(['vault.attempts', 'vault.meta', 'vault.secret.w2']);
  });

  it('two changes at once: the second is refused', async () => {
    const { v, s } = await deviceVault();
    const first = v.enableAppPasscode(s, PIN);
    await expect(v.enableAppPasscode(s, OTHER)).rejects.toThrow('Another change');
    await first;
    expect((await v.unlockWithPin(PIN)).ok).toBe(true);
  });

  it('without room the old mode stays, in this run and after', async () => {
    const on = await deviceVault();
    on.p.room = false;
    await expect(on.v.enableAppPasscode(on.s, PIN)).rejects.toMatchObject({ code: STORAGE_FULL_CODE });
    on.p.room = true;
    await on.v.putSecret(on.s, 'w2', SECRET); // Saves the whole of Android's memory of the file.
    on.p.restart();
    expect(await on.v.mode()).toBe('device');
    expect((await on.v.unlockWithDevice('open')).ok).toBe(true);

    const off = await appVault();
    off.p.room = false;
    await expect(off.v.disableAppPasscode(off.s, 'open')).rejects.toMatchObject({ code: STORAGE_FULL_CODE });
    off.p.room = true;
    await off.v.putSecret(off.s, 'w2', SECRET);
    off.p.restart();
    expect((await off.v.unlockWithPin(PIN)).ok).toBe(true);
    expect(off.p.keys()).not.toContain('vault.device');
    expect(off.p.keys()).not.toContain('vault.spare');
  });
});

describe('locked at any moment of a change (the review of 2026-12-26)', () => {
  /** Runs `change` with the session locked at the nth answer of the store, for every n; after each the vault opens and holds its secret. */
  async function lockedAtEveryAnswer(make: () => ReturnType<typeof deviceVault>, change: (v: Vault, s: VaultSession) => Promise<unknown>, pins = [PIN]) {
    const said = new Set<string>();
    for (let at = 1; ; at++) {
      const it = await make();
      let n = 0;
      it.p.answered = () => {
        if (++n === at) it.s.lock();
      };
      const done = await change(it.v, it.s).then(
        () => 'done',
        () => 'refused',
      );
      it.p.answered = () => {};
      said.add(done);
      const v = it.vault();
      await v.tidy();
      let session: VaultSession | null = null;
      if ((await v.mode()) === 'device') {
        const r = await v.unlockWithDevice('open');
        if (r.ok) session = r.session;
      } else {
        for (const pin of pins) {
          const r = await v.unlockWithPin(pin);
          if (r.ok) session = r.session;
        }
      }
      if (!session) throw new Error(`locked at answer ${at}: nothing opens it`);
      await opensSecret(v, session);
      if (n < at) return { answers: n, said };
    }
  }

  it('turning the passcode on, off, and changing it: the key that opens the wallet is never lost', async () => {
    const on = await lockedAtEveryAnswer(deviceVault, (v, s) => v.enableAppPasscode(s, PIN));
    expect(on.answers).toBeGreaterThan(3);
    // Locked before the key was taken: nothing is changed. After: the change goes on with a copy of its own.
    expect([...on.said].sort()).toEqual(['done', 'refused']);
    await lockedAtEveryAnswer(appVault, (v, s) => v.disableAppPasscode(s, 'open'));
    await lockedAtEveryAnswer(appVault, (v, s) => v.changePin(s, OTHER), [PIN, OTHER]);
    await lockedAtEveryAnswer(appVault, (v, s) => v.enableBiometrics(s));
  });

  it('a key that opens nothing saved never takes the place of the one that does', async () => {
    const { p, v } = await deviceVault();
    const before = p.file();
    const wrong = await phone().vault().createWithDevice();
    await expect(v.enableAppPasscode(wrong, PIN)).rejects.toThrow('opens nothing');
    expect(p.file()).toEqual(before);
    const app = await appVault();
    const was = app.p.file().get('vault.meta');
    await expect(app.v.changePin(wrong, OTHER)).rejects.toThrow('opens nothing');
    await expect(app.v.disableAppPasscode(wrong, 'open')).rejects.toThrow('opens nothing');
    expect(app.p.file().get('vault.meta')).toBe(was);
  });

  describe('a secret that the phone cannot read (Android throws for a damaged value)', () => {
    const DAMAGED = new Error('damaged');
    const damage = (storage: SecretStorage, ...ids: string[]) => {
      const real = storage.get;
      storage.get = async (key, o) => {
        if (ids.some((id) => key === `vault.secret.${id}`)) throw DAMAGED;
        return real(key, o);
      };
    };

    it('does not stand in the way of one after it that opens', async () => {
      const on = await deviceVault();
      await on.v.putSecret(on.s, 'w2', SECRET);
      damage(on.storage, 'w1');
      await on.v.enableAppPasscode(on.s, PIN);
      const r = await on.v.unlockWithPin(PIN);
      if (!r.ok) throw new Error(r.reason);
      expect(await on.v.getSecret(r.session, 'w2')).toEqual(SECRET);
      await on.v.changePin(r.session, OTHER);
      expect((await on.v.unlockWithPin(OTHER)).ok).toBe(true);
      await on.v.disableAppPasscode(r.session, 'open');
      expect((await on.v.unlockWithDevice('open')).ok).toBe(true);
    });

    it('none that can be read: refused with what the phone said, and nothing is changed', async () => {
      const { p, storage, v, s } = await deviceVault();
      await v.putSecret(s, 'w2', SECRET);
      const before = p.file();
      damage(storage, 'w1', 'w2');
      await expect(v.enableAppPasscode(s, PIN)).rejects.toBe(DAMAGED);
      expect(p.file()).toEqual(before);
      const app = await appVault();
      const was = app.p.file().get('vault.meta');
      damage(app.storage, 'w1');
      await expect(app.v.changePin(app.s, OTHER)).rejects.toBe(DAMAGED);
      await expect(app.v.disableAppPasscode(app.s, 'open')).rejects.toBe(DAMAGED);
      expect(app.p.file().get('vault.meta')).toBe(was);
      expect(app.p.keys()).toEqual(['vault.attempts', 'vault.meta', 'vault.secret.w1']);
    });

    it('after the screen lock was taken off it stops nothing: the spare is the only key left', async () => {
      const { p, storage, v } = await deviceVault();
      const real = storage.get;
      damage(storage, 'w1');
      p.removeLock();
      await v.recoverToApp(PIN);
      storage.get = real;
      const r = await v.unlockWithPin(PIN);
      if (!r.ok) throw new Error(r.reason);
      await opensSecret(v, r.session);
    });
  });

  it('zeros are no key: not saved, and not taken for one that was', async () => {
    const { p, v } = await deviceVault();
    const zeros = { copy: () => new Uint8Array(32), key: () => new Uint8Array(32), locked: false } as unknown as VaultSession;
    const before = p.file();
    await expect(v.enableAppPasscode(zeros, PIN)).rejects.toThrow('Not a data key');
    expect(p.file()).toEqual(before);
    p.put('vault.device', base64.encode(new Uint8Array(32)));
    expect(await v.unlockWithDevice('open')).toEqual({ ok: false, reason: 'stuck' });
  });

  it('the old ways in stay until the new record reads back as it was written', async () => {
    const { p, storage, v, s } = await deviceVault();
    const real = storage.get;
    let written = false;
    p.answered = () => void (written ||= (p.memory().get('vault.meta') ?? '').includes('"app"'));
    storage.get = async (key, o) => {
      if (written && key === 'vault.meta') throw new Error('no answer');
      return real(key, o);
    };
    await v.enableAppPasscode(s, PIN);
    expect(p.keys()).toEqual(expect.arrayContaining(['vault.device', 'vault.spare']));
    storage.get = real;
    await v.tidy();
    expect(p.keys()).toEqual(['vault.attempts', 'vault.meta', 'vault.secret.w1']);
  });
});

describe('stopped at any write', () => {
  /** Runs `change` stopped at every write in turn; after each the vault opens, holds its secret, and tidy leaves only its own mode. */
  async function atEveryWrite(make: () => ReturnType<typeof deviceVault>, change: (v: Vault, s: VaultSession) => Promise<unknown>, prepare = (_: Awaited<ReturnType<typeof deviceVault>>) => {}) {
    const modes = new Set<string>();
    for (let stop = 0; ; stop++) {
      const it = await make();
      prepare(it);
      it.p.left = stop;
      const done = await change(it.v, it.s).then(
        () => true,
        () => false,
      );
      const finished = done && it.p.left > 0;
      it.p.restart();
      it.p.lockSays = null;
      const v = it.vault();
      await v.tidy();
      const mode = await v.mode();
      modes.add(mode);
      let session: VaultSession;
      if (mode === 'app') {
        const r = await v.unlockWithPin(PIN);
        if (!r.ok) throw new Error(`stop ${stop}: ${r.reason}`);
        session = r.session;
        expect(it.p.keys()).toEqual(['vault.attempts', 'vault.meta', 'vault.secret.w1']);
      } else {
        const state = await v.deviceState();
        if (state === 'toApp') session = await v.recoverToApp(PIN);
        else if (state === 'toDevice') session = await v.recoverToDevice('open');
        else {
          const r = await v.unlockWithDevice('open');
          if (!r.ok) throw new Error(`stop ${stop}: ${state} ${r.reason}`);
          session = r.session;
        }
      }
      await opensSecret(v, session);
      if (finished) return { stops: stop, modes };
    }
  }

  it('turning the passcode on', async () => {
    const r = await atEveryWrite(deviceVault, (v, s) => v.enableAppPasscode(s, PIN));
    expect(r.stops).toBeGreaterThan(3);
    expect([...r.modes].sort()).toEqual(['app', 'device']);
  });

  it('turning it off', async () => {
    const r = await atEveryWrite(appVault, (v, s) => v.disableAppPasscode(s, 'open'));
    expect(r.stops).toBeGreaterThan(3);
    expect([...r.modes].sort()).toEqual(['app', 'device']);
  });

  it('after the lock was taken off, and after it was put back', async () => {
    await atEveryWrite(deviceVault, (v) => v.recoverToApp(PIN), ({ p }) => p.removeLock());
    await atEveryWrite(deviceVault, (v) => v.recoverToDevice('open'), ({ p }) => {
      p.removeLock();
      p.lock = 'set';
    });
  });

  it('the first set-up: no vault, or one that opens; never a leftover key', async () => {
    for (let stop = 0; ; stop++) {
      const { p, vault } = phone();
      p.left = stop;
      const ok = await vault().createWithDevice().then(() => true, () => false);
      const finished = ok && p.left > 0;
      p.restart();
      const v = vault();
      await v.tidy();
      if (await v.exists()) expect((await v.unlockWithDevice('open')).ok).toBe(true);
      else expect(p.keys()).toEqual([]);
      if (finished) break;
    }
  });
});

describe('erasing', () => {
  it('destroy and forget take the key behind the lock and the spare along', async () => {
    const a = await deviceVault();
    await a.v.destroy();
    expect(a.p.keys()).toEqual([]);
    const b = await deviceVault();
    await b.v.forget();
    expect(b.p.keys()).toEqual([]);
  });
});
