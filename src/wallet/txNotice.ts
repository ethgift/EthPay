import { useSyncExternalStore } from 'react';

import type { TxRecord } from '@/core/activity/activity';

import { registerHeld } from './registerHeld';

/**
 * The notices of transactions that have come to their end ("approve 完了"),
 * shown at the top right of whatever screen is open (TxNoticeLayer), and
 * where tapping one leads: the history, with that transaction's row lit
 * for a few seconds (docs/SCREENS.md 2-5, 2-6, 3-1).
 *
 * This holds only what is on screen now. Nothing here is saved.
 */

export type TxNotice = { key: string; record: TxRecord };

/** How long a notice stays, in ms. */
export const NOTICE_STAYS = 5000;
/** How long the row a notice led to stays lit, in ms. */
export const LIT_FOR = 5000;
/** At most this many notices at once; the oldest gives way. */
const MAX_NOTICES = 3;

function cell<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (next === value) return;
      value = next;
      for (const l of [...listeners]) l();
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

const notices = cell<TxNotice[]>([]);
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let seq = 0;

/** Shows a notice for a transaction that has just ended. It goes away by itself. */
export function pushNotice(record: TxRecord): void {
  const key = `${record.id}-${++seq}`;
  const next = [...notices.get().filter((n) => n.record.id !== record.id), { key, record }];
  for (const gone of next.slice(0, Math.max(0, next.length - MAX_NOTICES))) forget(gone.key);
  notices.set(next.slice(-MAX_NOTICES));
  timers.set(
    key,
    setTimeout(() => dropNotice(key), NOTICE_STAYS),
  );
}

function forget(key: string): void {
  const timer = timers.get(key);
  if (timer) clearTimeout(timer);
  timers.delete(key);
}

export function dropNotice(key: string): void {
  forget(key);
  notices.set(notices.get().filter((n) => n.key !== key));
}

/** What is on screen now, read once (the parts that draw them use `useNotices`). */
export const currentNotices = (): TxNotice[] => notices.get();

export function useNotices(): TxNotice[] {
  return useSyncExternalStore(notices.subscribe, notices.get, notices.get);
}

/** The transaction a notice led to: its row is lit while this is set. `at` tells one tap from the next. */
export type TxFocus = { id: string; at: number };

const focus = cell<TxFocus | null>(null);
let focusTimer: ReturnType<typeof setTimeout> | null = null;

/** Lights a transaction's row in the history, for a few seconds from now. */
export function focusTx(id: string): void {
  if (focusTimer) clearTimeout(focusTimer);
  focus.set({ id, at: Date.now() });
  focusTimer = setTimeout(() => {
    focusTimer = null;
    focus.set(null);
  }, LIT_FOR);
}

export const currentTxFocus = (): TxFocus | null => focus.get();

export function useTxFocus(): TxFocus | null {
  return useSyncExternalStore(focus.subscribe, focus.get, focus.get);
}

/**
 * The browser, while it is the screen in view: it shows a transaction in its own wallet sheet. `can` says whether
 * it will: `yes`, `busy` when it must not be disturbed now (a request is waiting for an answer), or `no` when the
 * transaction is not one its sheet lists (another account or network).
 */
type BrowserOpener = { can: (record: TxRecord) => 'yes' | 'busy' | 'no'; show: (record: TxRecord) => void };
let browser: BrowserOpener | null = null;
export function setBrowserOpener(opener: BrowserOpener | null): void {
  browser = opener;
}

/** The app's own way to the history screen, given by its root once the screens are up. */
type Navigator = (record: TxRecord) => void;
let navigator: Navigator | null = null;
export function setTxNavigator(next: Navigator | null): void {
  navigator = next;
}

let asking = 0;
/** Asks the owner about a transaction already handed over (its fee has risen): until the answer, a tapped notice does nothing (audit A4-C318). */
export async function askedOverNotices<T>(ask: () => Promise<T>): Promise<T> {
  asking++;
  try {
    return await ask();
  } finally {
    asking--;
  }
}

/**
 * A notice was tapped. In the browser the wallet sheet turns to its history; anywhere else the history screen
 * opens. Either way the transaction's row is lit. `closeSheet` puts away the sheet the notice was tapped in.
 * At a held register nothing opens (audit A4-L81): the payment screen and its watch stay. Nor while the PIN is asked for
 * a site's request: the sheet put away would be a no (audit A4-C318).
 */
export function openTx(record: TxRecord, opts: { closeSheet?: () => void } = {}): void {
  if (registerHeld() || asking) return;
  const can = browser ? browser.can(record) : 'no';
  if (can === 'busy' || (can === 'no' && !navigator)) return;
  opts.closeSheet?.();
  if (can === 'yes') browser?.show(record);
  else navigator?.(record);
  focusTx(record.id);
}

/** For tests: nothing on screen, nobody listening. */
export function resetTxNotice(): void {
  for (const key of [...timers.keys()]) forget(key);
  if (focusTimer) clearTimeout(focusTimer);
  focusTimer = null;
  notices.set([]);
  focus.set(null);
  browser = null;
  navigator = null;
}
