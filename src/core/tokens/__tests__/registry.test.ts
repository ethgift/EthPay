import type { ChainClient } from '@/core/chain/client';
import { customNetwork, setCustomNetworks } from '@/core/chain/networks';
import { catalogOf, LANGUAGES, setLanguage } from '@/i18n';
import { colorOfHue, TOKEN_SLATE, tokenColor } from '@/theme/tokenColors';

import { readTokenInfo } from '../info';
import {
  cardLine,
  cleanHue,
  cleanMark,
  cleanMemo,
  cleanTokenName,
  cleanTokenUrl,
  customToken,
  DEFAULT_TOKENS,
  defaultMark,
  defaultMemo,
  findToken,
  imitated,
  isEther,
  TOKEN_MEMO_MAX,
  tokenMemo,
  tokensFor,
  tokenUrlOk,
  withExtras,
  withLook,
  withoutListed,
} from '../registry';

// A public development address (Hardhat/Foundry), no real funds.
const ADDR = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

describe("an added token's letter and colour", () => {
  it('starts as the first letter of the symbol and a colour left to the app', () => {
    const t = customToken('local', ADDR, 'shib', 18);
    expect(t.mark).toBe('S');
    expect(t.hue).toBeUndefined();
    expect(t.id).toBe(`local:${ADDR.toLowerCase()}`);
    expect(defaultMark('  犬コイン')).toBe('犬');
    expect(defaultMark('')).toBe('?');
  });

  it("keeps the owner's letter to two characters, without spaces or hidden characters", () => {
    expect(cleanMark('ab', 'SHIB')).toBe('ab');
    expect(cleanMark('abcd', 'SHIB')).toBe('ab');
    expect(cleanMark(' 犬 ', 'SHIB')).toBe('犬');
    expect(cleanMark('\u202Ea\u200Bb', 'SHIB')).toBe('ab');
    expect(cleanMark('🐕🐕🐕', 'SHIB')).toBe('🐕🐕');
  });

  it("falls back to the app's own letter for nothing or for something that is not text", () => {
    expect(cleanMark('', 'SHIB')).toBe('S');
    expect(cleanMark('   ', 'SHIB')).toBe('S');
    expect(cleanMark(undefined, 'SHIB')).toBe('S');
    expect(cleanMark(12, 'SHIB')).toBe('S');
  });

  it('takes a hue from 0 to 359 and nothing else', () => {
    expect(cleanHue(0)).toBe(0);
    expect(cleanHue(359)).toBe(359);
    // Above the hues: the deep tones, black and the greys, and the light tones of the palette (theme/tokenColors).
    expect(cleanHue(540)).toBe(540);
    expect(cleanHue(900)).toBe(900);
    expect(cleanHue(1200)).toBe(1200);
    for (const bad of [2000, -1, 12.5, '140', null, undefined, NaN, Infinity]) expect(cleanHue(bad)).toBeUndefined();
  });

  it('reads a saved look, and drops what does not belong', () => {
    expect(customToken('local', ADDR, 'SHIB', 18, { mark: '犬', hue: 140 })).toMatchObject({ mark: '犬', hue: 140 });
    const odd = customToken('local', ADDR, 'SHIB', 18, { mark: 7 as unknown as string, hue: 2000 });
    expect(odd.mark).toBe('S');
    expect('hue' in odd).toBe(false);
  });

  it('remembers that the owner prefers the letter to the picture, and only then', () => {
    expect(customToken('local', ADDR, 'SHIB', 18, { noImage: true }).noImage).toBe(true);
    expect('noImage' in customToken('local', ADDR, 'SHIB', 18, { noImage: false })).toBe(false);
    expect('noImage' in customToken('local', ADDR, 'SHIB', 18, { noImage: 'yes' as unknown as boolean })).toBe(false);
    const t = customToken('local', ADDR, 'SHIB', 18, { noImage: true });
    expect('noImage' in withLook(t, { mark: 'S' })).toBe(false);
  });

  it('changes the look and can hand the colour back to the app', () => {
    const t = customToken('local', ADDR, 'SHIB', 18, { mark: '犬', hue: 140 });
    expect(withLook(t, { mark: 'x', hue: 285 })).toMatchObject({ mark: 'x', hue: 285, symbol: 'SHIB', decimals: 18 });
    const back = withLook(t, { mark: '' });
    expect(back.mark).toBe('S');
    expect('hue' in back).toBe(false);
  });
});

