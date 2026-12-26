import { entropyToMnemonic, validateMnemonic } from '@scure/bip39';
import { wordlist as english } from '@scure/bip39/wordlists/english.js';
import { wordlist as japanese } from '@scure/bip39/wordlists/japanese.js';

import { looksLikeApiKey, looksLikeSecret } from '../secretLike';

// Public test material only: a phrase made from the entropy of a published test vector of the standard, the
// well-known development phrase, and a key made of a repeated pattern.
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16)));
const PHRASE = entropyToMnemonic(bytes('9e885d952ad362caeb4efe34a8e91bd2'), english);
const WORDS = PHRASE.split(' ');
const LONG = entropyToMnemonic(bytes('9e885d952ad362caeb4efe34a8e91bd29e885d952ad362caeb4efe34a8e91bd2'), english);
/** Phrases of the other lengths, from the first 20, 24 or 28 bytes of the same entropy. */
const ofBytes = (n: number) => entropyToMnemonic(bytes('9e885d952ad362caeb4efe34a8e91bd29e885d952ad362caeb4efe34a8e91bd2'.slice(0, n * 2)), english);
const KEY = '0123456789abcdef'.repeat(4);
/** Also made up, with four different parts: a key's halves or quarters are never the same as each other. */
const MIXED = '0123456789abcdef' + 'fedcba9876543210' + '02468ace13579bdf' + 'f0e1d2c3b4a59687';
const wide = (s: string) => Array.from(s, (c) => (c >= '!' && c <= '~' ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c === ' ' ? '\u3000' : c)).join('');
const groups = (n: number) => KEY.match(new RegExp(`.{${n}}`, 'g'))!;
/** Cut into pieces of these lengths, in order. */
const pieces = (text: string, ...lengths: number[]) => lengths.map((n, i) => text.slice(lengths.slice(0, i).reduce((a, b) => a + b, 0), lengths.slice(0, i + 1).reduce((a, b) => a + b, 0)));
/** Read row by row from a card that prints the words in `k` columns. */
const rowByRow = (words: string[], k: number) => {
  const rows = words.length / k;
  return Array.from({ length: words.length }, (_, i) => words[(i % k) * rows + Math.floor(i / k)]);
};
const JA = entropyToMnemonic(bytes('9e885d952ad362caeb4efe34a8e91bd2'), japanese).normalize('NFKC').split(/\s+/);
/** Each word by its first four letters, as phrases are often kept (stamped in metal). */
const fours = (words: string[]) => words.map((w) => w.slice(0, 4));
/** Run together in groups of `k`, the groups set apart by `between`. */
const inGroups = (words: string[], k: number, between = ' ') => Array.from({ length: Math.ceil(words.length / k) }, (_, i) => words.slice(i * k, i * k + k).join('')).join(between);
const katakana = (s: string) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));

it('the phrase used here has twelve different words', () => {
  expect(new Set(WORDS).size).toBe(12);
});

