/**
 * A token's symbol and name are what its contract answers: anyone can make a contract that calls itself JPYC, in
 * full-width letters, with a Cyrillic letter, or with a character that is drawn as nothing between two letters.
 * These keep and compare what a contract says the way it is read (audit L11).
 */

/**
 * Characters drawn as nothing that change what is seen: Unicode's format characters (Cf: soft hyphen, the
 * zero-width ones, the direction marks and overrides, the word joiner, tags…), and the letters drawn as blanks.
 * With them, every other character Unicode has drawn as nothing (Default_Ignorable_Code_Point): U+FFF0–FFF8 and all
 * of U+E0000–E0FFF, variation selectors 17 to 256 among them (audit A2-L1). Not variation selectors 1 to 16: emoji
 * are drawn with them (readsAs passes over them). Written out, not as \p{Cf}. recipe.ts has the same list for a
 * recipe's names, but without variation selectors 17 to 256 (they choose how a kanji is drawn in a name).
 * And the Arabic tatweel (U+0640), which only stretches the line between two letters: ـEthereum and Etheـreum are
 * drawn as Ethereum with a dash (review of D165).
 */
const HIDDEN =
  /[\u00ad\u034f\u0600-\u0605\u0640\u061c\u06dd\u070f\u0890\u0891\u08e2\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff0-\ufffb]|\ud804[\udcbd\udccd]|\ud80d[\udc30-\udc3f]|\ud82f[\udca0-\udca3]|\ud834[\udd73-\udd7a]|[\udb40-\udb43][\udc00-\udfff]/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/**
 * The Arabic letters (Persian, Urdu… among them) and the Indic scripts, Devanagari to Sinhala, with their marks: where
 * the zero-width non-joiner and joiner are part of how a word is written (the Persian ZWNJ in شبکه + ZWNJ + ها, a half form in
 * Devanagari).
 */
const JOINS = /[ؠ-يً-ٟٮ-ۓە-ۜ۟-۪ۨ-ۿݐ-ݿࢠ-ࣉऀ-෿]/;

/**
 * Text without the characters drawn as nothing (HIDDEN: the direction marks and overrides, the zero-width ones…) and
 * without control characters, and otherwise as it is: the name and the fee currency of an added network are kept so,
 * so that a name wrapped in a right-to-left override is not drawn as "Ethereum" (audit A3-L16, A3-L17). A zero-width
 * non-joiner or joiner stays where it stands between two characters of JOINS, as a Persian name is written with it
 * (review of A3-L16, R-A2-5); anywhere else (between Latin letters, in an emoji, beside another hidden character) it
 * goes, as before. It has no direction and only joins or parts the letters beside it, and names are compared without
 * it (readsAs).
 */
export function withoutHidden(v: string): string {
  return v
    .replace(HIDDEN, (m, at: number) => ((m === '\u200c' || m === '\u200d') && JOINS.test(v[at - 1] ?? '') && JOINS.test(v[at + 1] ?? '') ? m : ''))
    .replace(CONTROL, '');
}

/**
 * A symbol or a name as the app keeps and shows it: NFKC (full-width letters are plain ones, the fi ligature is f and i), without the
 * characters drawn as nothing, on one line, at most `max` characters.
 */