describe('the listed currencies', () => {
  it('include COINU on Ethereum and on the local chain, between JPYC and the network currency', () => {
    expect(tokensFor('ethereum').map((t) => t.symbol)).toEqual(['JPYC', 'COINU', 'ETH']);
    expect(tokensFor('local').map((t) => t.symbol)).toEqual(['JPYC', 'COINU', 'ETH']);
    expect(tokensFor('polygon').map((t) => t.symbol)).toEqual(['JPYC', 'POL']);
    expect(DEFAULT_TOKENS.base.some((t) => t.symbol === 'COINU')).toBe(false);
  });

  it('are found by their ids', () => {
    expect(findToken('ethereum:COINU')).toMatchObject({ symbol: 'COINU', decimals: 18, mark: 'C' });
    expect(findToken('local:COINU')).toMatchObject({ symbol: 'COINU' });
    expect(findToken('polygon:COINU')).toBeUndefined();
    expect(findToken('ethereum:JPYC')?.symbol).toBe('JPYC');
  });

  it('stand in place of a copy the owner added by hand, so no currency shows twice', () => {
    const listed = tokensFor('ethereum');
    const coinu = findToken('ethereum:COINU')!;
    const byHand = customToken('ethereum', coinu.address!, 'COINU', 18, { hue: 44 });
    const other = customToken('ethereum', '0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE', 'SHIB', 18);
    expect(withoutListed([byHand, other], listed)).toEqual([other]);
    // However the address was written.
    const lower = { ...byHand, address: byHand.address!.toLowerCase() as `0x${string}` };
    expect(withoutListed([lower], listed)).toEqual([]);
    // The same address on another network is another token.
    const elsewhere = customToken('polygon', coinu.address!, 'COINU', 18);
    expect(withoutListed([elsewhere], tokensFor('polygon'))).toEqual([elsewhere]);
  });
});

describe('what the owner writes down about a token', () => {
  // A public development address (Hardhat/Foundry), no real funds.
  const added = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18);

  it('keeps an https address, and puts https in front of a bare one', () => {
    expect(cleanTokenUrl('https://example.com/token?x=1#top')).toBe('https://example.com/token?x=1#top');
    expect(cleanTokenUrl('  example.com/page ')).toBe('https://example.com/page');
    expect(cleanTokenUrl('sub.example.co.jp')).toBe('https://sub.example.co.jp');
    expect(cleanTokenUrl('example.com:8443/x')).toBe('https://example.com:8443/x');
  });

  it('takes nothing that is not an https address', () => {
    for (const bad of ['', '   ', 'http://example.com', 'javascript:alert(1)', 'ftp://example.com', 'example', 'two words', 'https://', 'https://nodot', 'https://a b.com']) {
      expect(cleanTokenUrl(bad)).toBeUndefined();
    }
    // No user name in front of the host: this would open evil.example.
    expect(cleanTokenUrl('https://real.example@evil.example')).toBeUndefined();
    expect(cleanTokenUrl(`https://example.com/${'a'.repeat(400)}`)).toBeUndefined();
    expect(cleanTokenUrl(42)).toBeUndefined();
  });

  it('lets the field be empty, and says when what is typed cannot be kept', () => {
    expect(tokenUrlOk('')).toBe(true);
    expect(tokenUrlOk('  ')).toBe(true);
    expect(tokenUrlOk('example.com')).toBe(true);
    expect(tokenUrlOk('http://example.com')).toBe(false);
    expect(tokenUrlOk('おみせ')).toBe(false);
  });

  it('keeps a note as one short line', () => {
    expect(cleanMemo('  友だちに\nもらった\u0007  ')).toBe('友だちに もらった');
    expect(cleanMemo('')).toBeUndefined();
    expect(cleanMemo(' \n ')).toBeUndefined();
    expect(cleanMemo(7)).toBeUndefined();
    expect(Array.from(cleanMemo('犬'.repeat(200)) ?? '')).toHaveLength(TOKEN_MEMO_MAX);
  });

  it('is kept on the token, and taken away again when it is emptied', () => {
    const noted = withExtras(added, { url: 'example.com', memo: ' テスト ' });
    expect(noted).toMatchObject({ id: added.id, url: 'https://example.com', memo: 'テスト' });
    // Another look leaves it alone.
    expect(withLook(noted, { mark: '犬', hue: 140 })).toMatchObject({ mark: '犬', hue: 140, url: 'https://example.com', memo: 'テスト' });
    const emptied = withExtras(noted, { url: '', memo: '' });
    expect('url' in emptied).toBe(false);
    expect('memo' in emptied).toBe(false);
    // An address that cannot be kept is not kept.
    expect('url' in withExtras(added, { url: 'http://example.com' })).toBe(false);
    expect(customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18, { url: 'example.com', memo: 'm' })).toMatchObject({ url: 'https://example.com', memo: 'm' });
  });
});

describe('a listed currency with a look of the owner\'s own', () => {
  const jpyc = findToken('ethereum:JPYC')!;

  it('goes back to its own sign when the letter is left empty', () => {
    expect(cleanMark('', 'JPYC', '¥')).toBe('¥');
    expect(cleanMark('円', 'JPYC', '¥')).toBe('円');
    expect(withLook(jpyc, { mark: '円', hue: 200 }, jpyc.mark)).toMatchObject({ id: 'ethereum:JPYC', mark: '円', hue: 200 });
    const back = withLook(withLook(jpyc, { mark: '円', hue: 200 }, jpyc.mark), {}, jpyc.mark);
    expect(back).toEqual(jpyc);
  });
});

