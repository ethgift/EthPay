import type { Address } from 'viem';

import { findNetwork, getNetwork, isBuiltin, type BuiltinNetworkId, type NetworkId } from '@/core/chain/networks';
import { catalogOf, LANGUAGES, msg, t as tl } from '@/i18n';

import { cleanTokenText, foreignLettersReadAs, looselyReadsAs, READINGS, readsAs } from './lookalike';

export type Token = {
  /** Stable id, unique across networks: `${network}:${symbol}`. */
  id: string;
  network: NetworkId;
  symbol: string;
  /**
   * What the token calls itself, when that says more than its symbol: Ether, JPY Coin, Pepe. For a
   * token the owner added it is what its contract answered, so it is a claim, not a fact.
   */
  name?: string;
  /** Short line under the amount on the home card. */
  note: string;
  decimals: number;
  /** null for the network's own currency (ETH, POL). */
  address: Address | null;
  /** Big letter on the card (Main mockup): ¥ for JPYC, Ξ for ETH. A currency with a picture shows that in its place (wallet/tokenPicture). */
  mark: string;
  /** A colour the owner chose for the token: a hue, 0 to 359, or one of the other colours of the palette (cleanHue). Without it the colour is the app's own. */
  hue?: number;
  /** The owner prefers the letter to the picture found for a token they added (wallet/tokenIconState). */
  noImage?: true;
  /** A page about the token that the owner wrote down for themself (7-9 オプション). Only https. */
  url?: string;
  /** A short note the owner wrote for themself. Without one, the token's name stands in (tokenMemo). */
  memo?: string;
  /**
   * For a token the owner added: the listed currency its symbol or name reads as (JPYC for a full-width "JPYC" or "JPY Coin";
   * audit L11). It is marked 偽物の可能性, and never gets that currency's colour or sign. For an added network's own
   * currency: the listed token its symbol reads as (audit A2-L51); it is grey, and 7-9 says it is not that one.
   */
  imitates?: string;
  /**
   * For a token the owner added on a network they added: the listed currency it is, by its chain and address (JPYC on
   * Avalanche and Kaia; audit A4-L20). Only the endpoint the owner typed says so, so it stays grey, without that
   * currency's sign, and its line says what it is.
   */
  sameAs?: string;
  /**
   * For a token the owner added: the list it is in was found changed outside the app (audit A4-L30), so its contract and
   * its decimals may be somebody else's. It is shown, and taken for a token that is not registered, until it is added again.
   * 'moved': the list came with the backup of another iPhone (C259); taken for no more, said in other words.
   */
  unsure?: true | 'moved';
};

/**
 * How the owner wants a token shown: its letter, its colour, and whether
 * its picture is used. Each can be left to the app. For a token they
 * added, and for a listed currency other than the network's own (7-9).
 */
export type TokenLook = { mark?: string; hue?: number; noImage?: boolean };

/** The letter the app gives a token by itself: the first of its symbol. */
export function defaultMark(symbol: string): string {
  return Array.from(symbol.trim())[0]?.toUpperCase() ?? '?';
}

/**
 * What the owner typed for a token's letter, made safe to draw: no spaces or
 * control characters, two characters at most (two letters, a kana, a kanji).
 * Nothing left means the app's own letter: the first of the symbol, or
 * `own` for a listed currency that has a sign of its own (¥).
 */
