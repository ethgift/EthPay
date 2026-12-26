import { uniqueNames, type AccountsState } from './accounts';

export type AccountsStore = {
  get(): AccountsState;
  /** Applies a pure update from accounts.ts and saves it in one write. */
  update(fn: (s: AccountsState) => AccountsState): AccountsState;
  subscribe(listener: () => void): () => void;
  /** The name an account was given at load because another had the same (once; then null). */
  takeRenamed(): string | null;
  /** The saved list failed its check (audit L31): edited outside the app, an older copy, or removed. */
  tampered(): boolean;
};

/** Where the list is kept: one value, signed (wallet/protectedStores). */
export type AccountsBase = {
  get(): AccountsState;
  update(fn: (s: AccountsState) => AccountsState): AccountsState;
  subscribe(listener: () => void): () => void;
  tampered(): boolean;
};

/**
 * The (small, non-secret) list as one saved value. Two accounts with one name, from before names had to differ,
 * are told apart at load. A list that failed its check is not saved again at load: only by a change the owner makes.
 */
export function createAccountsStore(base: AccountsBase): AccountsStore {
  const loaded = uniqueNames(base.get());
  let renamed = loaded.renamed;
  let shown: AccountsState | null = null;
  if (renamed !== null) {
    if (base.tampered()) shown = loaded.state;
    else base.update(() => loaded.state);
  }
  return {
    get: () => shown ?? base.get(),
    takeRenamed() {
      const r = renamed;
      renamed = null;
      return r;
    },
    update(fn) {
      const next = base.update(() => fn(shown ?? base.get()));
      shown = null;
      return next;
    },
    subscribe: (l) => base.subscribe(l),
    tampered: () => base.tampered(),
  };
}