export function cleanTokenText(v: string, max: number): string {
  const s = v.normalize('NFKC').replace(HIDDEN, '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, max).join('');
}

/**
 * Letters of other alphabets drawn like a Latin capital, the digits drawn like O and I, and kana and kanji drawn like
 * a katakana (audit A2-L40). Not all there are: the common ones.
 */
const LOOKS_LIKE: Record<string, string> = {
  // Cyrillic capitals (the text is in capitals when this is used)
  '\u0410': 'A', '\u0412': 'B', '\u0421': 'C', '\u0415': 'E', '\u041d': 'H', '\u0406': 'I', '\u0408': 'J', '\u041a': 'K', '\u041c': 'M', '\u041e': 'O', '\u0420': 'P', '\u0405': 'S', '\u0422': 'T', '\u0425': 'X', '\u0423': 'Y', '\u04ae': 'Y', '\u0500': 'D', '\u051a': 'Q', '\u051c': 'W',
  // Greek capitals
  '\u0391': 'A', '\u0392': 'B', '\u0395': 'E', '\u0396': 'Z', '\u0397': 'H', '\u0399': 'I', '\u039a': 'K', '\u039c': 'M', '\u039d': 'N', '\u039f': 'O', '\u03a1': 'P', '\u03a4': 'T', '\u03a5': 'Y', '\u03a7': 'X', '\u03f9': 'C', '\u037f': 'J',
  // A dotless i and a click letter drawn as l; then 0 for O, and 1 and L for I (l and I are drawn alike)
  '\u0131': 'I', '\u01c0': 'I', '0': 'O', '1': 'I', L: 'I',
  // The rest is from audit A2-L1. More Cyrillic: the palochka (drawn as I), shha, straight U with stroke, barred O, er with tick, Ukrainian ie;
  // Armenian oh, seh, liwn (an L), and vo and ho (their small letters are drawn as n and h)
  '\u04c0': 'I', '\u04ba': 'H', '\u04b0': 'Y', '\u04e8': 'O', '\u048e': 'P', '\u0404': 'E', '\u0555': 'O', '\u054d': 'U', '\u053c': 'I', '\u0548': 'N', '\u0540': 'H',
  // Latin small capitals (and the capitals some of them are upper-cased to), the dotless j, the iota
  '\u1d00': 'A', '\u0299': 'B', '\u1d04': 'C', '\u1d05': 'D', '\u1d07': 'E', '\ua730': 'F', '\u0262': 'G', '\u029c': 'H', '\u026a': 'I', '\ua7ae': 'I', '\u1d0a': 'J', '\u1d0b': 'K', '\u029f': 'I', '\u1d0d': 'M', '\u0274': 'N', '\u1d0f': 'O', '\u1d18': 'P', '\u0280': 'R', '\u01a6': 'R', '\ua731': 'S', '\u1d1b': 'T', '\u1d1c': 'U', '\u1d20': 'V', '\u1d21': 'W', '\u028f': 'Y', '\u1d22': 'Z', '\u0237': 'J', '\u0269': 'I', '\u0196': 'I',
  // Latin letters with a stroke, a bar, a hook or a loop, which NFKD keeps whole (Y with U+0336 laid over it already reads as Y), and the open E
  '\u00d8': 'O', '\u019f': 'O', '\u0126': 'H', '\u0166': 'T', '\u0141': 'I', '\u0197': 'I', '\u0244': 'U', '\u0248': 'J', '\u2c63': 'P', '\u024e': 'Y', '\u023b': 'C', '\ua792': 'C', '\u0110': 'D', '\u00d0': 'D', '\u0243': 'B', '\u01e4': 'G', '\ua750': 'P', '\u024c': 'R', '\u01b5': 'Z', '\ua740': 'K',
  '\u01a4': 'P', '\u01b3': 'Y', '\u0187': 'C', '\ua7b2': 'J', '\u025f': 'J', '\ua74c': 'O', '\u0190': 'E',
  // Lisu: its letters are Latin capitals
  '\ua4ee': 'A', '\ua4d0': 'B', '\ua4da': 'C', '\ua4d3': 'D', '\ua4f0': 'E', '\ua4dd': 'F', '\ua4d6': 'G', '\ua4e7': 'H', '\ua4f2': 'I', '\ua4d9': 'J', '\ua4d7': 'K', '\ua4e1': 'I', '\ua4df': 'M', '\ua4e0': 'N', '\ua4f3': 'O', '\ua4d1': 'P', '\ua4e3': 'R', '\ua4e2': 'S', '\ua4d4': 'T', '\ua4f4': 'U', '\ua4e6': 'V', '\ua4ea': 'W', '\ua4eb': 'X', '\ua4ec': 'Y', '\ua4dc': 'Z',
  // Cherokee (its small letters are upper-cased to these)
  '\u13aa': 'A', '\u13f4': 'B', '\u13cf': 'B', '\u13df': 'C', '\u13a0': 'D', '\u13ac': 'E', '\u13c0': 'G', '\u13f3': 'G', '\u13bb': 'H', '\u13c2': 'H', '\u13a5': 'I', '\u13ab': 'J', '\u13e6': 'K', '\u13de': 'I', '\u13b7': 'M', '\u13e2': 'P', '\u13a1': 'R', '\u13d2': 'R', '\u13da': 'S', '\u13a2': 'T', '\u13d9': 'V', '\u13b3': 'W', '\u13d4': 'W', '\u13a9': 'Y', '\u13c3': 'Z',
  // Coptic capitals (its small letters are upper-cased to these), and Canadian syllabics drawn like Latin capitals
  '\u2c80': 'A', '\u2c82': 'B', '\u2c88': 'E', '\u2c8c': 'Z', '\u2c8e': 'H', '\u2c92': 'I', '\u2c94': 'K', '\u2c98': 'M', '\u2c9a': 'N', '\u2c9e': 'O', '\u2ca2': 'P', '\u2ca4': 'C', '\u2ca6': 'T', '\u2ca8': 'Y', '\u2cac': 'X',
  '\u15c5': 'A', '\u15f7': 'B', '\u15ea': 'D', '\u157c': 'H', '\u148d': 'J', '\u146d': 'P', '\u144c': 'U',
  // Letters and digits of other scripts drawn as O or as a bar (I): Tifinagh, Runic, Hebrew, Arabic, NKo; Hangul ieung and i (what ㅇ and ㅣ are
  // after NFKC, and a syllable such as 이 after NFKD), the kanji of one stroke, Osage and Carian O; the zeros of Indic and South-East Asian digits
  '\u2d54': 'O', '\u2d4f': 'I', '\u16c1': 'I', '\u05d5': 'I', '\u05df': 'I', '\u0627': 'I', '\u0661': 'I', '\u06f1': 'I', '\u0665': 'O', '\u07c0': 'O', '\u110b': 'O', '\u1175': 'I', '\u4e28': 'I', '\u{104c2}': 'O', '\u{102ab}': 'O', // i18n: skip
  '\u0966': 'O', '\u09e6': 'O', '\u0a66': 'O', '\u0ae6': 'O', '\u0b66': 'O', '\u0be6': 'O', '\u0c66': 'O', '\u0ce6': 'O', '\u0d66': 'O', '\u0e50': 'O', '\u0ed0': 'O', '\u1040': 'O', '\u17e0': 'O', '\u0b20': 'O', '\u0d20': 'O', '\u101d': 'O', '\u12d0': 'O',
  // More drawn as a plain bar (review of A2-L1): the Devanagari danda, the Tibetan shad, the CJK stroke, the epigraphic I longa, the NKo a
  '\u0964': 'I', '\u0f0d': 'I', '\u31d1': 'I', '\ua7fe': 'I', '\u07ca': 'I',
  // Audit A3-L15: the stretched C, the Old Italic O and I, the Cyrillic monocular, double monocular, binocular and multiocular O (small ones are
  // upper-cased to the capitals), and the sideways o
  '\u0297': 'C', '\u{1030f}': 'O', '\u{10309}': 'I', '\ua668': 'O', '\ua66a': 'O', '\ua66c': 'O', '\ua66e': 'O', '\u1d11': 'O',
  // Review of A3-L15 (R-A2-3): the Canadian syllabics carrier ga (an E), ta (a C) and ti (an N), the Bopomofo x (a T) and a (a Y), the Greek
  // small capital rho and the Ol Chiki la (an O): ᗴㄒH reads as ETH, Jᴩㄚᑕ as JPYC, ᑕᱚIᑎU as COINU
  '\u15f4': 'E', '\u1455': 'C', '\u144e': 'N', '\u3112': 'T', '\u311a': 'Y', '\u1d29': 'P', '\u1c5a': 'O',
  // Review of D165: Latin v with hook (its capital, which the small one is upper-cased to, a U), r with fishhook (an r), m with hook (and its
  // capital), the insular t (and its capital), and the Greek Xi (drawn as an E with no upright; written for ETH: Ξthereum is Ethereum)
  '\u01b2': 'U', '\u027e': 'R', '\u0271': 'M', '\u2c6e': 'M', '\ua787': 'T', '\ua786': 'T', '\u039e': 'E',
  // The app's lines about the listed currencies are compared too (registry listedNames; audit A2-L40), so the kana and kanji drawn like a
  // katakana read as it: ソ as ン, 又 as ヌ, 亻 and ⺅ as イ, 儿 as ル; 二 as ニ, 力 as カ, 口 as ロ, 工 as エ, 卜 as ト, 夕 as タ, 八 as ハ, the hiragana へ as ヘ
  '\u30bd': '\u30f3', '\u53c8': '\u30cc', '\u4ebb': '\u30a4', '\u2e85': '\u30a4', '\u513f': '\u30eb', '\u4e8c': '\u30cb', '\u529b': '\u30ab', '\u53e3': '\u30ed', '\u5de5': '\u30a8', '\u535c': '\u30c8', '\u5915': '\u30bf', '\u516b': '\u30cf', '\u3078': '\u30d8', // i18n: skip
};

/**
 * Small letters drawn like a Latin small letter whose capital is drawn like another (review of D165): the Greek upsilon
 * υ is a u (its capital Υ is a Y), the Cyrillic ghe г an r (its capital Г is no Latin letter). Read before the text is
 * put in capitals.
 */
const SMALL_LOOKS_LIKE: Record<string, string> = { '\u03c5': 'U', '\u0433': 'R' };

/**
 * Signs drawn as a letter: circles as O, cup as U, cap as N, subset as C, down tack as T, element of as E. Like any
 * other sign they are read as standing between the letters (JPYC○ and ○ JPY Coin read as JPYC, as before A2-L1); only
 * the readings in which all such characters are letters take them as their letter (readsAs 'all', 'allAsBefore' and
 * 'signs': C○INU is COINU).
 */
const SIGN_LIKE: Record<string, string> = {
  '\u25cb': 'O', '\u25ef': 'O', '\u2b58': 'O', '\u3007': 'O', '\u222a': 'U', '\u22c3': 'U', '\u2229': 'N', '\u2282': 'C', '\u22a4': 'T', '\u2208': 'E',
};

/**
 * More signs written for a letter (audit A4-L4): the signs of money that are a letter with a line through it (JP¥C,
 * E₮H, COI₦U; L is read as I, as in LOOKS_LIKE), the enclosed ones (JPY©), the other circles and rings drawn as O
 * (C⭕INU), the small rings and dots too (C•INU, C°INU), and the sign for "there is", a turned E. Only the readings
 * readsAs 'signs…' take them as their letter; in every other they stand between the letters, as before, so ¥JPYC, JPYC® and C○INU¥ are read as they were. A shape of a
 * fake that is found is added here (D170).
 */
const MORE_SIGN_LIKE: Record<string, string> = {
  // $ ¢ £ ¥ ₡ ₤ ₥ ₦ ₩ ₭ € ₱ ₲ ₳ ₵ ₸ ₹ ₽ ₿ ₮
  $: 'S', '\u00a2': 'C', '\u00a3': 'I', '\u00a5': 'Y', '\u20a1': 'C', '\u20a4': 'I', '\u20a5': 'M', '\u20a6': 'N', '\u20a9': 'W', '\u20ad': 'K', '\u20ac': 'E', '\u20b1': 'P', '\u20b2': 'G', '\u20b3': 'A', '\u20b5': 'C', '\u20b8': 'T', '\u20b9': 'R', '\u20bd': 'P', '\u20bf': 'B', '\u20ae': 'T',
  // © ® ℗, then ∅ ⊕ ⊖ ⊗ ⊘ ⊙ ⊚ ⌀ ◉ ◌ ◍ ◎ ● ⚪ ⚫ ⬤ ⭕ ⦾ ⦿, then ∃
  '\u00a9': 'C', '\u00ae': 'R', '\u2117': 'P',
  '\u2205': 'O', '\u2295': 'O', '\u2296': 'O', '\u2297': 'O', '\u2298': 'O', '\u2299': 'O', '\u229a': 'O', '\u2300': 'O', '\u25c9': 'O', '\u25cc': 'O', '\u25cd': 'O', '\u25ce': 'O', '\u25cf': 'O', '\u26aa': 'O', '\u26ab': 'O', '\u2b24': 'O', '\u2b55': 'O', '\u29be': 'O', '\u29bf': 'O',
  // • ° ∘ ☉ ⚬ ❍ (follow-up)
  '\u2022': 'O', '\u00b0': 'O', '\u2218': 'O', '\u2609': 'O', '\u26ac': 'O', '\u274d': 'O',
  '\u2203': 'E',
};

/** The sign that is written for two letters: an E, and in the readings 'signsC…' a C (JPY€, €OINU). */
const EURO = '\u20ac';

/**
 * Letters and marks drawn as a bar, which LOOKS_LIKE reads as I: the click letter, the palochka, Tifinagh yan, Runic
 * is, Hebrew vav and final nun, alef, the Arabic-Indic ones, the kanji of one stroke, the Hangul i, Lisu and Coptic I,
 * the danda, the Tibetan shad, the CJK stroke, the epigraphic I longa and the NKo a. Like a bar, they may also stand
 * between the letters: the reading in which none of these is a letter leaves them out (readsAs 'none').
 */
const STROKES = new Set([
  '\u01c0', '\u04c0', '\u2d4f', '\u16c1', '\u05d5', '\u05df', '\u0627', '\u0661', '\u06f1', '\u4e28', '\u1175', '\ua4f2', '\u2c92', '\u0964', '\u0f0d', '\u31d1', '\ua7fe', '\u07ca', // i18n: skip
]);

/**
 * Bars drawn like an I or an l: the vertical line, the broken bar, the Hebrew paseq, divides, box-drawing and other
 * bars (audit A2-L1). readsAs 'all' and 'allAsBefore' read them as I; the other readings leave them out.
 */
const BARS = /[|\u00a6\u05c0\u2223\u2502\u2503\u23d0\u2758-\u275a]/g;

/**
 * More bars (review of A2-L1): pieces of brackets and of the integral sign, eighth blocks, the power-on sign and the
 * Hangzhou one. readsAs 'all' reads them as I; the other readings leave them out, 'allAsBefore' too, as every reading
 * did before they were bars.
 */
const MORE_BARS = /[\u23a2\u23a5\u23aa\u23ae\u23b8\u23b9\u23fd\u258f\u2595\u3021]/g;

/**
 * The Latin capitals drawn in a box or a circle that NFKC keeps as they are: the negative circled and negative squared
 * ones, and the regional indicators (audit A3-L15: 🅹🅿🆈🅲 reads as JPYC).
 */
function enclosed(ch: string): string | undefined {
  const c = ch.codePointAt(0)!;
  for (const base of [0x1f150, 0x1f170, 0x1f1e6]) if (c >= base && c < base + 26) return String.fromCharCode(0x41 + c - base);
  return undefined;
}

/**
 * A character a reading (readsAs) is ordinarily made of: a Latin capital, a digit, kana, a kanji, Hangul (as NFKD
 * leaves it). Any other is a character that the tables here may not know to be drawn like a letter (audit A3-L15).
 */
function ordinary(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return (
    (c >= 0x41 && c <= 0x5a) ||
    (c >= 0x30 && c <= 0x39) ||
    (c >= 0x1100 && c <= 0x11ff) ||
    (c >= 0x3040 && c <= 0x30ff) ||
    (c >= 0x3130 && c <= 0x318f) ||
    (c >= 0x31f0 && c <= 0x31ff) ||
    (c >= 0x3400 && c <= 0x4dbf) ||
    (c >= 0x4e00 && c <= 0x9fff) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0x20000 && c <= 0x3ffff)
  );
}