describe('ether', () => {
  it('is known by its id, not by its symbol alone', () => {
    for (const n of ['ethereum', 'base', 'sepolia', 'local'] as const) expect(isEther(tokensFor(n).find((t) => !t.address))).toBe(true);
    expect(isEther(tokensFor('polygon').find((t) => !t.address))).toBe(false);
    expect(isEther(findToken('ethereum:JPYC'))).toBe(false);
    // A token the owner added that calls itself ETH.
    expect(isEther(customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'ETH', 18))).toBe(false);
    expect(isEther({ symbol: 'ETH' })).toBe(false);
    expect(isEther(null)).toBe(false);
  });
});

describe("a token's name, and the note that starts as it", () => {
  // A public development address (Hardhat/Foundry), no real funds.
  const ADDR = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

  it('the listed currencies carry their names where they have one beyond the symbol', () => {
    expect(findToken('ethereum:ETH')).toMatchObject({ name: 'Ether' });
    expect(findToken('ethereum:JPYC')).toMatchObject({ name: 'JPY Coin' });
    // COINU's contract calls it COINU; POL is POL.
    expect(findToken('ethereum:COINU')?.name).toBeUndefined();
    expect(findToken('polygon:POL')?.name).toBeUndefined();
  });

  it('stands in for a note the owner has not written', () => {
    expect(tokenMemo(findToken('ethereum:ETH')!)).toBe('Ether');
    expect(tokenMemo(findToken('ethereum:JPYC')!)).toBe('JPY Coin');
    expect(tokenMemo(findToken('ethereum:COINU')!)).toBe('コイヌ');
    expect(tokenMemo(customToken('ethereum', ADDR, 'PEPE', 18, {}, 'Pepe'))).toBe('Pepe');
    // A name that only repeats the symbol says nothing: the app's own line stays.
    expect(tokenMemo(customToken('ethereum', ADDR, 'PEPE', 18, {}, 'PEPE'))).toBe('追加したトークン');
    expect(tokenMemo(customToken('ethereum', ADDR, 'PEPE', 18))).toBe('追加したトークン');
    expect(tokenMemo(customToken('ethereum', ADDR, 'PEPE', 18, { memo: 'かえる' }, 'Pepe'))).toBe('かえる');
  });

  it('is cleaned like any text a contract gives', () => {
    expect(cleanTokenName('  Pepe\n Coin\u202e ')).toBe('Pepe Coin');
    expect(cleanTokenName('')).toBeUndefined();
    expect(cleanTokenName(3)).toBeUndefined();
    expect(Array.from(cleanTokenName('x'.repeat(100)) ?? '')).toHaveLength(40);
    expect(customToken('ethereum', ADDR, 'PEPE', 18, {}, ' \n ').name).toBeUndefined();
  });

  it('is not kept as a note: a note equal to it is no note, and emptying the note brings it back', () => {
    const pepe = customToken('ethereum', ADDR, 'PEPE', 18, {}, 'Pepe');
    expect(defaultMemo(pepe)).toBe('Pepe');
    expect('memo' in withExtras(pepe, { memo: 'Pepe' })).toBe(false);
    expect('memo' in customToken('ethereum', ADDR, 'PEPE', 18, { memo: 'Pepe' }, 'Pepe')).toBe(false);
    const noted = withExtras(pepe, { memo: 'かえる' });
    expect(noted).toMatchObject({ name: 'Pepe', memo: 'かえる' });
    expect(tokenMemo(withExtras(noted, { memo: '' }))).toBe('Pepe');
    // Another look keeps the name.
    expect(withLook(noted, { hue: 10 })).toMatchObject({ name: 'Pepe', memo: 'かえる', hue: 10 });
  });
});

/**
 * Audit A2-L1: an added token that passes for a listed currency in ways the L11 lists missed is marked like a plain
 * 'JPYC' (偽物の可能性, grey), and a letter drawn like ¥ is refused like ¥. From the PoCs
 * docs/security/poc/2026-12-11/tests/F18-01-code/lookalike-unit.test.ts and F18-01-impact/vs17-fake-jpyc-path.test.tsx.
 */
