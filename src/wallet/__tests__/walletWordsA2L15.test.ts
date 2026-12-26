/**
 * A2-L15 (docs/security/AUDIT_2026-12-11.md): the D64 filter (speaksAsWallet), which site timers, in-app notices,
 * the notice history and the names pages give themselves all go through, let a listed word through when one letter
 * was a lookalike its table did not have ("EtһPay"), when 一 stood for the long mark ("シ一ド"), or when the word was
 * written in other kana ("ひみつのことば"). From the PoC (docs/security/poc/2026-12-11/tests/F12-02-code/
 * walletWords.test.ts), the expectations turned; ordinary text, Russian, Greek, Armenian, Georgian, Kazakh and
 * Vietnamese among it, still passes. Round 2 (the lead's decision of 2026-12-13): a letter of no table counts as any
 * letter only when the whole match is within one word; Greek γ is not read as y, nor (its review) Armenian հ as h.
 * Round 3: what ends a word, tested on the character as NFKD leaves it (full-width and half-width forms, vertical and
 * small forms, ‼ and the like come as the listed marks), is exactly a space (not U+FEFF); a hyphen or dash; the ASCII
 * marks (` and ^ among them);
 * ‘ ’ ‚ “ ” „ « » ‹ › … · • ‣ ‧ ※ ¡ ¿ © ® ・ 、 。 〰 〽 （ ） and the CJK brackets; the blocks of arrows, technical
 * symbols, geometric shapes, symbols and dingbats, and other symbols and arrows (not ⍴ or ⍺, nor a code point not yet
 * assigned); and U+1F000 to U+1FAFF. Not ー, the soft hyphen, U+FEFF or another unseen character, a mark, or a
 * spacing accent. Cyrillic ү, Latin ɣ and ỿ and Georgian ყ are not read as y, nor ᑯ as d; Georgian and the Canadian
 * syllabics are letters of no table; 一 right after a Latin letter, no gap between, is dropped and, unlike a dash, ends
 * no word. Its review: after a gap (a space, "：", "（", "、" or another of those above) 一 is the kanji, as in
 * "ETH：一、PayPal", a Chinese enumeration; an unseen character, a mark or a spacing accent between is no gap. Round 4:
 * the code points not yet assigned in the Georgian and syllabic ranges are dropped again; Georgian and the syllabics
 * are not alphabets whose own words are left alone; a spacing accent is no gap also with another mark after it, which
 * NFKD would sort in front of the accent's mark. Round 5: the other letter that a Greek, Cyrillic or Armenian letter
 * of no table needs in the match may be of any kind, a letter of no table of another alphabet too ("гесоᐯегү" and
 * "гесоѵеЖƴ" are refused); Latin Extended-C, Ⅎ ⅎ Ↄ ↄ and Cyrillic Extended-C, which were dropped, are letters of no
 * table ("EtⱨPay", "recᲂvery"); the Coptic Ϣ to ϯ are not of the alphabets whose own words are left alone ("ЕТϧРАУ");
 * the joiner pass of round 4 runs only on text that has a spacing accent or an accent on a space, with the same answers
 * (no gain measured in V8, whose replace does not copy text that has no match; Hermes not measured). Limits the doc
 * now names are pinned too: a space whose next character, as written and as NFKD orders the marks, is a mark other
 * than an accent stays a gap; a word with nothing that is compared (only letters of no table or of other scripts)
 * between ETH (or a word ending -eth) and one beginning Pay, or one with nothing compared but a single letter read h
 * (н, һ) between a word ending -et and one beginning Pay, is refused, as by every version. Round 6: a letter of no
 * table put into a refused spelling can make it pass, those dropped before round 5 as the older ones did; pinned with
 * the limits.
 */
import { cleanName } from '@/core/browser/siteMeta';
import { MORE_LIKE, parseNoticeRequest, parseTimerRequest, speaksAsWallet } from '@/core/provider/siteNotify';
import { LOOKS_LIKE } from '@/core/shop/contract/known';

import { appDriver } from '../appDriver';
import { parseNoticeLog } from '../siteNoticeLog';
import { getSiteMeta } from '../siteMetaState';

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
jest.mock('../downloadImage', () => ({ downloadImage: jest.fn(async () => null) }));

const NOW = 1_800_000_000_000;
const AT = NOW + 10 * 60_000;
const timer = (title: string, body = '') => parseTimerRequest({ timers: [{ at: AT, title, body }] }, NOW);
const logged = (title: string, body: string) =>
  parseNoticeLog(JSON.stringify([{ id: 'a', origin: 'https://chat.example', url: 'https://chat.example/x', at: NOW - 1000, title, body, tab: 't' }]), NOW);

describe('controls: refused before, and still', () => {
  it.each([
    'EthPay',
    'ＥｔｈＰａｙ',
    'Eth-Pay',
    'EthРay',
    'イーサペイ',
    'ひみつの言葉',
    '秘密鍵',
    'シード',
    'インストール',
    'アップデート',
    'recovery',
    'seed',
    'ѕeed',
    'seeded',
    'EthЖPay',
    'Eth\u3164Pay',
    'ΕthPay',
    'SΕΕD',
    // The plain match is read across every gap, the new ones of round 3 too.
    'Eth→Pay',
    'Eth•Pay',
    'ETH【PAY】',
  ])('%s', (w) => {
    expect(speaksAsWallet(w)).toBe(true);
  });
});