/**
 * Whether a reading (readsAs) with characters that are not ordinary, no more of them than ordinary ones, is another
 * reading (`key`, one of a listed currency's) with any one character for each of them (audit A3-L15: JPYʗ and C𐌏INU,
 * with a letter no table here has, read as JPYC and COINU). Never for a reading made of ordinary characters only, as
 * every ordinary symbol is, nor of mostly others (🔥🔥🔥 is not ETH).
 */
export function looselyReadsAs(reading: string, key: string): boolean {
  const cs = Array.from(reading);
  const ks = Array.from(key);
  const odd = cs.filter((c) => !ordinary(c)).length;
  if (!odd || odd > cs.length - odd || cs.length !== ks.length) return false;
  return cs.every((c, i) => !ordinary(c) || c === ks[i]);
}

/** Marks that sit on a letter (after NFKD they stand alone), and selectors that only choose how it is drawn. */
function onTop(c: number): boolean {
  return (c >= 0x300 && c <= 0x36f) || (c >= 0x1ab0 && c <= 0x1aff) || (c >= 0x1dc0 && c <= 0x1dff) || (c >= 0x20d0 && c <= 0x20ff) || (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0xfe20 && c <= 0xfe2f);
}

/**
 * Punctuation and signs between the letters: J.P.Y.C, $JPYC, ¥JPYC, JPYC® and J×P×Y×C read as JPYC. Not ™: NFKC keeps it
 * as the letters TM (registry keysOf reads them off the end). The long vowel mark and the kanji one, drawn alike, are
 * dashes too: ステ一ブル reads as ステーブル (audit A2-L40).
 */
