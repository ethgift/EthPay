import { base64 } from '@scure/base';

import { DecryptError, open, seal } from '@/core/crypto/aead';
import { deriveKey, PIN_KDF, type KdfParams } from '@/core/crypto/kdf';
import { randomBytes } from '@/core/crypto/random';
import { wipe } from '@/core/wallet/wipe';

import { monotonicNow } from '@/core/guard/clock';
import { confirmOwner } from '@/core/guard/ownerConfirm';
import { screenLock, type ScreenLock } from '@/core/guard/screenLock';

import { afterFailure, NO_FAILURES, onThisRun, parseAttempts, waitRemaining, type AttemptState, type Clock } from './attempts';
import { pinWeakness } from './pinRules';
import { VAULT_META, type Place, type SecretStorage } from './storage';

/**
 * The vault (M1-3). One random 32-byte data key encrypts every secret
 * (AES-256-GCM). What opens the data key depends on the mode (docs/DEVICE_LOCK.md 3.2).
 *
 * `app`, the app has a passcode of its own:
 *   - wrapped with a key derived from the 6-digit PIN (Argon2id), and
 *   - optionally behind the OS biometric prompt (Keychain/Keystore item that
 *     requires Face ID / fingerprint and is dropped if biometrics change).
 *
 * `device`, the phone's own lock opens EthPay:
 *   - in the Keychain/Keystore behind Face ID / a fingerprint or the phone's passcode, and
 *   - as a spare that needs no authentication, for when the phone deleted the first with its screen lock (1.4), or the
 *     first does not open although the owner passed the phone's lock (1.5). #openSpare is the only reader, and holds the
 *     conditions.
 *
 * A change of mode makes the new way in, tries it, writes `vault.meta` once (that is the change), and only then removes
 * the old way in: wherever it stops, the mode in `vault.meta` has a way in (3.3).
 *
 * Everything lives in OS secure storage. Wrong PINs are rate limited, and
 * the attempt is counted *before* the PIN is checked, so killing the app
 * mid-check does not give a free guess.
 *
 * Nothing here logs, and secrets only leave through an unlocked session.
 */

export type Secret = { kind: 'mnemonic'; words: string } | { kind: 'privateKey'; hex: string };

export type VaultMode = 'app' | 'device';

/** v 1, before 2026-12-24, has no mode: the app had a passcode always. */
type AppMeta = { v: 1 | 2; mode?: 'app'; kdf: KdfParams; salt: string; wrapped: string; bio: boolean; ids: string[] };
type DeviceMeta = { v: 2; mode: 'device'; spare: boolean; ids: string[] };
type Meta = AppMeta | DeviceMeta;

const K = {
  meta: VAULT_META,
  attempts: 'vault.attempts',
  bio: 'vault.bio',
  device: 'vault.device',
  spare: 'vault.spare',
  secret: (id: string) => `vault.secret.${id}`,
};

const enc = new TextEncoder();
const dec = new TextDecoder();
const DEK_AAD = enc.encode('vault.dek');

/**
 * From this many "nobody passed it" in a row the key is taken for one that does not open, and the other way is offered
 * (openStuck, which asks the phone's own question): a key the phone never takes would otherwise shut the wallet for good.
 */
const NOT_PASSED_TRIES = 3;

export const PIN_LENGTH = 6;

export function isValidPin(pin: string): boolean {
  return new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);
}

