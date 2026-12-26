import { useSyncExternalStore } from 'react';

import { CloudError } from '@/core/backup/cloudStore';

import type { CloudErrorLine } from './cloudBackup';
import { lockCount } from './lockSignal';

/**
 * How a save to the cloud ended whose screen the lock took away (audit A4-L24), or was left on purpose (C312): said once on the home
 * screen (after the next unlock). In memory only; the one that ended last is the one said. `where`: the account it went to.
 * 'not-picked': an account was picked in Google's chooser and is not used, as the wallet locked meanwhile (J10): with
 * auto-lock at once that is every time, as the chooser puts the app behind it. `title`: the button that was pressed.
 */
export type CloudOutcome =
  | { kind: 'saved'; walletId: string; cloud: string; where: string | null; oldLeft: boolean }
  | { kind: 'not-saved'; walletId: string; line: CloudErrorLine }
  | { kind: 'not-picked'; title: string };

let held: CloudOutcome | null = null;
const listeners = new Set<() => void>();
const set = (next: CloudOutcome | null) => {
  held = next;
  listeners.forEach((l) => l());
};

export const cloudOutcome = {
  /** What chooseCloudAccount threw: told when it was a lock that stopped it (`since`: lockCount() before the press). */
  tellPick(e: unknown, since: number, title: string) {
    if (e instanceof CloudError && e.code === 'stopped' && lockCount() !== since) set({ kind: 'not-picked', title });
  },
  tell: (o: CloudOutcome) => set(o),
  answered: () => set(null),
  /** This phrase was saved since, on a screen the owner saw: that an earlier try failed is no longer said (audit A4-J46). */
  savedSince(walletId: string) {
    if (held?.kind === 'not-saved' && held.walletId === walletId) set(null);
  },
  get: () => held,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useCloudOutcome(): CloudOutcome | null {
  return useSyncExternalStore(cloudOutcome.subscribe, cloudOutcome.get, cloudOutcome.get);
}