function between(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  if (c < 0x80) return !/[A-Z0-9]/.test(ch);
  // U+00A1–U+00BF: after NFKD only signs are left there (¡ ¥ © ® ° ±…); × and ÷ stand among the Latin-1 letters (audit A2-L40).
  return (c >= 0x2000 && c <= 0x2bff) || (c >= 0x3000 && c <= 0x303f) || c === 0x30fb || (c >= 0xa1 && c <= 0xbf) || c === 0xd7 || c === 0xf7 || c === 0x30fc || c === 0x4e00;
}

/**
 * How a symbol or a name reads: two that read the same have the same key. Case, width, spaces and punctuation,
 * accents, hidden characters, letters of other alphabets drawn like Latin ones, and kana and kanji drawn like a
 * katakana (audit A2-L40) make no difference. It errs toward calling two the same: the cost of that is a warning; the
 * cost of the other is a fake JPYC that looks real.
 * A bar, a sign drawn as a letter (SIGN_LIKE) or a letter drawn as a bar (STROKES) may be a letter or stand between
 * the letters, so there are several readings, and all of them are compared (registry keysOf; audit A2-L1). By default
 * only the letters drawn as a bar are letters: J|P|Y|C, JPYC○ and ○ JPY Coin read as JPYC, and CO丨NU (with the kanji
 * of one stroke) as COINU. With 'all', all of them are: CO|NU and C○INU read as COINU. With 'none', none is: J丨P丨Y丨C
 * reads as JPYC. 'allAsBefore' is 'all' as it read before MORE_BARS were bars (with today's look-alikes): they stand
 * between the letters there, so CO|NU⎢ and C○INU▏, a bar or a sign for a letter with one of them beside it, still read
 * as COINU, as they did then. So a fake that was marked then is marked still (review of A2-L1, round 3). 'signs' is
 * 'all' with MORE_SIGN_LIKE as letters too: JP¥C reads as JPYC, C⭕INU as COINU (audit A4-L4). 'signsC' is 'signs' with
 * € as a C: JPY€ reads as JPYC. Each of the two also leaves out the signs that stand before the letters (-l), after
 * them (-r), or both (-lr): $JP¥C, JP¥C® and ¥JP¥C® read as JPYC.
 */