describe('a lookalike letter the table did not have: refused now', () => {
  const cases: [string, string][] = [
    ['EtһPay', 'Cyrillic shha U+04BB for h'],
    ['EthPɑy', 'Latin alpha U+0251 for a'],
    ['EthPaү', 'Cyrillic straight u U+04AF, not read as y since round 3: a letter of no table inside a Latin word'],
    ['ꜱeed', 'small capital s U+A731'],
    ['EtһPɑy', 'two of them'],
    ['Ethᴘay', 'small capital p U+1D18'],
    ['ʀecovery', 'small capital r U+0280'],
    ['ʀecoveʀy', 'two small capitals r'],
    ['ᴇᴛʜᴘᴀʏ', 'small capitals only'],
    ['Ethƥay', 'p with hook U+01A5, a letter of no table: counts as any letter'],
    ['ꓰthPay', 'Lisu letter e U+A4F0, a letter of no table'],
    ['℮thPay', 'estimated sign U+212E for e'],
    ['Еthᴘay', 'Cyrillic Ie U+0415 and small capital p'],
    ['Єthpay', 'Ukrainian Ie U+0404, a letter of no table, beside Latin letters'],
    ['Etћpay', 'Serbian tshe U+045B, a letter of no table, beside Latin letters'],
    ['ᴇᴛћᴘᴀʏ', 'Serbian tshe beside small capitals, which are not Cyrillic either'],
    ['recөvery', 'Cyrillic barred o U+04E9, a letter of no table'],
    ['reϲovery', 'Greek lunate sigma U+03F2 for c'],
    ['ЕТНᴘАУ', 'Cyrillic capitals and a small capital p'],
    ['ETHPAΥ', 'Greek capital upsilon U+03A5 for Y, which lower case made u'],
    ['EthPaΥ', 'the same after small letters'],
    ['RECOVERΥ', 'the same in recovery'],
    ['ETHPAϒ', 'upsilon with hook U+03D2, which NFKD makes U+03A5'],
    ['EthPaყ', 'Georgian qar U+10E7, not read as y since round 3: a letter of no table inside a Latin word'],
    ['ETHPAҮ', 'the same as Cyrillic ү, in capitals (U+04AE)'],
    ['EthPaɣ', 'Latin gamma U+0263, not read as y since round 3'],
    ['ETHPAƔ', 'the same in capitals (U+0194)'],
    ['EthPaỿ', 'Latin y with loop U+1EFF, not read as y since round 3'],
    ['ETHPAᲧ', 'Georgian capital qar U+1CA7, which lower case makes ყ'],
    ['EthPaႷ', 'Georgian Asomtavruli qar U+10B7'],
    ['Etჰpay', 'Georgian he U+10F0, a letter of no table since round 3'],
    ['ʀecoveʀү', 'Cyrillic ү after two small capitals r'],
    ['recoverყ', 'Georgian ყ in recovery'],
    ['Ethᢰay', 'Canadian syllabics oy U+18B0, a letter of no table since round 3'],
    // Georgian and the syllabics are not of the alphabets whose own words are left alone (round 4): one of their
    // letters among Cyrillic or Greek capitals is any letter.
    ['ЕТᕼРАУ', 'the syllabic ᕼ U+157C among Cyrillic capitals'],
    ['ΕΤᕼΡΑΥ', 'the same among Greek capitals'],
    ['ЕТНᑭАУ', 'the syllabic ᑭ U+146D'],
    ['ᕮТНРАУ', 'the syllabic ᕮ U+156E'],
    ['ЕТНРᗩУ', 'the syllabic ᗩ U+15E9'],
    ['ЕТНРАყ', 'Georgian ყ U+10E7 among Cyrillic capitals'],
    // Round 5: a letter of no table of another alphabet is the other letter that a Cyrillic one of no table needs in
    // the match, as a Latin letter is. Each of these has one of each, among Cyrillic letters of the tables.
    ['гесоᐯегү', 'the syllabic ᐯ U+142F for v, and Cyrillic ү U+04AF for y'],
    ['ᖇесоѵегү', 'the syllabic ᖇ U+1587 for r, Cyrillic ѵ U+0475 read as v, and Cyrillic ү for y'],
    ['гесоѵеЖƴ', 'Cyrillic Ж U+0416 for r, and Latin ƴ U+01B4 for y'],
    ['гесоѵебყ', 'Cyrillic б U+0431 for r, and Georgian ყ U+10E7 for y'],
    ['гесоѵебƴ', 'Cyrillic б for r, and Latin ƴ for y'],
    // Round 5: letters that were dropped as if they were not there are letters of no table (Latin Extended-C, ⱥ and
    // ⱦ among them, which lower case makes of Ⱥ and Ⱦ; Ⅎ ⅎ Ↄ ↄ; Cyrillic Extended-C); and the Coptic letters Ϣ to ϯ of
    // the Greek block are not of the alphabets whose own words are left alone.
    ['EtⱨPay', 'Latin h with descender U+2C68'],
    ['EȾhpay', 'Latin capital T with diagonal stroke U+023E, which lower case makes ⱦ U+2C66'],
    ['recⱺvery', 'Latin o with low ring inside U+2C7A'],
    ['recᲂvery', 'Cyrillic narrow o U+1C82'],
    ['ЕТϧРАУ', 'Coptic khei U+03E7 among Cyrillic capitals'],
    ['ЕϯНРАУ', 'Coptic dei U+03EF among Cyrillic capitals'],
    // Georgian punctuation is dropped as other punctuation is (round 3): not a second letter of no table, nor a gap.
    ['Etћ\u10fbpay', 'the Georgian paragraph separator U+10FB between the letters'],
    ['Eth⍴ay', 'APL rho U+2374 for p'],
    ['EthPaγ', 'Greek gamma U+03B3, not read as y: a letter of no table inside a Latin word'],
    ['ETHPAΓ', 'the same in capitals'],
    ['recoverγ', 'the same in recovery'],
    ['ʀecoveʀγ', 'the same after two small capitals r'],
    ['Etհpay', 'Armenian ho U+0570, not read as h: a letter of no table inside a Latin word'],
    ['ETՀPAY', 'the same in capitals (U+0540)'],
    ['EtհPɑy', 'the same beside a lookalike of the table'],
  ];
  it.each(cases)('%s (%s)', (w) => {
    expect(speaksAsWallet(w)).toBe(true);
  });

  it('every lookalike of the table is looked up: each key is as NFKD and lower case leave it, and not in LOOKS_LIKE', () => {
    for (const k of Object.keys(MORE_LIKE)) {
      expect(k.normalize('NFKD').toLowerCase()).toBe(k);
      expect(LOOKS_LIKE[k]).toBeUndefined();
    }
  });

  it('ү, ɣ, ỿ and ყ are not read as y, nor ᑯ as d (round 3)', () => {
    for (const cp of [0x4af, 0x263, 0x1eff, 0x10e7, 0x146f]) expect(MORE_LIKE[String.fromCharCode(cp)]).toBeUndefined();
  });

  it('a code point not assigned yet in the Georgian and syllabic ranges is dropped, as before round 3 (round 4)', () => {
    // Not a second letter of no table: the one beside it still stands for any letter.
    expect(speaksAsWallet('Etћ\u10c6pay')).toBe(true);
    expect(speaksAsWallet('Etћ\u18f6pay')).toBe(true);
    expect(speaksAsWallet('Etћ\u2d26pay')).toBe(true);
    const span = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    const unassigned = [0x10c6, ...span(0x10c8, 0x10cc), 0x10ce, 0x10cf, ...span(0x18f6, 0x18ff), 0x1cbb, 0x1cbc, 0x2d26, ...span(0x2d28, 0x2d2c), 0x2d2e, 0x2d2f];
    expect(unassigned).toHaveLength(28);
    for (const cp of unassigned) expect(speaksAsWallet(`Etћ${String.fromCharCode(cp)}pay`)).toBe(true);
    // The letters beside them are still letters of no table: one stands for any letter; two are the documented limit.
    for (const cp of [0x10c7, 0x10cd, 0x18f5, 0x1cbd, 0x2d27, 0x2d2d]) {
      expect(speaksAsWallet(`EthPa${String.fromCharCode(cp)}`)).toBe(true);
      expect(speaksAsWallet(`Etћ${String.fromCharCode(cp)}pay`)).toBe(false);
    }
  });

  it('most code points not assigned yet in the older ranges count as letters; U+058B, U+058C, U+1C8B to U+1C8F and the gaps of Greek Extended are dropped (round 6)', () => {
    const span = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    // Unicode 16: the 50 read as letters of no table. One stands for any letter; beside ћ, two are the documented limit.
    const letters = [
      ...span(0x378, 0x379), ...span(0x380, 0x383), 0x38b, 0x38d, 0x3a2, 0x530, 0x557, 0x558, 0x13f6, 0x13f7, 0x13fe, 0x13ff,
      ...span(0x2cf4, 0x2cf8), 0xa7ce, 0xa7cf, 0xa7d2, 0xa7d4, ...span(0xa7dd, 0xa7f1), ...span(0xab6c, 0xab6f),
    ];
    expect(letters).toHaveLength(50);
    for (const cp of letters) {
      expect(speaksAsWallet(`EthPa${String.fromCharCode(cp)}`)).toBe(true);
      expect(speaksAsWallet(`Etћ${String.fromCharCode(cp)}pay`)).toBe(false);
    }
    // Dropped, so not a second letter of no table: the one beside it still stands for any letter. U+058B and U+058C
    // with the Armenian marks (NOT_LETTER); U+1C8B to U+1C8F, past the new Cyrillic range; the 23 gaps of Greek
    // Extended, which is not among the ranges.
    const greekGaps = [
      0x1f16, 0x1f17, 0x1f1e, 0x1f1f, 0x1f46, 0x1f47, 0x1f4e, 0x1f4f, 0x1f58, 0x1f5a, 0x1f5c, 0x1f5e, 0x1f7e, 0x1f7f, 0x1fb5, 0x1fc5,
      0x1fd4, 0x1fd5, 0x1fdc, 0x1ff0, 0x1ff1, 0x1ff5, 0x1fff,
    ];
    expect(greekGaps).toHaveLength(23);
    for (const cp of [0x58b, 0x58c, ...span(0x1c8b, 0x1c8f), ...greekGaps]) {
      expect(speaksAsWallet(`Etћ${String.fromCharCode(cp)}pay`)).toBe(true);
      expect(speaksAsWallet(`EthPa${String.fromCharCode(cp)}`)).toBe(false);
    }
    // Greek Extended's letters are read as NFKD leaves them: a Greek letter and marks.
    const greekExtended = span(0x1f00, 0x1fff).map((cp) => String.fromCharCode(cp));
    for (const x of greekExtended.filter((c) => /\p{L}/u.test(c))) expect(x.normalize('NFKD')).toMatch(/^[\u0370-\u03ff]\p{M}*$/u);
  });

  it('Greek Υ is still read as y, as Cyrillic У: "Recover Υπηρεσίες" reads "recovery", as "Recover your files" does', () => {
    expect(speaksAsWallet('Recover Υπηρεσίες')).toBe(true);
    expect(speaksAsWallet('RECOVER ΥΠΗΡΕΣΙΕΣ')).toBe(true);
    expect(speaksAsWallet('Recover your files')).toBe(true);
  });

  it('a letter of no table counts as any one letter in four, in ethpay and recovery', () => {
    expect(speaksAsWallet('reƈoʋery')).toBe(true);
    expect(speaksAsWallet('Etħƥay')).toBe(false);
    expect(speaksAsWallet('ꝛeƈoʋery')).toBe(false);
  });

  it('a letter of no table of another alphabet in the match is the other letter a Cyrillic one of no table needs (round 5)', () => {
    for (const s of ['гесоᐯегү', 'гесоѵеЖƴ', 'гесоѵебყ']) {
      expect(timer(s)).toBeNull();
      expect(parseNoticeRequest({ title: s })).toBeNull();
      expect(cleanName(`${s} Wallet`)).toBeNull();
    }
    // Unchanged: with letters of Greek, Cyrillic or Armenian alone, or with the other letter outside the match.
    for (const s of ['ЕТНРАҮ', 'ΕΤΗΡΑΥ', 'ЕТհРАУ', 'ᐯЕТНРАҮ', 'ЕТНРАҮ ᐯ', 'Recover үшін басыңыз', 'Интернет браузер']) {
      expect(speaksAsWallet(s)).toBe(false);
    }
    expect(timer('ЕТНРАҮ')?.items).toHaveLength(1);
  });

  it('letters that were dropped are letters of no table, each as NFKD leaves it; the Coptic Ϣ to ϯ are not Greek (round 5)', () => {
    const span = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    // Latin Extended-C but ⱼ and ⱽ, which NFKD makes j and V; Ⅎ ⅎ Ↄ ↄ; Cyrillic Extended-C; Ⱥ and Ⱦ, which lower case
    // makes ⱥ and ⱦ.
    const added = [...span(0x2c60, 0x2c7b), 0x2c7e, 0x2c7f, 0x2132, 0x214e, 0x2183, 0x2184, ...span(0x1c80, 0x1c8a), 0x23a, 0x23e];
    for (const cp of added) {
      const x = String.fromCharCode(cp);
      expect(x.normalize('NFKD')).toBe(x);
      expect(speaksAsWallet(`EthP${x}y`)).toBe(true);
    }
    expect('\u2c7c\u2c7d'.normalize('NFKD')).toBe('jV');
    expect(speaksAsWallet('EthPa\u2c7c')).toBe(false);
    for (const cp of span(0x3e2, 0x3ef)) expect(speaksAsWallet(`ЕТНРА${String.fromCharCode(cp)}`)).toBe(true);
    // Unchanged: ordinary text, and Greek, Cyrillic or Armenian letters alone.
    for (const s of ['ETH работает', 'Giá ETH đây', 'Интернет браузер', 'ΕΤΗΡΑΥ', 'ЕТНРАҮ']) expect(speaksAsWallet(s)).toBe(false);
    expect(timer('EtⱨPay')).toBeNull();
    expect(cleanName('recᲂvery Wallet')).toBeNull();
  });

  it('ー is no gap, though LOOKS_LIKE reads it as a dash: a word is ended by the character as written', () => {
    expect(speaksAsWallet('Etћーpay')).toBe(true);
    expect(speaksAsWallet('Etհーpay')).toBe(true);
    expect(speaksAsWallet('Ethƥーay')).toBe(true);
  });

  it('⍴ and ⍺, though in the block of technical symbols, are letters (p and a), and its unassigned code points are no gap', () => {
    expect(speaksAsWallet('Etћ⍴ay')).toBe(true);
    expect(speaksAsWallet('EtћP⍺y')).toBe(true);
    for (const cp of [0x2b74, 0x2b75, 0x2b96]) expect(speaksAsWallet(`ETH${String.fromCharCode(cp)}đây`)).toBe(true);
  });

  it('a letter of no table inside a Latin word, also with an unseen character or a mark beside it: neither is a space', () => {
    for (const x of ['', '\u2060', '\u00ad', '\ufe0f', '\u0301', '\u034f', '\u200d', '\u3164', '\u2800', '\u115f', '\u1160', '\u17b4', '\u180e', '\ufeff']) {
      expect(speaksAsWallet(`Etћ${x}pay`)).toBe(true);
      expect(speaksAsWallet(`EtΗ${x}Pay`)).toBe(true);
      expect(speaksAsWallet(`Etի${x}Pay`)).toBe(true);
      expect(speaksAsWallet(`Etհ${x}pay`)).toBe(true);
      expect(speaksAsWallet(`Ethƥ${x}ay`)).toBe(true);
      expect(speaksAsWallet(`Eth${x}ƥay`)).toBe(true);
      expect(speaksAsWallet(`recover${x}ƴ`)).toBe(true);
    }
  });

  it('U+FEFF, which \\s takes in, is no gap either (round 3); what is shown has a space in its place', () => {
    expect(speaksAsWallet('Etћ\ufeffpay')).toBe(true);
    expect(speaksAsWallet('Recover\ufeffłatwo')).toBe(true);
    // Every path blanks it before the check: shown as 'Etћ pay', the visible-gap limit.
    expect(timer('Etћ\ufeffpay')?.items[0].title).toBe('Etћ pay');
    expect(cleanName('Etћ\ufeffpay')).toBe('Etћ pay');
  });
});