describe('an added token that passes for a listed currency in ways L11 missed (audit A2-L1)', () => {
  const ch = (...codes: number[]) => String.fromCodePoint(...codes);
  // A synthetic contract address: no real funds.
  const FAKE = '0x00000000000000000000000000000000000000cc';
  /** Marked as the listed one: 偽物の可能性, and grey whatever colour was chosen (218, next to JPYC's blue). */
  const expectMarked = (symbol: string, listed: string) => {
    const t = customToken('ethereum', FAKE, symbol, 18, { hue: 218 });
    expect(t).toMatchObject({ imitates: listed, note: '偽物の可能性' });
    expect(tokenColor(t)).toEqual(colorOfHue(TOKEN_SLATE));
  };

  it.each([
    ['VS17', 0xe0100],
    ['VS256', 0xe01ef],
    ['U+FFF0', 0xfff0],
    ['U+E0080', 0xe0080],
    ['U+E01F0', 0xe01f0],
  ])('is kept without %s, which is drawn as nothing, and marked', (_l, c) => {
    expect(customToken('ethereum', FAKE, `JPY${ch(c)}C`, 18).symbol).toBe('JPYC');
    expectMarked(`JPY${ch(c)}C`, 'JPYC');
  });

  it('is marked by its name too', () => {
    const fake = customToken('ethereum', FAKE, 'XYZ', 18, {}, `JPY${ch(0xe0100)} Coin`);
    expect(fake).toMatchObject({ name: 'JPY Coin', imitates: 'JPYC', note: '偽物の可能性' });
  });

  it.each([
    ['Lisu', ch(0xa4d9, 0xa4d1, 0xa4ec, 0xa4da), 'JPYC'],
    ['Cherokee', ch(0x13ab, 0x13e2, 0x13a9, 0x13df), 'JPYC'],
    ['the palochka', `CO${ch(0x4c0)}NU`, 'COINU'],
    ['small capitals', ch(0x1d0a, 0x1d18, 0x28f, 0x1d04), 'JPYC'],
    ['O with a stroke', `C${ch(0xd8)}INU`, 'COINU'],
    ['H with a stroke', `ET${ch(0x126)}`, 'ETH'],
    ['L with a stroke', `PO${ch(0x141)}`, 'POL'],
    ['P with a hook', `J${ch(0x1a4)}YC`, 'JPYC'],
    ['the Hangul i', `CO${ch(0x3163)}NU`, 'COINU'],
    ['the kanji of one stroke', `CO${ch(0x4e28)}NU`, 'COINU'],
    ['an ASCII bar for the I', 'CO|NU', 'COINU'],
    ['a box-drawing bar for the I', `CO${ch(0x2502)}NU`, 'COINU'],
    ['a divides sign for the I', `CO${ch(0x2223)}NU`, 'COINU'],
    ['a bar for the L', 'PO|', 'POL'],
  ])('written with %s is marked', (_l, symbol, listed) => {
    expect(imitated('ethereum', symbol)).toBe(listed);
    expectMarked(symbol, listed);
  });

  it('still reads bars between the letters as nothing', () => {
    for (const between of ['|', ch(0x2223), ch(0x2022), '.']) expect(imitated('ethereum', ['J', 'P', 'Y', 'C'].join(between))).toBe('JPYC');
  });

  // Review of A2-L1: the circles, cup, cap, subset, down tack and element of are drawn as letters, but before, after or
  // between the letters they are signs, as L11 read them: such a fake is still marked.
  const SIGNS = [0x25cb, 0x25ef, 0x2b58, 0x3007, 0x222a, 0x22c3, 0x2229, 0x2282, 0x22a4, 0x2208];

  it('is still marked with a sign before or after it, as L11 marked it', () => {
    expectMarked(`JPYC${ch(0x25cb)}`, 'JPYC');
    expectMarked(`${ch(0x3007)}JPYC`, 'JPYC');
    expectMarked(`ETH${ch(0x222a)}`, 'ETH');
    for (const listed of ['JPYC', 'COINU', 'ETH', 'POL']) {
      for (const c of SIGNS) for (const fake of [`${listed}${ch(c)}`, `${ch(c)}${listed}`, `${listed} ${ch(c)}`]) expect(imitated('ethereum', fake)).toBe(listed);
    }
  });

  it('is still marked by a name with such a sign', () => {
    const fake = customToken('ethereum', FAKE, 'XYZ', 18, { hue: 218 }, `${ch(0x25cb)} JPY Coin`);
    expect(fake).toMatchObject({ imitates: 'JPYC', note: '偽物の可能性' });
    expect(tokenColor(fake)).toEqual(colorOfHue(TOKEN_SLATE));
    expect(imitated('ethereum', 'XYZ', `JPY Coin ${ch(0x3007)}`)).toBe('JPYC');
    expect(imitated('ethereum', 'XYZ', `Ether ${ch(0x2208)}`)).toBe('ETH');
  });

  it.each([
    ['a white circle for the O', `C${ch(0x25cb)}INU`, 'COINU'],
    ['the ideographic zero for the O', `C${ch(0x3007)}INU`, 'COINU'],
    ['a cup for the U', `COIN${ch(0x222a)}`, 'COINU'],
    ['a cap for the N', `COI${ch(0x2229)}U`, 'COINU'],
    ['a subset sign for the C', `JPY${ch(0x2282)}`, 'JPYC'],
    ['a down tack for the T', `E${ch(0x22a4)}H`, 'ETH'],
    ['the sign for an element of for the E', `${ch(0x2208)}TH`, 'ETH'],
  ])('is still marked with %s', (_l, symbol, listed) => {
    expect(imitated('ethereum', symbol)).toBe(listed);
    expectMarked(symbol, listed);
  });

  // Review of A2-L1: letters drawn as a bar between the letters, as J|P|Y|C has bars, and a letter drawn as a bar for
  // the I together with a sign or a bar as decoration (the reading of each is kept as it was).
  // The danda, the Tibetan shad, the CJK stroke, the epigraphic I longa and the NKo a (review of A2-L1) are such letters too.
  it.each(
    [0x1c0, 0x4c0, 0x4cf, 0x2d4f, 0x16c1, 0x5d5, 0x5df, 0x627, 0x661, 0x6f1, 0x4e28, 0x1175, 0x3163, 0xa4f2, 0x2c92, 0x964, 0xf0d, 0x31d1, 0xa7fe, 0x7ca].map(
      (c) => [c.toString(16).toUpperCase().padStart(4, '0'), c] as const,
    ),
  )('is marked with the letter drawn as a bar U+%s between its letters or for its I', (_h, c) => {
    expect(imitated('ethereum', ['J', 'P', 'Y', 'C'].join(ch(c)))).toBe('JPYC');
    for (const fake of [`CO${ch(c)}NU`, `CO${ch(c)}NU ${ch(0x25cb)}`, `CO${ch(c)}NU|`, `C|O|${ch(c)}|N|U`]) expect(imitated('ethereum', fake)).toBe('COINU');
    expect(imitated('ethereum', `PO${ch(c)}`)).toBe('POL');
  });

  // Review of A2-L1: other characters drawn as a plain vertical bar (pieces of brackets and of the integral sign, eighth
  // blocks, the power-on sign, the Hangzhou one) are bars as | is: for the I or the L, and between the letters.
  it.each([0x23b8, 0x23b9, 0x258f, 0x2595, 0x23a2, 0x23a5, 0x23aa, 0x23ae, 0x23fd, 0x3021].map((c) => [c.toString(16).toUpperCase().padStart(4, '0'), c] as const))(
    'is marked with the bar U+%s for its I or its L, or between its letters',
    (_h, c) => {
      expectMarked(`CO${ch(c)}NU`, 'COINU');
      expect(imitated('ethereum', `PO${ch(c)}`)).toBe('POL');
      expect(imitated('ethereum', ['J', 'P', 'Y', 'C'].join(ch(c)))).toBe('JPYC');
    },
  );

  // Review of A2-L1, round 3: a bar or a sign for a letter with one of those bars beside it was marked before they were
  // bars, and is marked still (the reading with every letter as it was then is compared too).
  it.each([
    ['| for the I, a bracket piece after', `CO|NU${ch(0x23a2)}`, 'COINU'],
    ['| for the I, a bracket piece before', `${ch(0x23a2)}CO|NU`, 'COINU'],
    ['a circle for the O, a bracket piece after', `C${ch(0x25cb)}INU${ch(0x23a2)}`, 'COINU'],
    ['a circle for the O, an eighth block after', `C${ch(0x25cb)}INU${ch(0x258f)}`, 'COINU'],
    ['a subset sign for the C, a bracket piece after', `JPY${ch(0x2282, 0x23a2)}`, 'JPYC'],
    ['| for the L, a bracket piece after', `PO|${ch(0x23a2)}`, 'POL'],
    ['an eighth block between, a broken bar for the I', `JPY${ch(0x2595)}Co${ch(0xa6)}n`, 'JPYC'],
  ])('is marked as before with %s', (_l, symbol, listed) => {
    expect(imitated('ethereum', symbol)).toBe(listed);
    expect(imitated('ethereum', 'XYZ', symbol)).toBe(listed);
    expectMarked(symbol, listed);
  });

  it('leaves ordinary names with those bars beside them alone', () => {
    for (const [symbol, name] of [
      [`LP${ch(0x23a2)}2`, `Pool ${ch(0x23a2)} 2`],
      [`USDC${ch(0x2595)}`, `USD ${ch(0x258f)} Coin`],
      [`${ch(0x3021)}SHIB`, `Shiba ${ch(0x23aa)} Inu`],
      [`CO|N${ch(0x23a2)}`, `Co|n ${ch(0x25cb)}`],
    ]) {
      const t = customToken('ethereum', FAKE, symbol, 18, { hue: 218 }, name);
      expect(t.imitates).toBeUndefined();
      expect(t.note).toBe('追加したトークン');
      expect(tokenColor(t)).toEqual(colorOfHue(218));
    }
  });

  it('leaves ordinary names alone, also those written with such letters', () => {
    for (const [symbol, name] of [
      ['ØRE', 'Øre'],
      ['ŁAD', 'Ład'],
      ['MØNT', 'Mønt'],
      ['SHIB', 'SHIBA INU'],
      ['TUSD', 'True USD'],
      ['USDC', 'USD Coin'],
      ['JPYW', '日本円'],
      ['KRWC', '원화 코인'],
      ['PEPE', 'Pepe'],
      ['LP|2', 'Pool | 2'],
      ['이더', '이더리움'],
      ['ايث', 'إيثريوم'],
      ['〇〇', '〇〇コイン'],
      ['CONU', 'Conu'],
      ['COIN', 'Coin'],
      ['भारत', 'भारत टोकन।'],
      ['བོད', 'བོད་ཀྱི་དངུལ།'],
      ['ߓߊߣߊ', 'ߓߊߣߊ'],
    ]) {
      const t = customToken('ethereum', FAKE, symbol, 18, { hue: 218 }, name);
      expect(t.imitates).toBeUndefined();
      expect(t.note).toBe('追加したトークン');
      expect(tokenColor(t)).toEqual(colorOfHue(218));
    }
  });

  it.each([
    ['the Kazakh U with a stroke', ch(0x4b0)],
    ['its small letter', ch(0x4b1)],
    ['Y with a stroke', ch(0x24e)],
    ['y with a stroke', ch(0x24f)],
    ['Y with a long stroke laid over it', `Y${ch(0x336)}`],
    ['Y with a short stroke laid over it', `Y${ch(0x335)}`],
    ['the Lisu ya with a stroke laid over it', `${ch(0xa4ec)}${ch(0x336)}`],
    ['the Cherokee gi with a stroke laid over it', `${ch(0x13a9)}${ch(0x336)}`],
    ['the Coptic ua with a stroke laid over it', `${ch(0x2ca8)}${ch(0x336)}`],
  ])('does not take %s, drawn like ¥, for its letter', (_l, mark) => {
    expect(customToken('ethereum', FAKE, 'FAKE', 18, { mark }).mark).toBe('F');
    expect(withLook(customToken('ethereum', FAKE, 'FAKE', 18), { mark }).mark).toBe('F');
  });

  it('gives ? to a symbol that starts with one, as to one that starts with ¥, and keeps other letters', () => {
    expect(customToken('ethereum', FAKE, `${ch(0x4b0)}EN`, 18).mark).toBe('?');
    for (const mark of ['犬', 'ふ', 'Y', 'Yo', 'y', '元']) expect(customToken('ethereum', FAKE, 'FAKE', 18, { mark }).mark).toBe(mark);
    // A listed currency's letter is the owner's to choose, as before.
    const jpyc = findToken('ethereum:JPYC')!;
    expect(withLook(jpyc, { mark: ch(0x4b0) }, jpyc.mark).mark).toBe(ch(0x4b0));
  });
});

