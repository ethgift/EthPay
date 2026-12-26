import { useSyncExternalStore } from 'react';

import type { TxRecord } from '@/core/activity/activity';
import type { SendRecord } from '@/core/history/history';

/**
 * What a site's transactions the owner said yes to will send or allow, while they are not signed yet (audit M11,
 * the owner's decision of 2026-12-11): counted toward 送金認証の設定 from the moment of the yes, so that
 * several approved one after another while they wait their turn cannot together pass the amount without Face ID or
 * the PIN. txActivity keeps them, by the transaction's record, in memory with the transaction itself (what waits is
 * dropped when the app closes, and so is this). Given up the moment the transaction's own rows are written to the
 * history (as it is signed, before it goes), or when it will never go (taken back, lost). Never written anywhere:
 * nothing read from storage can add to it or take from it.
 */
const reserved = new Map<string, SendRecord[]>();

/** Counts `rows` for the waiting transaction `id` until `release(id)`. */
export function reserve(id: string, rows: SendRecord[]): void {
  if (!rows.length) return release(id);
  reserved.set(id, rows);
  changed();
}

export function release(id: string): void {
  if (reserved.delete(id)) changed();
}

/** Every row reserved now, to be counted with the history (as of the moment of the check: see spending.ts). */
export function reservedSpends(): SendRecord[] {
  return rowsNow;
}

/**
 * The owner's own sends between the yes and the signature (audit A4-L71): the transaction's number is being asked for,
 * which takes a while where an answer is lost, and nothing is written down yet. Nor was it seen anywhere: the owner who
 * went back to Home and sent again was told nothing, and both went out. The notice about paying twice, the 24-hour
 * amount and Home's 「進行中」 all count these; the send's own row takes over as it is signed (txActivity.sendNow). In
 * memory only: should the app be closed before the signature, nothing goes out, so nothing has to be kept.
 */
export type OwnSend = { id: string; fn: string; row: SendRecord };
const own = new Map<string, OwnSend>();
const listeners = new Set<() => void>();
/** The same arrays until one comes or goes. */
let ownNow: OwnSend[] = [];
let rowsNow: SendRecord[] = [];
function changed(): void {
  ownNow = [...own.values()].reverse();
  rowsNow = [...[...reserved.values()].flat(), ...ownNow.map((o) => o.row)];
  listeners.forEach((l) => l());
}

export function reserveOwn(o: OwnSend): void {
  own.set(o.id, o);
  changed();
}

export function releaseOwn(id: string): void {
  if (own.delete(id)) changed();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** The owner's own sends not signed yet, newest first. */
export function useOwnSends(): OwnSend[] {
  return useSyncExternalStore(subscribe, () => ownNow, () => ownNow);
}

/** reservedSpends for a screen: a site's and the owner's own, drawn again as they change (J06). */
export function useReservedSpends(): SendRecord[] {
  return useSyncExternalStore(subscribe, reservedSpends, reservedSpends);
}

/** Such a send as a line of 「進行中」 (発信待ち), for Home's count and 2-5 履歴. */
export const ownSendLine = ({ id, fn, row }: OwnSend): TxRecord => ({ id, network: row.network, from: row.from, fn, site: null, kind: 'send', at: row.at, state: 'waiting', hashes: [] });

/** For tests and txActivity's reset: nothing is reserved. */
export function releaseAll(): void {
  reserved.clear();
  own.clear();
  changed();
}
