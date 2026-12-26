// i18n: skip-file — no words for a screen, only the ones it looks for. In every build: the AI features (development
// builds only) and, since audit A4-I1, the browser's address fields (components/browser/SearchGuard).
import { sha256 } from '@noble/hashes/sha2.js';
import { wordlist as english } from '@scure/bip39/wordlists/english.js';
import { wordlist as japanese } from '@scure/bip39/wordlists/japanese.js';

import { withoutHiddenCharacters } from './recipe';

const WORDS = new Set(english);
/** Each English list word's place in the list, from 0: the eleven bits it stands for in a phrase. */
const PLACE = new Map(english.map((w, i) => [w, i]));
const JAPANESE = new Set(japanese.map((w) => w.normalize('NFKC')));
/**
 * The English list's words by their first four letters: the standard tells every word apart by them, and a phrase is
 * often kept that way, stamped in metal (audit A2-L66). Words of three letters are kept whole.
 */
const BY_FOUR = new Map(english.filter((w) => w.length >= 4).map((w) => [w.slice(0, 4), w]));

/** A phrase has twelve words, or fifteen, eighteen, twenty-one or twenty-four. */
const PHRASE_LENGTHS = [12, 15, 18, 21, 24];
/**
 * Letters in a row, with no space, that are looked at as words run together; and how many list words they must
 * split into (as many as make a piece of a phrase, below: unseen characters between the words are taken out, which
 * runs them together).
 */
const RUN_LETTERS = 24;
const RUN_WORDS = 8;
/** Letters in a row that are looked at as a phrase's first four letters run together: twelve words of three letters at least. */
const FOURS_LETTERS = 36;
/** What is left of "1st", "2nd", "3rd", "4th" once the digits are gone: numbering, not words. */
const NUMBERING = new Set(['st', 'nd', 'rd', 'th']);
/**
 * A piece of a phrase (audit L14): this many list words close together, three in every four words, are refused
 * wherever they stand, however many there are and whatever is around them (ten words of twelve, eleven with two
 * made-up ones, half of them now and half later). The rest could be found by trying.
 */
const PIECE_WORDS = 8;
/** How far apart (in words) the list words of one piece may lie at most. */
const PIECE_SPAN = 32;
/**
 * The little words of English sentences that happen to be on the list ("you", "that", "this", "into", "then",
 * "please"…). Many everyday words are on the list, so an ordinary English sentence can be a run of list words; but
 * it has these among them, and a phrase drawn at random almost never does. A stretch of list words with more than
 * one of these in every eight reads as a sentence and is not a piece of a phrase.
 */
const SMALL_WORDS = new Set([
  'about', 'above', 'across', 'again', 'all', 'almost', 'alone', 'already', 'also', 'always', 'among', 'another', 'any', 'around', 'away', 'because',
  'before', 'behind', 'below', 'between', 'beyond', 'can', 'during', 'either', 'else', 'enough', 'few', 'have', 'inside', 'into', 'just', 'like',
  'more', 'much', 'must', 'myself', 'near', 'neither', 'never', 'next', 'nothing', 'now', 'off', 'often', 'once', 'one', 'only', 'other', 'outside',
  'over', 'own', 'please', 'rather', 'same', 'since', 'someone', 'soon', 'still', 'such', 'thank', 'that', 'then', 'there', 'they', 'this', 'together',
  'toward', 'under', 'until', 'upon', 'very', 'what', 'when', 'where', 'will', 'you', 'okay',
]);

/**
 * Whether among these words there is a piece of a phrase: `PIECE_WORDS` or more list words within `PIECE_SPAN`
 * words, three in every four of the words there, that do not read as a sentence (see SMALL_WORDS).
 */
function pieceOfPhrase(words: string[], listed: (w: string) => boolean, small: ReadonlySet<string> = new Set()): boolean {
  for (let i = 0; i < words.length; i++) {
    // (A stretch that begins with another word is no denser than the one that begins after it.)
    if (!listed(words[i])) continue;
    let count = 0;
    let smalls = 0;
    for (let j = i; j < words.length && j - i < PIECE_SPAN; j++) {
      if (!listed(words[j])) continue;
      count++;
      if (small.has(words[j])) smalls++;
      if (count >= PIECE_WORDS && count * 4 >= (j - i + 1) * 3 && smalls <= Math.floor(count / PIECE_WORDS)) return true;
    }
  }
  return false;
}