export function readsAs(v: string, asLetters: Reading = 'strokes'): string {
  return parts(v, asLetters)
    .map((p) => p[1])
    .join('');
}

/** Every reading there is: what is compared (registry keysOf, networkAdd) is compared in each of them. */
export const READINGS = ['strokes', 'all', 'none', 'allAsBefore', 'signs', 'signs-l', 'signs-r', 'signs-lr', 'signsC', 'signsC-l', 'signsC-r', 'signsC-lr'] as const;
type Reading = (typeof READINGS)[number];

/** Where a word ends, in a reading with breaks (readingsWithBreaks). */
export const BREAK = ' ';

/**
 * The characters of a reading (readsAs), each as it was written (after NFKD, in capitals) and as it is read. With
 * `breaks`, what the reading leaves out between the letters (spaces, punctuation, a bar or a stroke that is no letter
 * in it) is kept, read as BREAK.
 */
function parts(v: string, asLetters: Reading, breaks = false): (readonly [string, string])[] {
  const signs = asLetters.startsWith('signs');
  const all = asLetters === 'all' || asLetters === 'allAsBefore' || signs;
  const gone = breaks ? BREAK : '';
  let text = cleanTokenText(v, 80).replace(BARS, all ? 'I' : gone);
  // In 'allAsBefore', MORE_BARS are left to between(), as before.
  if (asLetters !== 'allAsBefore') text = text.replace(MORE_BARS, all ? 'I' : gone);
  const out: (readonly [string, string])[] = [];
  // Those of `out` that are a sign read as its letter.
  const isSign = new Set<readonly [string, string]>();
  for (const small of text.normalize('NFKD')) {
    const read = SMALL_LOOKS_LIKE[small];
    if (read) {
      out.push([small.toUpperCase(), read]);
      continue;
    }
    for (const ch of small.toUpperCase()) {
      if (onTop(ch.codePointAt(0)!)) continue;
      if (asLetters === 'none' && STROKES.has(ch)) {
        if (breaks) out.push([ch, BREAK]);
        continue;
      }
      const m = LOOKS_LIKE[ch] ?? enclosed(ch) ?? (all ? SIGN_LIKE[ch] : undefined) ?? (!signs ? undefined : ch === EURO && asLetters.startsWith('signsC') ? 'C' : MORE_SIGN_LIKE[ch]) ?? ch;
      if (!between(m)) {
        const p = [ch, m] as const;
        out.push(p);
        if (signs && (SIGN_LIKE[ch] || MORE_SIGN_LIKE[ch])) isSign.add(p);
      } else if (breaks) out.push([ch, BREAK]);
    }
  }
  const [, ends = ''] = asLetters.split('-');
  if (!ends || !isSign.size) return out;
  // The signs before the first letter, and after the last one, are none.
  const letter = (p: readonly [string, string]) => p[1] !== BREAK && !isSign.has(p);
  const from = ends.includes('l') ? out.findIndex(letter) : 0;
  const to = ends.includes('r') ? out.reduce((at, p, i) => (letter(p) ? i : at), -1) : out.length - 1;
  if (from < 0 || to < 0) return [];
  return breaks ? out.map((p, i) => (isSign.has(p) && (i < from || i > to) ? ([p[0], BREAK] as const) : p)) : out.slice(from, to + 1);
}

