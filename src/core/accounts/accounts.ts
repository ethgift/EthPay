import { getAddress, isAddress, type Address } from 'viem';

import { hasHiddenCharacters } from '@/core/extensions/recipe';
import { msg, t } from '@/i18n';

/**
 * Wallets and addresses (M1-4). Plain data, no secrets: the secret phrase or
 * private key for a wallet lives in the vault under the same id.
 *
 * - A *wallet* is one secret phrase (mnemonic) or one imported private key.
 * - An *account* is one address the user chose to use, with a name, icon and
 *   colour. A phrase can have several (index n of m/44'/60'/0'/0/n); a
 *   private key has exactly one.
 * - Exactly one account is active while any exist.
 *
 * Every function returns a new state and never mutates its input.
 */

export type BackupState = 'none' | 'paper' | 'icloud' | 'google' | 'imported';

/** How a wallet came to be here (audit R2-L8): made here, its secret words typed in, or a private key typed in. */
export type WalletOrigin = 'created' | 'words' | 'key';

export type Wallet = {
  id: string;
  kind: 'mnemonic' | 'privateKey';
  backup: BackupState;
  /**
   * Written on paper too (its words checked), while `backup` names the cloud it is saved in. `backup` alone still says
   * whether the phrase is backed up; see backupsOf. Absent when it is not, and in what was saved before this was kept,
   * where a cloud save took the place of the paper: nothing is made up for those.
   */
  paper?: true;
  createdAt: number;
  /** Absent in what was saved before it was kept: see originOf. */
  origin?: WalletOrigin;
};

/** What the wallets screen says of how a wallet came here (audit R2-L8). */
export const ORIGIN_LABEL: Record<WalletOrigin, string> = { created: msg('ここで作った'), words: msg('言葉から読み込み'), key: msg('鍵から読み込み') };

/** How a wallet came here; for one saved before that was kept, as near as its kind and backup tell. */
export function originOf(w: Pick<Wallet, 'kind' | 'backup' | 'origin'>): WalletOrigin {
  if (w.origin === 'created' || w.origin === 'words' || w.origin === 'key') return w.origin;
  return w.kind === 'privateKey' ? 'key' : w.backup === 'imported' ? 'words' : 'created';
}

/**
 * How many words the phrase has, when that is known without reading it: one made here has 12 (WalletProvider). One
 * brought in may have 24, and one saved before its origin was kept may have been brought in: null, no number is said.
 */
export function knownWordCount(w: Pick<Wallet, 'kind' | 'backup' | 'origin'> | null | undefined): number | null {
  return w?.kind === 'mnemonic' && (w.origin === 'created' || (w.origin === undefined && w.backup === 'none')) ? 12 : null;
}

const inCloud = (b: BackupState): b is 'icloud' | 'google' => b === 'icloud' || b === 'google';

/** Every backup known to have been made of the phrase, the cloud's first. Empty when none was (`none`, `imported`). */
export function backupsOf(w: Pick<Wallet, 'backup' | 'paper'>): Exclude<BackupState, 'none' | 'imported'>[] {
  if (inCloud(w.backup)) return w.paper === true ? [w.backup, 'paper'] : [w.backup];
  return w.backup === 'paper' ? ['paper'] : [];
}

/** The six avatar icons and colours of the Wallets mockup (6-6). */
export const ACCOUNT_ICONS = ['user', 'home', 'shop', 'star', 'heart', 'key'] as const;
export const ACCOUNT_COLORS = ['blue', 'violet', 'pink', 'red', 'olive', 'green'] as const;
export type AccountIcon = (typeof ACCOUNT_ICONS)[number];
export type AccountColor = (typeof ACCOUNT_COLORS)[number];

/**
 * Where an address's hash-based key comes from. Which phrase is its own
 * field, so the key need not come from the phrase the address was born
 * from (an imported private key has none); for now it always does.
 */