/** Whether a run of letters is made of list words and nothing else, at least `RUN_WORDS` of them. */
function runOfWords(run: string): boolean {
  // most[i]: the largest number of list words the first i letters can be cut into (-1: they cannot be).
  const most = new Array<number>(run.length + 1).fill(-1);
  most[0] = 0;
  for (let i = 0; i < run.length; i++) {
    if (most[i] < 0) continue;
    // List words have three to eight letters.
    for (let n = 3; n <= 8 && i + n <= run.length; n++) {
      if (WORDS.has(run.slice(i, i + n)) && most[i] + 1 > most[i + n]) most[i + n] = most[i] + 1;
    }
  }
  return most[run.length] >= RUN_WORDS;
}

/**
 * Whether these words, in this order, are a secret phrase by the standard's own check (its last word carries a
 * checksum): their places in the list, eleven bits each, are the phrase's entropy and then the first bits of the
 * entropy's hash, one for every three words. The same answer as validateMnemonic, which also walks the whole list on
 * every call; a long text is checked many times (audit A2-L66).
 */
function isPhrase(words: string[]): boolean {
  if (!PHRASE_LENGTHS.includes(words.length)) return false;
  const entropy = new Uint8Array((words.length / 3) * 4);
  let carry = 0;
  let bits = 0;
  let at = 0;
  for (const w of words) {
    const place = PLACE.get(w);
    if (place === undefined) return false;
    carry = (carry << 11) | place;
    bits += 11;
    for (; bits >= 8 && at < entropy.length; at++) {
      bits -= 8;
      entropy[at] = (carry >>> bits) & 0xff;
    }
    carry &= (1 << bits) - 1;
  }
  // What is left over after the entropy, the last bits of the last word, is the checksum.
  return sha256(entropy)[0] >> (8 - bits) === carry;
}

/**
 * isPhrase, remembering its answers while one text is looked at: a long text of the same few words asks about the
 * same words again and again, and the text is read twice when it has letters spelled out. (Sixteen thousand answers
 * at most, a short key each, so that a long text of different words takes no more memory than that.)
 */
function phraseCheck(): (words: string[]) => boolean {
  const answers = new Map<string, boolean>();
  return (words) => {
    if (!PHRASE_LENGTHS.includes(words.length)) return false;
    // Each word's place in the list as one character (a word not on the list is never in a phrase).
    let key = '';
    for (const w of words) {
      const place = PLACE.get(w);
      if (place === undefined) return false;
      key += String.fromCharCode(place);
    }
    let answer = answers.get(key);
    if (answer === undefined) {
      answer = isPhrase(words);
      if (answers.size < 16_384) answers.set(key, answer);
    }
    return answer;
  };
}

/**
 * Words copied row by row from a card that prints them in columns (1 to 6
 * down the left, 7 to 12 down the right): put back in the order of the
 * numbers, for two, three and four columns.
 */
function unColumned(words: string[]): string[][] {
  const out: string[][] = [];
  for (const k of [2, 3, 4]) {
    if (words.length % k) continue;
    const rows = words.length / k;
    const ordered = new Array<string>(words.length);
    words.forEach((w, i) => (ordered[(i % k) * rows + Math.floor(i / k)] = w));
    out.push(ordered);
  }
  return out;
}

/**
 * Words written with their numbers ("1. abandon", "7) ability", one per
 * line or in columns): put back in the order of the numbers, when the
 * numbers run from 1 without a gap.
 */
function byNumber(s: string, word: string): string[] | null {
  const found = new Map<number, string>();
  for (const m of s.matchAll(new RegExp(`(?:^|[^0-9])(\\d{1,2})\\s*[.):、．）:]?\\s*(${word})`, 'g'))) {
    const n = Number(m[1]);
    if (n >= 1 && !found.has(n)) found.set(n, m[2]);
  }
  const ordered: string[] = [];
  for (let n = 1; found.has(n); n++) ordered.push(found.get(n)!);
  return ordered.length >= 12 ? ordered : null;
}