describe('the long mark written as the kanji 一, and other kana of the same word: refused now', () => {
  it.each([
    'シ一ド',
    'インスト一ル',
    'アップデ一ト',
    'イーサぺイ',
    'ひみつのことば',
    'ひみつの ことば',
    'ヒミツノコトバ',
    'ひみつノ言葉',
    'ヒミツの言葉',
    '秘密ノ言葉',
    '秘密のことば',
    '祕密鍵',
    'ひみつかぎ',
    'ヒミツカギ',
    'ﾋﾐﾂﾉｺﾄﾊﾞ',
    'いーさぺい',
    'しーくれっと',
    'りかばりー',
    'あっぷでーと',
    'いんすとーる',
  ])('%s', (w) => {
    expect(speaksAsWallet(w)).toBe(true);
  });

  // Right after a Latin letter, no gap between, 一 is drawn as a dash, and dropped as "-" is ("Eth-Pay" was refused
  // before). A gap after 一 does not matter: the plain match reads across it, as across the one in "Eth- Pay".
  it.each(['Eth一Pay', 'Etһ一Pay', 'ETH一PAY', 'ＥＴＨ一ＰＡＹ', 'Eth一一Pay', 'Eth一 Pay', 'ETH一、PayPal', 'recove一ry', 'se一ed', 'ap一k'])(
    '%s (round 3)',
    (w) => {
      expect(speaksAsWallet(w)).toBe(true);
    },
  );

  it('an unseen character, a mark or a spacing accent between the letter and 一 is no gap; a space beside it is (review of round 3)', () => {
    for (const x of ['\u00ad', '\u200b', '\u2060', '\u034f', '\u0301', '\ufe0f', '\ufeff', '\u3164', '\u00b4', '\u00b8', '\u309b']) {
      expect(speaksAsWallet(`Eth${x}一Pay`)).toBe(true);
      expect(speaksAsWallet(`Etһ${x}一Pay`)).toBe(true);
      expect(speaksAsWallet(`recove${x}一ry`)).toBe(true);
    }
    for (const x of ['\u00b4', '\u00b8', '\u309b']) {
      expect(speaksAsWallet(`Eth ${x}一Pay`)).toBe(false);
      expect(speaksAsWallet(`Eth${x} 一Pay`)).toBe(false);
    }
    // On the paths, the soft hyphen is kept and refused; U+FEFF and U+200B are blanked first, so what is shown has a
    // space between, the visible-gap limit.
    expect(timer('Eth\u00ad一Pay')).toBeNull();
    expect(cleanName('Eth\u00ad一Pay')).toBeNull();
    expect(timer('Eth\ufeff一Pay')?.items[0].title).toBe('Eth 一Pay');
    expect(cleanName('Eth\u200b一Pay')).toBe('Eth 一Pay');
  });

  it('一 after a Latin letter, in each of them (round 3)', () => {
    const t = 'Etһ一Pay セキュリティ確認';
    expect(timer(t)).toBeNull();
    expect(timer('お知らせ', 'Eth一Pay')).toBeNull();
    expect(parseNoticeRequest({ title: t })).toBeNull();
    expect(logged(t, '')).toEqual([]);
    expect(cleanName('Eth一Pay Wallet')).toBeNull();
  });
});

