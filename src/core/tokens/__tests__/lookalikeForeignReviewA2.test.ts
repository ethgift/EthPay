/**
 * Review of A3-L15 (R-A2-3): with more characters no table knew than ordinary ones, a symbol was not compared at all,
 * so ᗴㄒH, Jᴩㄚᑕ and ᑕᱚIᑎU (ETH, JPYC, COINU) got no grey mark. Their letters are in the table now, and letters of a
 * foreign script (not Latin, Greek, Cyrillic or Armenian) are each taken for any one letter however many there are,
 * so long as an ordinary character is there and all of them are where the listed currency has them. The reviewer's
 * sweep of ordinary symbols, the native currencies of every chain viem knows, and words of other scripts are as before.
 */
import * as chains from 'viem/chains';

import { foreignLettersReadAs, readsAs } from '../lookalike';
import { customToken, imitated, networkCurrencyPassesFor } from '../registry';

const A = '0x1111111111111111111111111111111111111112' as const;

describe('R-A2-3: symbols mostly of letters no table knew', () => {
  it.each([
    ['ᗴㄒH', 'ETH'],
    ['Jᴩㄚᑕ', 'JPYC'],
    ['ᑕᱚIᑎU', 'COINU'],
  ])('%s reads as %s and is grey 偽物の可能性', (symbol, listed) => {
    expect(readsAs(symbol)).toBe(listed);
    expect(imitated('ethereum', symbol)).toBe(listed);
    expect(customToken('ethereum', A, symbol, 18, {}, 'Wrapped').note).toBe('偽物の可能性');
  });

  it('an added network’s currency of them is refused when it reads as a listed token (D138)', () => {
    expect(networkCurrencyPassesFor('Jᴩㄚᑕ')).toBe('JPYC');
    expect(networkCurrencyPassesFor('ᑕᱚIᑎU')).toBe('COINU');
  });

  // Letters still in no table: Bopomofo b (U+3105), Old Permic (U+10350), Ol Chiki (U+1C5B), syllabics (U+1403).
  it.each([
    ['ㄅ\u{10350}H', 'ETH'],
    ['J\u{10350}\u{10350}\u{10350}', 'JPYC'],
    ['ㄅᱛIᐃU', 'COINU'],
    ['ㄅ\u{10350}H™', 'ETH'],
    ['Jᴩㄅ\u{10350}', 'JPYC'],
    ['ㄅ\u{10350}Н', 'ETH'],
  ])('%s, with foreign letters no table has, reads as %s', (symbol, listed) => {
    expect(imitated('ethereum', symbol)).toBe(listed);
    expect(customToken('ethereum', A, symbol, 18).note).toBe('偽物の可能性');
  });

  it.each([
    'ㄅㄅㄅ', // no ordinary character
    'ㄅ🔥🔥H',
    'БОГ', // Cyrillic letters are counted, not foreign
    'ПОЛ',
    'ΣΟΛ',
    'שלו', // the Hebrew vav reads as I, but a foreign letter is never an ordinary one here
    'سلامة', // the Arabic alef likewise
    'ᑭᓯᐊ', // ᑭ reads as P
    'ဝဝဝ', // the Myanmar wa reads as O
    'ㄅ\u{10350}X',
  ])('%s is not marked', (symbol) => {
    expect(imitated('ethereum', symbol)).toBeUndefined();
    expect(networkCurrencyPassesFor(symbol)).toBeUndefined();
  });

  it('a sign is counted, no more of them than ordinary characters: ㄅ🔥H is ETH, 🔥🔥H is not', () => {
    expect(imitated('ethereum', 'ㄅ🔥H')).toBe('ETH');
    expect(imitated('ethereum', '🔥🔥H')).toBeUndefined();
    expect(foreignLettersReadAs('ㄅ🔥🔥')('ETH')).toBe(false);
  });

  const reviewerSweep: [string, string | undefined, string | undefined][] = [
    ...[
      'USDC', 'USDT', 'USD₮0', 'USD₮', 'XAU₮', 'DAI', 'WETH', 'WBTC', 'stETH', 'wstETH', 'cbETH', 'rETH', 'weETH', 'eETH', 'ezETH', 'ETHx', 'mETH',
      'osETH', 'sfrxETH', 'USDC.e', 'USDbC', 'axlUSDC', 'BTC.b', 'tBTC', 'cbBTC', '1INCH', 'PEPE', 'SHIB', 'UNI', 'LINK', 'AAVE', 'MKR', 'LDO', 'ENS',
      'MATIC', 'WPOL', 'OP', 'ARB', 'DEGEN', 'BRETT', 'AERO', 'GHO', 'crvUSD', 'sDAI', 'EURe', 'EURC', 'GYEN', 'JPYA', 'ZJPY', 'ETH2x-FLI', 'Ξ',
      'Ether.fi', 'ETHΣ', 'μETH', 'ΔETH', 'Øx', 'ÆON', 'Złoty', 'ĐỒNG', 'Đồng', 'ßETH', 'POL🟣', 'ETH🚀', '🔥🔥🔥', 'ΩMEGA', 'Ωmega', 'ŁOT', 'HØP',
      'BØB', 'APƎ', 'ŋETH', 'ꜩ', 'XTZ', 'Τether', 'Ᵽ', 'Ethé',
    ].map((s) => [s, undefined, undefined] as [string, undefined, undefined]),
    ['POL', 'POL', undefined],
    ['ETH+', 'ETH', undefined],
    ['ΞTH', 'ETH', undefined],
    ['ÆTH', 'ETH', undefined],
    ['PØL', 'POL', undefined],
    ['ƎTH', 'ETH', undefined],
    ['ETΗ', 'ETH', undefined],
    ['JPY💴', 'JPYC', 'JPYC'],
    ['コイ🐶', 'COINU', undefined],
    ['ЕТН', 'ETH', undefined],
    ['Ether', 'ETH', undefined],
    ['Ethér', 'ETH', undefined],
    ['Eŧh', 'ETH', undefined],
    ['Ǝther', 'ETH', undefined],
  ];
  it.each(reviewerSweep)('the reviewer’s sweep is as before: %s → %s / %s', (symbol, marked, refused) => {
    expect(imitated('ethereum', symbol)).toBe(marked);
    expect(networkCurrencyPassesFor(symbol)).toBe(refused);
  });

  const words = [
    'ДОМ', 'ГОЛ', 'ЖУН', 'ΠΟΛ', 'ΔΣΩ', 'ΕΥΡΩ', 'ΔΡΧ', 'כהן', 'שקל', 'سما', 'دينار', 'ريال', 'ᐊᓄᑎ', 'ကဝမ', 'บาท', 'ไทย', 'रुपया', 'रु।', 'ㄒㄧㄚ',
    'ㄅㄆㄇ', 'ᱚᱞ', 'ⴰⵔⵓ', 'ᛁᛟᚱ', 'ㅇㅣㅇ', '円', '元', 'ドル', 'ビットコイン', '₿', '฿TC', 'ЭФИР', 'РУБ', 'ГРН', 'ТОН', 'ΣETH', 'JPYЖЖ', 'ЖЖЖC',
    'ŊŊH', 'ÆÞH', 'ΞΞH', '🐸🐸H', 'P🟣🟣',
  ];
  it.each(words)('a word of another script, or a symbol with letters of one, is as before: %s', (symbol) => {
    expect(imitated('ethereum', symbol)).toBeUndefined();
    expect(networkCurrencyPassesFor(symbol)).toBeUndefined();
  });

  it('the native currencies of every chain viem knows are as before', () => {
    const said = [
      ...new Set(
        Object.values(chains as Record<string, { nativeCurrency?: { symbol: string; name: string } }>).flatMap((c) =>
          c?.nativeCurrency ? [c.nativeCurrency.symbol, c.nativeCurrency.name] : [],
        ),
      ),
    ];
    expect(said.length).toBeGreaterThan(300);
    const marked = said.filter((s) => imitated('ethereum', s) || networkCurrencyPassesFor(s)).sort();
    expect(marked).toEqual(['ETH', 'Ether', 'POL', 'eth'].sort());
    expect(said.filter((s) => networkCurrencyPassesFor(s))).toEqual([]);
  });
});