export type KeySource = {
  /** The phrase (wallet id) the key is derived from. */
  walletId: string;
  /** The key's number under that phrase: ERC-8499's `account`, 0, 1, 2 ... */
  number: number;
  /** The key type string, e.g. `SLH-DSA-SHA2-128s`. */
  keyType: string;
  /** How the key is made from the phrase, e.g. `HBKD/v1` (ERC-8499). */
  derivation: string;
};

/**
 * Who may act for an address.
 *
 * - `legacy`: the secp256k1 key the address was born with. Every address
 *   starts here, and an account saved without this field is `legacy`.
 * - `hashBased`: the address has become a smart wallet that accepts the
 *   hash-based key below. The old key stays in the vault and is used only
 *   to sign readable messages.
 *
 * This is the phone's own note. The chain is what decides, so a wallet
 * that reads the chain goes by that.
 */
export type Authority =
  | { kind: 'legacy' }
  | { kind: 'hashBased'; source: KeySource; publicKey: string; since: number };

export const LEGACY: Authority = { kind: 'legacy' };

export type Account = {
  id: string;
  walletId: string;
  /** BIP44 address index for phrase wallets; null for an imported private key. */
  index: number | null;
  address: Address;
  name: string;
  icon: AccountIcon;
  color: AccountColor;
  /** Absent means `legacy`. */
  authority?: Authority;
  /** When it was added (absent in what was saved before this was kept: its wallet's `createdAt` stands in). */
  addedAt?: number;
};

export type AccountsState = {
  wallets: Wallet[];
  accounts: Account[];
  activeId: string | null;
  /**
   * Wallets taken off the list whose secret is still to be erased from the vault: the id is put here in the same save
   * that takes the wallet off, and goes once the vault has erased it (audit A4, C304). Absent: none.
   */
  erase?: string[];
};

export const EMPTY: AccountsState = { wallets: [], accounts: [], activeId: null };