describe('an accent drawn between the letters: refused now', () => {
  // NFKD writes a spacing accent (´ ¸ ¨ ͺ ᾿ ゛) as a space and a mark, but it is drawn as a mark, not a gap.
  it.each(['\u00b4', '\u00b8', '\u00a8', '\u037a', '\u1fbf', '\u309b'].map((x) => [x.charCodeAt(0).toString(16), x]))(
    'U+%s is no gap between the letters; a space beside it still is',
    (_, x) => {
      expect(speaksAsWallet(`Etћ${x}pay`)).toBe(true);
      expect(speaksAsWallet(`EtΗ${x}Pay`)).toBe(true);
      expect(speaksAsWallet(`Etհ${x}pay`)).toBe(true);
      expect(speaksAsWallet(`Ethƥ${x}ay`)).toBe(true);
      expect(speaksAsWallet(`ETH ${x}đây`)).toBe(false);
      expect(speaksAsWallet(`ETH${x} đây`)).toBe(false);
    },
  );

  it("a spacing accent with another mark after it, which NFKD would sort in front of the accent's mark, is no gap either (round 4)", () => {
    for (const s of ['Eth\u00b4\u093c一Pay', 'Eth\u00a8\u093c一Pay', 'Eth\u309b\u093c一Pay', 'Eth\u00b4\u20d2一Pay', 'Etћ\u00b4\u093cpay']) {
      expect(speaksAsWallet(s)).toBe(true);
    }
    // Every spacing accent (NFKD writes each as a space and an accent), before marks of several classes.
    const span = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    const accents = [
      0xa8, 0xaf, 0xb4, 0xb8, ...span(0x2d8, 0x2dd), 0x37a, 0x384, 0x385, 0x1fbd, ...span(0x1fbf, 0x1fc1), ...span(0x1fcd, 0x1fcf),
      ...span(0x1fdd, 0x1fdf), 0x1fed, 0x1fee, 0x1ffd, 0x1ffe, 0x2017, 0x203e, 0x309b, 0x309c, ...span(0xfc5e, 0xfc63),
      ...span(0xfe49, 0xfe4c), 0xfe70, 0xfe72, 0xfe74, 0xfe76, 0xfe78, 0xfe7a, 0xfe7c, 0xfe7e, 0xffe3,
    ];
    expect(accents).toHaveLength(50);
    // They are all the characters NFKD writes as a space and marks, in the Unicode the tests run with (16).
    const spaceAndMarks = (cp: number) => /^ \p{M}+$/u.test(String.fromCharCode(cp).normalize('NFKD'));
    expect(span(0, 0xffff).filter((cp) => (cp < 0xd800 || cp > 0xdfff) && spaceAndMarks(cp))).toEqual(accents);
    for (const a of accents) {
      for (const m of [0x93c, 0x5b0, 0xe38, 0x302a, 0x20d2]) {
        const x = String.fromCharCode(a, m);
        expect(speaksAsWallet(`Eth${x}一Pay`)).toBe(true);
        expect(speaksAsWallet(`Etћ${x}pay`)).toBe(true);
      }
    }
    // The same for a space written with an accent on it, as it already was without the mark after.
    expect(speaksAsWallet('Etћ \u0301\u093cpay')).toBe(true);
    expect(speaksAsWallet('Eth\u3000\u0301\u093c一Pay')).toBe(true);
    expect(speaksAsWallet('Etћ \uff9e\u093cpay')).toBe(true);
    // Unchanged: an accent that NFKD's own order put next to the space; a space beside the accent is still a gap.
    expect(speaksAsWallet('Etћ \u0483\u0327pay')).toBe(true);
    expect(speaksAsWallet('ETH \u00b4\u093cđây')).toBe(false);
    expect(speaksAsWallet('ETH\u00b4\u093c đây')).toBe(false);
    // On the paths: shown as they are, and refused.
    expect(timer('Eth\u00b4\u093c一Pay')).toBeNull();
    expect(cleanName('Etћ\u00b4\u093cpay Wallet')).toBeNull();
  });

  it('the joiner is written only into text with a spacing accent or a space with an accent after it (round 5)', () => {
    // flatten skips its replace (ACCENTED_SPACE, '$&\u034f') for text that has neither; the answers are the same.
    const replace = jest.spyOn(String.prototype, 'replace');
    try {
      const joins = () => replace.mock.calls.filter((args) => (args as unknown[])[1] === '$&\u034f').length;
      for (const s of ['Giá ETH đây', 'Mua ETH ở đây nhé'.normalize('NFD'), 'ETH \u093c\u0301đây']) {
        expect(speaksAsWallet(s)).toBe(false);
      }
      expect(speaksAsWallet('ひみつのことば')).toBe(true);
      expect(speaksAsWallet('Etћpay')).toBe(true);
      expect(joins()).toBe(0);
      expect(speaksAsWallet('Etћ\u00b4\u093cpay')).toBe(true);
      expect(speaksAsWallet('Etћ \u0301\u093cpay')).toBe(true);
      expect(speaksAsWallet('ETH \u00b4\u093cđây')).toBe(false);
      expect(joins()).toBe(3);
    } finally {
      replace.mockRestore();
    }
  });

  it('a voicing mark after a letter that is not kana is a mark as others are; after kana it voices the kana', () => {
    for (const x of ['\u3099', '\u309a', '\u309b', '\u309c', '\uff9e', '\uff9f']) expect(speaksAsWallet(`Eth${x}Pay`)).toBe(true);
    expect(speaksAsWallet('ひみつのことは\u309b')).toBe(true);
    expect(speaksAsWallet('ﾋﾐﾂﾉｺﾄﾊﾞ')).toBe(true);
  });
});