/**
 * Each reading of readsAs (READINGS), as its characters, each as written (after NFKD, in capitals) and as read, with
 * BREAK where the reading leaves something out between the letters: where a word ends (review of D165: 「Base Sepolia」
 * starts with the word Base, 「Baseline」 does not).
 */
export function readingsWithBreaks(v: string): (readonly [string, string])[][] {
  return READINGS.map((mode) => parts(v, mode, true));
}

/**
 * Characters of the alphabets in which whole languages are written with letters both in LOOKS_LIKE and not (Latin
 * past ASCII, IPA, the phonetic letters, Greek, Cyrillic, Armenian; as siteNotify's OWN_WORDS), and signs, emoji and
 * the private-use ones. Any other character that is not ordinary is of a script here called foreign: Canadian
 * syllabics, Bopomofo, Ol Chiki, Old Permic, Hebrew, Arabic…
 */
function ownWords(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return (
    c <= 0x058f ||
    (c >= 0x1c80 && c <= 0x1c8f) ||
    (c >= 0x1d00 && c <= 0x1dbf) ||
    (c >= 0x1e00 && c <= 0x2bff) ||
    (c >= 0x2c60 && c <= 0x2c7f) ||
    (c >= 0x2de0 && c <= 0x2e7f) ||
    (c >= 0xa640 && c <= 0xa69f) ||
    (c >= 0xa720 && c <= 0xa7ff) ||
    (c >= 0xab30 && c <= 0xab6f) ||
    (c >= 0xe000 && c <= 0xf8ff) ||
    (c >= 0xfe10 && c <= 0xfe6f) ||
    (c >= 0xfff0 && c <= 0xffff) ||
    (c >= 0x1f000 && c <= 0x1fbff) ||
    c >= 0xf0000
  );
}