/** How two names are compared: as they look (full-width and half-width forms, and runs of spaces, are one). */
export function nameLooks(name: string): string {
  return name.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export class AccountsError extends Error {
  constructor(readonly code: 'duplicate-address' | 'no-wallet' | 'no-account' | 'bad-input' | 'same-name') {
    super(code);
    this.name = 'AccountsError';
  }
}

/**
 * The name an address starts with: 「アドレス 3」 for the third, or the next number that no other has (audit R2-M3: two
 * accounts must not look the same). Written in the app's language as it is made, and kept as written after that.
 */
function firstName(others: string[], n: number): string {
  const taken = new Set(others.map(nameLooks));
  let k = n;
  while (taken.has(nameLooks(t('アドレス {n}', { n: k })))) k++;
  return t('アドレス {n}', { n: k });
}

type AddressPick = { index: number; address: string };

/** A new or restored phrase with the addresses the user picked (at least one). */
export function addMnemonicWallet(
  state: AccountsState,
  input: { walletId: string; backup: BackupState; picks: AddressPick[]; now: number; newId: () => string },
): AccountsState {
  if (state.wallets.some((w) => w.id === input.walletId) || input.picks.length === 0) {
    throw new AccountsError('bad-input');
  }
  const wallet: Wallet = { id: input.walletId, kind: 'mnemonic', backup: input.backup, createdAt: input.now, origin: input.backup === 'none' ? 'created' : 'words' };
  let next: AccountsState = { ...state, wallets: [...state.wallets, wallet] };
  for (const p of input.picks) next = addAccount(next, { walletId: wallet.id, index: p.index, address: p.address, newId: input.newId, now: input.now });
  return next;
}

/** An imported private key: one wallet, one address. */
export function addPrivateKeyWallet(
  state: AccountsState,
  input: { walletId: string; address: string; now: number; newId: () => string },
): AccountsState {
  if (state.wallets.some((w) => w.id === input.walletId)) throw new AccountsError('bad-input');
  const wallet: Wallet = { id: input.walletId, kind: 'privateKey', backup: 'imported', createdAt: input.now, origin: 'key' };
  return addAccount(
    { ...state, wallets: [...state.wallets, wallet] },
    { walletId: wallet.id, index: null, address: input.address, newId: input.newId, now: input.now },
  );
}

/** Adds one more address from an existing wallet. The first account becomes active. */
export function addAccount(
  state: AccountsState,
  input: { walletId: string; index: number | null; address: string; newId: () => string; now?: number },
): AccountsState {
  const wallet = state.wallets.find((w) => w.id === input.walletId);
  if (!wallet) throw new AccountsError('no-wallet');
  if (!isAddress(input.address, { strict: false })) throw new AccountsError('bad-input');
  if ((wallet.kind === 'privateKey') !== (input.index === null)) throw new AccountsError('bad-input');
  const address = getAddress(input.address);
  if (state.accounts.some((a) => a.address === address)) throw new AccountsError('duplicate-address');

  const n = state.accounts.length;
  const account: Account = {
    id: input.newId(),
    walletId: wallet.id,
    index: input.index,
    address,
    name: firstName(state.accounts.map((a) => a.name), n + 1),
    icon: ACCOUNT_ICONS[n % ACCOUNT_ICONS.length],
    color: ACCOUNT_COLORS[n % ACCOUNT_COLORS.length],
    ...(input.now !== undefined ? { addedAt: input.now } : null),
  };
  return { ...state, accounts: [...state.accounts, account], activeId: state.activeId ?? account.id };
}

export function updateAccount(
  state: AccountsState,
  id: string,
  patch: Partial<Pick<Account, 'name' | 'icon' | 'color'>>,
): AccountsState {
  if (!state.accounts.some((a) => a.id === id)) throw new AccountsError('no-account');
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    // An unseen character would make a name that looks like another's pass as a different one.
    if (!name || name.length > 24 || hasHiddenCharacters(name) || name.includes('\n')) throw new AccountsError('bad-input');
    // Another account with the same name could pass for this one on the receive screen (audit R2-M3).
    if (nameTaken(state, id, name)) throw new AccountsError('same-name');
    patch = { ...patch, name };
  }
  if (patch.icon !== undefined && !ACCOUNT_ICONS.includes(patch.icon)) throw new AccountsError('bad-input');
  if (patch.color !== undefined && !ACCOUNT_COLORS.includes(patch.color)) throw new AccountsError('bad-input');
  return { ...state, accounts: state.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a)) };
}

/** Whether another account than `id` already has this name (as the name is saved: trimmed). */
export function nameTaken(state: AccountsState, id: string, name: string): boolean {
  const n = nameLooks(name);
  return state.accounts.some((a) => a.id !== id && nameLooks(a.name) === n);
}

/**
 * Two accounts with one name, from before names had to differ: the later one becomes 「貯金 2」 (audit R2-M3).
 * `renamed` is the first new name, for telling the owner once; null when nothing changed.
 */
export function uniqueNames(state: AccountsState): { state: AccountsState; renamed: string | null } {
  const seen = new Set<string>();
  let renamed: string | null = null;
  const accounts = state.accounts.map((a) => {
    if (!seen.has(nameLooks(a.name))) {
      seen.add(nameLooks(a.name));
      return a;
    }
    let k = 2;
    let name = '';
    do {
      const tail = ` ${k++}`;
      name = Array.from(a.name).slice(0, 24 - tail.length).join('') + tail;
    } while (seen.has(nameLooks(name)) || state.accounts.some((b) => nameLooks(b.name) === nameLooks(name)));
    seen.add(nameLooks(name));
    renamed ??= name;
    return { ...a, name };
  });
  return renamed === null ? { state, renamed } : { state: { ...state, accounts }, renamed };
}

export function authorityOf(account: Pick<Account, 'authority'>): Authority {
  return account.authority ?? LEGACY;
}