/** A list word, as written or by its first four letters (audit A2-L66); null for any other word. */
function listWordOf(w: string): string | null {
  if (WORDS.has(w)) return w;
  return w.length === 4 ? (BY_FOUR.get(w) ?? null) : null;
}

/**
 * Words read, and readings checked against the standard's checksum, from each letter of a run at most, when looking
 * there for a phrase's first four letters run together (runOfFours). From its own first letter a phrase is found
 * within 63 and 16 of them, whatever is written before or after it: the most measured, for twenty-four words, on
 * 100,000 random phrases of each length; half of them need no more than 25 and 5. Each letter has its own, so letters
 * written before a phrase cannot use them up, and a long run of letters stays quick.
 */
const FOURS_TRIES = 128;
const FOURS_CHECKS = 24;

/** One way of reading letters as list words: the word read last, the letter after it, and the way before it. */
type Reading = { word: string; after: number; before: Reading | null };

/**
 * Whether a run of letters holds a phrase written as its words' first four letters with nothing between them (words
 * of three letters whole), wherever in the run it starts (audit A2-L66). Only a phrase by the standard's own check
 * (`isPhrase`) counts.
 */
function runOfFours(run: string, isPhrase: (words: string[]) => boolean): boolean {
  // The list words that begin at each letter: one by its first four letters, one of three letters whole.
  const fours = Array.from({ length: run.length }, (_, at) => BY_FOUR.get(run.slice(at, at + 4)));
  const threes = Array.from({ length: run.length }, (_, at) => (WORDS.has(run.slice(at, at + 3)) ? run.slice(at, at + 3) : undefined));
  const wordsOf = (last: Reading) => {
    const words: string[] = [];
    for (let r: Reading | null = last; r?.before; r = r.before) words.push(r.word);
    return words.reverse();
  };
  for (let start = 0; start + FOURS_LETTERS <= run.length; start++) {
    // Every way of reading k words from here before any way of reading k + 1: a phrase's words lie within its own
    // letters, so what is written after it cannot use the tries up before it is read either.
    let tries = FOURS_TRIES;
    let checks = FOURS_CHECKS;
    let ways: Reading[] = [{ word: '', after: start, before: null }];
    for (let count = 1; count <= 24 && ways.length > 0 && tries > 0 && checks > 0; count++) {
      const next: Reading[] = [];
      const read = (word: string | undefined, way: Reading, length: number) => {
        if (!word || --tries < 0) return false;
        const reading = { word, after: way.after + length, before: way };
        next.push(reading);
        return PHRASE_LENGTHS.includes(count) && --checks >= 0 && isPhrase(wordsOf(reading));
      };
      for (const way of ways) if (read(fours[way.after], way, 4) || read(threes[way.after], way, 3)) return true;
      ways = next;
    }
  }
  return false;
}

/**
 * Whether a word is made of nothing but list words by their first four letters (words of three letters whole), as each
 * group of a phrase written that way in groups is ("abanabil", "ablesoapdril").
 */
function madeOfFours(word: string): boolean {
  // ends[i]: whether the first i letters are such words.
  const ends = new Array<boolean>(word.length + 1).fill(false);
  ends[0] = true;
  for (let i = 0; i < word.length; i++) {
    if (!ends[i]) continue;
    if (BY_FOUR.has(word.slice(i, i + 4))) ends[i + 4] = true;
    if (WORDS.has(word.slice(i, i + 3))) ends[i + 3] = true;
  }
  return ends[word.length];
}

/** Katakana read as hiragana: the Japanese list is written in hiragana (audit A2-L66). */
const asHiragana = (s: string) => s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/**
 * The Japanese list's words in a text, in order (audit A2-L66): each run of hiragana (katakana read as hiragana) is
 * cut into as many list words as it holds, written apart or run together; what is left over between them stands as
 * one other word. Anything that is not hiragana sets words apart.
 */