/** The unlocked data key. Call lock() as soon as the work is done. */
export class VaultSession {
  #key: Uint8Array | null;
  constructor(key: Uint8Array) {
    this.#key = key;
  }
  get locked(): boolean {
    return this.#key === null;
  }
  /**
   * The key itself, not a copy: a lock fills it with zeros. Read it where it is used, and never keep it over an await; what
   * goes on after one takes copy() (the review of 2026-12-26: a key read before one was saved as zeros, and the real one
   * then removed).
   * @internal
   */
  key(): Uint8Array {
    if (!this.#key) throw new Error('Vault is locked.');
    return this.#key;
  }
  /**
   * The key for a caller that goes on over an await: a lock leaves it whole. The caller has to wipe() it.
   * @internal
   */
  copy(): Uint8Array {
    return this.key().slice();
  }
  lock(): void {
    wipe(this.#key);
    this.#key = null;
  }
}

/** getSecret: the phone did not hand the saved secret out. That says nothing of what is saved (audit A4, C254). */
export class SecretUnread extends Error {
  constructor(cause: unknown) {
    super('The secret could not be read.', { cause });
    this.name = 'SecretUnread';
  }
}

export type PinUnlock = { ok: true; session: VaultSession } | { ok: false; reason: 'wrong' | 'wait'; waitMs: number };

export type BiometricUnlock =
  | { ok: true; session: VaultSession }
  | { ok: false; reason: 'off' | 'invalidated' | 'cancelled' };

/**
 * `cancelled`: the key is there, but the prompt was closed. `gone`: the phone deleted the key; see deviceState.
 * `stuck`: the key is there, nobody closed the prompt, and it did not open: try again, or openStuck.
 * `unread`: the phone did not say; ask again later, or openStuck when it never says.
 */
export type DeviceUnlock =
  | { ok: true; session: VaultSession }
  | { ok: false; reason: 'off' | 'cancelled' | 'gone' | 'stuck' | 'unread' };

/**
 * What the start has to do before EthPay can be opened as usual:
 * - `ready`: nothing.
 * - `toApp`: the phone has no screen lock any more and deleted its key: a passcode for the app, then recoverToApp.
 * - `toDevice`: the same, but the phone has a screen lock again: recoverToDevice.
 * - `lost`: the key is gone and there is no spare. Only the owner's backup is left.
 * - `retry`: the phone did not say. Nothing is known, nothing is done.
 */
export type DeviceState = 'ready' | 'toApp' | 'toDevice' | 'lost' | 'retry';

type Deps = {
  storage: SecretStorage;
  clock?: () => Clock;
  kdf?: KdfParams;
  /** Whether the phone has a screen lock now. */
  lockOfPhone?: () => ScreenLock;
  /** Asks the phone's own question, whoever can open the phone. Only for openStuck. */
  confirm?: (prompt: string) => Promise<boolean>;
  /**
   * False keeps no spare once the key has opened (iPhone, should the check ★4 of docs/DEVICE_LOCK.md 10.4 make it
   * needless). Until then there is one all the same: see createWithDevice.
   */
  keepSpare?: boolean;
};

/** The phone's clock, and the monotonic clock of this run that setting it does not move (L1, L2). */
function appClock(): Clock {
  const m = monotonicNow();
  return { wall: Date.now(), boot: m.boot, mono: m.ms };
}

/**
 * What reads and then writes the records of each storage, one after another: the PIN tries (audit A3-I6: each reads the
 * wrong-PIN count only after the one before it has written its own, so tries at the same time are each counted and each
 * meet the wait), and every change of `vault.meta` (a secret saved during a change of mode would otherwise put the old
 * mode back, whose key is no longer there). Never held while the phone asks the owner something: that may take forever.
 */
const turns = new WeakMap<SecretStorage, Promise<unknown>>();

export class Vault {
  readonly #s: SecretStorage;
  readonly #clock: () => Clock;
  readonly #kdf: KdfParams;
  readonly #lockOfPhone: () => ScreenLock;
  readonly #confirm: (prompt: string) => Promise<boolean>;
  readonly #keepSpare: boolean;
  /** In this run the key behind the phone's lock did not open, and nobody closed the prompt; until it does open. */
  #stuck = false;
  /** How often in a row the phone only said that nobody passed it (places.notPassed). */
  #notPassed = 0;
  /** A change of what opens the vault is running (#alone). */
  #changing = false;

  constructor({ storage, clock = appClock, kdf = PIN_KDF, lockOfPhone = screenLock, confirm = confirmOwner, keepSpare = true }: Deps) {
    this.#s = storage;
    this.#clock = clock;
    this.#kdf = kdf;
    this.#lockOfPhone = lockOfPhone;
    this.#confirm = confirm;
    this.#keepSpare = keepSpare;
  }

  /** Throws when the phone could not say (audit A4-M9): "could not be read" is never "there is none". */
  async exists(): Promise<boolean> {
    return (await this.#s.get(K.meta)) !== null;
  }

  async mode(): Promise<VaultMode> {
    return isDevice(await this.#readMeta()) ? 'device' : 'app';
  }

  /** First run: makes the data key and protects it with the PIN. */
  async create(pin: string): Promise<VaultSession> {
    checkNewPin(pin);
    if (await this.exists()) throw new Error('Vault already exists.');
    const dek = randomBytes(32);
    try {
      await this.#writeMeta({ v: 2, mode: 'app', ...this.#wrap(dek, pin), bio: false, ids: [] });
      await this.#s.set(K.attempts, JSON.stringify(NO_FAILURES));
    } catch (e) {
      // A write that failed (no free space: D110, audit A2-L37) may still be in Android's memory of the file, and a
      // later write would then save it: take back what was written, so that a retry finds no vault, not "already
      // exists". Each on its own: one failing does not stop the other.
      wipe(dek);
      await this.#s.delete(K.attempts).catch(() => {});
      await this.#s.delete(K.meta).catch(() => {});
      throw e;
    }
    return new VaultSession(dek);
  }

  /**
   * The saved wrong-PIN record, as it stands on this run: a wait from another run starts again at its full
   * length, one from an older record moves onto the monotonic clock (at most MAX_WAIT_MS), and that is saved.
   */
  async #attempts(c: Clock): Promise<AttemptState> {
    const state = parseAttempts(await this.#s.get(K.attempts), c);
    const now = onThisRun(state, c);
    // A failed save only means the same is worked out again on the next read.
    if (now !== state) await this.#s.set(K.attempts, JSON.stringify(now)).catch(() => {});
    return now;
  }

  /** Milliseconds until the next PIN try is allowed (0 = now). */
  waitMs(): Promise<number> {
    return this.#inTurn(async () => {
      const c = this.#clock();
      return waitRemaining(await this.#attempts(c), c);
    });
  }

  /** Runs `fn` after what is before it on this storage has finished (`turns`). Not from inside another turn. */
  #inTurn<T>(fn: () => Promise<T>): Promise<T> {
    const run = (turns.get(this.#s) ?? Promise.resolve()).then(fn);
    turns.set(this.#s, run.catch(() => {}));
    return run;
  }

  /**
   * `step`: told the name of each step as it ends, for the unlock's timing in development builds (wallet/unlockTiming).
   * Names only: nothing of the PIN, the key or the vault.
   */
  unlockWithPin(pin: string, step?: (name: string) => void): Promise<PinUnlock> {
    return this.#inTurn(() => this.#unlockWithPin(pin, step ?? (() => {})));
  }

  async #unlockWithPin(pin: string, step: (name: string) => void): Promise<PinUnlock> {
    const c = this.#clock();
    const state = await this.#attempts(c);
    step('vault-attempts-read');
    const wait = waitRemaining(state, c);
    if (wait > 0) return { ok: false, reason: 'wait', waitMs: wait };

    // Count the attempt first; a correct PIN resets it below. A write that fails throws, and the PIN is then not
    // checked: with no free space on Android it throws ERR_SECURESTORE_STORAGE_FULL (patches/expo-secure-store, D110,
    // audit A2-L37), and the pads say so (core/vault/storageFull.ts).
    const failed = afterFailure(state, c);
    await this.#s.set(K.attempts, JSON.stringify(failed));
    step('vault-attempt-counted');

    const meta = await this.#readMeta();
    step('vault-meta-read');
    if (isDevice(meta)) throw new Error('The app has no passcode.');
    const dek = isValidPin(pin) ? this.#unwrap(meta, pin) : null;
    step('vault-kdf-and-unwrap');
    if (!dek) return { ok: false, reason: 'wrong', waitMs: waitRemaining(failed, c) };

    await this.#s.set(K.attempts, JSON.stringify(NO_FAILURES));
    step('vault-attempts-cleared');
    return { ok: true, session: new VaultSession(dek) };
  }

  async biometricsEnabled(): Promise<boolean> {
    const meta = await this.#readMeta();
    return !isDevice(meta) && meta.bio;
  }

  /** Puts a copy of the data key behind the biometric prompt. Only beside the app's own passcode. */
  async enableBiometrics(session: VaultSession, prompt?: string): Promise<void> {
    if ((await this.mode()) === 'device') throw new Error('The app has no passcode.');
    needKey(session.key());
    await this.#s.set(K.bio, base64.encode(session.key()), { biometric: true, prompt });
    await this.#inTurn(async () => {
      const meta = await this.#readMeta();
      if (isDevice(meta)) {
        await this.#s.delete(K.bio, { biometric: true });
        throw new Error('The app has no passcode.');
      }
      await this.#writeMeta({ ...meta, bio: true });
    });
  }

  async disableBiometrics(): Promise<void> {
    await this.#s.delete(K.bio, { biometric: true });
    await this.#inTurn(async () => {
      const meta = await this.#readMeta();
      if (!isDevice(meta) && meta.bio) await this.#writeMeta({ ...meta, bio: false });
    });
  }

