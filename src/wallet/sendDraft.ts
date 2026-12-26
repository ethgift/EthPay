import { useSyncExternalStore } from 'react';
import type { Address } from 'viem';

import type { NetworkId } from '@/core/chain/networks';
import { isAdded, type Token } from '@/core/tokens/registry';
import { t } from '@/i18n';

import { flowSteps } from './flowSteps';

/** What is being sent, carried from 送り先 to 金額 to 確認. Memory only. */
export type SendDraft = {
  to: Address | null;
  tokenId: string | null;
  amount: bigint | null;
  /** The amount is all there was, chosen with the slider: it stays all when the amount screen is opened anew (audit A4-I185). */
  all?: true;
  /** Set when the amount came from a scanned request: the amount screen opens with it. */
  requested?: boolean;
  /**
   * The token a payment request asked for when it is not among those offered for sending (audit M15): hidden, taken
   * off the list, or never registered. Offered for this send only: the owner's list does not change. One that is not
   * `registered` has no 送金認証の設定, and one the app does not list was read from its contract, so its
   * symbol is only what it calls itself.
   */
  asked?: { token: Token; registered: boolean };
  /**
   * A scanned or pasted request opened the amount screen in another currency than the send was begun with (the card
   * that was showing, or the one chosen since): `from` that one's id, `to` the request's (audit A2-L10, D127). The
   * amount screen says so while `to` is the currency on it.
   */
  switched?: { from: string; to: string };
};

const EMPTY: SendDraft = { to: null, tokenId: null, amount: null };
let draft: SendDraft = EMPTY;
let rounds = 0;
const listeners = new Set<() => void>();

export const sendDraft = {
  get: () => draft,
  set(patch: Partial<SendDraft>) {
    draft = { ...draft, ...patch };
    listeners.forEach((l) => l());
  },
  reset() {
    draft = EMPTY;
    rounds++;
    flowSteps.reset('send');
    listeners.forEach((l) => l());
  },
  /** How many times the draft was cleared: a send started anew since a moment has another round. */
  round: () => rounds,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

/** The token of this send that the owner has not registered, if any (audit M15). */
export const unregisteredOf = (d: SendDraft): Token | null => (d.asked && !d.asked.registered ? d.asked.token : null);

/**
 * The currencies the send screens offer on a network: those shown, with first the one a payment request asked for
 * when it is not among them (hidden, taken off the list, or never registered), for this send only (audit M15).
 */
export function offeredTokens(shown: Token[], d: SendDraft, network: NetworkId): Token[] {
  const a = d.asked;
  return a && a.token.network === network && !shown.some((x) => x.id === a.token.id) ? [a.token, ...shown] : shown;
}

/**
 * A token's symbol as the send screens show it: that of a contract the owner never registered and the app does not
 * list is only what it calls itself, and is marked so (audit M15), as the app marks such names elsewhere.
 */
export function sendSymbol(token: Pick<Token, 'id' | 'network' | 'address' | 'symbol'>, d: SendDraft): string {
  return unregisteredOf(d)?.id === token.id && isAdded(token) ? t('自称「{symbol}」', { symbol: token.symbol }) : token.symbol;
}

export function useSendDraft(): SendDraft {
  return useSyncExternalStore(sendDraft.subscribe, sendDraft.get, sendDraft.get);
}

/** Only the token of this send that is not registered: does not draw again as the amount is typed. */
export function useUnregisteredToken(): Token | null {
  const get = () => unregisteredOf(draft);
  return useSyncExternalStore(sendDraft.subscribe, get, get);
}