describe('an added token may not take 円, 圓 or a sign of money for its letter (D135, audit A2-L1)', () => {
  const ch = (...codes: number[]) => String.fromCodePoint(...codes);
  const FAKE = '0x00000000000000000000000000000000000000cd';
  it.each([
    ['円', '円'],
    ['圓', '圓'],
    ['$', '$'],
    ['€', '€'],
    ['£', '£'],
    ['₿', '₿'],
    ['¢', '¢'],
    ['₩', '₩'],
    ['₹', '₹'],
    ['a full-width $', '＄'],
    ['a full-width ￥', '￥'],
    ['円 after a letter', 'J円'],
    ['$ after a letter', 'U$'],
    ['the Arabic rial sign', ch(0xfdfc)],
    ['the Tamil rupee sign', ch(0x11fdd)],
  ])('%s: the symbol\'s first letter, without a word', (_l, mark) => {
    expect(customToken('ethereum', FAKE, 'FAKE', 18, { mark }).mark).toBe('F');
    expect(withLook(customToken('ethereum', FAKE, 'FAKE', 18), { mark }).mark).toBe('F');
  });

  it.each(['$USD', '€URO', '円トークン', '£GBP', '₿TC'])('a symbol that begins with one (%s) gets ?', (symbol) => {
    expect(customToken('ethereum', FAKE, symbol, 18).mark).toBe('?');
    expect(customToken('ethereum', FAKE, symbol, 18, { mark: '円' }).mark).toBe('?');
  });

  it('one added before with such a letter is redrawn on its next read; JPYC, COINU and ETH keep theirs', () => {
    // An added token is rebuilt from what was saved (customToken) each time the app reads it.
    expect(customToken('ethereum', FAKE, 'YEN', 18, { mark: '円', hue: 10 })).toMatchObject({ mark: 'Y', hue: 10 });
    expect(findToken('ethereum:JPYC')!.mark).toBe('¥');
    const jpyc = findToken('ethereum:JPYC')!;
    expect(withLook(jpyc, { mark: '円' }, jpyc.mark).mark).toBe('円');
    expect(findToken('ethereum:ETH')!.mark).toBe('Ξ');
  });
});

