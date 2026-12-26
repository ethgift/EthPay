import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { Address } from 'viem';

import type { NetworkId } from '@/core/chain/networks';
import { readMajorBalances, type MajorBalances } from '@/core/tokens/majorBalances';
import { majorTokens, majorTokensIfRead, prepareMajorTokens, type MajorToken } from '@/core/tokens/majorList';

import { getClient } from './chainState';

/**
 * What an address holds of the major tokens (docs/TOKEN_LIST.md), for the last page of Home and the picker of
 * トークンの追加. Read only while one of them is open, at most once every few minutes for each address and network
 * (a swipe to the page and back does not read again), and again when the owner pulls to refresh. Always the whole
 * list of the network, whatever the owner has added: the request says nothing of their own list.
 *
 * Kept in memory only: nothing of it is written on the device, and the app's start reads it afresh.
 */
export type MajorState = {
  /** null until the first read has come back. */
  balances: MajorBalances | null;
  status: 'idle' | 'loading' | 'ok' | 'error';
};

/** A read this young is shown as it is, without asking again. */
export const MAJOR_FRESH_MS = 5 * 60_000;

type Entry = MajorState & { at: number };

const entries = new Map<string, Entry>();
const running = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const IDLE: MajorState = { balances: null, status: 'idle' };

const keyOf = (network: NetworkId, owner: Address) => `${network}:${owner.toLowerCase()}`;
const changed = () => listeners.forEach((l) => l());

/**
 * Reads the balances unless a read of them is fresh (or `force`), or one is on its way. Never throws: a failed read
 * keeps the last numbers, marked 'error'.
 */
export function loadMajorBalances(network: NetworkId, owner: Address, force = false, now: number = Date.now()): Promise<void> {
  const key = keyOf(network, owner);
  const known = entries.get(key);
  const on = running.get(key);
  if (on) return on;
  if (!force && known?.status === 'ok' && now - known.at < MAJOR_FRESH_MS) return Promise.resolve();
  const tokens = majorTokens(network);
  if (!tokens.length) return Promise.resolve();
  entries.set(key, {
    balances: known?.balances ?? null,
    status: 'loading',
    at: known?.at ?? 0,
  });
  changed();
  const job = readMajorBalances(getClient(network), owner, tokens)
    .then(
      (balances) => {
        entries.set(key, { balances, status: 'ok', at: Date.now() });
      },
      () => {
        const last = entries.get(key);
        entries.set(key, {
          balances: last?.balances ?? null,
          status: 'error',
          at: last?.at ?? 0,
        });
      },
    )
    .finally(() => {
      running.delete(key);
      changed();
    });
  running.set(key, job);
  return job;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/**
 * The major balances of `owner` on `network`, read when `open` turns true (the page or the picker is showing).
 * `refresh` reads again at once.
 */
export function useMajorBalances(owner: Address | undefined, network: NetworkId, open: boolean): MajorState & { refresh: () => Promise<void> } {
  const key = owner ? keyOf(network, owner) : '';
  const state = useSyncExternalStore(
    subscribe,
    () => (key ? (entries.get(key) ?? IDLE) : IDLE),
    () => IDLE,
  );
  useEffect(() => {
    if (open && owner) void loadMajorBalances(network, owner);
  }, [open, owner, network]);
  const refresh = useCallback(() => (owner ? loadMajorBalances(network, owner, true) : Promise.resolve()), [owner, network]);
  return { balances: state.balances, status: state.status, refresh };
}

/** For tests: forget every read. */
export function resetMajorBalances(): void {
  entries.clear();
  running.clear();
  changed();
}

/**
 * The major tokens of a network for Home: the list if it has been read, else null, and the list once it has been read
 * a few rows at a time (prepareMajorTokens). Home's first frame never waits for it (docs/TECH.md: ロック解除からホームまで):
 * on a slow phone reading it took seconds of a black screen after the PIN (the owner's report of 2026-12-17). It is
 * mostly read already, while the lock screen waited for the PIN (warmMajorTokens).
 */
export function useMajorTokens(network: NetworkId): readonly MajorToken[] | null {
  const [, setRead] = useState<readonly MajorToken[] | null>(null);
  const list = majorTokensIfRead(network);
  useEffect(() => {
    if (majorTokensIfRead(network)) return;
    let live = true;
    prepareMajorTokens(network).then(
      (read) => {
        if (live) setRead(read);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [network]);
  return list;
}

/**
 * Starts reading the list of the network in use, a few rows at a time, so that it is ready when the home screen opens.
 * Only the bundled list is read: nothing of the wallet, and nothing that needs it unlocked.
 */
export function warmMajorTokens(network: NetworkId): void {
  void prepareMajorTokens(network).catch(() => {});
}
