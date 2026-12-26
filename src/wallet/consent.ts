import { CONSENT_VERSION, consentGiven, parseConsentAnswer, type ConsentAnswer } from '@/core/legal/consent';
import { createJsonStore, useJsonStore, type JsonStore } from '@/store/jsonStore';

import { appDriver } from './appDriver';

let store: JsonStore<ConsentAnswer> | null = null;
/**
 * The answer to the first screen of all (core/legal/consent): which text was agreed to, and when. Kept with the app's
 * own data and sent nowhere. It is about the app, not about one wallet: a wallet started over does not ask again.
 */
export function getConsentStore(): JsonStore<ConsentAnswer> {
  if (!store) store = createJsonStore(appDriver(), 'consent.v1', parseConsentAnswer);
  return store;
}

/** Whether a first wallet may be made or brought in on this phone. */
export function useConsentGiven(): boolean {
  return consentGiven(useJsonStore(getConsentStore()));
}

/** The tick and the button: remembered from now on. Throws when it could not be written, and nothing is agreed to then. */
export function giveConsent(now: number = Date.now()): void {
  getConsentStore().update(() => ({ agreed: CONSENT_VERSION, at: now }));
}
