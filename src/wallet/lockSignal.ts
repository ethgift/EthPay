/**
 * What is let go of when the wallet locks, besides the keys: a run of an
 * extension is put aside and what its screens gathered is forgotten (audit
 * R2-L13), every open パスワード認証 sheet is answered no (audit A2-L17),
 * every site transaction that waits ends 送れず, unsent (txActivity, D108),
 * and every site notice shown or held back is dropped (siteNotice, D109).
 * A yes from Face ID / the fingerprint asked in place of a sheet still
 * counts; one asked from the PIN sheet's own key does not. The WalletProvider
 * tells; the stores that hold such things listen. Memory only.
 */
const listeners = new Set<() => void>();
let locked = false;
let times = 0;

/** Calls `fn` each time the wallet locks. Returns the way to stop. */
export function whenLocked(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** The wallet has locked. One listener that fails does not keep the others from being told. */
export function tellLocked(): void {
  locked = true;
  times++;
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      // (Nothing to do: the lock itself has happened.)
    }
  }
}

/**
 * How many times the wallet has locked in this run. Taken before something is waited for and looked at again after it:
 * a lock in between is seen also when the wallet is open again by then, and at the first run, where there is nothing
 * to open yet and lockedNow() stays true after one (audits A4-L24, A4-L36).
 */
export function lockCount(): number {
  return times;
}

/** The wallet is open again (told by the WalletProvider as it opens, before any screen of it can ask). */
export function tellOpened(): void {
  locked = false;
}

/**
 * Whether the wallet has locked since it was last opened (false before the first lock of a run). Read where an
 * answer may come after a lock that React has not drawn yet (audit A2-L17).
 */
export function lockedNow(): boolean {
  return locked;
}

/**
 * Whether the app is in the background, told by the WalletProvider: away from the moment it leaves, and back only once
 * it is decided whether the time away locks the wallet (audit C264). What signs by itself (a site's transaction whose
 * turn comes, txActivity) waits until then: before it, a wallet that is to lock still looks open.
 */
const returns = new Set<() => void>();
let away = false;
let leaves = 0;

/** The app has gone to the background. */
export function tellAway(): void {
  away = true;
  leaves++;
}

/** The app is in view again, and whether to lock is decided (and done). */
export function tellBack(): void {
  away = false;
  for (const fn of [...returns]) fn();
}

/** Calls `fn` each time the app is back (tellBack). */
export function whenBack(fn: () => void): void {
  returns.add(fn);
}

export function awayNow(): boolean {
  return away;
}

/** How many times the app has gone to the background in this run: looked at like lockCount. */
export function awayCount(): number {
  return leaves;
}
