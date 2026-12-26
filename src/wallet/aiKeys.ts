import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { AI_PROVIDER_IDS, maskAiKey, type AiProviderId } from '@/core/ai/providers';
import { secureStorage } from '@/core/vault/secureStorage';
import { memoryStorage } from '@/core/vault/storage';

/**
 * The owner's own AI API keys (AI拡張): kept in the Keychain / Keystore
 * like the RPC keys, loaded into memory at start. A key is handed out only
 * to the code that calls its provider; screens get a masked form. Never
 * logged, never part of an error.
 */
const secrets = Platform.OS === 'web' ? memoryStorage() : secureStorage;
const keyName = (p: AiProviderId) => `ai.key.${p}`;

let keys: Partial<Record<AiProviderId, string>> = {};
let masked: Partial<Record<AiProviderId, string>> = {};
/** How many times the keys have been erased: what was read before an erasure is not taken into memory after it. */
let erasures = 0;
const listeners = new Set<() => void>();

function set(next: Partial<Record<AiProviderId, string>>) {
  keys = next;
  masked = Object.fromEntries(Object.entries(next).map(([p, k]) => [p, maskAiKey(k)]));
  listeners.forEach((l) => l());
}

export async function loadAiKeys(): Promise<void> {
  const at = erasures;
  const next: Partial<Record<AiProviderId, string>> = {};
  for (const p of AI_PROVIDER_IDS) {
    const v = await secrets.get(keyName(p)).catch(() => null);
    if (v) next[p] = v;
  }
  // Erased while they were being read (the start of a fresh install does both): they stay erased.
  if (at === erasures) set(next);
}

/**
 * Removes every key from the Keychain and from memory. For a build with
 * the feature switched off (keys saved by an earlier build that had it on:
 * no screen is left to see or delete them, and a secret nobody can reach
 * should not stay), and for the first start of an install (a key left in
 * the Keychain by an earlier install goes with its vault).
 */
export async function forgetAiKeys(): Promise<void> {
  erasures += 1;
  for (const p of AI_PROVIDER_IDS) await secrets.delete(keyName(p)).catch(() => {});
  set({});
}

/** The key itself, for the one call that sends it to its provider. */
export function aiKeyFor(p: AiProviderId): string | undefined {
  return keys[p];
}

export async function setAiKey(p: AiProviderId, key: string | null): Promise<void> {
  if (key) await secrets.set(keyName(p), key.trim());
  else await secrets.delete(keyName(p));
  const { [p]: _old, ...rest } = keys;
  set(key ? { ...rest, [p]: key.trim() } : rest);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Per provider: the masked key ("sk-ant-••••wxyz"), or nothing when none is set. */
export function useMaskedAiKeys(): Partial<Record<AiProviderId, string>> {
  return useSyncExternalStore(subscribe, () => masked, () => masked);
}