export function cleanMark(text: unknown, symbol: string, own: string = defaultMark(symbol)): string {
  const typed = typeof text === 'string' ? Array.from(text.replace(/[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')) : [];
  return typed.slice(0, 2).join('') || own;
}

/**
 * Ether itself, the currency of a listed network: by its id, never by its
 * symbol alone. A token the owner added that calls itself ETH has another
 * id (it ends in its address) and does not get Ethereum's mark.
 */
export function isEther(token: { id?: string; symbol: string } | null | undefined): boolean {
  return !!token && token.symbol === 'ETH' && !!token.id?.endsWith(':ETH');
}

/**
 * A saved colour, if it is one: a whole number under 2000. 0 to 359 is a
 * hue; the numbers above stand for the deep tones, black and the greys,
 * and the light tones (theme/tokenColors, TOKEN_HUES).
 */
export function cleanHue(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 2000 ? v : undefined;
}

/** What the owner may write down about a token for themself (7-9 オプション). Both can be left out. */
export type TokenExtras = { url?: string; memo?: string };

/** Everything of a token that is the owner's own: its look and what they wrote down. */
export type TokenOwn = TokenLook & TokenExtras;

export const TOKEN_MEMO_MAX = 60;
const TOKEN_URL_MAX = 300;

/** A token's name as it is kept: NFKC, one line, no hidden or control characters, 40 characters at most (lookalike). Empty means none. */
export function cleanTokenName(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  return cleanTokenText(v, 40) || undefined;
}

/**
 * The note a token has before the owner writes one: its name (Ether,
 * Pepe), or, when it has none beyond its symbol, the app's own line about
 * it.
 */
export function defaultMemo(token: { symbol: string; name?: string; note: string; sameAs?: string }): string {
  // The name (JPY Coin) alone would pass it off as checked (audit A4-L20).
  if (token.sameAs) return tl(token.note);
  return token.name && token.name !== token.symbol ? token.name : tl(token.note);
}

/** The line shown with a token on 7-9: the owner's note, or else the token's name. */
export function tokenMemo(token: { symbol: string; name?: string; note: string; memo?: string; sameAs?: string }): string {
  return token.memo ?? defaultMemo(token);
}

/**
 * The line under the balance on a token's card (the owner's request of 2026-12-11): the note the owner wrote in its
 * settings; for an added token with none, the name it gives itself, as it is: the note field starts as that name, and
 * the card says what the field says (the owner, 2026-12-17). From 2026-12-13 to then the name stood as the token's
 * own say, 自称「Pepe」 (D136, audit A2-L40: a name not shown as the app's words); the owner took that back. What is
 * left of that audit's fix: a name that reads as one of the app's own lines, or as a listed currency, marks the token
 * as a possible fake (`imitates`). One with no name beyond its symbol keeps the app's 追加したトークン. An added token that reads as a listed currency
 * keeps its warning whatever note it has (audit L11). A listed currency and a network's own keep the app's line about
 * them (日本円のステーブルコイン, Ether: ネットワーク手数料で必要, 手数料に使います) until the owner writes one.
 */
export function cardLine(token: Token): string {
  if (token.unsure) return token.unsure === 'moved' ? tl('もう一度追加してください') : tl('アプリの外で書き換えられました');
  if (token.imitates) return tl(token.note);
  if (token.memo) return token.memo;
  if (!isAdded(token) || token.sameAs) return tl(token.note);
  return token.name && token.name !== token.symbol ? token.name : tl(token.note);
}

/** A note as it is kept: one line, no control characters, not longer than TOKEN_MEMO_MAX. Empty means none. */
export function cleanMemo(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const line = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(line).slice(0, TOKEN_MEMO_MAX).join('') || undefined;
}

/**
 * A web address as it is kept: https only, with a host that has a dot in
 * it. A bare `example.com/page` gets https:// in front. Anything else
 * (http, another scheme, spaces, words) is not an address: undefined.
 */
export function cleanTokenUrl(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (!s || s.length > TOKEN_URL_MAX || /[\s\u0000-\u001f\u007f-\u009f"<>\\^`{|}]/.test(s)) return undefined;
  const url = /^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[\w-]+(\.[\w-]+)+:\d/.test(s) ? s : `https://${s}`;
  // The host: letters, digits and hyphens in parts joined by dots, an optional port. No user name, so `https://real.example@evil.example` is not taken.
  return /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?([/?#][^\s]*)?$/i.test(url) ? url : undefined;
}

/** Whether what was typed for the address can be kept: empty (none), or an address cleanTokenUrl takes. */
export function tokenUrlOk(text: string): boolean {
  return !text.trim() || cleanTokenUrl(text) !== undefined;
}

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;

// Checked on chain 2026-12-02 (symbol and decimals): JPYC is the regulated
// electronic payment instrument issued from 2025-10-27, the same address on
// Ethereum and Polygon (not the older JPYC Prepaid 0x431D…7BDB). COINU is
// the BitcoinU token on Ethereum.
const JPYC: Address = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const COINU: Address = '0x1A4fAB4A67AB03D84F78cD365A734790535c6C1E';

// Mock tokens the dev script deploys on anvil from its first account
// (nonce 0 and 1), so their addresses are always these.
const LOCAL_JPYC: Address = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const LOCAL_COINU: Address = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512';

/** The app's line about a network's own currency: what it is for. */
const FEE_NOTE = msg('手数料に使います');
/** Ether's own line, in the owner's words (2026-12-17): its name, and that the network's fees need it. */
const ETHER_NOTE = msg('Ether: ネットワーク手数料で必要');

function native(network: BuiltinNetworkId, symbol: 'ETH' | 'POL'): Token {
  return {
    id: `${network}:${symbol}`,
    network,
    symbol,
    ...(symbol === 'ETH' ? { name: 'Ether' } : {}),
    note: symbol === 'ETH' ? ETHER_NOTE : FEE_NOTE,
    decimals: 18,
    address: null,
    mark: symbol === 'ETH' ? 'Ξ' : 'P',
  };
}
function jpyc(network: BuiltinNetworkId, address: Address): Token {
  // Its name as its contract gives it (read on chain 2026-12-08). COINU's contract gives "COINU", its symbol: no name beyond that.
  return { id: `${network}:JPYC`, network, symbol: 'JPYC', name: 'JPY Coin', note: msg('日本円のステーブルコイン'), decimals: 18, address, mark: '¥' };
}
function coinu(network: BuiltinNetworkId, address: Address): Token {
  return { id: `${network}:COINU`, network, symbol: 'COINU', note: msg('コイヌ'), decimals: 18, address, mark: 'C' };
}

/**
 * Whether COINU is among the listed currencies. It was taken off for a few
 * hours on 2026-12-04, for the owner to try it as a token added by hand
 * (7-8), and put back the same day: there is nowhere to publish its
 * picture without a review, so the app carries COINU itself.
 */
const LIST_COINU = true;

/** COINU where it lives, as it is when listed. */
const COINU_TOKENS: Partial<Record<BuiltinNetworkId, Token>> = {
  ethereum: coinu('ethereum', COINU),
  local: coinu('local', LOCAL_COINU),
};
const listedCoinu = (network: BuiltinNetworkId): Token[] => (LIST_COINU && COINU_TOKENS[network] ? [COINU_TOKENS[network]] : []);

/** Tokens shown by default, in card order (JPYC first, the network currency last). */
export const DEFAULT_TOKENS: Record<BuiltinNetworkId, Token[]> = {
  ethereum: [jpyc('ethereum', JPYC), ...listedCoinu('ethereum'), native('ethereum', 'ETH')],
  polygon: [jpyc('polygon', JPYC), native('polygon', 'POL')],
  base: [native('base', 'ETH')],
  sepolia: [native('sepolia', 'ETH')],
  local: [jpyc('local', LOCAL_JPYC), ...listedCoinu('local'), native('local', 'ETH')],
};

let tokenKeys: ReadonlyMap<string, string> | null = null;
/**
 * The listed currencies that are tokens (JPYC, COINU), by every reading of their symbols and names (keysOf), to their
 * symbols: what an added network's own currency may not pass for (audit A2-L51). Not the networks' own (ETH, POL): an
 * L2's ETH is Ether, and a test network's POL is POL.
 */
function listedTokenKeys(): ReadonlyMap<string, string> {
  tokenKeys ??= new Map(
    [...Object.values(DEFAULT_TOKENS).flat(), ...Object.values(COINU_TOKENS)].flatMap((t) =>
      t.address ? [t.symbol, t.name].flatMap((said) => keysOf(said).map((key) => [key, t.symbol] as const)) : [],
    ),
  );
  return tokenKeys;
}

const passesFor = new Map<string, string | null>();
/**
 * The listed token an added network's own currency passes for (listedTokenKeys), by its symbol. Worked out once for
 * each symbol, as it depends on nothing else and tokensFor runs at every render (review of A2-L51). Only the symbols
 * of added networks come here: a few.
 */
function currencyImitates(sym: string): string | undefined {
  let found = passesFor.get(sym);
  if (found === undefined) {
    found = keysOf(sym).map((key) => listedTokenKeys().get(key)).find(Boolean) ?? loosely(sym, listedTokenKeys()) ?? null;
    passesFor.set(sym, found);
  }
  return found ?? undefined;
}

/**
 * The listed token (JPYC, COINU) a symbol typed for an added network's own currency reads as, if any: such a network
 * cannot be added (D138, audit A2-L51; settings/network-add.tsx).
 */
export const networkCurrencyPassesFor = (symbol: string): string | undefined => currencyImitates(symbol);

/** Built-in tokens of a network; an added network has just its own currency. */
export function tokensFor(network: NetworkId): Token[] {
  if (isBuiltin(network)) return DEFAULT_TOKENS[network];
  const sym = getNetwork(network).chain.nativeCurrency.symbol;
  // An added network whose currency is ETH has Ether: its line too (isEther).
  const own: Token = { id: `${network}:${sym}`, network, symbol: sym, note: sym === 'ETH' ? ETHER_NOTE : FEE_NOTE, decimals: 18, address: null, mark: sym.slice(0, 1).toUpperCase() };
  // The owner typed its symbol on 7-7. One that reads as JPYC or COINU is marked as an added token that does: grey,
  // never in the listed one's colours (audit A2-L51).
  const imitates = currencyImitates(sym);
  return [imitates ? { ...own, imitates } : own];
}

/**
 * A listed currency by its id. COINU is found here even while it is not
 * listed, so what was recorded when it was (past sends) still has its name
 * and its decimals.
 */
export function findToken(id: string): Token | undefined {
  for (const list of Object.values(DEFAULT_TOKENS)) {
    const t = list.find((x) => x.id === id);
    if (t) return t;
  }
  return Object.values(COINU_TOKENS).find((x) => x.id === id);
}

export function nativeToken(network: NetworkId): Token {
  const t = tokensFor(network).find((x) => x.address === null);
  if (!t) throw new Error(`No native token for ${network}`);
  return t;
}

/**
 * The owner's added tokens without any that is a listed currency: one
 * added by hand while it was not listed (COINU, for a while), or listed
 * since. The listed one stands, so the currency never shows twice.
 */
export function withoutListed(added: Token[], listed: Token[]): Token[] {
  const taken = new Set(listed.flatMap((t) => (t.address ? [`${t.network}:${t.address.toLowerCase()}`] : [])));
  return added.filter((t) => !t.address || !taken.has(`${t.network}:${t.address.toLowerCase()}`));
}

/**
 * Every listed currency there is, and the network's own: what an added token may not pass for. With their symbols and
 * names, the app's own lines about them (日本円のステーブルコイン, コイヌ, 手数料に使います), so a contract cannot say them
 * as its name on the card either (audit A2-L40). The lines count in each of the app's languages, whichever it is shown
 * in, and also cut as a name is cut (40 characters: the French line of Ether is longer) (audit A4-I125). The network's
 * own comes last: the fee line is its currency's.
 */
function listedNames(network: NetworkId): Map<string, string> {
  const out = new Map<string, string>();
  // An added network that is not registered (yet, or any more): its currency is not known, and Ether is not in its place.
  const own = findNetwork(network) ? tokensFor(network) : [];
  for (const t of [...Object.values(DEFAULT_TOKENS).flat(), ...Object.values(COINU_TOKENS), ...own]) {
    for (const said of [t.symbol, t.name, ...sayings(t.note)]) if (said && readsAs(said)) out.set(readsAs(said), t.symbol);
  }
  // The plain fee line is the network's own currency's on every network, also where its card says more (Ether's).
  for (const t of own) for (const said of sayings(FEE_NOTE)) if (readsAs(said)) out.set(readsAs(said), t.symbol);
  return out;
}

/** One of the app's lines in each of its languages, each whole and as it would be cut as a token's name. */
function sayings(line: string): string[] {
  const all = LANGUAGES.map((l) => (l === 'ja' ? line : catalogOf(l)[line])).filter((x) => typeof x === 'string');
  return [...new Set(all.flatMap((x) => [x, cleanTokenName(x) ?? x]))];
}

/**
 * The listed currency (its symbol) that an added token's symbol or name reads as, if any (audit L11): JPYC for
 * "JPYC", the same in full-width letters, or with a Cyrillic P and a zero-width space in it, or "JPY Coin"; ETH for "Ether". The
 * network's own currency counts too, and so does a name that reads as the app's line about one: JPYC for
 * "日本円のステーブルコイン" (audit A2-L40).
 */
export function imitated(network: NetworkId, symbol: string, name?: string): string | undefined {
  return imitationCheck(network)(symbol, name);
}

/**
 * {@link imitated} for many tokens of one network at a time (the major tokens' list): the listed currencies' readings
 * are worked out once, not again for each token. Each token is checked exactly as imitated checks it. Use it at once:
 * a change of language or of the network's own currency since is not seen by it.
 */
export function imitationCheck(network: NetworkId): (symbol: string, name?: string) => string | undefined {
  const listed = listedNames(network);
  return (symbol, name) => {
    for (const said of [symbol, name]) {
      for (const key of keysOf(said)) if (listed.has(key)) return listed.get(key);
    }
    return loosely(symbol, listed) ?? loosely(name, listed);
  };
}

/**
 * The listed currency (its symbol) that a symbol or a name with a character no table knows reads as, taking each such
 * character for any one (lookalike looselyReadsAs; audit A3-L15): JPYʗ as JPYC. With letters of a foreign script, any
 * number of them (lookalike foreignLettersReadAs; review of A3-L15): ᗴㄒH-like ETH with letters no table has. An
 * ordinary symbol never reads so.
 */
function loosely(said: string | undefined, listed: ReadonlyMap<string, string>): string | undefined {
  for (const reading of keysOf(said)) {
    // Every character known (nearly every token): looselyReadsAs would say no to each key (the lines in seven languages).
    if (/^[A-Z0-9]*$/.test(reading)) continue;
    for (const [key, symbol] of listed) if (looselyReadsAs(reading, key)) return symbol;
  }
  if (!said) return undefined;
  const foreign = foreignLettersReadAs(said);
  for (const [key, symbol] of listed) if (foreign(key)) return symbol;
  return undefined;
}

/**
 * How a symbol or a name reads (lookalike readsAs), in each of its readings: J|P|Y|C and JPYC○ read as JPYC,
 * CO|NU and C○INU as COINU, and J丨P丨Y丨C (with the kanji of one stroke for the bars) as JPYC (audit A2-L1). With them,
 * the reading with every letter as it was before more characters were bars, so a fake marked then is marked still:
 * CO|NU⎢ reads as COINU (review of A2-L1, round 3); and the one with signs of money and rings as the letter they are
 * drawn like: JP¥C reads as JPYC (audit A4-L4). Each also without the TM or SM at its end that NFKC makes of ™ and
 * ℠: JPYC™ is kept as JPYCTM and reads as JPYC (audit A2-L40).
 */
function keysOf(said: string | undefined): string[] {
  if (!said) return [];
  const keys = READINGS.map((mode) => readsAs(said, mode));
  // Only with 3 characters or more left: ATM and GSM are not A and G, nor STM an added network's S.
  const unmarked = keys.map((k) => (/(TM|SM)$/.test(k) && Array.from(k).length >= 5 ? k.slice(0, -2) : k));
  return [...new Set([...keys, ...unmarked])].filter(Boolean);
}

let signs: ReadonlySet<string> | null = null;
/** The signs only listed currencies have (¥ for JPYC, Ξ for Ether), as against the first letter of a symbol. */
function listedSigns(): ReadonlySet<string> {
  signs ??= new Set(Object.values(DEFAULT_TOKENS).flat().flatMap((t) => (t.mark !== defaultMark(t.symbol) ? [t.mark.normalize('NFKC')] : [])));
  return signs;
}
/** Drawn like ¥ without being it (audit A2-L1): the Kazakh straight U with stroke, and Y with a stroke. */
const YEN_LIKE = /[\u04b0\u04b1\u024e\u024f]/;
/** A line laid over the letter before it: tilde, short and long stroke, short and long solidus. */
const OVERLAY = /^[\u0334-\u0338]$/;
/** One of those, or a letter that reads as Y with a line laid over it (Y, a Cyrillic or Greek one, ꓬ…). */
function yenLike(mark: string): boolean {
  const cs = Array.from(mark.normalize('NFKD'));
  return cs.some((c, i) => YEN_LIKE.test(c) || (OVERLAY.test(cs[i + 1] ?? '') && readsAs(c) === 'Y'));
}
const hasListedSign = (mark: string) => Array.from(mark.normalize('NFKC')).some((c) => listedSigns().has(c)) || yenLike(mark);
/**
 * Every sign of money (Unicode's currency symbols, Sc, as of Unicode 16: $ ¢ £ ¥ € ₿ ₹ ₩ and the rest, full-width
 * ones included), and 円 and 圓 (D135, audit A2-L1). Written out, not as \p{Sc}, as the other tables here.
 */
const MONEY_SIGN =
  /[\u0024\u00a2-\u00a5\u058f\u060b\u07fe\u07ff\u09f2\u09f3\u09fb\u0af1\u0bf9\u0e3f\u17db\u20a0-\u20c0\ua838\ufdfc\ufe69\uff04\uffe0\uffe1\uffe5\uffe6\u5186\u5713]|\ud807[\udfdd-\udfe0]|\ud838\udeff|\ud83b\udcb0/;
/** A letter an added token may not have: a listed currency's sign, or any sign of money or 円 (D135). */
const barredMark = (mark: string) => hasListedSign(mark) || MONEY_SIGN.test(mark) || MONEY_SIGN.test(mark.normalize('NFKC'));

/**
 * The letter of a token the owner added: as for any (cleanMark), but never a listed currency's sign (audit L11), nor
 * any sign of money, 円 or 圓 (D135, audit A2-L1: a fake 円 token looked like the real one without reading as JPYC).
 * One typed so is dropped without a word for the symbol's first letter, as ¥ was; a symbol that begins with one gets ?.
 */
function addedMark(typed: unknown, symbol: string): string {
  const own = barredMark(defaultMark(symbol)) ? '?' : defaultMark(symbol);
  const mark = cleanMark(typed, symbol, own);
  return barredMark(mark) ? own : mark;
}

/** A token the owner added (its id ends in its address), as against a listed currency. */
export const isAdded = (t: Pick<Token, 'id' | 'network' | 'address'>) => !!t.address && t.id === `${t.network}:${t.address.toLowerCase()}`;

/**
 * Tokens that read as a listed currency and are the real one, by chain and address both, where the app does not list
 * them (audit A4-L20; read on chain 2026-12-23). `checked`: on a network of the app's own, whose endpoints are compared:
 * an added token like any other. The rest are on networks the owner adds, whose endpoint can say anything (A2-L51).
 */
const REAL_ELSEWHERE: readonly { chainId: number; address: Address; symbol: string; checked: boolean }[] = [
  { chainId: 1, address: '0x455e53CBB86018Ac2B8092FdCd39d8444aFFC3F6', symbol: 'POL', checked: true },
  { chainId: 43114, address: JPYC, symbol: 'JPYC', checked: false },
  { chainId: 8217, address: JPYC, symbol: 'JPYC', checked: false },
];

function realElsewhere(network: NetworkId, address: Address, reads: string) {
  // By the number in its id, as an added network may not be registered yet when the list of tokens is read (A4-L131).
  const chainId = isBuiltin(network) ? getNetwork(network).chain.id : Number(network.slice('custom:'.length));
  return REAL_ELSEWHERE.find((r) => r.chainId === chainId && r.address.toLowerCase() === address.toLowerCase() && r.symbol === reads);
}

/**
 * A token added by the owner (7-8). Its id is `${network}:${address}` so it never clashes with a built-in. Its symbol
 * and name are kept as they read (NFKC, nothing hidden), and one that reads as a listed currency is marked
 * (`imitates`, audit L11), unless it is known to be that one (REAL_ELSEWHERE).
 */
export function customToken(network: NetworkId, address: Address, symbol: string, decimals: number, look: TokenOwn = {}, name?: string): Token {
  const hue = cleanHue(look.hue);
  const url = cleanTokenUrl(look.url);
  const called = cleanTokenName(name);
  symbol = cleanTokenText(symbol, 12) || '?';
  const reads = imitated(network, symbol, called);
  const real = reads ? realElsewhere(network, address, reads) : undefined;
  const imitates = real ? undefined : reads;
  const sameAs = real && !real.checked ? real.symbol : undefined;
  // sameAs is JPYC alone, so far.
  const note = imitates ? msg('偽物の可能性') : sameAs ? msg('追加したトークン（JPYC と同じアドレス）') : msg('追加したトークン');
  const typed = cleanMemo(look.memo);
  // A note that only repeats what stands there without one is not kept.
  const memo = typed === defaultMemo({ symbol, name: called, note, sameAs }) ? undefined : typed;
  return {
    id: `${network}:${address.toLowerCase()}`,
    network,
    symbol,
    ...(called ? { name: called } : {}),
    note,
    decimals,
    address,
    mark: addedMark(look.mark, symbol),
    ...(hue === undefined ? {} : { hue }),
    ...(look.noImage === true ? { noImage: true as const } : {}),
    ...(url ? { url } : {}),
    ...(memo ? { memo } : {}),
    ...(imitates ? { imitates } : {}),
    ...(sameAs ? { sameAs } : {}),
  };
}

/**
 * The same token with another address and note written down for it; what
 * is left out or not usable is taken away. So is a note that only repeats
 * what stands there without one (the token's name): emptying the note
 * brings the name back.
 */
export function withExtras(token: Token, extras: TokenExtras): Token {
  const { url: _url, memo: _memo, ...rest } = token;
  const url = cleanTokenUrl(extras.url);
  const typed = cleanMemo(extras.memo);
  const memo = typed === defaultMemo(token) ? undefined : typed;
  return { ...rest, ...(url ? { url } : {}), ...(memo ? { memo } : {}) };
}

/**
 * The same token with another letter or colour. `own` is the letter it
 * has when none is given: for a listed currency, pass the listed one's
 * mark (¥ for JPYC), so leaving the letter empty brings that back.
 */
export function withLook(token: Token, look: TokenLook, own: string = defaultMark(token.symbol)): Token {
  const { hue: _hue, noImage: _noImage, ...rest } = token;
  const hue = cleanHue(look.hue);
  return {
    ...rest,
    mark: isAdded(token) ? addedMark(look.mark, token.symbol) : cleanMark(look.mark, token.symbol, own),
    ...(hue === undefined ? {} : { hue }),
    ...(look.noImage === true ? { noImage: true as const } : {}),
  };
}
