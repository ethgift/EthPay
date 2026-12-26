import { monotonicNow } from '@/core/guard/clock';

import { a11yGuard, isStrict } from './a11yGuard';

/**
 * Leave for one protected change, given right after the app PIN (or Face ID / a fingerprint) was confirmed
 * (audit H3, R2-M3, L32; docs/security fixes auth-gates-rpc 1). The functions that make the change check it
 * themselves (`consume`), so a screen that forgets to ask cannot make the change.
 *
 * One rule for the owner: changing where money goes, how it is checked, or which keys are in the wallet asks for
 * the PIN; everyday use, and making the guards stricter, do not. Switching between the addresses already in the wallet
 * is everyday use (owner, 2026-12-23; until then it asked, D79): an address only gets in with the PIN.
 *
 * Kept in memory only, measured on the clock that setting the phone's clock does not move (M1, M3); gone on lock
 * and when the app goes to the background.
 */
export type Guarded =
  | 'rpc.set'
  | 'rpc.remove'
  | 'network.add'
  | 'network.remove'
  | 'token.add'
  | 'token.note'
  | 'autolock.longer'
  | 'wallet.add'
  | 'account.edit'
  | 'tx.faster'
  | 'contact.release'
  | 'shop.release'
  | 'account.remove'
  | 'account.repair'
  | PasscodeChange
  /** No change: the screen that chooses what opens EthPay (settings/passcode-way), for one visit. */
  | 'passcode.open';

/** The changes of what opens EthPay: each with a leave of its own, or in a visit (beginPasscodeVisit). */
export type PasscodeChange = 'passcode.on' | 'passcode.off' | 'passcode.change';

export class NotAuthorized extends Error {
  constructor(readonly action: Guarded) {
    super(`Needs authorize(): ${action}`);
    this.name = 'NotAuthorized';
  }
}

/** How long a leave lasts: the change follows the confirmation at once. */
export const GRANT_MS = 30_000;

type Grant = { action: Guarded; boot: string; at: number; uses: number };
let grants: Grant[] = [];

/** Called by authorize() once the owner has confirmed, for the change (or changes, made together) it was asked for. */
export function grant(action: Guarded | readonly Guarded[]): void {
  const c = monotonicNow();
  const actions = typeof action === 'string' ? [action] : action;
  grants = [...grants.filter((g) => !actions.includes(g.action)), ...actions.map((a) => ({ action: a, boot: c.boot, at: c.ms, uses: 1 }))];
}

function live(action: Guarded): Grant | undefined {
  const c = monotonicNow();
  return grants.find((g) => g.action === action && g.uses > 0 && g.boot === c.boot && c.ms - g.at >= 0 && c.ms - g.at < GRANT_MS);
}

/** At the head of a function that makes a protected change: uses up the leave, or throws NotAuthorized. */
export function consume(action: Guarded): void {
  if (!takeLeave(action)) throw new NotAuthorized(action);
}

function takeLeave(action: Guarded): boolean {
  const g = live(action);
  if (g) g.uses -= 1;
  return !!g;
}

/** On lock, and when the app goes to the background. */
export function clearGrants(): void {
  grants = [];
  endPasscodeVisit();
}

/**
 * パスコードを変える (settings/passcode-way), opened by a confirmation that also counts for the changes made from it: the
 * owner decided on 2026-12-26 that it is asked once, at the door (「1回だけにする」), knowing that a phone put down open there
 * can be changed by whoever picks it up. That took back D106's question at the end of a change; what keeps it small:
 *
 *  - for a minute from the confirmation itself, on the clock that setting the phone's clock does not move. Going to and fro
 *    between the screens does not make it longer; after it a change asks once more;
 *  - only while that screen is there; gone on lock and when the app is left;
 *  - only for a PasscodeChange: no other `consume` looks at it, and no other leave opens it;
 *  - not once an accessibility service the app does not know was on during it (the red band): Face ID / the fingerprint is
 *    then asked for at the change itself, as before (D163).
 */
export const VISIT_MS = 60_000;
export type PasscodeVisit = { boot: string; at: number; strict: boolean; stop: () => void };
let visit: PasscodeVisit | null = null;

/** Uses up the leave of 'passcode.open'; null without one. Counted from the confirmation, not from now. */
export function beginPasscodeVisit(): PasscodeVisit | null {
  const g = live('passcode.open');
  if (!g) return null;
  g.uses -= 1;
  endPasscodeVisit();
  const v: PasscodeVisit = { boot: g.boot, at: g.at, strict: isStrict(a11yGuard.get()), stop: () => {} };
  // Every change of the services: one that typed here could turn itself off again (D163).
  v.stop = a11yGuard.subscribe(() => {
    if (isStrict(a11yGuard.get())) v.strict = true;
  });
  visit = v;
  return v;
}

/** `which`: only that one, for a screen that goes as another has come. */
export function endPasscodeVisit(which?: PasscodeVisit): void {
  if (!visit || (which && which !== visit)) return;
  visit.stop();
  visit = null;
}

/** Whether there is one, however old. */
export const inPasscodeVisit = (): boolean => visit !== null;

function visitCovers(): boolean {
  if (!visit) return false;
  if (a11yGuard.strict()) visit.strict = true;
  if (visit.strict) return false;
  const c = monotonicNow();
  return visit.boot === c.boot && c.ms >= visit.at && c.ms - visit.at < VISIT_MS;
}

/** As `consume`, for a change of the passcode: its own leave, or the visit. */
export function consumePasscode(action: PasscodeChange): void {
  if (!takeLeave(action) && !visitCovers()) throw new NotAuthorized(action);
}

/** Makes the change, and when it needs a leave, asks once and makes it then. 'no': not given, and nothing was changed. */
export async function askedIfNeeded<T>(action: PasscodeChange, change: () => Promise<T>, ask: () => Promise<boolean>): Promise<T | 'no'> {
  try {
    return await change();
  } catch (e) {
    if (!(e instanceof NotAuthorized)) throw e;
    if (await ask()) return change();
    // A yes that came too late (the screen had gone) is not left for the next one.
    takeLeave(action);
    return 'no';
  }
}
