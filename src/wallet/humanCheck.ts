import { a11yGuard } from './a11yGuard';

/**
 * How a swipe to confirm was confirmed (SwipeToConfirm). A finger's swipe, or the screen reader's
 * "activate", which the swipe only takes after the app's own パスワード認証 has been passed (audit
 * R2-H1): an accessibility service can send "activate" by itself, so it proves no one is there.
 */
export type ConfirmProof = { via: 'swipe' } | { via: 'assist'; authed: true };

/**
 * Whether the caller still has to ask for Face ID or the PIN after the swipe: what its own rule says
 * (`policyAsk`), unless the owner already confirmed inside the swipe. Not asked twice. While an accessibility
 * service the app does not know is on, always (audit R2-H1, accessibility-secrets.md §2): such a service can send
 * the swipe itself.
 */
export function mustAuthorize(policyAsk: boolean, proof: ConfirmProof | undefined): boolean {
  if (proof?.via === 'assist' && proof.authed === true) return false;
  return policyAsk || a11yGuard.strict();
}
