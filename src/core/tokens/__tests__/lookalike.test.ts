import { colorOfHue, TOKEN_SLATE, tokenColor } from '@/theme/tokenColors';

import { cleanTokenText, readsAs } from '../lookalike';
import { customToken, DEFAULT_TOKENS, imitated, isAdded, findToken, withLook } from '../registry';

/**
 * Audit L11: a contract chooses its own symbol and name. One that reads as a listed currency, however it is
 * written, is marked when it is added and on its card, and never gets that currency's sign or colour.
 */
const ch = (...codes: number[]) => String.fromCodePoint(...codes);
const FULL_JPYC = ch(0xff2a, 0xff30, 0xff39, 0xff23);
const CYRILLIC_P = ch(0x420);
const ZERO_WIDTH = ch(0x200b);
const RTL_OVERRIDE = ch(0x202e);
const GREEK_ETH = ch(0x395, 0x3a4, 0x397);
const YEN = ch(0xa5);
const FULL_YEN = ch(0xffe5);
const XI = ch(0x39e);
const ADDR = '0x00000000000000000000000000000000000000cc';

describe('cleanTokenText', () => {
  it('keeps a symbol as it reads: NFKC, nothing hidden, one line', () => {
    expect(cleanTokenText(FULL_JPYC, 12)).toBe('JPYC');
    expect(cleanTokenText(`JP${ZERO_WIDTH}YC`, 12)).toBe('JPYC');
    expect(cleanTokenText(`${RTL_OVERRIDE}CYPJ`, 12)).toBe('CYPJ');
    expect(cleanTokenText(' JPY\n\tCoin ', 40)).toBe('JPY Coin');
    expect(cleanTokenText('ABCDEFGHIJKLMN', 12)).toBe('ABCDEFGHIJKL');
  });
});

describe('readsAs', () => {
  it('reads look-alikes the same', () => {
    const jpyc = readsAs('JPYC');
    for (const fake of [FULL_JPYC, `J${CYRILLIC_P}YC`, `JP${ZERO_WIDTH}YC`, 'jpyc', 'J.P.Y.C', '$JPYC', 'JPYC ', `J${ch(0x301)}PYC`]) expect(readsAs(fake)).toBe(jpyc);
    expect(readsAs('C0lNU')).toBe(readsAs('COINU'));
    expect(readsAs(GREEK_ETH)).toBe(readsAs('ETH'));
    expect(readsAs('JPY Coin')).toBe(readsAs('JPYCoin'));
  });

  it('tells different names apart', () => {
    expect(readsAs('USDC')).not.toBe(readsAs('JPYC'));
    expect(readsAs('WETH')).not.toBe(readsAs('ETH'));
    expect(readsAs('日本円')).toBe('日本円');
  });
});

describe('a token added by hand that passes for a listed currency', () => {
  it('is marked with the currency it is not, by its symbol or by its name', () => {
    expect(imitated('ethereum', 'JPYC')).toBe('JPYC');
    expect(imitated('base', FULL_JPYC)).toBe('JPYC');
    expect(imitated('ethereum', 'XYZ', 'JPY Coin')).toBe('JPYC');
    expect(imitated('ethereum', 'XYZ', 'Ether')).toBe('ETH');
    expect(imitated('polygon', 'P0L')).toBe('POL');
    expect(imitated('ethereum', 'COINU')).toBe('COINU');
    expect(imitated('ethereum', 'USDC', 'USD Coin')).toBeUndefined();
  });

  it('is kept as it reads, says 偽物の可能性 on its card, and is grey whatever colour was chosen', () => {
    const fake = customToken('ethereum', ADDR, `J${CYRILLIC_P}${ZERO_WIDTH}YC`, 18, { hue: 218 }, 'JPY Coin');
    expect(fake.symbol).toBe(`J${CYRILLIC_P}YC`);
    expect(fake.imitates).toBe('JPYC');
    expect(fake.note).toBe('偽物の可能性');
    expect(tokenColor(fake)).toEqual(colorOfHue(TOKEN_SLATE));
    const plain = customToken('ethereum', ADDR, 'TUSD', 18, { hue: 218 });
    expect(plain.imitates).toBeUndefined();
    expect(plain.note).toBe('追加したトークン');
    expect(tokenColor(plain)).toEqual(colorOfHue(218));
  });

  it("never gets a listed currency's sign, typed or as its first letter", () => {
    expect(customToken('ethereum', ADDR, 'FAKE', 18, { mark: YEN }).mark).toBe('F');
    expect(customToken('ethereum', ADDR, 'FAKE', 18, { mark: FULL_YEN }).mark).toBe('F');
    expect(customToken('ethereum', ADDR, 'FAKE', 18, { mark: XI }).mark).toBe('F');
    expect(customToken('ethereum', ADDR, `${YEN}EN`, 18).mark).toBe('?');
    const added = customToken('ethereum', ADDR, 'FAKE', 18);
    expect(isAdded(added)).toBe(true);
    expect(withLook(added, { mark: YEN }).mark).toBe('F');
    expect(withLook(added, { mark: 'ふ' }).mark).toBe('ふ');
    // A listed currency keeps its own.
    const jpyc = findToken('ethereum:JPYC')!;
    expect(isAdded(jpyc)).toBe(false);
    expect(withLook(jpyc, { mark: YEN }, jpyc.mark).mark).toBe(YEN);
  });
});