function isKeySource(v: unknown): v is KeySource {
  const s = v as KeySource | null;
  return (
    !!s &&
    typeof s.walletId === 'string' &&
    Number.isInteger(s.number) &&
    s.number >= 0 &&
    s.number < 2 ** 32 &&
    typeof s.keyType === 'string' &&
    s.keyType.length > 0 &&
    typeof s.derivation === 'string' &&
    s.derivation.length > 0
  );
}

function isAuthority(v: unknown): v is Authority {
  const a = v as Authority | null;
  if (!a || typeof a !== 'object') return false;
  if (a.kind === 'legacy') return true;
  return a.kind === 'hashBased' && isKeySource(a.source) && typeof a.publicKey === 'string' && /^0x([0-9a-f]{2})+$/.test(a.publicKey) && typeof a.since === 'number';
}

/**
 * Notes that an address now answers to a hash-based key (after the key was
 * registered and read back), or to its old key again. The key's phrase has
 * to be one of the wallet's phrases.
 */
export function setAuthority(state: AccountsState, id: string, authority: Authority): AccountsState {
  if (!state.accounts.some((a) => a.id === id)) throw new AccountsError('no-account');
  if (!isAuthority(authority)) throw new AccountsError('bad-input');
  if (authority.kind === 'hashBased') {
    const from = state.wallets.find((w) => w.id === authority.source.walletId);
    if (!from) throw new AccountsError('no-wallet');
    if (from.kind !== 'mnemonic') throw new AccountsError('bad-input');
  }
  return {
    ...state,
    accounts: state.accounts.map((a) => {
      if (a.id !== id) return a;
      const { authority: _old, ...rest } = a;
      return authority.kind === 'legacy' ? rest : { ...rest, authority };
    }),
  };
}

/** The numbers of one phrase that addresses in this wallet answer to, per key type. */
export function numbersInUse(state: AccountsState, walletId: string, keyType: string): { number: number; address: Address }[] {
  return state.accounts.flatMap((a) => {
    const au = authorityOf(a);
    return au.kind === 'hashBased' && au.source.walletId === walletId && au.source.keyType === keyType
      ? [{ number: au.source.number, address: a.address }]
      : [];
  });
}

export function setActive(state: AccountsState, id: string): AccountsState {
  if (!state.accounts.some((a) => a.id === id)) throw new AccountsError('no-account');
  return { ...state, activeId: id };
}

/**
 * Stops using one address. When a wallet has no addresses left it is
 * removed too, and its id is returned so the caller can erase the secret
 * from the vault; until that is done it stands in `erase`.
 */
export function removeAccount(state: AccountsState, id: string): { state: AccountsState; removedWalletId: string | null } {
  const target = state.accounts.find((a) => a.id === id);
  if (!target) throw new AccountsError('no-account');
  const accounts = state.accounts.filter((a) => a.id !== id);
  // A phrase that still gives another address its hash-based key has to stay, or that key could not be made again.
  const stillGivesKey = accounts.some((a) => {
    const au = authorityOf(a);
    return au.kind === 'hashBased' && au.source.walletId === target.walletId;
  });
  const walletEmpty = !accounts.some((a) => a.walletId === target.walletId) && !stillGivesKey;
  const wallets = walletEmpty ? state.wallets.filter((w) => w.id !== target.walletId) : state.wallets;
  const activeId = state.activeId === id ? (accounts[0]?.id ?? null) : state.activeId;
  const erase = walletEmpty ? [...(state.erase ?? []), target.walletId] : state.erase;
  return { state: { wallets, accounts, activeId, ...(erase ? { erase } : null) }, removedWalletId: walletEmpty ? target.walletId : null };
}

