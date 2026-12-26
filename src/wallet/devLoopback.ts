import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { provideLoopbackChain } from '@/core/chain/networks';

/**
 * Development builds: what is reached on this phone's own loopback
 * (127.0.0.1): the 'local' chain (anvil, 127.0.0.1:8545) and the stand-in
 * for the AI company (scripts/dev-ai-stub.mjs, 127.0.0.1:8098). On a real
 * phone that address is open to every app on it: one that listens on the
 * port first plays the chain (confirmations, balances, receipts) or the AI
 * (reads the conversation, hands back any recipe) (audit L36).
 *
 * So the 'local' chain is offered by itself only on an Android emulator,
 * where the loopback is the emulator's own and reaches the Mac only through
 * `adb reverse`. Anywhere else (a real phone, the iOS Simulator, which
 * cannot be told from a phone without a native module) it needs a switch,
 * and so does the AI stand-in everywhere. The switches live in memory
 * only: every launch starts with both off. While the stand-in is on, the
 * development band says so on every screen. Release builds have none of
 * this.
 */
export type Loopback = { chain: boolean; stub: boolean };

const OFF: Loopback = { chain: false, stub: false };
let state: Loopback = OFF;
const listeners = new Set<() => void>();

/**
 * Whether these are the build properties of an Android emulator (Android's
 * own Build values, which an app cannot change): the standard emulator's
 * "sdk_gphone…" and "…/emu…" images, the old "generic" ones, Genymotion.
 */
export function isAndroidEmulator(os: string, constants: Record<string, unknown>): boolean {
  if (os !== 'android') return false;
  const read = (key: string) => (typeof constants[key] === 'string' ? (constants[key] as string).toLowerCase() : '');
  const fingerprint = read('Fingerprint');
  const model = read('Model');
  return (
    fingerprint.startsWith('generic') ||
    /sdk_gphone|\/emu\w*:|emulator|vbox86/.test(fingerprint) ||
    /sdk_gphone|emulator|android sdk built for/.test(model) ||
    read('Manufacturer').includes('genymotion') ||
    read('Brand').startsWith('generic')
  );
}

let emulator: boolean | null = null;
const onEmulator = (): boolean => (emulator ??= isAndroidEmulator(Platform.OS, (Platform.constants ?? {}) as unknown as Record<string, unknown>));

export const devLoopback = {
  get: (): Loopback => state,
  /** Whether this is an Android emulator (the 'local' chain needs no switch there). */
  onEmulator,
  /** Whether the 'local' chain may be used now. */
  chainAllowed: (): boolean => __DEV__ && (onEmulator() || state.chain),
  /** Whether conversations go to the stand-in on this machine. */
  stub: (): boolean => __DEV__ && state.stub,
  /** Turns one of them on or off, until the app is closed. */
  set(part: keyof Loopback, on: boolean): void {
    if (!__DEV__ || state[part] === on) return;
    state = { ...state, [part]: on };
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  /** For tests starting clean. */
  reset(): void {
    state = OFF;
    emulator = null;
    listeners.forEach((l) => l());
  },
};

provideLoopbackChain(devLoopback.chainAllowed);

export function useDevLoopback(): Loopback {
  return useSyncExternalStore(devLoopback.subscribe, devLoopback.get, devLoopback.get);
}