function japaneseWordsOf(s: string): string[] {
  const out: string[] = [];
  for (const run of asHiragana(s).split(/[^\u3040-\u309f]+/)) {
    const chars = Array.from(run);
    // most[i]: the most list words the first i characters hold; from[i]: where the word or left-over character that
    // ends at i begins; isWord[i]: whether it is a word.
    const most = new Array<number>(chars.length + 1).fill(-1);
    const from = new Array<number>(chars.length + 1).fill(0);
    const isWord = new Array<boolean>(chars.length + 1).fill(false);
    most[0] = 0;
    for (let i = 0; i < chars.length; i++) {
      if (most[i] > most[i + 1]) [most[i + 1], from[i + 1], isWord[i + 1]] = [most[i], i, false];
      // The list's words have three to seven characters.
      for (let n = 3; n <= 7 && i + n <= chars.length; n++) {
        if (most[i] + 1 > most[i + n] && JAPANESE.has(chars.slice(i, i + n).join(''))) [most[i + n], from[i + n], isWord[i + n]] = [most[i] + 1, i, true];
      }
    }
    const pieces: string[] = [];
    let left = '';
    for (let i = chars.length; i > 0; i = from[i]) {
      if (!isWord[i]) {
        left = chars[i - 1] + left;
        continue;
      }
      if (left) pieces.push(left);
      left = '';
      pieces.push(chars.slice(from[i], i).join(''));
    }
    if (left) pieces.push(left);
    out.push(...pieces.reverse());
  }
  return out;
}

/**
 * Whether a text holds a secret phrase, or only a piece of one (pieceOfPhrase): ordinary words that happen to be on the
 * list, a search of eight nouns say, look like a piece too (audit A4, J01). `isPhrase`: the standard's own check,
 * remembering its answers for this text (phraseCheck).
 */