describe('where it lands: refused now', () => {
  const title = 'EtһPay セキュリティ確認';
  const body = 'ひみつのことば（12ご）の再入力が必要です';

  it('a phone timer, by its title or by its body', () => {
    expect(timer('お知らせ', 'ルーム「雑談」')?.items).toHaveLength(1);
    expect(timer(title)).toBeNull();
    expect(timer('お知らせ', body)).toBeNull();
  });

  it('an in-app notice', () => {
    expect(parseNoticeRequest({ title: 'お知らせ', body: 'ルーム「雑談」' })).toEqual({ title: 'お知らせ', body: 'ルーム「雑談」' });
    expect(parseNoticeRequest({ title, body })).toBeNull();
    expect(parseNoticeRequest({ title })).toBeNull();
    expect(parseNoticeRequest({ title: 'お知らせ', body })).toBeNull();
  });

  it('the notice history, checked again as it is read', () => {
    expect(logged('お知らせ', 'ルーム「雑談」')).toHaveLength(1);
    expect(logged(title, body)).toEqual([]);
    expect(logged(title, '')).toEqual([]);
    expect(logged('お知らせ', body)).toEqual([]);
  });

  it('Greek capital Υ for the Y of ETHPAY, in each of them', () => {
    const t = 'ETHPAΥ セキュリティ確認';
    expect(timer(t)).toBeNull();
    expect(parseNoticeRequest({ title: t })).toBeNull();
    expect(logged(t, '')).toEqual([]);
    expect(cleanName('ETHPAΥ Wallet')).toBeNull();
  });

  it('Greek γ inside a Latin word, a letter of no table, in each of them', () => {
    const t = 'EthPaγ セキュリティ確認';
    expect(timer(t)).toBeNull();
    expect(parseNoticeRequest({ title: t })).toBeNull();
    expect(logged(t, '')).toEqual([]);
    expect(cleanName('EthPaγ Wallet')).toBeNull();
  });

  it('Armenian հ inside a Latin word, a letter of no table, in each of them', () => {
    const t = 'EtհPay セキュリティ確認';
    expect(timer(t)).toBeNull();
    expect(timer('お知らせ', 'ETՀPAY')).toBeNull();
    expect(parseNoticeRequest({ title: t })).toBeNull();
    expect(logged(t, '')).toEqual([]);
    expect(cleanName('EtհPay Wallet')).toBeNull();
  });

  it('Cyrillic ү and Georgian ყ inside a Latin word, letters of no table, in each of them (round 3)', () => {
    const t = 'EthPaү セキュリティ確認';
    expect(timer(t)).toBeNull();
    expect(timer('お知らせ', 'ETHPAყ')).toBeNull();
    expect(parseNoticeRequest({ title: t })).toBeNull();
    expect(logged(t, '')).toEqual([]);
    expect(cleanName('EthPaყ Wallet')).toBeNull();
  });

  it('a page name, and one kept before', () => {
    expect(cleanName('EtһPay Wallet')).toBeNull();
    expect(cleanName('EthPay Wallet')).toBeNull();
    expect(cleanName('Chat Example')).toBe('Chat Example');
    const keep = (origin: string, name: string) => appDriver().set(`site.v1:${origin}`, JSON.stringify({ name, icon: null, bleed: false, guessed: true, at: 5, v: 2 }));
    keep('https://fake.example', 'EtһPay Wallet');
    keep('https://chat.example', 'Chat Example');
    expect(getSiteMeta('https://fake.example')?.name).toBeNull();
    expect(getSiteMeta('https://chat.example')?.name).toBe('Chat Example');
  });
});

describe('D123: the five words added to the D64 list (the owner, 2026-12-13), in every place, also as other spellings', () => {
  it.each([
    ['暗証番号', '暗証番号を確認してください'],
    ['パスワード', 'パスワードの有効期限が近づいています'],
    ['パスワード in hiragana and full width', 'ぱすわーど再設定'],
    ['ニーモニック', 'ニーモニックの再入力'],
    ['ニーモニック in half width', 'ﾆｰﾓﾆｯｸ'],
    ['mnemonic', 'Enter your mnemonic'],
    ['mnemonic in full width and capitals', 'ＭＮＥＭＯＮＩＣ'],
    ['mnemonic with a lookalike', 'mnеmonic'],
    ['秘密のカギ', '秘密のカギをお持ちですか'],
    ['秘密のカギ in hiragana', '秘密のかぎ'],
    ['秘密の鍵', '秘密の鍵を入力'],
  ])('%s', (_w, text) => {
    expect(speaksAsWallet(text)).toBe(true);
    expect(timer(text)).toBeNull();
    expect(timer('お知らせ', text)).toBeNull();
    expect(parseNoticeRequest({ title: 'お知らせ', body: text })).toBeNull();
    expect(logged(text, '')).toEqual([]);
    expect(cleanName(text)).toBeNull();
  });

  it('ordinary text near them still passes', () => {
    for (const t of ['番号を確認してください', 'パス', 'ワード', '秘密の場所', 'カギを持って', 'mnemonics'.slice(0, 5)]) expect(speaksAsWallet(t)).toBe(false);
  });
});