  /**
   * Shows the OS biometric prompt. If the user changed their enrolled
   * fingerprints/face, the OS has dropped the key: biometrics are switched
   * off and the PIN is needed to turn them on again. Something that could not be read changes nothing: the PIN is
   * asked for, and its pad says what is wrong (audit A4-M9).
   */
  async unlockWithBiometrics(prompt?: string): Promise<BiometricUnlock> {
    let stored: string | null;
    try {
      if (!(await this.biometricsEnabled())) return { ok: false, reason: 'off' };
      stored = await this.#s.get(K.bio, { biometric: true, prompt });
    } catch {
      return { ok: false, reason: 'cancelled' };
    }
    if (!stored) {
      await this.disableBiometrics();
      return { ok: false, reason: 'invalidated' };
    }
    const dek = asKey(stored);
    if (!dek) {
      await this.disableBiometrics();
      return { ok: false, reason: 'invalidated' };
    }
    return { ok: true, session: new VaultSession(dek) };
  }

  /**
   * The app's passcode, changed. The session may also come from unlockWithBiometrics, for an owner who forgot the old
   * one (docs/DEVICE_LOCK.md 3.4): the wrong tries that came before are then forgotten too.
   */
  async changePin(session: VaultSession, newPin: string): Promise<void> {
    checkNewPin(newPin);
    await this.#inTurn(async () => {
      const oldRaw = await this.#s.get(K.meta);
      const meta = parseMeta(oldRaw);
      if (isDevice(meta)) throw new Error('The app has no passcode.');
      const dek = session.copy();
      try {
        const wrapped = this.#wrap(dek, newPin);
        await this.#needOpens(dek, meta.ids);
        await this.#replaceMeta(oldRaw as string, { ...meta, v: 2, mode: 'app', ...wrapped });
      } finally {
        wipe(dek);
      }
      await this.#s.set(K.attempts, JSON.stringify(NO_FAILURES)).catch(() => {});
    });
  }

  /**
   * First run: makes the data key and lets the phone's own lock keep it (docs/DEVICE_LOCK.md 5.1). Asks the owner nothing,
   * so that it opens is first seen at the first unlock (1.5). Until then there has to be a spare, also where none is kept
   * later. Throws when it did not work, and then leaves nothing behind.
   */
  createWithDevice(): Promise<VaultSession> {
    return this.#alone(async () => {
      if (await this.exists()) throw new Error('Vault already exists.');
      this.#needLock();
      const dek = randomBytes(32);
      let written = false;
      try {
        await this.#writeDevice(dek);
        await this.#inTurn(async () => {
          if (await this.exists()) throw new Error('Vault already exists.');
          await this.#putSpare(dek);
          await this.#needDevice();
          written = true;
          await this.#writeMeta({ v: 2, mode: 'device', spare: true, ids: [] });
          await this.#s.delete(K.attempts).catch(() => {});
        });
        return new VaultSession(dek);
      } catch (e) {
        wipe(dek);
        await this.#inTurn(async () => {
          // As in create: what a failed write left in Android's memory of the file is taken back too (D110).
          if (written) await this.#s.delete(K.meta).catch(() => {});
          await this.#sweep().catch(() => {});
        });
        throw e;
      }
    });
  }

  /**
   * Asks for Face ID / a fingerprint or the phone's passcode (`biometricOnly`: not for the passcode, 4.2). Nothing is ever
   * removed here, whatever the phone answers: this key may be the only one.
   */
  async unlockWithDevice(prompt: string, { biometricOnly = false } = {}): Promise<DeviceUnlock> {
    const places = this.#s.places;
    let meta: Meta;
    try {
      meta = await this.#readMeta();
    } catch {
      return { ok: false, reason: 'unread' };
    }
    if (!isDevice(meta)) return { ok: false, reason: 'off' };
    if (!places) return { ok: false, reason: 'unread' };
    let dek: Uint8Array | null = null;
    let closed = false;
    try {
      const stored = await this.#s.get(K.device, { place: 'device', prompt, biometricOnly });
      if (stored !== null) dek = asKey(stored);
    } catch (e) {
      const failed = !biometricOnly && (places.notPassed?.(e) ?? false);
      closed = places.closed(e) || (failed && ++this.#notPassed < NOT_PASSED_TRIES);
    }
    if (!dek) {
      const there = await places.probe(K.device, 'device').catch(() => null);
      if (there === 'gone') return { ok: false, reason: 'gone' };
      // The biometric alone says nothing of the key: the phone's passcode may still open it.
      if (closed || biometricOnly) return { ok: false, reason: there ? 'cancelled' : 'unread' };
      this.#stuck = true;
      return { ok: false, reason: there ? 'stuck' : 'unread' };
    }
    this.#stuck = false;
    this.#notPassed = 0;
    // A spare that could not be written before, that is not there any more, or that is not needed any more.
    await this.#keepSpareOf(dek).catch(() => {});
    return { ok: true, session: new VaultSession(dek) };
  }

  /** What there is to do before the vault opens as usual, asked at the start without a prompt. Never throws. */
  async deviceState(): Promise<DeviceState> {
    try {
      const meta = await this.#readMeta();
      if (!isDevice(meta)) return 'ready';
      const places = this.#places();
      if ((await places.probe(K.device, 'device')) === 'present') return 'ready';
      if (!meta.spare || (await places.probe(K.spare, 'spare')) === 'gone') return 'lost';
      const lock = this.#lockOfPhone();
      return lock === 'none' ? 'toApp' : lock === 'set' ? 'toDevice' : 'retry';
    } catch {
      return 'retry';
    }
  }

  /** The phone's lock → a passcode of the app's own (docs/DEVICE_LOCK.md 3.3). The spare is gone after it, too. */
  async enableAppPasscode(session: VaultSession, pin: string): Promise<void> {
    checkNewPin(pin);
    await this.#alone(() => this.#inTurn(() => this.#toAppMode(() => session.copy(), pin)));
  }

  /**
   * The app's own passcode → the phone's lock (3.3). Asks once. Throws when it did not work, a cancelled prompt included:
   * the passcode then stays.
   */
  disableAppPasscode(session: VaultSession, prompt: string): Promise<void> {
    return this.#alone(async () => {
      if ((await this.mode()) === 'device') throw new Error('The app has no passcode.');
      this.#needLock();
      const dek = session.copy();
      try {
        await this.#writeDevice(dek);
        await this.#proveDevice(dek, prompt);
        // Closed by a lock meanwhile: the owner's yes was for a wallet that is open.
        if (session.locked) throw new Error('Vault is locked.');
        await this.#inTurn(async () => {
          const oldRaw = await this.#s.get(K.meta);
          const { ids } = parseMeta(oldRaw);
          await this.#needOpens(dek, ids);
          const spare = await this.#writeSpare(dek);
          // The owner may have been away in the phone's settings since the prompt.
          await this.#needDevice();
          await this.#replaceMeta(oldRaw as string, { v: 2, mode: 'device', spare, ids });
        });
      } finally {
        wipe(dek);
        // What the mode that counts now does not use: the passcode's leftovers, or this try's.
        await this.#inTurn(() => this.#sweep()).catch(() => {});
      }
    });
  }

  /**
   * The phone deleted its key with its screen lock, and has none now: the spare opens the vault for the owner to set a
   * passcode of the app's own (1.4). Who the owner is cannot be asked: a phone without a lock has nothing to ask.
   */
  async recoverToApp(pin: string): Promise<VaultSession> {
    checkNewPin(pin);
    return this.#alone(() =>
      this.#inTurn(async () => {
        const dek = await this.#openSpare('none');
        try {
          // The spare is the only key there is, and it was read back when it was written: a refusal would keep nothing, and
          // shut the owner in the screen that asks for a passcode.
          await this.#toAppMode(() => dek.slice(), pin, { prove: false });
          return new VaultSession(dek);
        } catch (e) {
          wipe(dek);
          throw e;
        }
      }),
    );
  }

  /**
   * The same, but the phone has a screen lock again: a new key behind it (1.4). The spare is given to nobody who does not
   * pass that lock, so the new key is opened once: throws on a cancel. The new key is there then, and opens as usual.
   */
  recoverToDevice(prompt: string): Promise<VaultSession> {
    return this.#alone(async () => {
      const dek = await this.#inTurn(() => this.#openSpare('set'));
      try {
        // The old one was said to be gone, and `dek` came from the spare, which stays where it is.
        await this.#writeDevice(dek);
        await this.#proveDevice(dek, prompt);
        return new VaultSession(dek);
      } catch (e) {
        wipe(dek);
        throw e;
      }
    });
  }

  /**
   * The key behind the phone's lock does not open, and the phone does not say that it is gone (`stuck`, `unread`): the spare opens the vault, for whoever passes the
   * phone's own question (1.5). Nothing is changed or removed here. The app then asks for a passcode of its own
   * (enableAppPasscode): the phone's lock cannot be relied on.
   */
  async openStuck(prompt: string): Promise<VaultSession> {
    if (!this.#stuck) throw new Error('The key was not tried.');
    if (!(await this.#confirm(prompt))) throw new Error('Not confirmed.');
    return this.#alone(() => this.#inTurn(async () => new VaultSession(await this.#openSpare('set', 'stuck'))));
  }

  /**
   * Removes what the mode does not use, left by a change that was stopped halfway (3.3), or that could not be removed
   * then. For every start: in app mode a spare left behind would open what the passcode protects. Nothing is removed when
   * `vault.meta` could not be read.
   */
  async tidy(): Promise<void> {
    await this.#alone(() => this.#inTurn(() => this.#sweep()));
  }

  async #sweep(): Promise<void> {
    const raw = await this.#s.get(K.meta);
    if (raw !== null && isDevice(parseMeta(raw))) {
      await this.#s.delete(K.bio, { biometric: true }).catch(() => {});
      await this.#s.delete(K.attempts).catch(() => {});
      return;
    }
    await this.#clear('spare').catch(() => {});
    await this.#clear('device').catch(() => {});
  }

  /**
   * The switch to app mode, in turn: the key wrapped with the passcode, and what the passcode gives back tried on a saved
   * secret; then `vault.meta`; and only when that reads back as it was written, the rest goes. `take`: a copy of the key,
   * asked for after `vault.meta` was read and wiped here: a lock in the middle leaves it whole, one before it throws.
   * `prove` false: not tried on a secret (recoverToApp).
   */
  async #toAppMode(take: () => Uint8Array, pin: string, { prove = true } = {}): Promise<void> {
    const oldRaw = await this.#s.get(K.meta);
    const old = parseMeta(oldRaw);
    if (!isDevice(old)) throw new Error('The app has a passcode already.');
    const dek = take();
    let tried: Uint8Array | null = null;
    let meta: AppMeta;
    try {
      meta = { v: 2, mode: 'app', ...this.#wrap(dek, pin), bio: false, ids: old.ids };
      tried = this.#unwrap(meta, pin);
      if (!tried || !sameBytes(tried, dek)) throw new Error('The passcode does not open the vault.');
      if (prove) await this.#needOpens(tried, old.ids);
    } finally {
      wipe(dek, tried);
    }
    await this.#replaceMeta(oldRaw as string, meta);
    await this.#s.set(K.attempts, JSON.stringify(NO_FAILURES)).catch(() => {});
    // Not as written: the old ways in stay for now, and go at a start that finds app mode (tidy).
    if ((await this.#s.get(K.meta).catch(() => null)) === JSON.stringify(meta)) await this.#sweep().catch(() => {});
  }

  /**
   * Before the way in is changed: `dek` opens a secret that is saved here. Whatever went wrong with the key before, one that
   * opens nothing never takes the place of the one that does. Nothing saved (none, or names alone, A4-J76): nothing to
   * lose. One that cannot be read (Android throws for a damaged value) does not stand in the way of the next, which may
   * open; when none does, what the phone said of it is thrown.
   */
  async #needOpens(dek: Uint8Array, ids: string[]): Promise<void> {
    let unread: { said: unknown } | null = null;
    let closed = false;
    for (const id of ids) {
      let raw: string | null;
      try {
        raw = await this.#s.get(K.secret(id));
      } catch (e) {
        unread ??= { said: e };
        continue;
      }
      if (raw === null) continue;
      try {
        wipe(open(dek, base64.decode(raw), enc.encode(K.secret(id))));
        return;
      } catch {
        // Not with this key, or not whole: another one may.
        closed = true;
      }
    }
    if (unread) throw unread.said;
    if (closed) throw new Error('The key opens nothing that is saved.');
  }

  /**
   * Puts the key behind the phone's lock, in place of what is there: only for a caller that has the key from elsewhere. No
   * phone asks for that, so it is not known yet whether it opens.
   */
  async #writeDevice(dek: Uint8Array): Promise<void> {
    needKey(dek);
    await this.#places().clear(K.device, 'device');
    await this.#s.set(K.device, base64.encode(dek), { place: 'device' });
  }

  /** One question, and the key it opens is this one. */
  async #proveDevice(dek: Uint8Array, prompt: string): Promise<void> {
    if ((await this.#s.get(K.device, { place: 'device', prompt })) !== base64.encode(dek)) throw new Error('The key does not open.');
  }

  async #needDevice(): Promise<void> {
    if ((await this.#places().probe(K.device, 'device')) !== 'present') throw new Error('The key is not there.');
  }

  /** A build that can use the phone's lock, on a phone that has one. */
  #needLock(): void {
    this.#places();
    if (this.#lockOfPhone() !== 'set') throw new Error('The phone has no screen lock.');
  }

  /** Writes the spare and reads it back. */
  async #putSpare(dek: Uint8Array): Promise<void> {
    needKey(dek);
    const value = base64.encode(dek);
    await this.#clear('spare');
    await this.#s.set(K.spare, value, { place: 'spare' });
    if ((await this.#s.get(K.spare, { place: 'spare' })) !== value) throw new Error('The spare key could not be read.');
  }

  /** Whether there is a spare now. The key behind the phone's lock has opened, so one that fails is not the caller's failure. */
  async #writeSpare(dek: Uint8Array): Promise<boolean> {
    if (this.#keepSpare) {
      const there = await this.#putSpare(dek).then(
        () => true,
        () => false,
      );
      if (there) return true;
    }
    await this.#clear('spare').catch(() => {});
    return false;
  }

  /** In device mode, with the key at hand: makes the spare that is missing, and writes down whether there is one. */
  #keepSpareOf(dek: Uint8Array): Promise<void> {
    return this.#inTurn(async () => {
      const meta = await this.#readMeta();
      if (!isDevice(meta)) return;
      const there = meta.spare && (await this.#places().probe(K.spare, 'spare')) === 'present';
      if (there === this.#keepSpare) return;
      const spare = await this.#writeSpare(dek);
      if (spare !== meta.spare) await this.#writeMeta({ ...meta, spare });
    });
  }

  /**
   * The spare, for the two cases it is there for. The phone itself must have said that its key is gone (1.4), or, for
   * openStuck, that the owner passed its question (1.5): a prompt that was cancelled or failed never leads here. And the
   * screen lock must be what the caller goes on with; 'unknown' is neither.
   */
  async #openSpare(lock: 'set' | 'none', key: 'gone' | 'stuck' = 'gone'): Promise<Uint8Array> {
    const meta = await this.#readMeta();
    if (!isDevice(meta) || !meta.spare) throw new Error('There is no spare key.');
    const probe = this.#places().probe(K.device, 'device');
    const gone = (await (key === 'gone' ? probe : probe.catch(() => null))) === 'gone';
    if (gone !== (key === 'gone')) throw new Error(gone ? 'The key is not there.' : 'The key is still there.');
    if (this.#lockOfPhone() !== lock) throw new Error('The screen lock is not as expected.');
    const stored = await this.#s.get(K.spare, { place: 'spare' });
    const dek = stored === null ? null : asKey(stored);
    if (!dek) throw new Error('The spare key could not be read.');
    return dek;
  }

  #places(): NonNullable<SecretStorage['places']> {
    const places = this.#s.places;
    if (!places) throw new Error('This build cannot use the phone lock.');
    return places;
  }

  async #clear(place: Place): Promise<void> {
    await this.#s.places?.clear(K[place], place);
  }

  /** One change of what opens the vault at a time: two would take each other's key away. */
  async #alone<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#changing) throw new Error('Another change is running.');
    this.#changing = true;
    try {
      return await fn();
    } finally {
      this.#changing = false;
    }
  }

  async ids(): Promise<string[]> {
    return [...(await this.#readMeta()).ids];
  }

  /**
   * Whether there is no secret in it: no name, or names whose secret is not there, as a phone that filled up at the
   * first secret leaves them (the name goes first, below; audit A4-J76). Every one has to be said not to be there: a
   * read that fails throws, and is no answer.
   */
  async isEmpty(): Promise<boolean> {
    for (const id of await this.ids()) if ((await this.#s.get(K.secret(id))) !== null) return false;
    return true;
  }

  /**
   * The name goes into `ids` first (audit A4, C390): stopped in between, a name without its secret is left, which
   * nothing takes for one, and never a secret nobody knows of. One that throws is taken back with deleteSecret.
   */
  async putSecret(session: VaultSession, id: string, secret: Secret): Promise<void> {
    checkId(id);
    const plain = enc.encode(JSON.stringify(secret));
    const blob = seal(session.key(), plain, enc.encode(K.secret(id)));
    wipe(plain);
    await this.#inTurn(async () => {
      const meta = await this.#readMeta();
      if (!meta.ids.includes(id)) await this.#writeMeta({ ...meta, ids: [...meta.ids, id] });
    });
    await this.#s.set(K.secret(id), base64.encode(blob));
  }

  /** Decrypts one secret. Use it, then drop every reference to it. SecretUnread: ask again later. */
  async getSecret(session: VaultSession, id: string): Promise<Secret> {
    checkId(id);
    const raw = await this.#s.get(K.secret(id)).catch((e: unknown) => {
      throw new SecretUnread(e);
    });
    if (!raw) throw new Error('No such secret.');
    const plain = open(session.key(), base64.decode(raw), enc.encode(K.secret(id)));
    try {
      return JSON.parse(dec.decode(plain)) as Secret;
    } finally {
      wipe(plain);
    }
  }

  /** Both are tried (tryAll, audit A4, C390): the secret, and its name in `ids`. */
  async deleteSecret(id: string): Promise<void> {
    checkId(id);
    await tryAll([
      () => this.#s.delete(K.secret(id)),
      () =>
        this.#inTurn(async () => {
          const meta = await this.#readMeta();
          await this.#writeMeta({ ...meta, ids: meta.ids.filter((x) => x !== id) });
        }),
    ]);
  }

  /**
   * Removes the whole vault (used by "erase this wallet from the phone"). Also when its record cannot be read (audit
   * A4-M9): the secrets it lists are then left, encrypted with a data key that goes with the record. Every deletion is
   * tried (tryAll, audit A4, C389).
   */
  async destroy(): Promise<void> {
    await this.#inTurn(async () => {
      const raw = await this.#s.get(K.meta).catch(() => null);
      const ids = raw ? (JSON.parse(raw) as Meta).ids : [];
      await tryAll([
        ...ids.map((id) => () => this.#s.delete(K.secret(id))),
        () => this.#s.delete(K.bio, { biometric: true }),
        () => this.#clear('device'),
        () => this.#clear('spare'),
        () => this.#s.delete(K.attempts),
        () => this.#s.delete(K.meta),
      ]);
    });
  }

  /** Starts over after the phone lost the key all this was encrypted with (audit A4-M9): nothing of it can be opened. */
  async forget(): Promise<void> {
    await this.#s.forget?.();
    await this.destroy();
  }

  /** Nothing is waited for in it, so that `dek` cannot change under it. */
  #wrap(dek: Uint8Array, pin: string): Pick<AppMeta, 'kdf' | 'salt' | 'wrapped'> {
    needKey(dek);
    const salt = randomBytes(16);
    const pinBytes = enc.encode(pin);
    const kek = deriveKey(pinBytes, salt, this.#kdf);
    try {
      return { kdf: this.#kdf, salt: base64.encode(salt), wrapped: base64.encode(seal(kek, dek, DEK_AAD)) };
    } finally {
      wipe(kek, pinBytes);
    }
  }

  #unwrap(meta: AppMeta, pin: string): Uint8Array | null {
    const pinBytes = enc.encode(pin);
    const kek = deriveKey(pinBytes, base64.decode(meta.salt), meta.kdf);
    try {
      return open(kek, base64.decode(meta.wrapped), DEK_AAD);
    } catch (e) {
      if (e instanceof DecryptError) return null;
      throw e;
    } finally {
      wipe(kek, pinBytes);
    }
  }

  async #readMeta(): Promise<Meta> {
    return parseMeta(await this.#s.get(K.meta));
  }

  /** Writes `meta` in place of `oldRaw`; when that fails, `oldRaw` stands, in this run and after. */
  async #replaceMeta(oldRaw: string, meta: Meta): Promise<void> {
    try {
      await this.#writeMeta(meta);
    } catch (e) {
      // No free space (D110, audit A2-L37): Android's SharedPreferences changes its memory of the file before the
      // write fails and keeps it, and the next write that succeeds saves the whole of it, the new PIN or mode with it.
      // Put the old one back in its memory.
      await this.#s.set(K.meta, oldRaw).catch(() => {});
      throw e;
    }
  }

  async #writeMeta(meta: Meta): Promise<void> {
    await this.#s.set(K.meta, JSON.stringify(meta));
  }
}

