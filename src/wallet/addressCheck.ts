import { useSyncExternalStore } from 'react';

/**
 * Which own addresses the wallet has derived again from the vault since the last unlock, and found (audit L31,
 * auth-gates-rpc.md §11). The address list lives in the app database; an address in it that the vault does not
 * give is never shown to be paid to (receive, copy, share, the register's QR) nor given to a site, whatever the
 * list's signature says.
 *
 * - `checking`: not derived yet this unlock (a moment after it). Home and sending do not wait for it: a send is
 *   signed with the vault's key, which the list cannot change.
 * - `ok`: the vault gives this address.
 * - `bad`: it does not (or its secret is missing).
 * - `unread`: the phone did not hand the secret out, also when asked again (audit A4, C254). Used for nothing, as while
 *   `checking`, but nothing says that the list was changed: the address keeps its place and its sites.
 *
 * Kept in memory only; forgotten on lock.
 */
export type AddressStatus = 'checking' | 'ok' | 'bad' | 'unread';
type Checked = { ok: ReadonlySet<string>; bad: ReadonlySet<string>; unread: ReadonlySet<string> };

const NONE: Checked = { ok: new Set(), bad: new Set(), unread: new Set() };
let state: Checked = NONE;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

export const addressCheck = {
  get: (): Checked => state,
  status(id: string): AddressStatus {
    return state.bad.has(id) ? 'bad' : state.ok.has(id) ? 'ok' : state.unread.has(id) ? 'unread' : 'checking';
  },
  /** Results of one derivation. A `bad` one stays bad until the next lock. */
  mark(ok: readonly string[], bad: readonly string[]): void {
    if (!ok.length && !bad.length) return;
    const nextBad = new Set([...state.bad, ...bad]);
    state = { ...state, ok: new Set([...state.ok, ...ok].filter((id) => !nextBad.has(id))), bad: nextBad };
    tell();
  },
  /** Their secret could not be read. A later derivation (mark) counts more. */
  markUnread(ids: readonly string[]): void {
    state = { ...state, unread: new Set([...state.unread, ...ids]) };
    tell();
  },
  /** Forgets what was found for these entries (their address was put right): they are checked again. */
  forget(ids: readonly string[]): void {
    if (!ids.some((id) => state.ok.has(id) || state.bad.has(id))) return;
    state = { ...state, ok: new Set([...state.ok].filter((id) => !ids.includes(id))), bad: new Set([...state.bad].filter((id) => !ids.includes(id))) };
    tell();
  },
  /**
   * The address's status once it is known, waiting up to `ms` while it is still `checking` (a moment after an
   * unlock); `checking` if the wait ran out. For what hands an address to a site (the browser's connect).
   */
  settled(id: string, ms = 5000): Promise<AddressStatus> {
    const now = addressCheck.status(id);
    if (now !== 'checking') return Promise.resolve(now);
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        stop();
        resolve(addressCheck.status(id));
      };
      const stop = addressCheck.subscribe(() => {
        if (addressCheck.status(id) !== 'checking') done();
      });
      const timer = setTimeout(done, ms);
    });
  },
  reset(): void {
    if (state === NONE) return;
    state = NONE;
    tell();
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useAddressCheck(): Checked {
  return useSyncExternalStore(addressCheck.subscribe, addressCheck.get, addressCheck.get);
}