describe('telling a secret phrase', () => {
  it.each([
    ['as it is', PHRASE],
    ['in capitals', PHRASE.toUpperCase()],
    ['in full-width letters', wide(PHRASE)],
    ['one word per line', WORDS.join('\n')],
    ['set apart by tabs and commas', WORDS.join(',\t')],
    ['numbered', WORDS.map((w, i) => `${i + 1}. ${w}`).join(' ')],
    ['numbered 1st, 2nd…', WORDS.map((w, i) => `${i + 1}${['st', 'nd', 'rd'][i] ?? 'th'}: ${w}`).join(' ')],
    ['with a word in between', [...WORDS.slice(0, 6), 'and', ...WORDS.slice(6)].join(' ')],
    ['with "and" before the last word, inside a sentence', `so my words are ${[...WORDS.slice(0, 11), 'and', WORDS[11]].join(' ')} is that right`],
    ['with one word mistyped', WORDS.map((w, i) => (i === 4 ? `${w}x` : w)).join(' ')],
    ['eleven of the twelve words', WORDS.slice(0, 11).join(' ')],
    ['run together without spaces', WORDS.join('')],
    ['inside a sentence', `my words are ${PHRASE} please keep them`],
    ['twenty-four words', LONG],
    ['fifteen words', ofBytes(20)],
    ['eighteen words', ofBytes(24)],
    ['twenty-one words', ofBytes(28)],
    ['with a character that is not seen inside a word', PHRASE.replace('a', 'a\u200b').replace('e', 'e\u00ad')],
    ['the well-known development phrase, which repeats one word', 'test test test test test test test test test test test junk'],
    ['from the Japanese word list', japanese.slice(100, 112).join('\u3000')],
    ['Japanese list, with Japanese commas', JA.join('、')],
    ['Japanese list, with middle dots', JA.join('・')],
    ['Japanese list, with commas', JA.join(', ')],
    ['Japanese list, numbered', JA.map((w, i) => `${i + 1}. ${w}`).join(' ')],
    ['Japanese list, numbered with no space', JA.map((w, i) => `${i + 1}.${w}`).join('')],
    ['Japanese list, numbered, one per line', JA.map((w, i) => `${i + 1}）${w}`).join('\n')],
    ['copied row by row from a card in two columns, after a few words', `here is my backup: ${rowByRow(WORDS, 2).join(' ')}`],
    ['copied row by row from a card in three columns', rowByRow(LONG.split(' '), 3).join(' ')],
    ['numbered, copied row by row from a card in two columns', rowByRow(WORDS.map((w, i) => `${i + 1}. ${w}`), 2).join('\n')],
    // A piece of a phrase (audit L14): the rest could be found by trying.
    ['ten of the twelve words', WORDS.slice(1, 11).join(' ')],
    ['ten words, numbered', WORDS.slice(0, 10).map((w, i) => `${i + 1}. ${w}`).join(' ')],
    ['the first and last written as qq and zz', ['qq', ...WORDS.slice(1, 11), 'zz'].join(' ')],
    ['eleven words with two made-up ones', [...WORDS.slice(0, 5), 'qq', ...WORDS.slice(5, 11), 'zz'].join(' ')],
    ['eight words inside a sentence', `for the check my words are ${WORDS.slice(2, 10).join(' ')} thanks`],
    ['eight words with unseen characters between them', WORDS.slice(0, 8).join('\u200b')],
    ['ten words from the Japanese list', JA.slice(0, 10).join('、')],
    // A list of list words with nothing between them cannot be told from a piece of a phrase: refused too.
    ['a terse note made only of list words', 'stake coin, lock one year, claim reward monthly, exit early only when price crash'],
    ['the names of fields', '{"owner":"0x1","token":"0x2","amount":"5","price":"7","fee":"1","limit":"9","order":"3","type":"x","core":"y","unit":"z"}'],
  ])('%s', (_name, text) => {
    expect(looksLikeSecret(text)).toBe(true);
  });

  it.each([
    ['Japanese', 'ありがとう、また明日。金庫に100 JPYCを預ける機能を作ってください'],
    ['a plain request', 'can you make this for the vault that lets people put their coins into it and take them out again later'],
    ['everyday words that happen to be on the list', 'you can use any open source library you want and it will just work with your own code, test it once'],
    // Terse instructions about tokens are thick with list words (coin, vault, claim, reward, amount…).
    ['a terse instruction', 'Please swap half my coin into the stable token, then deposit that amount into this vault, and claim any reward once a week'],
    ['half a phrase', WORDS.slice(0, 6).join(' ')],
    // Ordinary English sentences are thick with list words too, but have the little words of a sentence among them.
    ['a request in English', 'I want to build a simple function that sends my tokens to a friend every month, can you help me with that'],
    ['a question in English', 'what does this function return, is it the balance or the share price, and how many decimals does it use'],
    ['a short instruction', 'add a step that approves the router and then swaps exactly the amount I enter for the other token'],
    ['a terse note with a few small words', 'swap usdc for eth, then stake eth, then claim reward, then repeat monthly forever'],
    ['one long word', 'pneumonoultramicroscopicsilicovolcanoconiosis'],
  ])('leaves alone: %s', (_name, text) => {
    expect(looksLikeSecret(text)).toBe(false);
  });
});