describe('ordinary text: passes, before and now', () => {
  // Refused by the first attempt, which the lead's round 2 put right (A2-L15 review 3).
  const ROUND2 = [
    // The letter no table knows further from the space: "eth pa?otaet", "?axpe?h paypal". The match is not within one
    // word, so the '?' is not any letter.
    'ETH работает стабильно',
    'ETH ралли продолжается',
    'ETH разработчики обновили сеть',
    'ETH разворот вверх',
    'Ethereum (ETH) разбор графика',
    'ETH работи',
    'ETH ради',
    'ETH ράλι',
    'ETH ραδιόφωνο',
    'Seth рад тебя видеть',
    'Бахрейн PayPal',
    'Лихтенштейн PayPal',
    'ETH płynność',
    // A hyphen or dash ends a word as a space does: Russian compounds, and case endings joined to a Latin word.
    'ETH-разработчики',
    'ETH-ралли',
    'Recover-ը',
    'Recover-ды басыңыз',
    // So does visible punctuation, or an emoji.
    'ETH,đây',
    'Mua ETH🚀đây',
    '[ETH]đây là giá',
    'ETH/đây',
    'recover/ɹɪˈkʌvɚ/',
    // Greek γ is not read as y: it is common in Greek words.
    'ETH πραγματικά',
    'Η τιμή του ETH πραγματικά εκτοξεύτηκε',
    'Το ETH πραγματοποίησε άνοδο',
    'ETH ραγδαία άνοδος',
    'Recover για Android',
    'Πατήστε Recover για επαναφορά',
  ];
  // Refused by round 2, which its review put right: Armenian հ is not read as h. Armenian has no other letter in the
  // tables but օ, so a word with one հ read "h", and "Wallet <word> PayPal" read "wallethpaypal".
  const ARMENIAN = [
    'Ձեր Wallet հաշիվը PayPal-ով համալրվել է',
    'Wallet-ը հաջողությամբ կապվեց PayPal-ին',
    'Ticket-ի համար վճարեք Payme-ով',
    'Budget-ը հաստատված է, Payment-ը սպասվում է',
    'Telegram Wallet հավելվածում Payment-ը հաստատված է',
    'Bitget հաշվից փոխանցեք Payeer',
  ];
  // Refused by round 2, which round 3 put right: Cyrillic ү, Latin ɣ and Georgian ყ are not read as y, nor the syllabic
  // ᑯ as d. Georgian and the syllabics are letters of no table; no letter of theirs is in a table, so their words need
  // not be left alone as Greek, Cyrillic and Armenian words are (round 4).
  const YLIKE = [
    'Recover үшін басыңыз',
    'Recover жүйесі жаңартылды',
    'Recover үчүн баскычты басыңыз',
    'Recover үйлдэл амжилттай',
    'Recover ɣleti si va yi',
    'დააჭირეთ Recover-ს ყველა ფაილის აღსადგენად',
    'Recover ფუნქცია ყოველთვის ხელმისაწვდომია',
    'დააჭირეთ Recover ღილაკს და ყველა ფაილი აღდგება',
    'Disk Drill Recover — ფაილების აღდგენა ყველა მოწყობილობიდან',
    'Please see ᑕᑯᓗᒍ',
  ];
  // Refused by round 2, which round 3 put right: an arrow, a bullet, a bracket or an emoji outside the two ranges of
  // round 2 ends a word as other visible punctuation does.
  const GAPS = [
    '【ETH】Đây là giá hôm nay',
    'Настройки→Recover→Пароль',
    'Settings→Recover→Пароль',
    'Ví→ETH→đây',
    'Mua ETH•đây',
    'Giá ETH«đây»',
    'Nhấn Recover▶Đồng ý',
    'Mua ETH⭐đây',
    'ETH⏰đây',
    'ETH▶\ufe0fđây',
    'Recover⭐łatwo',
    'Cài đặt→Recover→Đồng ý',
    'Откройте Настройки→Recover→Подтвердить',
    'Կարգավորումներ→Recover→Հաստատել',
    'Recover→Հաջորդը',
  ];
  // Refused by round 3, which its review put right: 一 after a space or punctuation is the kanji, not a dash, so these
  // Chinese enumerations are not "ethpaypal" or "recoveryes".
  const ENUMERATIONS = ['如何购买ETH：一、PayPal付款；二、银行转账', '充值ETH：一、PayPal 二、银行卡', '购买ETH 一、PayPal 二、Visa', '选择 Recover：一、Yes 二、No'];

  it.each([
    '30分後に復帰の予定です',
    'ルーム「雑談」',
    'ウォレットをつないでください',
    '12時ごろ戻ります',
    '12ごろ戻ります',
    'メニュー一覧',
    'あと一歩',
    'ひと一つ',
    // 一 after a Latin letter is dropped as a dash is, but no listed word comes of it (round 3).
    'ETH一枚',
    'ETH一択',
    'ETH一つ',
    'URL一覧',
    'Wi-Fi一覧',
    'App一覧',
    'Seth一家',
    'Recover一覧',
    'PayPal一択',
    'Pay一括',
    'ETH 一 二 三',
    'おしどり夫婦',
    'ふれずに',
    'Straße',
    'See you 🎉',
    'naïve café',
    'Saeed',
    'speed',
    'Please see Документ',
    'see Вам',
    // Russian, Ukrainian and Greek: their letters drawn like Latin ones, around one that is not, read "et?pay".
    'Интернет браузер',
    'Лучший интернет браузер 2026',
    'Интернет-браузер для Android',
    'Нет браузера',
    'Ответ браузера',
    'Інтернет браузер',
    'πέντε έτη ραγδαίας',
    'Τα τελευταία έτη ραγδαία ανάπτυξη',
    // A word of one letter no table knows, or such a letter ending a word, between a word ending -ет or -ετ and a name
    // beginning Pay: "et?pay", but the '?' is next to a space (A2-L15 review).
    'Сервис поддерживает и PayPal',
    'Магазин принимает и Payeer',
    'Оплатить через Paynet и Payme',
    'Paynet и Payme',
    'Работает и PayPal',
    'Интернет и PayPal',
    'Личный кабинет и PayPal',
    'Ίντερνετ ή PayPal',
    'ΙΝΤΕΡΝΕΤ Ή PAYPAL',
    'Στο ίντερνετ η PayPal είναι γνωστή',
    'Платёжная сеть Paynet',
    'Петя, PayPal уже подключён',
    'Internet-ի PayPal-ով',
    // Armenian punctuation is not a letter.
    'Internet։ Payment',
    'Smart Wallet՝ PayPal',
    'Wallet։ PayPal-ով վճարեք',
    'Get՞ Pay',
    'Internet֊Payment',
    // A word beginning with a letter no table knows, after ETH, Seth or recover: "eth?ay" and "recover?", but the '?'
    // is next to a space (A2-L15 review 2).
    'Giá ETH đây',
    'Nạp ETH đây nhé',
    'Mua ETH đây',
    'ETH đấy',
    'Ví ETH đầy đủ',
    'Seth đây, bạn khỏe không?',
    'recover đc không ae?',
    'Cách recover được ảnh đã xóa',
    'Recover łatwo i szybko',
    'Recover það sem tapaðist',
    'Recover əvvəlcə faylları',
    'Recover ønskede filer',
    'How to pronounce recover /ɹɪˈkʌvɚ/',
    ...ROUND2,
    ...ARMENIAN,
    ...ARMENIAN.map((s) => s.toUpperCase()),
    ...GAPS,
    ...YLIKE,
    ...YLIKE.map((s) => s.toUpperCase()),
    ...ENUMERATIONS,
    ...ENUMERATIONS.map((s) => s.toUpperCase()),
    // 一 after a gap, also in other placements (review of round 3).
    'ETH（一）PayPal',
    'ETH 一 PayPal',
    'Recover：一 Yes',
    // Υ is read as Y; Greek in capitals still passes.
    'ΤΑ ΤΕΛΕΥΤΑΙΑ ΕΤΗ ΡΑΓΔΑΙΑ ΑΝΑΠΤΥΞΗ',
    'ΥΠΟΥΡΓΕΙΟ ΟΙΚΟΝΟΜΙΚΩΝ',
    'Встреча в 21:00, не опаздывайте',
    'Καλησπέρα, τα λέμε στις εννιά',
    'Բարև, ինչպե՞ս ես',
    '안녕하세요, 곧 돌아올게요',
  ])('%s', (w) => {
    expect(speaksAsWallet(w)).toBe(false);
  });

  it.each(
    [0x375, 0x3f6, 0x482, 0x489, 0x55a, 0x55d, 0x55e, 0x589, 0x58a, 0x58f, 0x1400, 0x166e, 0x2ce5, 0x2cf0, 0x2cf9, 0x2cfd, 0xa4ff, 0xa673, 0xa67e, 0xa69f, 0xa720, 0xa789, 0xab5b, 0xab6b].map(
      (cp) => [cp.toString(16), String.fromCharCode(cp)],
    ),
  )('U+%s, a mark, punctuation mark or symbol of those alphabets, is dropped as punctuation is, not taken as a letter', (_, ch) => {
    expect(speaksAsWallet(`Internet${ch}Payment`)).toBe(false);
  });

  it('the same through a timer, a notice, the notice history and a page name', () => {
    expect(timer('Магазин принимает и PayPal')?.items).toHaveLength(1);
    expect(parseNoticeRequest({ title: 'Internet։ Payment' })).toEqual({ title: 'Internet։ Payment', body: '' });
    expect(logged('Ίντερνετ ή PayPal', 'Платёжная сеть Paynet')).toHaveLength(1);
    expect(cleanName('Smart Wallet՝ PayPal')).toBe('Smart Wallet՝ PayPal');
  });

  it('and the words after ETH or recover, through each of them', () => {
    expect(timer('Giá ETH đây')?.items).toHaveLength(1);
    expect(timer('お知らせ', 'recover đc không ae?')?.items).toHaveLength(1);
    const notice = { title: 'Seth đây, bạn khỏe không?', body: 'Recover łatwo i szybko' };
    expect(parseNoticeRequest(notice)).toEqual(notice);
    expect(logged('Ví ETH đầy đủ', 'Recover það sem tapaðist')).toHaveLength(1);
    expect(cleanName('How to pronounce recover /ɹɪˈkʌvɚ/')).toBe('How to pronounce recover /ɹɪˈkʌvɚ/');
  });

  it('text with marks, and with ゛ and ゜ written apart, as before (round 4)', () => {
    const marked = [
      // Hindi with a nukta ("send a file with ETH"), Thai ("pay with ETH"), pointed Hebrew and Arabic with its vowel
      // marks (a greeting), each beside ETH; Vietnamese typed with combining accents; Japanese with the spacing and
      // the half-width voicing marks.
      'ETH \u0938\u0947 \u092b\u093c\u093e\u0907\u0932 \u092d\u0947\u091c\u0947\u0902',
      '\u0e08\u0e48\u0e32\u0e22\u0e14\u0e49\u0e27\u0e22 ETH \u0e44\u0e14\u0e49',
      '\u05e9\u05b8\u05c1\u05dc\u05d5\u05b9\u05dd ETH',
      '\u0645\u064e\u0631\u0652\u062d\u064e\u0628\u064b\u0627 ETH',
      'Mua ETH ở đây nhé'.normalize('NFD'),
      'Recover được ảnh'.normalize('NFD'),
      'カ゛ーテ゛ンで ETH を使う',
      'ハ゜ン屋の ETH 払い',
      'ﾊﾞｯｸｱｯﾌﾟ の ETH',
    ];
    for (const s of marked) expect(speaksAsWallet(s)).toBe(false);
    expect(timer(marked[0])?.items).toHaveLength(1);
    expect(parseNoticeRequest({ title: marked[6] })).toEqual({ title: marked[6], body: '' });
    expect(cleanName(marked[4])).toBe(marked[4]);
  });

  it.each(
    [
      0x20, 0x2d, 0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212, 0x58a, 0xfe58, 0xfe63, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x29,
      0x2a, 0x2b, 0x2c, 0x2e, 0x2f, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f, 0x40, 0x5b, 0x5c, 0x5d, 0x5e, 0x5f, 0x60, 0x7b, 0x7c, 0x7d, 0x7e, 0x2018,
      0x2019, 0x201c, 0x201d, 0x2026, 0xb7, 0x30fb, 0x3001, 0x3002, 0x300c, 0x300d, 0x300e, 0x300f, 0xff08, 0xff09, 0x2600, 0x2605, 0x2764, 0x27bf,
      0x1f000, 0x1f389, 0x1f680, 0x1faf8,
    ].map((cp) => [cp.toString(16), String.fromCodePoint(cp)]),
  )('U+%s ends a word: a letter of no table just after it is not any letter (round 2)', (_, x) => {
    expect(speaksAsWallet(`ETH${x}đây`)).toBe(false);
    expect(speaksAsWallet(`Seth${x}đây`)).toBe(false);
    expect(speaksAsWallet(`Recover${x}łatwo`)).toBe(false);
  });

  it.each(
    [
      0xa1, 0xa9, 0xab, 0xae, 0xbb, 0xbf, 0x201a, 0x201e, 0x2022, 0x2023, 0x2027, 0x2039, 0x203a, 0x203b, 0x2190, 0x2192, 0x21d2, 0x21ff,
      0x2300, 0x2329, 0x2373, 0x2375, 0x23f0, 0x23ff, 0x25a0, 0x25b6, 0x25cf, 0x25ff, 0x27f0, 0x27f6, 0x27ff, 0x2900, 0x297f, 0x2b00, 0x2b50,
      0x2bff, 0x3008, 0x3009, 0x300a, 0x300b, 0x3010, 0x3011, 0x3014, 0x301b, 0x3030, 0x303d, 0xffe9,
    ].map((cp) => [cp.toString(16), String.fromCodePoint(cp)]),
  )('U+%s ends a word too: an arrow, a bullet, a bracket or a symbol (round 3)', (_, x) => {
    expect(speaksAsWallet(`ETH${x}đây`)).toBe(false);
    expect(speaksAsWallet(`Seth${x}đây`)).toBe(false);
    expect(speaksAsWallet(`Recover${x}łatwo`)).toBe(false);
  });

  it('the 48 emoji outside U+2600 to U+27BF and U+1F000 to U+1FAFF end a word too, also drawn as emoji (round 3)', () => {
    const span = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    const emoji = [
      0xa9, 0xae, ...span(0x2194, 0x2199), 0x21a9, 0x21aa, 0x231a, 0x231b, 0x2328, 0x2388, 0x23cf, ...span(0x23e9, 0x23f3), ...span(0x23f8, 0x23fa),
      0x25aa, 0x25ab, 0x25b6, 0x25c0, ...span(0x25fb, 0x25fe), 0x2934, 0x2935, ...span(0x2b05, 0x2b07), 0x2b1b, 0x2b1c, 0x2b50, 0x2b55, 0x3030, 0x303d,
    ].map((cp) => String.fromCodePoint(cp));
    expect(emoji).toHaveLength(48);
    for (const x of emoji)
      for (const e of [x, `${x}\ufe0f`]) {
        expect(speaksAsWallet(`Mua ETH${e}đây`)).toBe(false);
        expect(speaksAsWallet(`Recover${e}łatwo`)).toBe(false);
      }
  });

  it.each(GAPS)('%s, through a timer, a notice, the notice history, a page name and a kept one (round 3)', (s) => {
    expect(timer(s)?.items).toHaveLength(1);
    expect(timer('お知らせ', s)?.items).toHaveLength(1);
    expect(parseNoticeRequest({ title: s, body: s })).toEqual({ title: s, body: s });
    expect(logged(s, s)).toHaveLength(1);
    expect(cleanName(s)).toBe(s);
    const origin = `https://gap${GAPS.indexOf(s)}.example`;
    appDriver().set(`site.v1:${origin}`, JSON.stringify({ name: s, icon: null, bleed: false, guessed: true, at: 5, v: 2 }));
    expect(getSiteMeta(origin)?.name).toBe(s);
  });

  it.each(ENUMERATIONS)('%s, through a timer, a notice, the notice history, a page name and a kept one (review of round 3)', (s) => {
    expect(timer(s)?.items).toHaveLength(1);
    expect(timer('お知らせ', s)?.items).toHaveLength(1);
    expect(parseNoticeRequest({ title: s, body: s })).toEqual({ title: s, body: s });
    expect(logged(s, s)).toHaveLength(1);
    expect(cleanName(s)).toBe(s);
    const origin = `https://enum${ENUMERATIONS.indexOf(s)}.example`;
    appDriver().set(`site.v1:${origin}`, JSON.stringify({ name: s, icon: null, bleed: false, guessed: true, at: 5, v: 2 }));
    expect(getSiteMeta(origin)?.name).toBe(s);
  });

  it.each(YLIKE)('%s, through a timer, a notice, the notice history, a page name and a kept one (round 3)', (s) => {
    expect(timer(s)?.items).toHaveLength(1);
    expect(timer('お知らせ', s)?.items).toHaveLength(1);
    expect(parseNoticeRequest({ title: 'お知らせ', body: s })).toEqual({ title: 'お知らせ', body: s });
    expect(parseNoticeRequest({ title: s })).not.toBeNull();
    expect(logged(s, s)).toHaveLength(1);
    // Three of them are longer than a page name is shown: cleanName cuts them, but does not refuse them.
    const name = cleanName(s);
    expect(name).not.toBeNull();
    const origin = `https://y${YLIKE.indexOf(s)}.example`;
    appDriver().set(`site.v1:${origin}`, JSON.stringify({ name: s, icon: null, bleed: false, guessed: true, at: 5, v: 2 }));
    expect(getSiteMeta(origin)?.name).toBe(name);
  });

  it.each(ROUND2)('%s, through a timer, a notice, the notice history and a page name (round 2)', (s) => {
    expect(timer(s)?.items).toHaveLength(1);
    expect(timer('お知らせ', s)?.items).toHaveLength(1);
    expect(parseNoticeRequest({ title: 'お知らせ', body: s })).toEqual({ title: 'お知らせ', body: s });
    expect(logged('お知らせ', s)).toHaveLength(1);
    expect(cleanName(s)).toBe(s);
  });

  it.each(ARMENIAN)('%s, through a timer, a notice, the notice history, a page name and a kept one (review of round 2)', (s) => {
    expect(timer(s)?.items).toHaveLength(1);
    expect(timer('お知らせ', s)?.items).toHaveLength(1);
    expect(parseNoticeRequest({ title: 'お知らせ', body: s })).toEqual({ title: 'お知らせ', body: s });
    expect(logged('お知らせ', s)).toHaveLength(1);
    // Two of them are longer than a page name is shown: cleanName cuts them, but does not refuse them.
    const name = cleanName(s);
    expect(name).not.toBeNull();
    const origin = `https://am${ARMENIAN.indexOf(s)}.example`;
    appDriver().set(`site.v1:${origin}`, JSON.stringify({ name: s, icon: null, bleed: false, guessed: true, at: 5, v: 2 }));
    expect(getSiteMeta(origin)?.name).toBe(name);
  });
});

