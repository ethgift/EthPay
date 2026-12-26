import { BREAK, READINGS, readingsWithBreaks, readsAs, withoutHidden } from '@/core/tokens/lookalike';
import { networkCurrencyPassesFor } from '@/core/tokens/registry';
import { language, msg } from '@/i18n';

import { NETWORKS } from './networks';

/**
 * What 7-7 ネットワークの追加 refuses (D138, audit A2-L51): a network whose fee currency is typed as a token the app
 * knows (JPYC, COINU, in full-width or look-alike letters too), whose fake balance would look like the real one; and a
 * name that reads as a network the app has from the start (Ethereum, Polygon, Base…), or starts as one of them (D165),
 * so a fake ETH balance never looks like Ethereum's. Added networks are otherwise taken as D80 decided.
 */

/** Every reading of a name (lookalike readsAs), as registry compares symbols. */
const readings = (v: string) => [...new Set(READINGS.map((mode) => readsAs(v, mode)))].filter(Boolean);

/** A built-in network's names (its name, and without what is in brackets: Sepolia（テスト） is Sepolia too), as read. */
const nameKeys = (name: string) => [name, name.replace(/[（(].*$/, '')].flatMap(readings);

/**
 * The networks an added one may not start like (D165, audit A3-L16): the real ones, and Sepolia, as the audit names
 * them. Not the 'local' chain of development builds (「ローカル（開発用）」, "Local (dev)"), whose name is a plain word: an
 * added "Localnet" is not refused for it. Its whole name is refused, as every built-in one's is (D138).
 */
const STARTS = ['ethereum', 'polygon', 'sepolia'] as const;

/**
 * The real networks whose name is a short word that starts ordinary ones (review of D165): refused only as a word of
 * its own, a character that is not a letter (or nothing) after it: 「Base Sepolia」, 「BASE」, 「Base2」 are refused,
 * 「Baseline」, 「Basecamp Testnet」, 「Basel Chain」 and 「Based Chain」 pass.
 */
const WORD_STARTS = ['base'] as const;

/**
 * The same networks as the app's languages write them (audit A4-I37): with ETH as its currency, an added
 * 「イーサリアム」 had the card of the real one. Compared by the same rules, whatever language the app is in: ベース, as
 * Base, only as a word of its own. Misspellings (Etherium) are not chased.
 */
const STARTS_ELSEWHERE = ['イーサリアム', '以太坊', '乙太坊', 'ポリゴン'] as const; // i18n: skip
const WORDS_ELSEWHERE = ['ベース'] as const; // i18n: skip

/** Read again when the language changes: Sepolia's and the local chain's names are said in it. */
let builtinKeys: { lang: string; whole: ReadonlySet<string>; starts: readonly string[]; words: readonly string[] } | null = null;
function builtinNameKeys() {
  const lang = language();
  if (builtinKeys?.lang !== lang) {
    builtinKeys = {
      lang,
      whole: new Set(Object.values(NETWORKS).flatMap((n) => nameKeys(n.name))),
      starts: [...new Set([...STARTS.map((id) => NETWORKS[id].name), ...STARTS_ELSEWHERE].flatMap(nameKeys))],
      words: [...new Set([...WORD_STARTS.map((id) => NETWORKS[id].name), ...WORDS_ELSEWHERE].flatMap(nameKeys))],
    };
  }
  return builtinKeys;
}

const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;
const LETTER = /\p{L}/u;
const NUMBER = /\p{N}/u;

/** Whether a reading with breaks (lookalike readingsWithBreaks), from `from` on, starts as one of `starts`, or as one of `words` as a word. */
function startsAsBuiltin(ps: readonly (readonly [string, string])[], from: number, starts: readonly string[], words: readonly string[]): boolean {
  // The places of the letters, the breaks left out: the name read as before (E t h e r e u m-X is Ethereum).
  const at: number[] = [];
  for (let i = from; i < ps.length; i++) if (ps[i][1] !== BREAK) at.push(i);
  const text = at.map((i) => ps[i][1]).join('');
  if (starts.some((b) => text.startsWith(b))) return true;
  return words.some((w) => {
    if (!text.startsWith(w)) return false;
    // The character as written right after the last one of the word.
    let len = 0;
    let k = 0;
    while (len < w.length) len += ps[at[k++]][1].length;
    const next = ps[at[k - 1] + 1];
    // Refused unless a letter follows at once, as written: a break, a digit, a sign, or the end makes it the word.
    return !next || next[1] === BREAK || !LETTER.test(next[0]);
  });
}

/**
 * Whether a name for an added network reads as one of the networks the app has from the start (D138), or starts as
 * one of the real ones or Sepolia does (D165, audit A3-L16): 「Ethereum Mainnet」, 「Base Sepolia」 and 「ＢＡＳＥ-2」 are
 * refused, 「Arbitrum Sepolia」, 「My Ethereum」 and 「Baseline」 (Base only as a word: WORD_STARTS) are not. Compared as readings (lookalike readsAs: case, width, spaces,
 * punctuation, hidden characters and look-alike letters make no difference), after any signs or emoji it starts with
 * (「🔷 Ethereum」 starts as Ethereum).
 */
export function nameOfBuiltinNetwork(name: string): boolean {
  const { whole, starts, words } = builtinNameKeys();
  if (readings(name).some((k) => whole.has(k))) return true;
  return readingsWithBreaks(name).some((ps) => {
    // After any signs, emoji and spaces it starts with.
    let lead = 0;
    while (lead < ps.length && !LETTER_OR_NUMBER.test(ps[lead][1])) lead++;
    if (startsAsBuiltin(ps, lead, starts, words)) return true;
    // Digits written right before it, with nothing between, are passed over too (review of D165: 0Ethereum, a zero
    // drawn as a sign or an O); 「1 Ethereum」 and 「3Pool」 are not refused for it.
    let after = lead;
    while (after < ps.length && NUMBER.test(ps[after][0])) after++;
    return after > lead && after < ps.length && ps[after][1] !== BREAK && startsAsBuiltin(ps, after, starts, words);
  });
}

/** Whether a fee currency typed for an added network reads as a token the app knows (JPYC, COINU). */
export function knownTokenSymbol(symbol: string): boolean {
  return !!networkCurrencyPassesFor(addedNetworkSymbol(symbol));
}

/**
 * The fee currency as it is kept: full-width letters as half-width (ＥＴＨ is ETH), upper case, without the characters
 * drawn as nothing (the direction marks and overrides, the zero-width ones: audit A3-L17), so it is compared and
 * shown as it is kept.
 */
export function addedNetworkSymbol(symbol: string): string {
  return withoutHidden(symbol.normalize('NFKC')).trim().toUpperCase();
}

/**
 * The name as it is kept: without the characters drawn as nothing (audit A3-L16: "muerehtE" between U+202E and U+202C
 * is drawn as "Ethereum"), trimmed. Otherwise as typed.
 */
export function addedNetworkName(name: string): string {
  return withoutHidden(name).trim();
}

/**
 * Well-known networks with real money on them, by chain id (audit A4-L65): an endpoint said to be "a test network" can
 * answer with one of these numbers, and what is signed there then moves the owner's real money on the real one. A
 * table in the app, never fetched; the networks the app has from the start cannot be added at all. Names as in
 * viem/chains, shortened.
 */
const REAL_NETWORKS: Readonly<Record<number, string>> = {
  10: 'OP Mainnet',
  25: 'Cronos',
  56: 'BNB Smart Chain',
  61: 'Ethereum Classic',
  100: 'Gnosis',
  130: 'Unichain',
  146: 'Sonic',
  248: 'Oasys',
  250: 'Fantom',
  324: 'ZKsync Era',
  369: 'PulseChain',
  480: 'World Chain',
  592: 'Astar',
  999: 'HyperEVM',
  1868: 'Soneium',
  2020: 'Ronin',
  4663: 'Robinhood Chain',
  5000: 'Mantle',
  8217: 'Kaia',
  42161: 'Arbitrum One',
  42220: 'Celo',
  43114: 'Avalanche',
  59144: 'Linea',
  80094: 'Berachain',
  81457: 'Blast',
  534352: 'Scroll',
};

/** The well-known real network a chain id belongs to, or null when the app does not know the number. */
export const realNetworkName = (chainId: number): string | null => (Object.hasOwn(REAL_NETWORKS, chainId) ? REAL_NETWORKS[chainId] : null);

export const NAME_TAKEN = msg('同じ名前のネットワークがあります');
export const SYMBOL_TAKEN = msg('アプリが知っているトークンの名前なので使えません');