/**
 * Audit A2-L1: what the L11 lists missed. Characters drawn as nothing besides the ones they had, and letters of other
 * scripts drawn like Latin ones (from the PoC docs/security/poc/2026-12-11/tests/F18-01-code/lookalike-unit.test.ts).
 */
describe('what the L11 lists missed (audit A2-L1)', () => {
  it.each([
    ['VS17', 0xe0100],
    ['VS256', 0xe01ef],
    ['U+FFF0', 0xfff0],
    ['U+FFF8', 0xfff8],
    ['U+E0080', 0xe0080],
    ['U+E01F0', 0xe01f0],
    ['U+E0FFF', 0xe0fff],
  ])('takes out %s, which is drawn as nothing', (_l, c) => {
    expect(cleanTokenText(`JPY${ch(c)}C`, 12)).toBe('JPYC');
    expect(readsAs(`JPY${ch(c)}C`)).toBe(readsAs('JPYC'));
  });

  it('keeps the selector an emoji is drawn with', () => {
    expect(cleanTokenText(`HEART${ch(0x2764, 0xfe0f)}`, 12)).toBe(`HEART${ch(0x2764, 0xfe0f)}`);
  });

  it.each([
    ['Lisu', ch(0xa4d9, 0xa4d1, 0xa4ec, 0xa4da), 'JPYC'],
    ['Cherokee', ch(0x13ab, 0x13e2, 0x13a9, 0x13df), 'JPYC'],
    ['Cherokee small letters', ch(0xab7b, 0xabb2, 0xab79, 0xabaf), 'JPYC'],
    ['the palochka', `CO${ch(0x4c0)}NU`, 'COINU'],
    ['the small palochka', `CO${ch(0x4cf)}NU`, 'COINU'],
    ['small capitals', ch(0x1d0a, 0x1d18, 0x28f, 0x1d04), 'JPYC'],
    ['a small capital I', `CO${ch(0x26a)}NU`, 'COINU'],
    ['the Armenian oh', `C${ch(0x585)}INU`, 'COINU'],
    ['Coptic', `J${ch(0x2ca3)}Y${ch(0x2ca5)}`, 'JPYC'],
    ['Canadian syllabics', `${ch(0x148d, 0x146d)}YC`, 'JPYC'],
    ['a dotless j', `${ch(0x237)}PYC`, 'JPYC'],
    ['O with a stroke', `C${ch(0xd8)}INU`, 'COINU'],
    ['o with a stroke', `C${ch(0xf8)}INU`, 'COINU'],
    ['a barred o', `C${ch(0x275)}INU`, 'COINU'],
    ['J with a stroke', `${ch(0x248)}PYC`, 'JPYC'],
    ['P with a stroke', `J${ch(0x2c63)}YC`, 'JPYC'],
    ['Y with a stroke', `JP${ch(0x24e)}C`, 'JPYC'],
    ['C with a stroke', `JPY${ch(0x23b)}`, 'JPYC'],
    ['I with a stroke', `CO${ch(0x197)}NU`, 'COINU'],
    ['U bar', `COIN${ch(0x244)}`, 'COINU'],
    ['H with a stroke', `ET${ch(0x126)}`, 'ETH'],
    ['T with a stroke', `E${ch(0x166)}H`, 'ETH'],
    ['L with a stroke', `PO${ch(0x141)}`, 'POL'],
    ['P with a hook', `J${ch(0x1a4)}YC`, 'JPYC'],
    ['Y with a hook', `JP${ch(0x1b3)}C`, 'JPYC'],
    ['C with a hook', `JPY${ch(0x187)}`, 'JPYC'],
    ['j with a crossed tail', `${ch(0x29d)}PYC`, 'JPYC'],
    ['the Cyrillic er with a tick', `J${ch(0x48e)}YC`, 'JPYC'],
    ['O with a loop', `C${ch(0xa74c)}INU`, 'COINU'],
    ['the Ukrainian ie', `${ch(0x404)}TH`, 'ETH'],
    ['the open e', `${ch(0x25b)}TH`, 'ETH'],
    ['the Tifinagh yar', `C${ch(0x2d54)}INU`, 'COINU'],
    ['the Arabic alef', `CO${ch(0x627)}NU`, 'COINU'],
    ['the Hebrew vav', `CO${ch(0x5d5)}NU`, 'COINU'],
    ['the Devanagari zero', `C${ch(0x966)}INU`, 'COINU'],
    ['the Hangul ieung', `C${ch(0x3147)}INU`, 'COINU'],
    ['the Hangul i', `CO${ch(0x3163)}NU`, 'COINU'],
    ['the Hangul syllable i (ieung and i)', `C${ch(0xc774)}NU`, 'COINU'],
    ['the kanji of one stroke', `CO${ch(0x4e28)}NU`, 'COINU'],
    ['the Osage O', `C${ch(0x104c2)}INU`, 'COINU'],
    ['the Carian O', `C${ch(0x102ab)}INU`, 'COINU'],
  ])('reads %s as the Latin letters it is drawn like', (_l, fake, listed) => {
    expect(readsAs(fake)).toBe(readsAs(listed));
  });

  it.each([
    ['the sign for an element of', `${ch(0x2208)}TH`, 'ETH', 'TH'],
    ['a white circle', `C${ch(0x25cb)}INU`, 'COINU', 'CINU'],
    ['the ideographic zero', `C${ch(0x3007)}INU`, 'COINU', 'CINU'],
    ['a cup', `COIN${ch(0x222a)}`, 'COINU', 'COIN'],
  ])('reads %s as the letter it is drawn like in the reading with every letter, and as a sign otherwise', (_l, fake, listed, plain) => {
    expect(readsAs(fake, 'all')).toBe(readsAs(listed));
    expect(readsAs(fake)).toBe(plain);
    expect(readsAs(fake, 'none')).toBe(plain);
  });

  it('still reads bars and dots between the letters as nothing; a bar reads as I only when asked', () => {
    for (const between of ['|', ch(0x2223), ch(0x2022), '.']) expect(readsAs(['J', 'P', 'Y', 'C'].join(between))).toBe('JPYC');
    expect(readsAs('CO|NU')).toBe('CONU');
    for (const bar of ['|', ch(0xa6), ch(0x5c0), ch(0x2223), ch(0x2502), ch(0xffe8), ch(0x23d0), ch(0x2758)]) expect(readsAs(`CO${bar}NU`, 'all')).toBe('COINU');
  });

  const hex = (c: number) => c.toString(16).toUpperCase().padStart(4, '0');

  // Review of A2-L1: as a sign before, after or between the letters, they read as nothing, as L11 read them.
  it.each([0x25cb, 0x25ef, 0x2b58, 0x3007, 0x222a, 0x22c3, 0x2229, 0x2282, 0x22a4, 0x2208].map((c) => [hex(c), c] as const))('still reads U+%s before, after or between the letters as nothing', (_h, c) => {
    for (const fake of [`JPYC${ch(c)}`, `${ch(c)}JPYC`, `JPYC ${ch(c)}`, `J${ch(c)}P${ch(c)}Y${ch(c)}C`]) expect(readsAs(fake)).toBe('JPYC');
    expect(readsAs(`${ch(c)} JPY Coin`)).toBe(readsAs('JPY Coin'));
  });

  // Review of A2-L1: a letter drawn as a bar can stand between the letters as a bar does (J丨P丨Y丨C). Only the
  // reading with none of them as a letter leaves it out; the others still read it as I.
  // Review of A2-L1: the danda, the Tibetan shad, the CJK stroke, the epigraphic I longa and the NKo a, drawn as a bar too.
  it.each(
    [0x1c0, 0x4c0, 0x4cf, 0x2d4f, 0x16c1, 0x5d5, 0x5df, 0x627, 0x661, 0x6f1, 0x4e28, 0x2f01, 0x1175, 0x3163, 0xa4f2, 0x2c92, 0x2c93, 0x964, 0xf0d, 0x31d1, 0xa7fe, 0x7ca].map(
      (c) => [hex(c), c] as const,
    ),
  )(
    'reads the letter drawn as a bar U+%s as nothing only in the reading with none',
    (_h, c) => {
      expect(readsAs(['J', 'P', 'Y', 'C'].join(ch(c)), 'none')).toBe('JPYC');
      expect(readsAs(`CO${ch(c)}NU`, 'none')).toBe('CONU');
      expect(readsAs(`CO${ch(c)}NU`)).toBe('COINU');
      expect(readsAs(`CO${ch(c)}NU`, 'all')).toBe('COINU');
    },
  );

  // Review of A2-L1: other characters drawn as a plain vertical bar that stand between the letters (pieces of brackets
  // and of the integral sign, eighth blocks, the power-on sign, the Hangzhou one) are bars as | is (not in 'allAsBefore', below).
  it.each([0x23b8, 0x23b9, 0x258f, 0x2595, 0x23a2, 0x23a5, 0x23aa, 0x23ae, 0x23fd, 0x3021].map((c) => [hex(c), c] as const))(
    'reads the bar U+%s as nothing between the letters, and as I only when asked',
    (_h, c) => {
      expect(readsAs(['J', 'P', 'Y', 'C'].join(ch(c)))).toBe('JPYC');
      expect(readsAs(['J', 'P', 'Y', 'C'].join(ch(c)), 'none')).toBe('JPYC');
      expect(readsAs(`CO${ch(c)}NU`)).toBe('CONU');
      expect(readsAs(`CO${ch(c)}NU`, 'all')).toBe('COINU');
    },
  );

  // Review of A2-L1, round 3: 'allAsBefore' is the reading with every letter as it was before those were bars. There
  // they stand between the letters, while | and the signs are letters, so a fake marked then reads as it did.
  it.each([0x23b8, 0x23b9, 0x258f, 0x2595, 0x23a2, 0x23a5, 0x23aa, 0x23ae, 0x23fd, 0x3021].map((c) => [hex(c), c] as const))(
    "reads the bar U+%s as nothing in 'allAsBefore', and | and the signs beside it as letters",
    (_h, c) => {
      expect(readsAs(`CO${ch(c)}NU`, 'allAsBefore')).toBe('CONU');
      for (const fake of [`CO|NU${ch(c)}`, `${ch(c)}CO|NU`, `C${ch(0x25cb)}INU${ch(c)}`, `CO${ch(c)}|${ch(c)}NU`]) {
        expect(readsAs(fake, 'allAsBefore')).toBe('COINU');
        expect(readsAs(fake, 'all')).not.toBe('COINU');
      }
    },
  );

  it.each([
    [`CO|NU${ch(0x23a2)}`, 'COINU'],
    [`${ch(0x23a2)}CO|NU`, 'COINU'],
    [`C${ch(0x25cb)}INU${ch(0x23a2)}`, 'COINU'],
    [`C${ch(0x25cb)}INU${ch(0x258f)}`, 'COINU'],
    [`JPY${ch(0x2282, 0x23a2)}`, 'JPYC'],
    [`PO|${ch(0x23a2)}`, 'POL'],
    [`JPY${ch(0x2595)}Co${ch(0xa6)}n`, 'JPY Coin'],
  ])("reads %s in 'allAsBefore' as %s", (fake, listed) => {
    expect(readsAs(fake, 'allAsBefore')).toBe(readsAs(listed));
  });

  it("reads the listed currencies' symbols, names and lines in 'allAsBefore' as in 'all'", () => {
    for (const t of Object.values(DEFAULT_TOKENS).flat()) {
      for (const said of [t.symbol, t.name, t.note]) if (said) expect(readsAs(said, 'allAsBefore')).toBe(readsAs(said, 'all'));
    }
  });

  it('still tells other names apart', () => {
    for (const [a, b] of [
      ['USDC', 'JPYC'],
      ['WETH', 'ETH'],
      ['SHIB', 'COINU'],
      ['PEPE', 'POL'],
    ]) {
      expect(readsAs(a)).not.toBe(readsAs(b));
      expect(readsAs(a, 'all')).not.toBe(readsAs(b));
      expect(readsAs(a, 'none')).not.toBe(readsAs(b));
      expect(readsAs(a, 'allAsBefore')).not.toBe(readsAs(b));
    }
    expect(readsAs('日本円')).toBe('日本円');
  });
});