describe('telling a secret phrase in shapes made to slip past (A2-L66)', () => {
  it.each([
    ['each word by its first four letters', fours(WORDS).join(' ')],
    ['first four letters, with commas', fours(WORDS).join(', ')],
    ['first four letters, in capitals', fours(WORDS).join(' ').toUpperCase()],
    ['first four letters, numbered', fours(WORDS).map((w, i) => `${i + 1}. ${w}`).join(' ')],
    ['first four letters, numbered, the last first', fours(WORDS).map((w, i) => `${i + 1}. ${w}`).reverse().join(' ')],
    ['first four letters, with one other word in them', [...fours(WORDS).slice(0, 6), 'and', ...fours(WORDS).slice(6)].join(' ')],
    ['first four letters, run together, with letters before and after', `zz${fours(WORDS).join('')}q`],
    // Letters before the phrase that read as list words in many ways ("endless", or "end" and then "lend" again and
    // again) do not use up the looking at the phrase's own letters.
    ['first four letters, run together after letters that read as list words', `${'endl'.repeat(80)}${fours(WORDS).join('')}`],
    ['twenty-four words by their first four letters, run together after the same', `${'endl'.repeat(80)}${fours(LONG.split(' ')).join('')}`],
    // Run together in groups, each shorter than a run looked at alone.
    ['first four letters, run together in twos', inGroups(fours(WORDS), 2)],
    ['first four letters, run together in threes, set apart by dashes', inGroups(fours(WORDS), 3, '-')],
    ['first four letters, run together six to a line', inGroups(fours(WORDS), 6, '\n')],
    ['first four letters, run together in twos, numbered', inGroups(fours(WORDS), 2).split(' ').map((g, i) => `${i + 1}) ${g}`).join(' ')],
    ['first four letters, run together in twos, inside a sentence', `please keep ${inGroups(fours(WORDS), 2)} for me`],
    ['twenty-four words by their first four letters, run together in eights', inGroups(fours(LONG.split(' ')), 8)],
    ['twenty-four words by their first four letters', fours(LONG.split(' ')).join(' ')],
    ['fifteen words by their first four letters', fours(ofBytes(20).split(' ')).join(' ')],
    ['eighteen words by their first four letters', fours(ofBytes(24).split(' ')).join(' ')],
    ['twenty-one words by their first four letters', fours(ofBytes(28).split(' ')).join(' ')],
    // The other word is itself a list word, or begins one, by its first four letters ("them" is "theme").
    ['first four letters, with a word that begins a list word in them', [...fours(WORDS).slice(0, 3), 'them', ...fours(WORDS).slice(3)].join(' ')],
    ['first four letters, with a list word in them', [...fours(WORDS).slice(0, 9), 'next', ...fours(WORDS).slice(9)].join(' ')],
    ['first four letters, with a long list word in them', [...fours(WORDS).slice(0, 6), 'abandon', ...fours(WORDS).slice(6)].join(' ')],
    ['spelled out letter by letter', WORDS.map((w) => w.split('').join(' ')).join(', ')],
    ['spelled out letter by letter, with dashes', WORDS.map((w) => w.split('').join('-')).join(' ')],
    ['spelled out letter by letter, with dots, the words set apart by slashes', WORDS.map((w) => w.split('').join('.')).join(' / ')],
    ['spelled out letter by letter, with commas', WORDS.map((w) => w.split('').join(', ')).join(' / ')],
    ['Japanese list, run together', JA.join('')],
    ['Japanese list, in katakana', katakana(JA.join('\u3000'))],
    ['Japanese list, in katakana run together', katakana(JA.join(''))],
    ['Japanese list, with dashes between and kana before and after', `あ${JA.join('-')}です`],
    ['ten words from the Japanese list, run together', JA.slice(0, 10).join('')],
  ])('%s', (_name, text) => {
    expect(looksLikeSecret(text)).toBe(true);
  });

  it.each([
    // Everyday words whose first four letters begin a list word ("some", "them", "than", "part", "memo", "sent").
    ['everyday words that begin list words', 'Some of them sent more than part of the memo they wrote, then kept the rest for the next time.'],
    ['a sentence thick with list words', "Sends the same bytes to every RPC of the network at once (the owner's own first, when there is one): one that takes them is enough."],
    ['a note in hiragana', 'きょうは あさひが とても きれいでした。また あした あそぼうね'],
    ['a list of katakana words', 'トークン・アドレス・ネットワーク・コントラクト・レシピ・ウォレット・ブラウザ・シート・スワイプ・メニュー・クーポン・レジ'],
    // Lists of amounts and of list words with short tags: the forms held for the owner (numbers, made-up words between) are not looked for.
    ['a line of amounts', '今月の送金: 492.73、1839.12、222.87、1762.90、958.28、975.90、267.57、883.93 JPYC'],
    ['twelve ids in no order', '1745 203 1988 64 1500 877 1320 455 1010 1999 312 760'],
    ['a budget', 'rent 80k yen, food 40k yen, water 3k yen, phone 9k yen, travel 20k yen, gift 5k yen, book 2k yen, music 1k yen'],
    ['directions', 'north 3km, east 2km, south 4km, west 1km, north 2km, east 5km, south 1km, west 3km'],
    // Single letters set apart by marks, which the spelled-out reading joins.
    ['single letters with marks between them', 'e.g. option a, b or c; see the U.S.A. and A-Z lists, the Q&A and R&D notes, a/b tests and x-y-z axes'],
    // A name in code, written together, after words that begin list words: read on from them into it, its letters
    // would pass the checksum ("…ill pass test any shop can regi ster some one else stil"); only words made of nothing
    // but such letters are read as one run.
    ['a name in code written together, after words that begin list words', 'Both runs will pass test_anyShopCanRegisterSomeoneElsesTillWithoutConsent after the change.'],
  ])('leaves alone: %s', (_name, text) => {
    expect(looksLikeSecret(text)).toBe(false);
  });

  it('reads the checksum as the standard does', () => {
    // Twelve words by their first four letters with one other word among them, the last word each of 96 list words in
    // turn: refused exactly when the standard's own check (validateMnemonic) passes.
    let phrases = 0;
    for (let i = 0; i < 96; i++) {
      const words = [...WORDS.slice(0, 11), english[i * 21]];
      const isPhrase = validateMnemonic(words.join(' '), english);
      if (isPhrase) phrases++;
      expect(looksLikeSecret([...fours(words.slice(0, 6)), 'and', ...fours(words.slice(6))].join(' '))).toBe(isPhrase);
    }
    expect(phrases).toBeGreaterThan(0);
  });

  it('still tells the Japanese shapes it told before, read the old way as well as the new', () => {
    // Numbered, with a katakana letter after each word; nine words with fillers of mixed letters between them.
    expect(looksLikeSecret(JA.map((w, i) => `${i + 1}. ${w}カ`).join(' '))).toBe(true);
    expect(looksLikeSecret([...JA.slice(0, 3), 'あ漢い', ...JA.slice(3, 6), 'う字え', ...JA.slice(6, 9), 'お文か'].join('、'))).toBe(true);
  });

  it('is quick on letters that read as list words in many ways, also several runs of them, and on repeated short words', () => {
    // Each "endl" reads as "endless", or as "end" and then "lend" again and again; no stretch of them is a phrase. "them"
    // is "theme" by its first four letters. The longest text of a recipe's field, and three runs in one.
    const started = Date.now();
    expect(looksLikeSecret('endl'.repeat(250))).toBe(false);
    expect(looksLikeSecret(Array(3).fill('endl'.repeat(83)).join(' '))).toBe(false);
    expect(looksLikeSecret('them '.repeat(200))).toBe(false);
    // The same letters in groups, read as one run (A2-L66 review).
    expect(looksLikeSecret('endlendl '.repeat(110))).toBe(false);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('telling a private key', () => {
  it.each([
    ['as it is', KEY],
    ['behind 0x', `0x${KEY}`],
    ['in capitals', KEY.toUpperCase()],
    ['in full-width characters', wide(KEY)],
    ['inside a message', `鍵は ${KEY} です`],
    ['in groups of four', groups(4).join(' ')],
    ['in groups of eight with dashes', groups(8).join('-')],
    ['with the long dash a phone makes of two short ones', groups(8).join('—')],
    ['with Japanese marks between the groups', groups(16).join('・')],
    ['with Japanese commas', groups(16).join('、')],
    ['over two lines', `${KEY.slice(0, 32)}\n${KEY.slice(32)}`],
    ['with 0x before each group', groups(16).map((g) => `0x${g}`).join(' ')],
    ['in groups, after a date', `2026/12/05 ${groups(4).join(' ')}`],
    ['in groups, after a number', `block 123456789 ${groups(8).join(' ')} 1000000`],
    ['with an unseen character in the middle', `${KEY.slice(0, 20)}\u200b${KEY.slice(20)}`],
    ['one character short', KEY.slice(1)],
    ['two characters too long', `ab${KEY}`],
    ['twice, with a space', `${KEY} ${KEY}`],
    ['in two halves with a word between', `${MIXED.slice(0, 32)} and ${MIXED.slice(32)}`],
    ['in four parts with other words between', MIXED.match(/.{16}/g)!.map((g, i) => `part ${i + 1}: ${g}`).join('. ok. ')],
    ['over three uneven lines', pieces(KEY, 22, 22, 20).join('\n')],
    ['over two lines of 40 and 24', pieces(KEY, 40, 24).join('\n')],
    ['0x and two uneven lines', `0x${pieces(KEY, 34, 30).join('\n')}`],
    ['in groups of five', `${KEY.match(/.{1,5}/g)!.join(' ')}`],
    ['in groups of six', `${KEY.match(/.{1,6}/g)!.join(' ')}`],
    ['as 32 numbers', `[${KEY.match(/../g)!.map((b) => parseInt(b, 16)).join(', ')}]`],
  ])('%s', (_name, text) => {
    expect(looksLikeSecret(text)).toBe(true);
  });

  it.each([
    ['an address', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'],
    ['two addresses', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8 と 0x90F79bf6EB2c4f870365E785982E1f101E93b906'],
    ['two addresses on two lines', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8\n0x90F79bf6EB2c4f870365E785982E1f101E93b906'],
    ['the largest number a contract takes', (2n ** 256n - 1n).toString()],
    ['the same in hex', `0x${'f'.repeat(64)}`],
    ['a list of numbers', Array.from({ length: 40 }, (_, i) => 1000 + i).join(', ')],
    ['call data in one piece', `0xa9059cbb${'0'.repeat(24)}70997970c51812dc3a010c7d01b50e0d17dc79c8${'0'.repeat(63)}5`],
    ['call data one word per line', `0xa9059cbb\n${'0'.repeat(24)}70997970c51812dc3a010c7d01b50e0d17dc79c8\n${'0'.repeat(63)}5`],
    ['two ids of the usual shape', '3f2504e0-4f89-11d3-9a0c-0305e82c3301 6ba7b810-9dad-11d1-80b4-00c04fd430c8'],
    ['a list of colours', '#aabbcc #ddeeff #a1b2c3 #d4e5f6 #abcdef #fedcba #0a1b2c #3d4e5f #6a7b8c #9d0e1f #a0b1c2'],
    ['two addresses of machines', '2001:0db8:85a3:0000:0000:8a2e:0370:7334 fe80:0000:0000:0000:0202:b3ff:fe1e:8329'],
    ['a short hex id', '0xdeadbeefcafe'],
    ['two ids of the usual shape, without dashes', 'request ids 3f2504e04f8911d39a0c0305e82c3301 and 6ba7b8109dad11d180b400c04fd430c8'],
    ['everyday words that happen to be hex', 'add a fee to the cafe, then feed the dead bee a bead and face the decade ahead, a babe faced a cab'],
    ['a list of small numbers of few kinds', Array.from({ length: 40 }, (_, i) => i % 3).join(', ')],
    ['the same id twice, as a link and its text', 'see [eb114294efbcd5adb1944c9f3cb5feda](https://example.org/eb114294efbcd5adb1944c9f3cb5feda) for more'],
  ])('leaves alone: %s', (_name, text) => {
    expect(looksLikeSecret(text)).toBe(false);
  });

  it('cannot tell a transaction\'s hash from a key, and catches it', () => {
    expect(looksLikeSecret('0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060')).toBe(true);
  });

  it('is quick on a long text', () => {
    const started = Date.now();
    looksLikeSecret(`${'lorem ipsum dolor sit amet '.repeat(400)}${'ab12'.repeat(2500)}`);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('telling an API key', () => {
  it('sees keys as they are generated, and not ordinary words behind the same letters', () => {
    expect(looksLikeApiKey(`sk-ant-api03-${'t'.repeat(40)}`)).toBe(true);
    expect(looksLikeApiKey(`my key is sk-proj-${'A1b2'.repeat(10)} ok`)).toBe(true);
    expect(looksLikeApiKey(wide(`sk-ant-api03-${'Ab3x'.repeat(10)}`))).toBe(true);
    expect(looksLikeApiKey('sk-ant-••••wxyz')).toBe(false);
    expect(looksLikeApiKey('/sk-something-long-with-hyphens-here')).toBe(false);
    expect(looksLikeApiKey('pk_user_account_identifier_value')).toBe(false);
    expect(looksLikeApiKey('task-list-of-things-to-do-before-the-weekend')).toBe(false);
    expect(looksLikeApiKey('APIキーはどこで作れますか？')).toBe(false);
  });
});
