import { createContext, useContext } from 'react';

import type { PinResult } from '@/components/wallet/PinPad';

import type { Guarded } from './authGate';

/**
 * Resolves true once the owner has confirmed (see AuthProvider). With `action`, the confirmation also gives the
 * leave for that one protected change (authGate): the function that makes it checks for the leave itself.
 *
 * `high`: what the owner's own rules would ask for anyway (a send beyond the 24-hour amount), and any red request; a
 * protected change (`action`) is high too. While an accessibility service the app does not know is on, a high one
 * is not let down to the PIN on any Android version (audit R2-M4, A2-M1; D44, D94).
 *
 * `warning`: one sentence in the caution colour, read before anything is confirmed (audit R2-L9: a key or words
 * somebody gave). The PIN sheet then comes first, with it, and Face ID / the fingerprint is offered from the sheet's
 * key rather than at once (the phone's own prompt has no room for it).
 *
 * `sheetFirst`: a question the app asks by itself, not right after the owner's own swipe or tap (a site's transaction
 * that waited and costs more when its turn comes, audit M12): the PIN sheet with the question comes first, as with a
 * warning, so that the new amount is read before anything is answered; Face ID / the fingerprint is offered from the
 * sheet's key (audit A2-L11, D116). The phone's own prompt may show only the start of the question, or (Face ID) pass
 * without a look at it. While the strict guard keeps the PIN away, its sheet says the question.
 *
 * Questions are asked one at a time, in the order they came (audit A2-L4, D103): one asked while another is up waits
 * for it to be answered, and comes in a sheet of its own.
 *
 * Leaving the app (the home button, another app) answers an open question no, as a lock does: its PIN pad, still there
 * as the owner comes back, would be taken for the lock screen (audit A4 C289). A `sheetFirst` question is asked again then.
 *
 * `stillWanted`: read when its turn comes, just before anything is drawn. False (a site's transaction that ended, or
 * whose network was removed, while its fee question waited in line): it is answered no, and nothing is shown.
 */
export type AuthOptions = { high?: boolean; warning?: string; sheetFirst?: boolean; stillWanted?: () => boolean };
export type Authorize = (prompt: string, action?: Guarded | readonly Guarded[], opts?: AuthOptions) => Promise<boolean>;

export const AuthContext = createContext<Authorize | null>(null);

/** Returns `authorize(prompt)`: resolves true once the owner has confirmed. */
export function useAuthorize(): Authorize {
  const a = useContext(AuthContext);
  if (!a) throw new Error('useAuthorize needs <AuthProvider>.');
  return a;
}

/** The same, or null outside <AuthProvider> (a part that may be shown alone, such as the swipe in the dev gallery). */
export function useOptionalAuthorize(): Authorize | null {
  return useContext(AuthContext);
}

/**
 * The confirmation of the wallet's screen that is open now, for a question asked after the screen that took the yes
 * may have gone: a site's transaction that waited and costs more when its turn comes (audit M12). On Android the app's
 * screen is made anew when the font size, the display size or the language is changed, in the same app: a question
 * kept from the screen that went would be drawn nowhere and never answered, and every later one would wait behind it
 * (audit A2-L48). Set by the AuthProvider of an open wallet.
 */
let onScreen: Authorize | null = null;

/** Called by the AuthProvider while its wallet is open. The function returned takes it back, if it is still its own. */
export function setOnScreenAuthorize(a: Authorize): () => void {
  onScreen = a;
  return () => {
    if (onScreen === a) onScreen = null;
  };
}

/**
 * `authorize` of the wallet's screen open now (audit A2-L48). False at once while there is none (the wallet is locked,
 * or its screen is being made anew). That is not taken as a no: a transaction asked about while the screen is being
 * made anew keeps waiting, whatever the answer (txActivity), and is priced again and asked in the new screen. One
 * asked about when the wallet locks is not sent: it ends 送れず, as a lock ends every site transaction that waits
 * (txActivity, audit A2-L17, D108).
 */
export function authorizeOnScreen(prompt: string, action?: Guarded | readonly Guarded[], opts?: AuthOptions): Promise<boolean> {
  return onScreen ? onScreen(prompt, action, opts) : Promise.resolve(false);
}

/**
 * The PIN sheet of パスワード認証 without the biometric prompt, for a change that needs the PIN itself (turning
 * biometric unlock on or off, audit L3). `onPin` does the change with the PIN and says how it went; the sheet stays
 * up, with the PIN pad's own messages, until it is 'ok' or the owner closes it. Resolves true when it was done.
 */
export type AskPin = (prompt: string, onPin: (pin: string) => Promise<PinResult>) => Promise<boolean>;

export const AskPinContext = createContext<AskPin | null>(null);

export function useAskPin(): AskPin {
  const a = useContext(AskPinContext);
  if (!a) throw new Error('useAskPin needs <AuthProvider>.');
  return a;
}
