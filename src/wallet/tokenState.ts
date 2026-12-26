import { getAddress, isAddress, type Address } from 'viem';

import { customNetworks, findNetwork, isBuiltin, isNetworkId, onCustomNetworks, type Network, type NetworkId } from '@/core/chain/networks';
import { majorContracts } from '@/core/tokens/majorList';
import {
  cleanHue,
  cleanMemo,
  cleanTokenName,
  cleanTokenUrl,
  customToken,
  findToken,
  tokensFor,
  withExtras,
  withLook,
  withoutListed,
  type Token,
  type TokenOwn,
} from '@/core/tokens/registry';
import { checkRecipient, type RecipientCheck } from '@/core/tokens/transfer';
import { createJsonStore, useJsonStore, type JsonStore } from '@/store/jsonStore';

import { setLimit } from '@/core/limits/limits';

import { appDriver, driverPersists } from './appDriver';
import { consume } from './authGate';
import { getLimitsStore, integrityLoaded, openSignedTokenStore } from './protectedStores';
import { foundTokenSite } from './tokenSiteState';

/**
 * The owner's own token list (7-9): tokens they added, ids hidden from
 * Home, listed currencies they took off the list, and the letter and
 * colour they gave a listed currency. The network's own currency (ETH,
 * POL) can be neither taken off nor changed.
 */
export type TokenPrefs = {
  custom: Token[];
  hidden: string[];
  /** Ids of listed currencies taken off the list. They come back from トークンの追加. */
  removed: string[];
  /** What the owner changed or wrote down for a listed currency (letter, colour, address, note), by id. */
  looks: Record<string, TokenOwn>;
};

export const NO_TOKEN_PREFS: TokenPrefs = { custom: [], hidden: [], removed: [], looks: {} };

/** A listed currency that the owner may take off the list or give another look: any but a network's own. */
const editable = (id: unknown): id is string => typeof id === 'string' && !!findToken(id)?.address;

function parsePrefs(found: unknown): TokenPrefs {
  try {
    const v = (found && typeof found === 'object' ? found : {}) as Partial<TokenPrefs>;
    const custom = Array.isArray(v.custom)
      ? v.custom.flatMap((x) =>
          // Decimals 0 to 36 only, as readTokenInfo takes them: other values were not written by the app (audit A2-L43).
          x && isNetworkId(x.network) && typeof x.address === 'string' && isAddress(x.address, { strict: false }) && typeof x.symbol === 'string' && Number.isInteger(x.decimals) && x.decimals >= 0 && x.decimals <= 36
            ? [
                {
                  ...customToken(
                    x.network,
                    getAddress(x.address),
                    x.symbol.slice(0, 12),
                    x.decimals,
                    { mark: x.mark, hue: x.hue, noImage: x.noImage === true, url: x.url, memo: x.memo },
                    x.name,
                  ),
                  ...(x.unsure === true || x.unsure === 'moved' ? { unsure: x.unsure } : null),
                },
              ]
            : [],
        )
      : [];
    const hidden = Array.isArray(v.hidden) ? v.hidden.filter((x): x is string => typeof x === 'string') : [];
    const removed = Array.isArray(v.removed) ? [...new Set(v.removed.filter(editable))] : [];
    const looks: Record<string, TokenOwn> = {};
    if (v.looks && typeof v.looks === 'object') {
      for (const [id, look] of Object.entries(v.looks as Record<string, unknown>)) {
        if (!editable(id) || !look || typeof look !== 'object') continue;
        const l = look as TokenOwn;
        looks[id] = {
          mark: typeof l.mark === 'string' ? l.mark.slice(0, 8) : undefined,
          hue: cleanHue(l.hue),
          noImage: l.noImage === true,
          url: cleanTokenUrl(l.url),
          memo: cleanMemo(l.memo),
        };
      }
    }
    return { custom, hidden, removed, looks };
  } catch {
    return NO_TOKEN_PREFS;
  }
}

/**
 * What this version left out of the list as it was found (a token on a network it does not know, a look of a currency it
 * does not list) stays in what is saved, as it was (audit A4, C310).
 */