/**
 * Runs every step, one after another, and throws the first error at the end (audit A4, C389, C390). On a full phone
 * Android's file cannot be written, and a delete fails; but its memory of the file has changed, and the next write that
 * succeeds saves the whole of it. So the rest is removed there too.
 */
async function tryAll(steps: (() => Promise<void>)[]): Promise<void> {
  const failed: unknown[] = [];
  for (const step of steps) await step().catch((e: unknown) => failed.push(e));
  if (failed.length) throw failed[0];
}

function isDevice(meta: Meta): meta is DeviceMeta {
  return meta.mode === 'device';
}

/** Throws for a mode this version does not know: nothing is then taken for a leftover of it. */
function parseMeta(raw: string | null): Meta {
  if (!raw) throw new Error('Vault has not been created.');
  const meta = JSON.parse(raw) as Meta;
  if (meta.mode !== undefined && meta.mode !== 'app' && meta.mode !== 'device') throw new Error('Unknown vault mode.');
  return meta;
}

/** The screens refuse these already; held here too for a caller that does not go through them (L1). */
function checkNewPin(pin: string) {
  if (!isValidPin(pin)) throw new Error('PIN must be 6 digits.');
  if (pinWeakness(pin)) throw new Error('PIN is too easy to guess.');
}

/** The data key as it was stored, or null when it is not one. */
function asKey(stored: string): Uint8Array | null {
  try {
    const key = base64.decode(stored);
    if (key.length === 32 && key.some((x) => x !== 0)) return key;
    wipe(key);
  } catch {
    // Not one.
  }
  return null;
}

/** Refuses what is no data key: another length, or the zeros a locked session leaves. Before it is saved anywhere. */
function needKey(dek: Uint8Array): void {
  if (dek.length !== 32 || dek.every((x) => x === 0)) throw new Error('Not a data key.');
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function checkId(id: string) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error('Bad secret id.');
}
