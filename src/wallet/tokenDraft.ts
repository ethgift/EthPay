import { withExtras, withLook, type Token, type TokenLook } from '@/core/tokens/registry';

import { flowSteps } from './flowSteps';

/**
 * The token being added, from "paste its address" (7-8 ①) through "its
 * letter and colour" (②) and "an address and a note for it, if wanted"
 * (③) to "set its 送金認証の設定" (④), with what has been chosen
 * and typed so far.
 * Memory only, and the token is put here only by the first screen from
 * what the contract itself answered: the second screen never takes a
 * token's name or address from its link.
 */
let draft: { token: Token; amountText: string; urlText: string | null; memoText: string | null; warning: string | null } | null = null;
/** Where the flow was opened from, so adding goes back there: 7-9 トークンの管理, or Home's list of major tokens. */
let from: 'tokens' | 'home' = 'tokens';

export const tokenDraft = {
  /**
   * The token found on the first screen. Going back and on again with the same token keeps the
   * letter and colour chosen for it and the amount typed for it. `warning`: what that screen warned of, read again
   * before the token is added (C290).
   */
  set(token: Token, warning: string | null = null) {
    draft = draft?.token.id === token.id ? { ...draft, warning } : { token, amountText: '', urlText: null, memoText: null, warning };
  },
  warning(): string | null {
    return draft?.warning ?? null;
  },
  /** Another letter or colour for the token being added (7-8 ②). */
  setLook(look: TokenLook) {
    if (draft) draft = { ...draft, token: withLook(draft.token, look) };
  },
  /**
   * The address and the note for the token being added (7-8 ③). `typed` is what the owner typed
   * in each field, null while they have not touched it: an untouched field shows what the app
   * found (the token's name, the site the public list gives). `shown` is what stands in the
   * fields, and what is put on the token; an address that cannot be kept stays in the field only.
   */
  setExtras(typed: { url: string | null; memo: string | null }, shown: { url: string; memo: string }) {
    if (draft) draft = { ...draft, urlText: typed.url, memoText: typed.memo, token: withExtras(draft.token, shown) };
  },
  extras(): { url: string | null; memo: string | null } {
    return { url: draft?.urlText ?? null, memo: draft?.memoText ?? null };
  },
  get(): Token | null {
    return draft?.token ?? null;
  },
  amountText(): string {
    return draft?.amountText ?? '';
  },
  setAmountText(text: string) {
    if (draft) draft = { ...draft, amountText: text };
  },
  clear() {
    draft = null;
    from = 'tokens';
    flowSteps.reset('token');
  },
  /** Set by the first screen as it opens (after clear). */
  setOrigin(origin: 'tokens' | 'home') {
    from = origin;
  },
  origin(): 'tokens' | 'home' {
    return from;
  },
};