function withUnread(next: TokenPrefs, found: unknown): TokenPrefs {
  const v = (found && typeof found === 'object' ? found : {}) as Partial<TokenPrefs>;
  const idOf = (x: unknown) => (x as { id?: unknown } | null)?.id;
  const custom = Array.isArray(v.custom) ? v.custom.filter((x) => parsePrefs({ custom: [x] }).custom.length === 0 && !next.custom.some((c) => c.id === idOf(x))) : [];
  const removed = Array.isArray(v.removed) ? v.removed.filter((id) => typeof id === 'string' && !editable(id)) : [];
  const looks = v.looks && typeof v.looks === 'object' ? Object.entries(v.looks).filter(([id]) => !editable(id)) : [];
  if (!custom.length && !removed.length && !looks.length) return next;
  return { ...next, custom: [...next.custom, ...custom], removed: [...next.removed, ...removed], looks: { ...next.looks, ...Object.fromEntries(looks) } };
}

/** A listed currency as the owner made it look; as the app has it when they changed nothing. */
function dressed(token: Token, prefs: TokenPrefs): Token {
  const look = token.address ? prefs.looks[token.id] : undefined;
  return look ? withExtras(withLook(token, look, token.mark), look) : token;
}

function parseRow(raw: string | null): TokenPrefs {
  try {
    return parsePrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return NO_TOKEN_PREFS;
  }
}

/** Before the integrity key is loaded (the app is still starting): the app's own list, and nothing is kept. */
const NOT_LOADED: JsonStore<TokenPrefs> = {
  get: () => NO_TOKEN_PREFS,
  update: () => {
    throw new Error('Tokens not loaded.');
  },
  subscribe: () => () => {},
};

/**
 * What is said of an added token (「偽物の可能性」, 「JPYC と同じアドレス」) hangs on its network's own currency, and an added
 * network is there only once its endpoint has been read: after this list is opened, or a good while later (C305). So it
 * is said of the networks there are now, not of those of the moment the list was read (audit A4-L131: at every start a
 * real JPYC was called a fake, and one that passed for the network's own currency no longer was).
 */
function saidNow(inner: JsonStore<TokenPrefs>): JsonStore<TokenPrefs> {
  let of: { prefs: TokenPrefs; networks: readonly Network[] } | null = null;
  let now = NO_TOKEN_PREFS;
  const again = (x: Token): Token => {
    if (isBuiltin(x.network) || !x.address) return x;
    const { imitates, sameAs, note } = customToken(x.network, x.address, x.symbol, x.decimals, {}, x.name);
    if (imitates === x.imitates && sameAs === x.sameAs && note === x.note) return x;
    const { imitates: _i, sameAs: _s, ...rest } = x;
    return { ...rest, note, ...(imitates ? { imitates } : {}), ...(sameAs ? { sameAs } : {}) };
  };
  const get = () => {
    const prefs = inner.get();
    const networks = customNetworks();
    if (of?.prefs === prefs && of.networks === networks) return now;
    const custom = prefs.custom.map(again);
    now = custom.every((x, i) => x === prefs.custom[i]) ? prefs : { ...prefs, custom };
    of = { prefs, networks };
    return now;
  };
  return {
    get,
    update(fn) {
      inner.update(() => fn(get()));
      return get();
    },
    subscribe(l) {
      const stops = [inner.subscribe(l), onCustomNetworks(l)];
      return () => stops.forEach((stop) => stop());
    },
  };
}

let store: JsonStore<TokenPrefs> | null = null;
/**
 * Signed where the database is kept (audit A4-L30), as the added networks are. Found changed outside the app, every
 * token added by hand is `unsure`. Without the database nothing outlives the start: a plain list in memory, as before.
 */
export function getTokenStore(): JsonStore<TokenPrefs> {
  if (store) return store;
  if (!driverPersists()) store = saidNow(createJsonStore(appDriver(), 'tokens.v1', parseRow));
  else if (integrityLoaded()) store = saidNow(openSignedTokenStore(parsePrefs, (p, moved) => ({ ...p, custom: p.custom.map((x) => ({ ...x, unsure: moved ? ('moved' as const) : (true as const) })) }), withUnread));
  return store ?? NOT_LOADED;
}

/**
 * Every token on the owner's list for a network, to be believed: the listed
 * ones they have not taken off (with the look they gave them), then the ones
 * they added. For lookups. Without those found changed outside the app
 * (`unsure`): in a request, a payment or a limit, such a token is one that is
 * not registered (audit A4-L30).
 */
