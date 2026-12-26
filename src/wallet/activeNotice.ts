import { useSyncExternalStore } from 'react';

import type { WalletOrigin } from '@/core/accounts/accounts';
import { midAddress } from '@/core/accounts/addressText';
import { t } from '@/i18n';
import { formatTime } from '@/i18n/dates';
import { getSettingsStore } from '@/store/settings';
import { createJsonStore, type JsonStore } from '@/store/jsonStore';

import { appDriver } from './appDriver';

/**
 * The address in use changed (switched to another account, or another wallet came in its place), a wallet was
 * added, or an address taken out of use: after the next unlock the home screen says so once, with a short record
 * of what changed (audit R2-M3 and R2-L8, auth-gates-rpc.md §8). Someone who had the unlocked phone for a moment
 * and put their own key or address in is then seen by the owner.
 *
 * The record is names, addresses and times only, and is dropped once the owner has seen it.
 */
export type WalletChange =
  /** A wallet came in: made here, or read from secret words or a key. `name` and `address`: its (first) address. */
  | { kind: 'added'; at: number; how: WalletOrigin; name: string; address: string }
  /** This address was put in use. */
  | { kind: 'active'; at: number; name: string; address: string }
  /** This address was taken out of use (このアドレスを使うのをやめる). */
  | { kind: 'removed'; at: number; name: string; address: string };

/** How many lines the record has: past that, the ones of a switch are left out, never one of what came in or went. */
export const MAX_CHANGES = 6;
/** How many are kept in all, so that the record cannot grow for ever. Each of these was confirmed with the PIN. */
const MOST = 60;
const KINDS = ['added', 'active', 'removed'];
const HOWS = ['created', 'words', 'key'];

/**
 * The lines that are kept (audit A4-I107). A switch of the address in use asks for nothing, so six of them pushed the
 * line of a key read in out of the record. Switches in a row are one line, the last; with too many lines the oldest
 * switches go, but not the latest one; what was added or taken out of use stays.
 */
function kept(all: readonly WalletChange[]): WalletChange[] {
  const l = all.filter((c, i) => c.kind !== 'active' || all[i + 1]?.kind !== 'active');
  const newest = l.map((c) => c.kind).lastIndexOf('active');
  let over = l.length - MAX_CHANGES;
  return l.filter((c, i) => c.kind !== 'active' || i === newest || over-- <= 0).slice(-MOST);
}

function parseChanges(raw: string | null): WalletChange[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    const l = v
      .filter((c): c is WalletChange => {
        const x = c as Record<string, unknown> | null;
        return !!x && KINDS.includes(x.kind as string) && typeof x.at === 'number' && typeof x.name === 'string' && typeof x.address === 'string' && (x.kind !== 'added' || HOWS.includes(x.how as string));
      })
      .map((c) => ({ ...c, name: c.name.slice(0, 24), address: c.address.slice(0, 42) }));
    return kept(l);
  } catch {
    return [];
  }
}

let record: JsonStore<WalletChange[]> | null = null;
const changesStore = () => (record ??= createJsonStore(appDriver(), 'walletChanges.v1', parseChanges));

let due = false;
/** Answered, and the phone is too full to keep that: not told again in this run of the app, only at the next start (audit A4-J183). */
let closed = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

type NewChange = WalletChange extends infer C ? (C extends WalletChange ? Omit<C, 'at'> : never) : never;

export const activeNotice = {
  /** The address in use changed: told after the next unlock. */
  mark(): void {
    closed = false;
    getSettingsStore().set('activeChanged', true);
  },
  /** One change to tell after the next unlock, with what it was. */
  note(change: NewChange): void {
    try {
      changesStore().update((l) => kept([...l, { ...change, at: Date.now() } as WalletChange]));
    } catch {
      // Told without the record.
    }
    activeNotice.mark();
  },
  /** What changed since the owner was last told, oldest first. */
  changes(): WalletChange[] {
    try {
      return changesStore().get();
    } catch {
      return [];
    }
  },
  /** After an unlock: due, if it changed since the owner was last told. */
  raise(): void {
    if (due || closed || !getSettingsStore().get('activeChanged')) return;
    due = true;
    tell();
  },
  /** Closes the notice, also when that cannot be written: it covered Home until there was room again (audit A4-J183). */
  answered(): void {
    try {
      getSettingsStore().set('activeChanged', false);
      if (changesStore().get().length) changesStore().update(() => []);
    } catch {
      closed = getSettingsStore().get('activeChanged');
    }
    due = false;
    tell();
  },
  get: (): boolean => due,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

/** One line of the record: when, and what (audit R2-L8). */
export function changeLine(c: WalletChange): string {
  const d = new Date(c.at);
  const vars = { date: t('{month}/{day} {time}', { month: d.getMonth() + 1, day: d.getDate(), time: formatTime(d) }), name: c.name, address: midAddress(c.address) };
  return c.kind === 'added'
    ? c.how === 'key'
      ? t('{date}　「{name}」を鍵から読み込みました（{address}）', vars)
      : c.how === 'words'
        ? t('{date}　「{name}」をひみつの言葉から読み込みました（{address}）', vars)
        : t('{date}　「{name}」を新しく作りました（{address}）', vars)
    : c.kind === 'active'
      ? t('{date}　「{name}」を使いはじめました（{address}）', vars)
      : t('{date}　「{name}」を使うのをやめました（{address}）', vars);
}

export function useActiveNotice(): boolean {
  return useSyncExternalStore(activeNotice.subscribe, activeNotice.get, activeNotice.get);
}
