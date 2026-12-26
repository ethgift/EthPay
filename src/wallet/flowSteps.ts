import { useEffect, useSyncExternalStore } from 'react';

/** A flow that asks for one thing per screen and remembers what was typed (the send draft, the token draft). */
export type FlowName = 'send' | 'token' | 'extension';

const NONE: readonly number[] = [];
const visited = new Map<FlowName, readonly number[]>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

/**
 * Which steps of a flow have been on screen since it was started. The
 * step bar blinks those, to say they can be gone back and forward to
 * (docs/SCREENS.md 共通ルール). Memory only; forgotten when the flow's
 * draft is emptied.
 */
export const flowSteps = {
  visit(flow: FlowName, step: number) {
    const seen = visited.get(flow) ?? NONE;
    if (seen.includes(step)) return;
    visited.set(flow, [...seen, step]);
    tell();
  },
  get: (flow: FlowName): readonly number[] => visited.get(flow) ?? NONE,
  reset(flow: FlowName) {
    if (visited.delete(flow)) tell();
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

/** For a step's screen: notes that this step has been visited, and gives every step visited so far. */
export function useFlowSteps(flow: FlowName, at: number): readonly number[] {
  useEffect(() => {
    flowSteps.visit(flow, at);
  }, [flow, at]);
  return useSyncExternalStore(
    flowSteps.subscribe,
    () => flowSteps.get(flow),
    () => flowSteps.get(flow),
  );
}