export function allTokens(network: NetworkId, prefs = getTokenStore().get()): Token[] {
  return keptTokens(network, prefs).filter((t) => !t.unsure);
}

/** The same with those too: to show the owner what is on their list. */
export function keptTokens(network: NetworkId, prefs = getTokenStore().get()): Token[] {
  const listed = tokensFor(network);
  const kept = listed.filter((t) => !t.address || !prefs.removed.includes(t.id)).map((t) => dressed(t, prefs));
  // Against all the listed ones, also those taken off: a listed currency is put back, never added a second time by hand.
  return [...kept, ...withoutListed(prefs.custom.filter((t) => t.network === network), listed)];
}

/** The listed currencies of a network that the owner took off the list, as the app has them. */
export function removedTokens(network: NetworkId, prefs = getTokenStore().get()): Token[] {
  return tokensFor(network).filter((t) => !!t.address && prefs.removed.includes(t.id));
}

/**
 * Every token of a network the owner has or had: on their list (shown or hidden) and the listed currencies taken off
 * it. Not the major tokens they did not add (majorList): what may be added is worked out with this.
 */
export function everyToken(network: NetworkId, prefs = getTokenStore().get()): Token[] {
  return [...keptTokens(network, prefs), ...removedTokens(network, prefs)];
}

/**
 * Whether `input` can be sent to on a network (checkRecipient): the one check of every way in (the send screen, a QR
 * or a pasted request, the address book). Never the contract of a token the app knows of, as tokens sent to one are
 * lost (audit L10): on the owner's list or taken off it, on the app's list of major tokens (audit A4-L49), or `asked`
 * for by the payment request being filled in, though it is on no list (audit A2-I11).
 */
export function checkSendTo(network: NetworkId, input: string, o: { self?: Address; asked?: Token | null; prefs?: TokenPrefs } = {}): RecipientCheck {
  const asked = o.asked?.network === network ? [o.asked] : [];
  const check = checkRecipient(input, [...everyToken(network, o.prefs), ...asked], o.self);
  return check.ok && majorContracts(network).has(check.address.toLowerCase()) ? { ok: false, reason: 'token-contract' } : check;
}

/** Tokens shown on Home and offered for sending. The network currency is never hidden (fees). */
export function shownTokens(network: NetworkId, prefs = getTokenStore().get()): Token[] {
  return keptTokens(network, prefs).filter((t) => !t.address || !prefs.hidden.includes(t.id));
}

/** An added network's own currency by its id (`custom:<chainId>:<symbol>`, tokensFor), while the network can be used. */
function ownCurrency(id: string): Token | undefined {
  const network = /^(custom:\d{1,16}):/.exec(id)?.[1];
  return isNetworkId(network) && findNetwork(network) ? tokensFor(network).find((t) => t.id === id) : undefined;
}

/**
 * A token by its id, on the list or not: what was recorded with a listed currency (past sends) keeps its name after the
 * owner took it off. An added network's own currency too: without it, a send of it ended without a word before its
 * confirmation (found with A2-L53, closed with audit A4). Not in findToken: there it would make whoever was sent some of
 * it on such a network an address the owner knows (countsAsKnown, D126).
 */
export function findAnyToken(id: string): Token | undefined {
  const prefs = getTokenStore().get();
  const listed = findToken(id);
  return listed ? dressed(listed, prefs) : (prefs.custom.find((t) => t.id === id) ?? ownCurrency(id));
}

export function useTokenPrefs(): TokenPrefs {
  return useJsonStore(getTokenStore());
}

/** Show a token on Home, or hide it. */
/**
 * Adds a token the owner found by its address, with its 送金認証の設定 (0: every send is confirmed).
 * Needs authorize(…, 'token.add') even at 0 (audit L32, D78): a token named like another can be added to confuse.
 */
export function addCustomToken(token: Token, amount: bigint): void {
  consume('token.add');
  // Written either way, and first: an amount left from an earlier time this token was listed must not come back, not
  // even when only one of the two can be written.
  getLimitsStore().update((l) => setLimit(l, token.id, amount));
  getTokenStore().update((p) => (p.custom.some((x) => x.id === token.id && !x.unsure) ? p : { ...p, custom: [...p.custom.filter((x) => x.id !== token.id), token] }));
}

