import type { Address } from 'viem';

import type { CheckedKey } from './derive';
import { sameKey, type KeyRegistry, type RegisteredKey } from './registry';

/**
 * Registering a new key for an address, with the checks around it. Giving
 * an address to a key is not undone by the old key afterwards, so every
 * step that can be checked on the phone is checked first, and the result is
 * read back after.
 *
 *   backup     the phrase the key comes from has been backed up
 *   derive     the key is made from the phrase twice, separately, and both
 *              agree with the key that was picked from the list
 *   self-test  a signature by the new secret key verifies under the public
 *              key that is about to be registered
 *   unused     looked up once more, right before: still not in use, and
 *              the address has not changed in the meantime
 *   register   the registry takes the key
 *   read-back  the key now registered at the address is the one sent
 *
 * The registry is a stand-in for now (core/pq/registry). This flow does
 * not know that and should not need to change when the real one arrives.
 */

export const REGISTER_STEPS = ['backup', 'derive', 'self-test', 'unused', 'register', 'read-back'] as const;
export type RegisterStep = (typeof REGISTER_STEPS)[number];
export type StepState = 'waiting' | 'running' | 'ok' | 'failed';

export type RegisterFailure =
  /** The phrase has no backup yet. */
  | 'no-backup'
  /** The two derivations do not agree, or differ from the key that was picked. */
  | 'derivation-mismatch'
  /** The trial signature did not verify. */
  | 'self-test-failed'
  /** The number, or its key, turned out to be in use. */
  | 'already-used'
  /** The address's registered key is no longer what it was when the key was picked. */
  | 'address-changed'
  /** The registry did not take the key. Nothing was registered. */
  | 'refused'
  /** After registering, the address does not show the key that was sent (or could not be read). */
  | 'read-back-mismatch';

export type RegisterOutcome = { ok: true } | { ok: false; step: RegisterStep; failure: RegisterFailure };

export type RegisterInput = {
  address: Address;
  keyType: string;
  number: number;
  /** The public key picked from the list (0x hex). */
  picked: string;
  /** What was registered at the address when the list was shown. */
  before: RegisteredKey | null;
};

export type RegisterDeps = {
  registry: KeyRegistry;
  /** The phrase the key comes from is backed up. */
  backedUp(): boolean;
  /** core/pq/derive deriveTwiceAndProve for this number: fresh from the vault each time. */
  deriveTwiceAndProve(): Promise<CheckedKey>;
  /** A fresh look at every source: is this number, or this public key, known to be used? */
  isUsed(): Promise<boolean>;
  /**
   * Writes the phone's own "used" mark. Called before the key is sent, so
   * that a crash in the middle cannot leave a sent key looking unused.
   */
  markStarted(): void;
  /** Takes that mark off again: the registry refused and the address is unchanged. */
  unmarkStarted(): void;
  /** Notes on the address that it now answers to the key. Called only after the read-back. */
  finish(): void;
  /** Lets a screen draw each step. Awaited, so the step shows before a slow one starts. */
  onStep?(step: RegisterStep, state: StepState): void | Promise<void>;
};

export async function registerNewKey(input: RegisterInput, deps: RegisterDeps): Promise<RegisterOutcome> {
  const key: RegisteredKey = { keyType: input.keyType, publicKey: input.picked.toLowerCase() };
  const step = (s: RegisterStep, state: StepState) => deps.onStep?.(s, state);
  const fail = async (s: RegisterStep, failure: RegisterFailure): Promise<RegisterOutcome> => {
    await step(s, 'failed');
    return { ok: false, step: s, failure };
  };

  await step('backup', 'running');
  if (!deps.backedUp()) return fail('backup', 'no-backup');
  await step('backup', 'ok');

  await step('derive', 'running');
  let checked: CheckedKey;
  try {
    checked = await deps.deriveTwiceAndProve();
  } catch {
    return fail('derive', 'derivation-mismatch');
  }
  if (!checked.agree || checked.publicKey.toLowerCase() !== key.publicKey) return fail('derive', 'derivation-mismatch');
  await step('derive', 'ok');

  await step('self-test', 'running');
  if (!checked.signed) return fail('self-test', 'self-test-failed');
  await step('self-test', 'ok');

  await step('unused', 'running');
  let now: RegisteredKey | null;
  try {
    if (await deps.isUsed()) return fail('unused', 'already-used');
    now = await deps.registry.readRegisteredKey(input.address);
  } catch {
    // Not being able to look is not the same as "unused".
    return fail('unused', 'already-used');
  }
  if (!sameKey(now, input.before)) return fail('unused', 'address-changed');
  await step('unused', 'ok');

  await step('register', 'running');
  deps.markStarted();
  try {
    await deps.registry.registerKey(input.address, key);
  } catch {
    // Refused. Make sure nothing landed before the number is given back.
    let after: RegisteredKey | null | undefined;
    try {
      after = await deps.registry.readRegisteredKey(input.address);
    } catch {
      after = undefined;
    }
    if (after !== undefined && sameKey(after, input.before)) deps.unmarkStarted();
    return fail('register', 'refused');
  }
  await step('register', 'ok');

  await step('read-back', 'running');
  let after: RegisteredKey | null;
  try {
    after = await deps.registry.readRegisteredKey(input.address);
  } catch {
    return fail('read-back', 'read-back-mismatch');
  }
  if (!sameKey(after, key)) return fail('read-back', 'read-back-mismatch');
  deps.finish();
  await step('read-back', 'ok');
  return { ok: true };
}