/**
 * An address in the list that its wallet's secret does not give (changed outside the app, audit L31) is put right:
 * `fix` is the address the secret gives (and its index), worked out by the caller from the vault. Without one (its
 * wallet is not in the list), or when that address is in the list already under another entry, the entry only
 * leaves the list. A wallet is never removed here while it has a secret in the vault, so no secret is ever erased.
 */
export function repairAccount(
  state: AccountsState,
  id: string,
  fix: { address: Address; index: number | null } | null,
): { state: AccountsState; outcome: 'fixed' | 'removed' } {
  const target = state.accounts.find((a) => a.id === id);
  if (!target) throw new AccountsError('no-account');
  const taken = fix !== null && state.accounts.some((a) => a.id !== id && a.address.toLowerCase() === fix.address.toLowerCase());
  if (fix && !taken) {
    return { state: { ...state, accounts: state.accounts.map((a) => (a.id === id ? { ...a, address: fix.address, index: fix.index } : a)) }, outcome: 'fixed' };
  }
  const accounts = state.accounts.filter((a) => a.id !== id);
  // (A wallet that is not in the list has no entry to remove.)
  const activeId = state.activeId === id ? (accounts[0]?.id ?? null) : state.activeId;
  return { state: { ...state, accounts, activeId }, outcome: 'removed' };
}

/**
 * A phrase is backed up. In a list saved before the origin was kept, only `backup` told whether the phrase was made here
 * or brought in (originOf): that is written down before it is replaced, so that one brought in still counts as such,
 * with the warning about words somebody gave (audit R2-L9). Paper and a cloud are both kept, in either order (owner,
 * 2026-12-23).
 */
export function setBackup(state: AccountsState, walletId: string, backup: BackupState): AccountsState {
  if (!state.wallets.some((w) => w.id === walletId)) throw new AccountsError('no-wallet');
  const told = (w: Wallet) => w.origin === undefined && (w.backup === 'imported' || w.backup === 'none');
  const backedUp = (w: Wallet): Wallet => {
    const { paper: _was, ...rest } = w;
    const next = backup === 'paper' && inCloud(w.backup) ? w.backup : backup;
    const paper = inCloud(next) && (backup === 'paper' || backupsOf(w).includes('paper'));
    return { ...rest, ...(told(w) ? { origin: originOf(w) } : null), backup: next, ...(paper ? { paper } : null) };
  };
  return { ...state, wallets: state.wallets.map((w) => (w.id === walletId ? backedUp(w) : w)) };
}

/** When an address was added: its own time, or its wallet's for one saved before that was kept. */
export function addedAtOf(state: AccountsState, account: Account): number | null {
  const wallet = state.wallets.find((w) => w.id === account.walletId);
  // Only a number: the wallets screen makes a date of it (audit A4-J249).
  return [account.addedAt, wallet?.createdAt].find((at) => typeof at === 'number') ?? null;
}

/** The address is a private key typed in on its own: no secret words behind it (audit R2-L8). */
export function keyImported(state: AccountsState, account: Pick<Account, 'walletId'>): boolean {
  return state.wallets.find((w) => w.id === account.walletId)?.kind === 'privateKey';
}

/** How the address's wallet was brought in from outside, by words or by a key (audit R2-L9). Null for one made here. */
export function broughtInBy(state: Pick<AccountsState, 'wallets'>, account: Pick<Account, 'walletId'>): Exclude<WalletOrigin, 'created'> | null {
  const w = state.wallets.find((x) => x.id === account.walletId);
  const origin = w ? originOf(w) : 'created';
  return origin === 'created' ? null : origin;
}

export function activeAccount(state: AccountsState): Account | null {
  return state.accounts.find((a) => a.id === state.activeId) ?? null;
}

/**
 * The phrase behind the address in use, when it is not backed up yet: what Home's 「バックアップ未完了」 stands for and
 * leads to (owner, 2026-12-22). Null when that phrase is backed up, whatever the others are, and for a private key.
 */