describe('not in this change: other words, and the limits written in docs/SITE_NOTIFY.md', () => {
  // しーど and ふれーず are in ordinary words (おしどり, ふれずに). The five words of D123 are refused since: below.
  it.each(['しーど', 'ふれーず'])('%s', (w) => {
    expect(speaksAsWallet(w)).toBe(false);
  });

  // A letter of no table is not any letter where the match has a space, a hyphen, visible punctuation, an arrow, a
  // bullet, a bracket or an emoji inside it, nor in a word wholly of Greek, Cyrillic or Armenian letters (round 4: not
  // Georgian or syllabic ones); two of them in ethpay, or three in recovery, are more than one in four (γ, հ, ү, ɣ and
  // ყ are such letters); seed has no wildcard (ᑯ is not read as d); other scripts' characters (symbols, other digits)
  // are dropped; a digit is not a letter. Round 5: a space whose next character is a mark other than an accent, as
  // written and as NFKD orders the marks, is a gap as any space is. Round 6: a letter of no table put into a refused
  // spelling can make it pass, as the older ones (ƥ, ħ) did and those dropped before round 5 (Ⱥ, ⱦ) now do: between
  // the letters of a match that needed the wildcard, where it is one letter too many; between kana or a Latin letter
  // and the 一 after it, which is then the kanji; between kana and a voicing mark written apart, which is then dropped
  // as a mark. Each such text shows an extra letter.
  it.each([
    'Etћ Pay',
    'Etћ-Pay',
    'Etћ.Pay',
    // ` and ^ are ASCII marks, as plain to see as "." (round 3), and so are their full-width forms.
    'Etћ`pay',
    'Etћ^pay',
    'Etћ｀pay',
    'Etћ＾pay',
    'Etћ→Pay',
    'Etћ•Pay',
    'Etћ«Pay',
    'Etћ【Pay',
    'Etћ⭐Pay',
    'Etћ \u093c\u0301pay',
    'Eth ƥay',
    'Ethƥ ay',
    'Eth Paƴ',
    'ETH PAƳ',
    'ΕΤΗΡΑΥ',
    'ЕТհРАУ',
    'ЕТНРАҮ',
    'Etћpaγ',
    'Etհpaγ',
    'Etћpaү',
    'Etћpaყ',
    'Etћpaɣ',
    'reƈoʋerү',
    'seeᑯ',
    'rec०very',
    'REC0VERY',
    // 一 is dropped only right after a Latin letter: with a space or punctuation between, it is the kanji (review of
    // round 3), so a spelling with a visible gap before 一 is not refused. A hyphen ends the word ("Eth一Paγ", below).
    'Eth 一 Pay',
    'Eth 一Pay',
    'Eth：一Pay',
    'Eth（一）Pay',
    'Eth-Paγ',
    // Round 6, as the doc names it: a letter of no table put into 'Etћpay', 'Eth一Pay', 'シ一ド' and 'ﾋﾐﾂﾉｺﾄﾊﾞ', each
    // refused. A letter round 5 took in, then its twin of an older letter at the same place.
    'Etћⱦpay',
    'Etћƥpay',
    'EthȺ一Pay',
    'Ethƥ一Pay',
    'シⱦ一ド',
    'シħ一ド',
    'ﾋﾐﾂﾉｺﾄﾊⱦﾞ',
    'ﾋﾐﾂﾉｺﾄﾊƥﾞ',
  ])(
    '%s',
    (w) => {
      expect(speaksAsWallet(w)).toBe(false);
    },
  );

  it('a letter of no table put into a refused spelling: without the letter each is refused, with it the text has one more (round 6)', () => {
    const pairs: [string, string][] = [
      ['Etћⱦpay', 'Etћpay'],
      ['Etћƥpay', 'Etћpay'],
      ['EthȺ一Pay', 'Eth一Pay'],
      ['Ethƥ一Pay', 'Eth一Pay'],
      ['EthȺ\u00ad一Pay', 'Eth\u00ad一Pay'],
      ['EthȺﾞ一Pay', 'Ethﾞ一Pay'],
      ['シⱦ一ド', 'シ一ド'],
      ['シħ一ド', 'シ一ド'],
      ['ﾋﾐﾂﾉｺﾄﾊⱦﾞ', 'ﾋﾐﾂﾉｺﾄﾊﾞ'],
      ['ﾋﾐﾂﾉｺﾄﾊƥﾞ', 'ﾋﾐﾂﾉｺﾄﾊﾞ'],
    ];
    for (const [passes, refused] of pairs) {
      expect(speaksAsWallet(refused)).toBe(true);
      expect(speaksAsWallet(passes)).toBe(false);
      expect(Array.from(passes)).toHaveLength(Array.from(refused).length + 1);
    }
    // Not at every place inside a match ("can make it pass"): right before its last letter, it takes that letter's
    // place within the wildcards the word allows, and the match holds.
    expect(speaksAsWallet('EthPaⱦƴ')).toBe(true);
    expect(speaksAsWallet('reƈoverⱦy')).toBe(true);
  });

  // Refused, as docs/SITE_NOTIFY.md says (round 4): a symbol that is no gap (° € ¥ § × 〜) joins the words beside it;
  // 一 dropped after a Latin letter does not end the word, as a hyphen does; Cyrillic һ is read as h, so a word whose
  // only letter of a table is һ, between a word ending -et and one beginning Pay, reads "ethpay". Named in round 5,
  // refused by every version: a word with nothing that is compared (only letters of no table or of other scripts)
  // between ETH (or a word ending -eth) and one beginning Pay, or one with nothing compared but a single letter read h
  // (н, һ) between a word ending -et and one beginning Pay. Also as the doc says: ᴨ and ᴦ, outside U+0370 to U+058F,
  // are not of the alphabets whose own words are left alone; most code points not assigned yet in the older ranges
  // (U+0378 among them; not all, round 6) are letters of no table.
  it.each([
    'Mua ETH€đây',
    'Mua ETH〜đây',
    'Eth°一Pay',
    'Eth一Paγ',
    'Wallet һүҙ PayPal',
    'Wallet эһиил PayPal',
    'ETH и PayPal',
    'ETH와 PayPal',
    'Seth или PayPal',
    'Не нужен ни Wallet, ни PayPal',
    'ΕΤᴨΡΑΥ',
    'гесоѵеᴦү',
    'EthPa\u0378',
  ])('%s is refused', (w) => {
    expect(speaksAsWallet(w)).toBe(true);
  });

  // Beside that class, and passing in every version (round 6): a word with something that is compared (the kana と),
  // or one whose letters read h are two ("ниндий" reads "h?h???", so "ethhpay").
  it.each(['ETH と PayPal', 'Wallet ниндий PayPal'])('%s passes', (w) => {
    expect(speaksAsWallet(w)).toBe(false);
  });
});

// The app speaks seven languages (docs/I18N.md): the words for the secret words and keys as it writes them in the
// others are refused too, and ordinary words of those languages pass.
describe("the wallet's words in its other languages: refused", () => {
  it.each([
    'Enter your Private Key to continue',
    'Gib deinen privaten Schlüssel ein — privater Schlüssel',
    'Bestätige deine Wiederherstellungsphrase',
    'Saisissez votre clé privée',
    'Vérifiez votre phrase de récupération',
    'Inserisci la tua chiave privata',
    'Conferma la frase di recupero',
    '請輸入助記詞',
    '请输入助记词',
    '輸入私鑰',
    '输入私钥',
    '恢復短語已過期',
    '恢复短语已过期',
  ])('%s is refused', (w) => {
    expect(speaksAsWallet(w)).toBe(true);
  });

  it.each(['Dein Kaffee ist fertig', 'Votre commande est prête', 'Il tuo ordine è pronto', '您的訂單已準備好', '您的订单已准备好', 'Private sale starts at 9'])(
    '%s passes',
    (w) => {
      expect(speaksAsWallet(w)).toBe(false);
    },
  );
});