/**
 * Audit A2-L40: the app's own lines about the listed currencies (日本円のステーブルコイン, コイヌ, 手数料に使います) are
 * its words, as their symbols and names are. An added token whose contract name reads as one of them is marked as
 * imitating that currency (偽物の可能性 on its card, grey), as a plain 'JPYC' is; so is one whose symbol is a listed one
 * wrapped in ¥, ®, ©, ™, ℠ or ×. From the PoC docs/security/poc/2026-12-11/tests/F18-02-code/card-line.test.tsx.
 */
describe("an added token that says the app's own words, or wraps a listed symbol in signs (audit A2-L40)", () => {
  // A synthetic contract address: no real funds.
  const FAKE = '0x00000000000000000000000000000000000000c1';
  /** Marked as the listed one: 偽物の可能性 on its card, and grey whatever colour was chosen (218, next to JPYC's blue). */
  const expectMarked = (symbol: string, name: string | undefined, listed: string) => {
    const t = customToken('ethereum', FAKE, symbol, 18, { hue: 218 }, name);
    expect(t).toMatchObject({ imitates: listed, note: '偽物の可能性' });
    expect(cardLine(t)).toBe('偽物の可能性');
    expect(tokenColor(t)).toEqual(colorOfHue(TOKEN_SLATE));
  };

  it("is marked for the app's lines in each of its languages, whichever is shown, also cut to a name's 40 characters (audit A4-I125)", () => {
    const lines = { 日本円のステーブルコイン: 'JPYC', コイヌ: 'COINU', 'Ether: ネットワーク手数料で必要': 'ETH', 手数料に使います: 'ETH' };
    try {
      for (const shown of ['ja', 'fr'] as const) {
        setLanguage(shown);
        for (const l of LANGUAGES)
          for (const [line, listed] of Object.entries(lines)) expect(customToken('ethereum', FAKE, 'GAS', 18, {}, l === 'ja' ? line : (catalogOf(l)[line] as string))).toMatchObject({ imitates: listed });
      }
    } finally {
      setLanguage('ja');
    }
    // An ordinary name is not.
    for (const name of ['Pepe', 'USD Coin', 'Stablecoin', 'Network fee token']) expect(imitated('ethereum', 'GAS', name)).toBeUndefined();
  });

  it("is marked when its name is one of the app's lines, as the currency the line is about", () => {
    expect(imitated('ethereum', 'JPY', '日本円のステーブルコイン')).toBe('JPYC');
    expectMarked('JPY', '日本円のステーブルコイン', 'JPYC');
    expectMarked('INU', 'コイヌ', 'COINU');
    expectMarked('GAS', '手数料に使います', 'ETH');
    // The fee line is the network's own currency's.
    expect(imitated('ethereum', 'GAS', '手数料に使います')).toBe('ETH');
    expect(imitated('polygon', 'GAS', '手数料に使います')).toBe('POL');
    expect(imitated('base', 'GAS', '手数料に使います')).toBe('ETH');
    // Ether's own line (the owner, 2026-12-17) cannot be said by a contract either, on any network.
    expect(imitated('ethereum', 'GAS', 'Ether: ネットワーク手数料で必要')).toBe('ETH');
    expect(imitated('polygon', 'GAS', 'Ether: ネットワーク手数料で必要')).toBe('ETH');
    expect(imitated('ethereum', 'GAS', 'Ｅther：ネットワーク手数料で必要')).toBe('ETH');
  });

  it.each([
    ['the kanji one for the long vowel mark', '日本円のステ一ブルコイン', 'JPYC'],
    ['a full-width hyphen for it', '日本円のステ－ブルコイン', 'JPYC'],
    ['the half-width long vowel mark', '日本円のステｰブルコイン', 'JPYC'],
    ['ソ for ン', '日本円のステーブルコイソ', 'JPYC'],
    ['儿 for ル', '日本円のステーブ儿コイン', 'JPYC'],
    ['又 for ヌ', 'コイ又', 'COINU'],
    ['亻 for イ', 'コ亻ヌ', 'COINU'],
    ['™ after it', '日本円のステーブルコイン™', 'JPYC'],
  ])("is marked when its name is one of the app's lines written with %s", (_l, name, listed) => {
    expectMarked('XYZ', name, listed);
  });

  it.each(['¥JPYC', 'JPYC®', 'JPYC©', 'JPYC™', 'JPYC ™', 'JPYC℠', 'J×P×Y×C'])('is marked with the symbol %s', (symbol) => {
    expect(imitated('ethereum', symbol)).toBe('JPYC');
    expectMarked(symbol, undefined, 'JPYC');
  });

  it('is kept with ™ as NFKC writes it, and is marked by a name or symbol that ends in it, in every reading', () => {
    expect(customToken('ethereum', FAKE, 'JPYC™', 18).symbol).toBe('JPYCTM');
    expect(imitated('ethereum', 'XYZ', 'Ether™')).toBe('ETH');
    expect(imitated('ethereum', 'XYZ', 'JPY Coin™')).toBe('JPYC');
    expect(imitated('ethereum', 'ETH™')).toBe('ETH');
    expect(imitated('polygon', 'POL℠')).toBe('POL');
    expect(imitated('ethereum', 'CO|NU™')).toBe('COINU');
  });

  it('is marked when the contract answers JPYC™ and JPY Coin™ (readTokenInfo keeps JPYCTM)', async () => {
    const client = {
      getCode: async () => '0x6000',
      readContract: async ({ functionName }: { functionName: string }) => (functionName === 'name' ? 'JPY Coin™' : functionName === 'symbol' ? 'JPYC™' : 18),
    } as unknown as ChainClient;
    const info = (await readTokenInfo(client, FAKE))!;
    expect(info).toMatchObject({ symbol: 'JPYCTM', name: 'JPY CoinTM' });
    expect(customToken('ethereum', info.address, info.symbol, info.decimals, {}, info.name).imitates).toBe('JPYC');
  });

  it('does not read TM or SM off a short symbol', () => {
    for (const symbol of ['ATM', 'GSM', 'TM', 'SM', 'ETM', 'PSM']) expect(imitated('ethereum', symbol)).toBeUndefined();
    // ° among letters is drawn as an O (audit A4-L4, follow-up); at the end of one it is a sign.
    expect(imitated('ethereum', 'C°INU')).toBe('COINU');
    expect(imitated('ethereum', 'CINU°')).toBeUndefined();
  });

  describe('on an added network whose own currency is S', () => {
    const sonic = customNetwork({ chainId: 146, name: 'Sonic', rpc: 'https://rpc.example.invalid', symbol: 'S' });
    beforeAll(() => setCustomNetworks([sonic]));
    afterAll(() => setCustomNetworks([]));

    it("gives the fee line to that currency, and does not take STM or SSM for S", () => {
      expect(imitated(sonic.id, 'GAS', '手数料に使います')).toBe('S');
      expect(imitated(sonic.id, 'S')).toBe('S');
      expect(imitated(sonic.id, 'STM')).toBeUndefined();
      expect(imitated(sonic.id, 'SSM')).toBeUndefined();
    });
  });

  it("never compares the owner's own memo", () => {
    const shib = customToken('ethereum', FAKE, 'SHIB', 18, { memo: '日本円のステーブルコイン' }, 'SHIBA INU');
    expect(shib.imitates).toBeUndefined();
    expect(cardLine(shib)).toBe('日本円のステーブルコイン');
    expect(withExtras(shib, { memo: '手数料に使います' }).imitates).toBeUndefined();
  });

  // The owner, 2026-12-17: no 自称「…」 on a card (D136 of 2026-12-13 had put it there). The card says what the note
  // field says: the token's name until its owner writes a note.
  it('shows an added token\'s own name on its card as it is, never as 自称「…」; a note the owner wrote as written', () => {
    expect(cardLine(customToken('ethereum', FAKE, 'PEPE', 18, {}, 'Pepe'))).toBe('Pepe');
    expect(cardLine(customToken('ethereum', FAKE, 'SPT', 18, {}, '公式 JPYC 受け取り口'))).toBe('公式 JPYC 受け取り口');
    expect(cardLine(customToken('ethereum', FAKE, 'PEPE', 18, { memo: 'Pepe' }, 'Pepe'))).toBe('Pepe');
    expect(cardLine(customToken('ethereum', FAKE, 'ONE', 18, {}, '1INCH Token'))).toBe(tokenMemo(customToken('ethereum', FAKE, 'ONE', 18, {}, '1INCH Token')));
    expect(cardLine(customToken('ethereum', FAKE, 'PEPE', 18, { memo: 'カエル' }, 'Pepe'))).toBe('カエル');
    expect(cardLine(customToken('ethereum', FAKE, 'PEPE', 18))).toBe('追加したトークン');
    // JPYC and ETH keep the app's lines; the token management list (tokenMemo) is unchanged.
    expect(cardLine(findToken('ethereum:JPYC')!)).toBe('日本円のステーブルコイン');
    expect(cardLine(findToken('ethereum:ETH')!)).toBe(findToken('ethereum:ETH')!.note);
    expect(tokenMemo(customToken('ethereum', FAKE, 'PEPE', 18, {}, 'Pepe'))).toBe('Pepe');
  });

  it('leaves ordinary names alone', () => {
    for (const [symbol, name] of [
      ['SHIB', 'SHIBA INU'],
      ['JPYW', '日本円'],
      ['PEPE', 'Pepe'],
      ['DOGE', 'ドージコイン'],
      ['INU', '子犬のコイン'],
      ['ATM', 'ATM'],
      ['YEN', '¥ Coin'],
    ]) {
      const t = customToken('ethereum', FAKE, symbol, 18, { hue: 218 }, name);
      expect(t.imitates).toBeUndefined();
      expect(t.note).toBe('追加したトークン');
      // Its own name as it is (the owner, 2026-12-17).
      expect(cardLine(t)).toBe(name === symbol ? '追加したトークン' : name);
      expect(tokenColor(t)).toEqual(colorOfHue(218));
    }
  });
});