export function phraseToBackUp(state: AccountsState): Wallet | null {
  const used = activeAccount(state)?.walletId;
  return state.wallets.find((w) => w.id === used && w.kind === 'mnemonic' && w.backup === 'none') ?? null;
}

/** Address indexes already in use for a phrase, so "add address" can offer the next ones. */
export function usedIndexes(state: AccountsState, walletId: string): number[] {
  return state.accounts
    .filter((a) => a.walletId === walletId && a.index !== null)
    .map((a) => a.index as number)
    .sort((x, y) => x - y);
}

/** The wallet's secret has been erased from the vault: see AccountsState.erase. */
export function secretErased(state: AccountsState, walletId: string): AccountsState {
  const { erase, ...rest } = state;
  const left = (erase ?? []).filter((id) => id !== walletId);
  return left.length ? { ...rest, erase: left } : rest;
}

/** Loads saved state, dropping anything malformed instead of crashing the app. */
export function parseAccounts(raw: string | null): AccountsState {
  if (!raw) return EMPTY;
  try {
    return parseAccountsValue(JSON.parse(raw));
  } catch {
    return EMPTY;
  }
}

/** The entries that have an id, each id once: the app gives every one its own. */
function byId<T extends { id: string }>(entries: readonly T[]): T[] {
  const seen = new Set<string>();
  return entries.filter((x) => typeof x?.id === 'string' && !seen.has(x.id) && !!seen.add(x.id));
}

/**
 * The same, from the value already read (the signed store's `v`). An entry that is none is left out alone: the others
 * stay (audit A4-J249).
 */
export function parseAccountsValue(value: unknown): AccountsState {
  try {
    const v = value as AccountsState;
    if (!v || !Array.isArray(v.wallets) || !Array.isArray(v.accounts)) return EMPTY;
    const wallets = byId(v.wallets);
    const walletIds = new Set(wallets.map((w) => w.id));
    // An address that is no text is none: isAddress takes ["0x…"] for one, and Home then threw at every start.
    const listed = byId(v.accounts.filter((a) => walletIds.has(a?.walletId) && typeof a.address === 'string' && isAddress(a.address, { strict: false })));
    const names = listed.map((a) => a.name).filter((n) => typeof n === 'string');
    const accounts = listed
      // Icons and colours from an older version fall back to the first ones.
      .map((a, i) => {
        const { authority, ...rest } = a;
        // What is no text cannot be told from the other names, nor drawn: the app then never got past its start, and
        // 「消してやり直す」 did nothing either (audit A4-J249). The app never writes one; whoever can write to its database
        // could.
        if (typeof a.name !== 'string') names.push((rest.name = firstName(names, i + 1)));
        // A note that cannot be read, or that names a phrase no longer here, is dropped:
        // the address is then treated as on its old key until the chain says otherwise.
        const keep = isAuthority(authority) && authority.kind === 'hashBased' && walletIds.has(authority.source.walletId);
        return {
          ...rest,
          // Which one of its phrase's: only a number. Putting objects without a text in order throws, so ＋ and
          // 「正しいアドレスに戻す」 failed each time, and so did this address's own sheet. As none, it can be put right (A4-J249).
          index: typeof a.index === 'number' ? a.index : null,
          icon: ACCOUNT_ICONS.includes(a.icon) ? a.icon : ACCOUNT_ICONS[0],
          color: ACCOUNT_COLORS.includes(a.color) ? a.color : ACCOUNT_COLORS[0],
          ...(keep ? { authority } : {}),
        };
      });
    const activeId = accounts.some((a) => a.id === v.activeId) ? v.activeId : (accounts[0]?.id ?? null);
    // Never one that is in the list.
    const erase = Array.isArray(v.erase) ? v.erase.filter((id) => typeof id === 'string' && !walletIds.has(id)) : [];
    return { wallets, accounts, activeId, ...(erase.length ? { erase } : null) };
  } catch {
    return EMPTY;
  }
}

