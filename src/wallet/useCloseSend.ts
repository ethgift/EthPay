import { useRouter } from 'expo-router';

import { sendDraft, unregisteredOf } from './sendDraft';

/** Past this, a draft still not forgotten (the send screens did not go) is forgotten anyway. */
const FORGET_AFTER_MS = 1500;

/**
 * 5 送る — the × at the top right of every step: leaves the whole of
 * "send" for the wallet's home, where the ‹ on the left only goes one
 * step back. What was typed is forgotten, as when a send is finished:
 * the next send starts empty. With a token the owner has not registered,
 * the send screens first ask whether to register it, and forget the draft
 * then (send/_layout, audit M15).
 *
 * The draft is forgotten once the send screens have gone (send/_layout, as
 * they unmount), not before: forgotten at once, the screens still sliding
 * away drew the first currency's watermark (the yen) for a moment instead of
 * the one being sent (the owner, 2026-12-17). If they have not gone by
 * FORGET_AFTER_MS, it is forgotten then, unless a new send has started.
 */
export function useCloseSend(): () => void {
  const router = useRouter();
  return () => {
    const round = sendDraft.round();
    router.dismissTo('/');
    setTimeout(() => {
      if (sendDraft.round() === round && !unregisteredOf(sendDraft.get())) sendDraft.reset();
    }, FORGET_AFTER_MS);
  };
}

/**
 * Ends the send at once, the draft forgotten before the screens go: when the send cannot go on (the wallet moved to
 * another network under it, or its currency is gone), nothing of it may stay for a moment (audit L9, A2-L53).
 */
export function useEndSend(): () => void {
  const router = useRouter();
  return () => {
    if (!unregisteredOf(sendDraft.get())) sendDraft.reset();
    router.dismissTo('/');
  };
}
