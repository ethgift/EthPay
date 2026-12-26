/**
 * The proof of concept REG-3 (docs/security/poc/2026-12-13/reg/fakeJpyc.poc.test.ts), turned round (audit A3-L15):
 * symbols with letters the look-alike table did not have (ʗ, 𐌏, Ꙩ, ᴑ, 🅹🅿🆈🅲) read as JPYC and COINU, and a symbol
 * with a character no table knows, taken as any one letter, does too. Ordinary added tokens are as before.
 */
import { looselyReadsAs, readsAs } from '../lookalike';
import { customToken, imitated, networkCurrencyPassesFor } from '../registry';

const A = '0x1111111111111111111111111111111111111112' as const;

describe('A3-L15: look-alike symbols not in the table are marked as fakes', () => {
  it.each([
    ['JPYʗ', 'JPYC', 'U+0297 LATIN LETTER STRETCHED C'],
    ['C𐌏INU', 'COINU', 'U+1030F OLD ITALIC LETTER O'],
    ['CꙨINU', 'COINU', 'U+A668 CYRILLIC CAPITAL LETTER MONOCULAR O'],
    ['CꙩINU', 'COINU', 'U+A669 CYRILLIC SMALL LETTER MONOCULAR O'],
    ['CᴑINU', 'COINU', 'U+1D11 LATIN SMALL LETTER SIDEWAYS O'],
    ['🅹🅿🆈🅲', 'JPYC', 'U+1F179.. NEGATIVE SQUARED LATIN CAPITAL LETTERS'],
    ['🅙🅟🅨🅒', 'JPYC', 'U+1F159.. NEGATIVE CIRCLED LATIN CAPITAL LETTERS'],
  ])('%s reads as %s (%s), and the added token is grey 偽物の可能性', (symbol, listed) => {
    expect(imitated('ethereum', symbol)).toBe(listed);
    const t = customToken('ethereum', A, symbol, 18, {}, '日本円');
    expect(t.imitates).toBe(listed);
    expect(t.note).toBe('偽物の可能性');
  });

  it.each([
    ['JPY\u{10350}', 'JPYC', 'a letter no table has (Old Permic), for the C'],
    ['C\u{10480}INU', 'COINU', 'Osmanya alef for the O'],
  ])('%s, with a character no table knows (%s), reads as %s taking it for any one letter', (symbol, listed) => {
    expect(readsAs(symbol)).not.toBe(listed);
    expect(imitated('ethereum', symbol)).toBe(listed);
    expect(customToken('ethereum', A, symbol, 18).note).toBe('偽物の可能性');
  });

  it('the same holds for an added network’s own currency (D138 refuses it)', () => {
    expect(networkCurrencyPassesFor('JPYʗ')).toBe('JPYC');
    expect(networkCurrencyPassesFor('C𐌏INU')).toBe('COINU');
    expect(networkCurrencyPassesFor('JPY\u{10350}')).toBe('JPYC');
  });

  it.each(['USDC', 'DAI', 'WETH', 'UNI', 'stETH', 'ＵＳＤＴ', 'ポイント', '日本円トークン', 'CAKE', 'JPYX', 'COIN', 'PYC', 'ÆON', '🔥🔥🔥', '🔥🔥🔥🔥', 'E🔥🔥'])(
    'an ordinary symbol, or one mostly of other characters, is as before: %s',
    (symbol) => {
      expect(imitated('ethereum', symbol)).toBeUndefined();
      expect(customToken('ethereum', A, symbol, 18).note).toBe('追加したトークン');
    },
  );

  it('looselyReadsAs takes only characters that are not ordinary for any one, and only where they are no more than the others', () => {
    expect(looselyReadsAs('JPY\u{10350}', 'JPYC')).toBe(true);
    expect(looselyReadsAs('JPYX', 'JPYC')).toBe(false);
    expect(looselyReadsAs('JP\u{10350}\u{10350}', 'JPYC')).toBe(true);
    expect(looselyReadsAs('J\u{10350}\u{10350}\u{10350}', 'JPYC')).toBe(false);
    expect(looselyReadsAs('JPY\u{10350}', 'JPYCO')).toBe(false);
    expect(looselyReadsAs('コイ\u{10350}', 'コイヌ')).toBe(true);
  });
});
