/**
 * D138 (audit A2-L51): 7-7 ネットワークの追加 refuses a fee currency that reads as JPYC or COINU, and a name that reads as
 * a network the app has from the start; full-width symbols are kept half-width.
 */
import { LANGUAGES, setLanguage } from '@/i18n';

import { addedNetworkSymbol, knownTokenSymbol, nameOfBuiltinNetwork } from '../networkAdd';

const ch = (...codes: number[]) => String.fromCodePoint(...codes);

describe('the fee currency of an added network (D138)', () => {
  it.each([
    ['JPYC', 'JPYC'],
    ['lower case', 'jpyc'],
    ['full-width', 'ＪＰＹＣ'],
    ['a Cyrillic Р', `J${ch(0x420)}YC`],
    ['a zero-width space', `JP${ch(0x200b)}YC`],
    ['COINU', 'COINU'],
    ['CO|NU', 'CO|NU'],
    ['full-width COINU', 'ＣＯＩＮＵ'],
  ])('%s: refused', (_l, symbol) => {
    expect(knownTokenSymbol(symbol)).toBe(true);
  });

  it.each(['ETH', 'POL', 'ＥＴＨ', 'ARB', 'BNB', 'S', 'JPY', 'COIN'])('%s: taken', (symbol) => {
    expect(knownTokenSymbol(symbol)).toBe(false);
  });

  it('full-width letters are kept half-width, upper case', () => {
    expect(addedNetworkSymbol('ＥＴＨ')).toBe('ETH');
    expect(addedNetworkSymbol(' eth ')).toBe('ETH');
    expect(addedNetworkSymbol('ｍａｔｉｃ')).toBe('MATIC');
  });
});

describe('the name of an added network (D138)', () => {
  it.each([
    'Ethereum',
    'ethereum',
    'ETHEREUM',
    'Ｅｔｈｅｒｅｕｍ',
    `${ch(0x415)}thereum`, // a Cyrillic Е
    'Ether eum',
    'Polygon',
    'Base',
    'BASE',
    'Sepolia',
    'Sepolia（テスト）',
    // D165 (b), 2026-12-14: a name that starts as a built-in one is refused too.
    'Base Sepolia',
    'Ethereum Classic',
    'Polygon zkEVM',
  ])('%s: refused', (name) => {
    expect(nameOfBuiltinNetwork(name)).toBe(true);
  });

  it.each(['Arbitrum', 'Optimism', 'Arbitrum Sepolia', 'Ether', 'BSC'])('%s: taken', (name) => {
    expect(nameOfBuiltinNetwork(name)).toBe(false);
  });
});

describe('A4-I37: a built-in network’s name as Japanese and Chinese write it', () => {
  afterEach(() => setLanguage('ja'));

  it.each(['イーサリアム', 'ｲｰｻﾘｱﾑ', ' イーサリアム（本番）', 'イーサリアムメインネット', '🔷 イーサリアム', '以太坊', '以太坊主網', '乙太坊', 'ポリゴン', 'ポリゴン PoS', 'ベース', 'ベース 2', 'ベース・メインネット'])(
    '「%s」 is refused, in every language of the app',
    (name) => {
      for (const lang of LANGUAGES) {
        setLanguage(lang);
        expect(nameOfBuiltinNetwork(name)).toBe(true);
      }
    },
  );

  // As D165 has it for the English names: another word before it, or a longer word that starts as Base does.
  it.each(['私のイーサリアム', 'ベースボール', 'ベースキャンプ', 'データベース', 'アービトラム', '以太', 'メインネット', 'Mainnet', 'Etherium'])('「%s」 is taken', (name) => {
    expect(nameOfBuiltinNetwork(name)).toBe(false);
  });
});