function looksLikePhrase(s: string, isPhrase: (words: string[]) => boolean): 'phrase' | 'piece' | null {
  const words = s.split(/[^a-z]+/).filter((w) => w.length > 1 && !NUMBERING.has(w));
  const listed = words.map((w) => WORDS.has(w));
  // Each word as a list word, also when written as its first four letters (audit A2-L66); null for any other word.
  // Only where the standard's own check follows: four letters say little until a checksum agrees.
  const asListed = words.map(listWordOf);

  // Twelve (or more) list words in a row that are a phrase by the standard's own check: its last word carries a
  // checksum, which chance passes one time in sixteen and a real phrase always. (Words about tokens are thick
  // on the list: "coin", "vault", "claim", "reward", "amount". A dozen of them in a row is not yet a phrase.)
  for (let end = 0, row = 0; end < words.length; end++) {
    row = asListed[end] ? row + 1 : 0;
    for (const n of PHRASE_LENGTHS) {
      if (row < n) continue;
      const window = asListed.slice(end - n + 1, end + 1) as string[];
      // In order, or copied row by row from a card printed in columns.
      if (isPhrase(window) || unColumned(window).some(isPhrase)) return 'phrase';
    }
  }
  // Numbered, in whatever order the numbers stand.
  const numbered = byNumber(s, '[a-z]+')?.map((w) => listWordOf(w) ?? w);
  if (numbered && PHRASE_LENGTHS.some((n) => numbered.length >= n && isPhrase(numbered.slice(0, n)))) return 'phrase';
  // A phrase with one other word somewhere in it ("…, and the last one is …"): the words around it are a phrase by
  // the standard's own check, which chance passes one time in sixteen and a real phrase always.
  for (const n of PHRASE_LENGTHS) {
    for (let start = 0; start + n + 1 <= words.length; start++) {
      const window = words.slice(start, start + n + 1);
      const others = window.filter((w) => !WORDS.has(w));
      if (others.length === 1 && isPhrase(window.filter((w) => WORDS.has(w)))) return 'phrase';
      // With words written as their first four letters (audit A2-L66): the other word is then the one that is a list
      // word neither way; or, when it is one either way too ("them", "this", "abandon") and every word but one has four
      // letters at most, as the phrase's do, any one of them. (One other word that begins a list word among whole
      // words, "them", is the check just above.)
      if (others.length > 1) {
        const known = asListed.slice(start, start + n + 1).filter((w): w is string => w !== null);
        if (known.length === n && isPhrase(known)) return 'phrase';
        // Any one of them for twelve words only: each length more would cost as much again on a long text of such
        // words, and a longer phrase with one word put in holds so many stretches of twelve with one word over that
        // one of them nearly always passes the checksum too. (Leaving out the first or the last is the
        // twelve-in-a-row check above.)
        if (n === 12 && known.length === n + 1 && window.filter((w) => w.length <= 4).length >= n) {
          for (let left = 1; left < n; left++) if (isPhrase([...known.slice(0, left), ...known.slice(left + 1)])) return 'phrase';
        }
      }
    }
  }
  // The whole text is a phrase but for one word (mistyped, left out, or one too many): nothing else is written.
  const count = listed.filter(Boolean).length;
  const distinct = new Set(words.filter((_, i) => listed[i])).size;
  if (PHRASE_LENGTHS.some((n) => Math.abs(words.length - n) <= 1 && count >= n - 1 && count >= words.length - 1 && distinct >= n - 1)) return 'phrase';
  // Words run together without spaces; or their first four letters run together (audit A2-L66).
  if (words.some((w) => (w.length >= RUN_LETTERS && runOfWords(w)) || (w.length >= FOURS_LETTERS && runOfFours(w, isPhrase)))) return 'phrase';
  // The first four letters run together in groups too, two or more words to a group, the groups set apart by spaces,
  // dashes, numbers or line ends: words made of nothing but such letters, one after another, are read as one run. Only
  // such words: the letters of a long word of other letters beside them (a name in code, written together) are not
  // read on into theirs.
  let group: string[] = [];
  for (const w of [...words, '']) {
    if (w && madeOfFours(w)) {
      group.push(w);
      continue;
    }
    const run = group.join('');
    if (group.length > 1 && run.length >= FOURS_LETTERS && runOfFours(run, isPhrase)) return 'phrase';
    group = [];
  }
  // A piece of a phrase, wherever it stands (audit L14); a whole one's length in a row is no mere piece.
  let piece = pieceOfPhrase(words, (w) => WORDS.has(w), SMALL_WORDS);
  if (piece && listed.some((_, i) => i + 12 <= listed.length && listed.slice(i, i + 12).every(Boolean))) return 'phrase';

  // The Japanese word list: twelve of its words in a row, set apart by spaces, Japanese commas or dots, or numbers;
  // or a piece of a phrase; or numbered, in whatever order. Then the same again with katakana read as hiragana and
  // the words set apart by anything or run together (audit A2-L66).
  for (const japaneseWords of [s.split(/[\s、・,，.．:：)）(（\d]+/).filter(Boolean), japaneseWordsOf(s)]) {
    let japaneseRow = 0;
    for (const w of japaneseWords) {
      japaneseRow = JAPANESE.has(w) ? japaneseRow + 1 : 0;
      if (japaneseRow >= 12) return 'phrase';
    }
    piece ||= pieceOfPhrase(japaneseWords, (w) => JAPANESE.has(w));
  }
  const numberedKana = [s, asHiragana(s)].some((t) => {
    const kana = byNumber(t, '[\\u3040-\\u309f\\u30fc]+');
    return !!kana && kana.filter((w) => JAPANESE.has(w)).length >= 12;
  });
  return numberedKana ? 'phrase' : piece ? 'piece' : null;
}

/**
 * Whether 64 or so hex characters could be a key. A key is random: it has
 * letters among its digits (a long decimal number is not one), and no long
 * run of one character (a padded word of call data, or "ff…ff", is not one).
 */
const couldBeKey = (hex: string) => hex.replace(/[0-9]/g, '').length >= 8 && !/(.)\1{11}/.test(hex);

