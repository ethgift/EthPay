import { AI_PROVIDERS, isAiProviderId, modelFor, type AiProviderId } from '@/core/ai/providers';
import { createJsonStore, useJsonStore, type JsonStore } from '@/store/jsonStore';

import { setAiKey, useMaskedAiKeys } from './aiKeys';
import { appDriver } from './appDriver';
import { AI_EXTENSIONS } from './features';

/** The version of what the consent screen says. Raise it when what is sent changes: everyone is asked again. */
export const CONSENT_VERSION = 2;
/** The version of what the sheet that turns on the AI's look at sites' requests says (settings/ai.tsx). */
export const SIG_CHECK_CONSENT = 2;
/** The version of what the consent screen for information pages says (extension/consent.tsx, mode page). */
export const PAGE_CONSENT_VERSION = 1;
/** The version of what the consent screen for questions about using the app says (extension/consent.tsx, mode guide). */
export const GUIDE_CONSENT_VERSION = 1;

/** What the owner chose for AI拡張 (nothing secret: the keys are in aiKeys.ts). */
export type AiSettings = {
  /** The provider conversations go to, when it has a key. */
  provider: AiProviderId;
  models: Partial<Record<AiProviderId, string>>;
  /** Per provider: the version of the consent screen the owner agreed to. */
  consent: Partial<Record<AiProviderId, number>>;
  /** Development builds: show the tab without a key, to try hand-written recipes. */
  devTab: boolean;
  /**
   * The browser's 「AI に確かめてもらう」 on a site's request (core/extensions/sigCheck.ts). Off until the owner
   * turns it on, having read what it sends; then each check is still sent only when they tap for it. The version of
   * that sheet they agreed to (SIG_CHECK_CONSENT), 0 while off: what it says changes, they are asked again.
   */
  sigCheck: number;
  /** The AI company the owner agreed to send checks to (named on that sheet); checks go to it only, never another. */
  sigCheckFor: AiProviderId | null;
  /** The version of the consent screen for information pages (web search; Claude only) the owner agreed to, 0 if none. */
  pageConsent: number;
  /** Per provider: the version of the consent screen for questions about using the app the owner agreed to. */
  guideConsent: Partial<Record<AiProviderId, number>>;
  // (The switch for the stand-in AI on this machine is not kept: it is off at every launch, src/wallet/devLoopback.ts.)
};

const DEFAULT: AiSettings = { provider: 'claude', models: {}, consent: {}, devTab: false, sigCheck: 0, sigCheckFor: null, pageConsent: 0, guideConsent: {} };

const version = (x: unknown): number => (typeof x === 'number' && Number.isInteger(x) && x > 0 ? x : 0);

function parse(raw: string | null): AiSettings {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<AiSettings>) : {};
    const models: AiSettings['models'] = {};
    const consent: AiSettings['consent'] = {};
    const guideConsent: AiSettings['guideConsent'] = {};
    for (const p of Object.keys(AI_PROVIDERS) as AiProviderId[]) {
      const m = (v.models as Record<string, unknown> | undefined)?.[p];
      if (typeof m === 'string') models[p] = modelFor(p, m);
      const c = (v.consent as Record<string, unknown> | undefined)?.[p];
      if (typeof c === 'number' && Number.isInteger(c)) consent[p] = c;
      const g = version((v.guideConsent as Record<string, unknown> | undefined)?.[p]);
      if (g) guideConsent[p] = g;
    }
    return { provider: isAiProviderId(v.provider) ? v.provider : DEFAULT.provider, models, consent, devTab: v.devTab === true, sigCheck: version(v.sigCheck), sigCheckFor: isAiProviderId(v.sigCheckFor) ? v.sigCheckFor : null, pageConsent: version(v.pageConsent), guideConsent };
  } catch {
    return DEFAULT;
  }
}

let store: JsonStore<AiSettings> | null = null;
export function getAiStore(): JsonStore<AiSettings> {
  if (!store) store = createJsonStore(appDriver(), 'ai.v1', parse);
  return store;
}

export function useAiSettings(): AiSettings {
  return useJsonStore(getAiStore());
}

/**
 * Takes a company's key off this phone (設定 → AI拡張 「キーを消す」). The yes to the check of sites' requests goes with
 * the key of the company it named: the switch shows off without that key, so it is off, and a key set again later
 * turns nothing on; the sheet is read and agreed to again (found 2026-12-17: the yes stayed, and the same company's
 * key set again turned the check back on unasked). The yes first, so a key that could not be removed leaves it off.
 */
export async function removeAiKey(p: AiProviderId): Promise<void> {
  getAiStore().update((s) => (s.sigCheckFor === p ? { ...s, sigCheck: 0, sigCheckFor: null } : s));
  await setAiKey(p, null);
}

/** Whether the owner has agreed to what the consent screen says for this provider, as it reads today. */
export function hasConsent(s: AiSettings, p: AiProviderId): boolean {
  return s.consent[p] === CONSENT_VERSION;
}

/** Whether the owner has agreed to what is sent when asking this provider how to use the app. */
export function hasGuideConsent(s: AiSettings, p: AiProviderId): boolean {
  return s.guideConsent[p] === GUIDE_CONSENT_VERSION;
}

/**
 * The provider to talk to: the chosen one if it has a key, else any that
 * has one. null: no key is set, so there is nobody to talk to.
 */
export function useActiveAi(): { provider: AiProviderId; model: string } | null {
  const s = useAiSettings();
  const keys = useMaskedAiKeys();
  const usable = (p: AiProviderId) => !!keys[p] && (AI_PROVIDERS[p].available || __DEV__);
  const provider = usable(s.provider) ? s.provider : (Object.keys(AI_PROVIDERS) as AiProviderId[]).find(usable);
  return provider ? { provider, model: modelFor(provider, s.models[provider]) } : null;
}

/**
 * Whether the 「AI拡張」 tab exists: only with the feature on and an AI key
 * set (docs/AI_EXTENSIONS.md 今の形). Removing the key takes the tab away
 * again. Development builds can also show it without a key.
 */
function useExtensionsTabOn(): boolean {
  const s = useAiSettings();
  const keys = useMaskedAiKeys();
  const hasKey = (Object.keys(AI_PROVIDERS) as AiProviderId[]).some((p) => !!keys[p] && (AI_PROVIDERS[p].available || __DEV__));
  return hasKey || (__DEV__ && s.devTab);
}

/** With the feature switched off, nothing of it is read: not its settings, not whether a key is set. */
export const useExtensionsTab: () => boolean = AI_EXTENSIONS ? useExtensionsTabOn : () => false;