export function setTokenShown(id: string, shown: boolean) {
  getTokenStore().update((p) => ({ ...p, hidden: shown ? p.hidden.filter((x) => x !== id) : [...new Set([...p.hidden, id])] }));
}

/** A token as kept now with its URL and note (an added one, or a listed one with what the owner wrote), or null. */
function keptToken(p: TokenPrefs, id: string): Token | null {
  const added = p.custom.find((x) => x.id === id);
  if (added) return added;
  const listed = findToken(id);
  return listed?.address ? withExtras(listed, p.looks[id] ?? {}) : null;
}

/**
 * Whether saving `own` for a token changes its URL or note, so needs authorize(…, 'token.note') (D137, audit A2-L41:
 * the note is the card's line, and the URL opens in the wallet's browser). Its letter, colour or picture alone do
 * not, nor taking for a token with none the URL the public list gave for it (`found`, foundTokenSite) as it was found.
 * Compared as they would be kept (a note the same as the token's name is none).
 */
export function changesTokenNotes(id: string, own: TokenOwn, found: string | null = foundTokenSite(id)): boolean {
  const now = keptToken(getTokenStore().get(), id);
  if (!now) return false;
  const next = withExtras(now, own);
  const urlTaken = now.url === undefined && next.url !== undefined && next.url === found;
  return (next.url !== now.url && !urlTaken) || next.memo !== now.memo;
}

/**
 * Keep what the owner chose for a token (7-9 編集): its letter, colour,
 * picture or letter, and the address and note written down for it. For a
 * token they added it is kept on the token; for a listed currency, beside
 * the list, and only what differs from the app's own. A change of its URL
 * or note needs authorize(…, 'token.note') (D137, changesTokenNotes).
 */
export function saveTokenOwn(id: string, own: TokenOwn) {
  if (changesTokenNotes(id, own)) consume('token.note');
  getTokenStore().update((p) => {
    if (p.custom.some((x) => x.id === id)) {
      return { ...p, custom: p.custom.map((x) => (x.id === id ? withExtras(withLook(x, own), own) : x)) };
    }
    const listed = findToken(id);
    if (!listed?.address) return p;
    const made = withExtras(withLook(listed, own, listed.mark), own);
    const { [id]: _old, ...others } = p.looks;
    const kept: TokenOwn = {
      ...(made.mark === listed.mark ? {} : { mark: made.mark }),
      ...(made.hue === undefined ? {} : { hue: made.hue }),
      ...(made.noImage ? { noImage: true } : {}),
      ...(made.url ? { url: made.url } : {}),
      ...(made.memo ? { memo: made.memo } : {}),
    };
    return { ...p, looks: Object.keys(kept).length ? { ...others, [id]: kept } : others };
  });
}

/**
 * Take a token off the list. A token the owner added is forgotten; a
 * listed currency is only set aside, and what the owner changed about it
 * is dropped, so it comes back as the app has it (restoreToken). The
 * network's own currency stays.
 */
export function removeToken(id: string) {
  getTokenStore().update((p) => {
    const hidden = p.hidden.filter((x) => x !== id);
    if (p.custom.some((x) => x.id === id)) return { ...p, hidden, custom: p.custom.filter((x) => x.id !== id) };
    if (!editable(id) || p.removed.includes(id)) return p;
    const { [id]: _old, ...looks } = p.looks;
    return { ...p, hidden, looks, removed: [...p.removed, id] };
  });
}

/**
 * What a token the owner added calls itself, read from its contract after
 * it was added (tokens added before names were kept). Kept once; a note
 * that only repeats it is dropped.
 */
export function rememberTokenName(id: string, name: string) {
  const called = cleanTokenName(name);
  if (!called) return;
  getTokenStore().update((p) => {
    const tok = p.custom.find((x) => x.id === id);
    if (!tok?.address || tok.name || tok.unsure) return p;
    // Made again with its name, so a name that reads as a listed currency's marks it now, not at the next start (audit A2-L1).
    const named = customToken(tok.network, tok.address, tok.symbol, tok.decimals, tok, called);
    return { ...p, custom: p.custom.map((x) => (x.id === id ? named : x)) };
  });
}

/** Put a listed currency back on the list. */
export function restoreToken(id: string) {
  getTokenStore().update((p) => (p.removed.includes(id) ? { ...p, removed: p.removed.filter((x) => x !== id) } : p));
}