function looksLikeKey(s: string): boolean {
  // Written plainly, on its own or inside a longer message; a few characters may have been lost or doubled in copying.
  for (const m of s.matchAll(/(?:^|[^0-9a-f])(?:0x)?([0-9a-f]{60,66})(?![0-9a-f])/g)) if (couldBeKey(m[1])) return true;

  // Written in groups: runs of hex of one size (two, four, eight, sixteen or thirty-two characters), each perhaps
  // behind its own "0x", set apart by a little that is neither letter nor digit (spaces, line ends, dashes of any
  // kind, dots in the middle, commas). Whatever stands before or after the groups does not matter.
  const runs = [...s.matchAll(/(?:0x)?([0-9a-f]+)/g)].map((m) => ({ hex: m[1], start: m.index, end: m.index + m[0].length }));
  for (const size of [2, 4, 8, 16, 32]) {
    const need = 64 / size;
    let chain: string[] = [];
    let last = -1;
    for (const r of runs) {
      const gap = last < 0 ? '' : s.slice(last, r.start);
      // A colon is left out: addresses of machines are written in fours with colons.
      const joins = last >= 0 && gap.length >= 1 && gap.length <= 3 && /^[^0-9a-z:]+$/.test(gap);
      if (r.hex.length !== size) {
        chain = [];
        last = -1;
        continue;
      }
      chain = joins ? [...chain, r.hex] : [r.hex];
      last = r.end;
      if (chain.length >= need && couldBeKey(chain.slice(-need).join(''))) return true;
    }
  }
  // In pieces of any lengths (lines of 22, 22 and 20; groups of five with a short one at the end): whole runs of hex,
  // set apart by a little that is neither letter nor digit, that come to a key's length together. A key is random,
  // so its digits are many as well as its letters (words that happen to be hex, "add a fee", are not).
  // (Not a colour, "#a1b2c3", and not an id of the usual shape, 8-4-4-4-12 with its version and variant.)
  const ids = [...s.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g)].map((m) => [m.index, m.index + m[0].length]);
  const inId = (at: number) => ids.some(([a, b]) => at >= a && at < b);
  const whole = runs.filter((r) => !/[0-9a-z#]/.test(s[r.start - 1] ?? '') && !/[0-9a-z]/.test(s[r.end] ?? '') && !inId(r.start));
  for (let i = 0; i < whole.length; i++) {
    let joined = whole[i].hex;
    for (let j = i + 1; j < whole.length && joined.length < 60; j++) {
      const gap = s.slice(whole[j - 1].end, whole[j].start);
      if (!(gap.length >= 1 && gap.length <= 3 && /^[^0-9a-z:]+$/.test(gap))) break;
      joined += whole[j].hex;
      if (joined.length >= 60 && joined.length <= 66 && couldBeKey(joined) && joined.replace(/[a-f]/g, '').length >= 8) return true;
    }
  }
  // In two, three or four large pieces with other words between them (also over several messages). A piece in the
  // shape of an id (the dashless kind, with its version and variant where they stand) is not counted.
  const isId = (hex: string) => hex.length === 32 && /^[1-8]$/.test(hex[12]) && /^[89ab]$/.test(hex[16]);
  for (const size of [16, 32]) {
    const pieces = runs.filter((r) => r.hex.length === size && !isId(r.hex)).map((r) => r.hex);
    for (let i = 0; i + 64 / size <= pieces.length; i++) {
      const parts = pieces.slice(i, i + 64 / size);
      // (The same id written twice, a link and its text say, is not two halves of a key.)
      if (new Set(parts).size === parts.length && couldBeKey(parts.join(''))) return true;
    }
  }
  // As the 32 bytes written out as numbers ("[1, 35, 69, …]"): thirty-two numbers up to 255 in a row, of many values.
  const nums = [...s.matchAll(/\d{1,3}/g)].map((m) => ({ n: Number(m[0]), start: m.index, end: m.index + m[0].length }));
  for (let i = 0, row = 1; i < nums.length; i++) {
    const joins = i > 0 && nums[i].n <= 255 && nums[i - 1].n <= 255 && /^\s*[,;]?\s*$/.test(s.slice(nums[i - 1].end, nums[i].start)) && s.slice(nums[i - 1].end, nums[i].start).length > 0;
    row = joins ? row + 1 : 1;
    if (row >= 32 && new Set(nums.slice(i - 31, i + 1).map((x) => x.n)).size >= 8) return true;
  }
  return false;
}

/**
 * Whether a piece of text looks like a private key or a secret phrase.
 * Text that an extension gathers ends up in a transaction, which is public
 * for ever, and what is typed to an AI goes to the AI company: neither is
 * a place for the wallet's secrets, whatever a screen or an AI may ask for.
 *
 * A key: 64 hex characters, also in full-width letters, in groups, over
 * several lines, with unseen characters in between, or a few characters
 * short or long. Not an address (40 characters), not a long decimal
 * number, not a padded word of call data. A transaction's hash cannot be
 * told from a key and is caught too.
 *
 * A phrase: twelve or more words of the secret-phrase list in a row that
 * pass the standard's own check (twelve in a row, for the Japanese list);
 * such a phrase with one other word in it; a text that is a phrase but for
 * one word; the words run together without spaces; or a piece of a phrase:
 * eight or more list words close together (three in every four words) that
 * do not read as an English sentence, wherever they stand. Also each word
 * written as its first four letters (apart, run together, or run together
 * in groups), the letters spelled out one by one, and the Japanese list in
 * katakana or run together (audit A2-L66).
 *
 * Ordinary sentences are hardly ever caught, though many everyday words
 * are on the list ("you", "any", "amount", "claim", "reward"); a list of
 * such words with nothing between them (field names, terse notes) can be.
 */
export function looksLikeSecret(text: string): boolean {
  const s = plain(text);
  return looksLikeKey(s) || holdsPhrase(s) !== null;
}

/**
 * Which of them it looks like, or null: a phrase first, then a key, then a mere piece of a phrase, for a text that has
 * more than one. A key's shape is also a transaction's number (audit A4-I1), and a piece may be ordinary words (J01),
 * so what is done about those may differ.
 */
export function secretKind(text: string): 'phrase' | 'key' | 'piece' | null {
  const s = plain(text);
  const words = holdsPhrase(s);
  return words === 'phrase' ? words : looksLikeKey(s) ? 'key' : words;
}

/**
 * The text as both checks read it. Full-width letters and digits (a Japanese keyboard's 全角英数) are the same key or
 * phrase, and characters that are not seen do not break one up.
 */
const plain = (text: string) => withoutHiddenCharacters(text.normalize('NFKC').replace(/\n/g, ' ')).toLowerCase();

function holdsPhrase(s: string): 'phrase' | 'piece' | null {
  // Letters spelled out one by one, set apart by a space or a mark or two ("a b a n d o n", "a-b-a-n-d-o-n", "a, b, a,
  // n…"), are read as the words they make (audit A2-L66): three letters at least, as list words have ("e.g." is left).
  const spelled = s.replace(/\b[a-z](?:[^a-z0-9]{1,2}[a-z]\b)+/g, (m) => (m.replace(/[^a-z]/g, '').length >= 3 ? m.replace(/[^a-z]/g, '') : m));
  const isPhrase = phraseCheck();
  const found = looksLikePhrase(s, isPhrase);
  if (found === 'phrase' || spelled === s) return found;
  return looksLikePhrase(spelled, isPhrase) ?? found;
}

/**
 * Whether text holds something shaped like an API key ("sk-…": a short
 * prefix, then a long run of letters, digits, - and _, with digits and
 * capitals in it as generated keys have). Typed into a conversation, such
 * a key would be sent to the AI company and stay in the conversation.
 */
export function looksLikeApiKey(text: string): boolean {
  for (const m of text.normalize('NFKC').matchAll(/(?:^|[^A-Za-z0-9])(?:sk|pk|rk|xox[abp]|ghp|gho)[-_]([A-Za-z0-9_-]{20,})/g)) {
    const tail = m[1];
    const digits = tail.replace(/[^0-9]/g, '').length;
    if (tail.length >= 40 || (digits >= 2 && /[A-Z]/.test(tail) && /[a-z]/.test(tail))) return true;
  }
  return false;
}
