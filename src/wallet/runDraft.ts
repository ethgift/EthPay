import { useSyncExternalStore } from 'react';

import type { InputValue } from '@/core/extensions/run';

import { flowSteps } from './flowSteps';
import { whenLocked } from './lockSignal';

/** What the screens of one run of an extension have gathered so far. Memory only. */
export type RunDraft = { id: string | null; inputs: Record<string, InputValue> };

const EMPTY: RunDraft = { id: null, inputs: {} };
let draft: RunDraft = EMPTY;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

export const runDraft = {
  get: () => draft,
  /** Begins a run of this extension; what was typed for another one is forgotten. */
  start(id: string) {
    if (draft.id === id) return;
    draft = { id, inputs: {} };
    flowSteps.reset('extension');
    tell();
  },
  /** Keeps (or with null, forgets) one screen's value. Going back and forward keeps what was typed. */
  setInput(inputId: string, value: InputValue | null) {
    const { [inputId]: _old, ...rest } = draft.inputs;
    draft = { ...draft, inputs: value ? { ...rest, [inputId]: value } : rest };
    tell();
  },
  reset() {
    draft = EMPTY;
    flowSteps.reset('extension');
    tell();
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

// What was typed for a run is not kept through a lock (audit R2-L13).
whenLocked(() => runDraft.reset());

export function useRunDraft(): RunDraft {
  return useSyncExternalStore(runDraft.subscribe, runDraft.get, runDraft.get);
}