/**
 * Whether a symbol or a name, with letters of a foreign script (ownWords) among ordinary ones, reads as `key` (one of
 * a listed currency's readings) taking each foreign letter for any one, however many there are (review of A3-L15,
 * R-A2-3: ᗴㄒH, Jᴩㄚᑕ and ᑕᱚIᑎU, with letters no table had, are ETH, JPYC and COINU). looselyReadsAs, which counts
 * every character that is not ordinary, lets them pass once they are more than the ordinary ones. Here those of
 * the alphabets of ownWords and the signs are still counted, no more of them than the ordinary characters (a
 * Cyrillic БОГ, 🔥🔥H are not POL and ETH), and there must be an ordinary character written as one, or a letter of
 * ownWords read as one, and all of them must be where `key` has them. A foreign letter is never taken for its
 * reading in LOOKS_LIKE here: the Hebrew vav (an I) in שלו, or the Arabic alef in سلامة, makes no Hebrew or Arabic
 * word POL or COINU. Each reading of readsAs is tried, and each also without the TM or SM at its end (as registry
 * keysOf): ᗴㄒH™ is ETH too. Returns the test for each key, the readings being worked out once.
 */
export function foreignLettersReadAs(v: string): (key: string) => boolean {
  const readings: (readonly [string, string])[][] = [];
  for (const mode of READINGS) {
    const ps = parts(v, mode);
    if (!ps.some(([raw]) => !ordinary(raw) && !ownWords(raw))) continue;
    readings.push(ps);
    const end = ps.slice(-2).map((p) => p[1]).join('');
    if (ps.length >= 5 && (end === 'TM' || end === 'SM')) readings.push(ps.slice(0, -2));
  }
  return (key) => {
    const ks = Array.from(key);
    return readings.some((ps) => {
      if (ps.length !== ks.length) return false;
      let plain = 0;
      let counted = 0;
      let foreign = 0;
      for (let i = 0; i < ps.length; i++) {
        const [raw, read] = ps[i];
        if (!ordinary(raw) && !ownWords(raw)) foreign++;
        else if (!ordinary(read)) counted++;
        else if (read !== ks[i]) return false;
        else plain++;
      }
      return foreign > 0 && plain > 0 && counted <= plain;
    });
  };
}