/**
 * Audit A2-L40: the app's own lines about the listed currencies (日本円のステーブルコイン, コイヌ) are compared as their
 * symbols and names are (registry listedNames), so a line written with look-alike kana or kanji reads the same; and the
 * Latin-1 signs L11 kept (¥, ®, ©, °…), × and ÷ stand between the letters like any other sign. From the PoC
 * docs/security/poc/2026-12-11/tests/F18-02-code/card-line.test.tsx.
 */
describe("signs and the app's own lines (audit A2-L40)", () => {
  it.each(['¥JPYC', 'JPYC®', 'JPYC©', '©JPYC', 'JPYC°', '¡JPYC¡', '«JPYC»', '§JPYC¶', 'J×P×Y×C', 'J÷P÷Y÷C', 'J±P±Y±C'])('reads %s as JPYC in every reading', (fake) => {
    expect(readsAs(fake)).toBe('JPYC');
    expect(readsAs(fake, 'all')).toBe('JPYC');
    expect(readsAs(fake, 'none')).toBe('JPYC');
  });

  it('keeps ™ as the letters NFKC makes of it (registry keysOf reads them off the end), and reads ° as a sign, not an O', () => {
    expect(readsAs('JPYC™')).toBe('JPYCTM');
    expect(readsAs('C°INU')).toBe('CINU');
  });

  it.each([
    ['the kanji one for the long vowel mark', '日本円のステ一ブルコイン', '日本円のステーブルコイン'],
    ['a full-width hyphen for it', '日本円のステ－ブルコイン', '日本円のステーブルコイン'],
    ['the half-width long vowel mark', '日本円のステｰブルコイン', '日本円のステーブルコイン'],
    ['ソ for ン', '日本円のステーブルコイソ', '日本円のステーブルコイン'],
    ['儿 for ル', '日本円のステーブ儿コイン', '日本円のステーブルコイン'],
    ['又 for ヌ', 'コイ又', 'コイヌ'],
    ['亻 for イ', 'コ亻ヌ', 'コイヌ'],
    ['the radical ⺅ for イ', 'コ⺅ヌ', 'コイヌ'],
  ])('reads a line written with %s as the line', (_l, fake, line) => {
    expect(readsAs(fake)).toBe(readsAs(line));
  });

  it.each([
    ['二', 'ニ'],
    ['力', 'カ'],
    ['口', 'ロ'],
    ['工', 'エ'],
    ['卜', 'ト'],
    ['夕', 'タ'],
    ['八', 'ハ'],
    ['へ', 'ヘ'],
  ])('reads %s as the katakana %s it is drawn like', (look, kana) => {
    expect(readsAs(look)).toBe(readsAs(kana));
  });

  it('changes only what is compared: a name is kept and shown as written', () => {
    expect(cleanTokenText('日本円のステーブルコイン', 40)).toBe('日本円のステーブルコイン');
    expect(cleanTokenText('コイ又', 40)).toBe('コイ又');
    expect(cleanTokenText('JPYC®', 12)).toBe('JPYC®');
  });

  it('still tells other lines apart', () => {
    expect(readsAs('コイン')).not.toBe(readsAs('コイヌ'));
    expect(readsAs('日本円')).not.toBe(readsAs('日本円のステーブルコイン'));
    expect(readsAs('手数料')).not.toBe(readsAs('手数料に使います'));
  });
});
