/**
 * Audit A4-L4: a sign of money, a ring or an enclosed letter written for a letter (JP¥C, C⭕INU, E₮H) was left out as
 * standing between the letters, so the symbol read as JPC and got no 偽物の可能性. It is read as its letter too now. What
 * was marked before is marked still, and ordinary symbols, the bundled lists and the currencies of the chains viem
 * knows are as before.
 */
import * as chains from 'viem/chains';

import { knownTokenSymbol, nameOfBuiltinNetwork } from '@/core/chain/networkAdd';

import majorList from '../majorList.json';
import { customToken, imitated, networkCurrencyPassesFor } from '../registry';

const A = '0x1111111111111111111111111111111111111112' as const;

describe('A4-L4: a sign written for a letter', () => {
  it.each([
    ['JP¥C', 'JPYC'],
    ['JP￥C', 'JPYC'],
    ['J₱YC', 'JPYC'],
    ['J₽YC', 'JPYC'],
    ['JPY₵', 'JPYC'],
    ['JPY¢', 'JPYC'],
    ['JPY₡', 'JPYC'],
    ['JPY©', 'JPYC'],
    ['J₱¥₵', 'JPYC'],
    ['jp¥c', 'JPYC'],
    ['JP¥C™', 'JPYC'],
    ['JP¥ Coin', 'JPYC'],
    ['C⭕INU', 'COINU'],
    ['C⚪INU', 'COINU'],
    ['C◎INU', 'COINU'],
    ['C●INU', 'COINU'],
    ['COI₦U', 'COINU'],
    ['E₮H', 'ETH'],
    ['E₸H', 'ETH'],
    ['€TH', 'ETH'],
    ['€th€r', 'ETH'],
    ['P⭕L', 'POL'],
    ['PO£', 'POL'],
    // Follow-up: € written for a C, a sign for a letter with others at the ends, and the small rings and dots.
    ['JPY€', 'JPYC'],
    ['€OINU', 'COINU'],
    ['JP¥C®', 'JPYC'],
    ['$JP¥C', 'JPYC'],
    ['¥JP¥C', 'JPYC'],
    ['¥JP¥C®', 'JPYC'],
    ['$JP¥€', 'JPYC'],
    ['€OI₦U®', 'COINU'],
    ['C•INU', 'COINU'],
    ['C⚬INU', 'COINU'],
    ['C☉INU', 'COINU'],
    ['C∘INU', 'COINU'],
    ['C°INU', 'COINU'],
    ['C❍INU', 'COINU'],
  ])('%s is marked as %s: grey, 偽物の可能性', (symbol, listed) => {
    expect(imitated('ethereum', symbol)).toBe(listed);
    const t = customToken('ethereum', A, symbol, 18, {}, '日本円');
    expect(t.imitates).toBe(listed);
    expect(t.note).toBe('偽物の可能性');
  });

  it('a name that says one is marked too', () => {
    expect(customToken('ethereum', A, 'XYZ', 18, {}, 'JP¥ Coin').imitates).toBe('JPYC');
  });

  it('the fee currency and the name of an added network are refused for it (D138, D165)', () => {
    for (const symbol of ['JP¥C', 'C⭕INU', 'JPY₵']) expect([symbol, knownTokenSymbol(symbol)]).toEqual([symbol, true]);
    for (const name of ['Eth€reum', '€thereum', '€thereum Classic', 'Ether€um Mainnet', 'P⭕lygon', 'B₳se', 'Ba$e', '₿ase 2', 'Se₱olia', '🔷 €thereum', '$Eth€reum', '(¥) Ba$e 2'])
      expect([name, nameOfBuiltinNetwork(name)]).toEqual([name, true]);
    // A word that only starts as Base stays free, and so do names with such signs in other words.
    for (const name of ['Ba$eline', '₿itcoin L2', '€uro Chain', 'My Eth€reum', 'Ca$h']) expect([name, nameOfBuiltinNetwork(name)]).toEqual([name, false]);
  });

  it.each([
    ['¥JPYC', 'JPYC'],
    ['$JPYC', 'JPYC'],
    ['JPYC®', 'JPYC'],
    ['JPYC©', 'JPYC'],
    ['JPYC⭕', 'JPYC'],
    ['C○INU', 'COINU'],
    ['C○INU¥', 'COINU'],
    ['¥C○INU', 'COINU'],
    ['CO|NU€', 'COINU'],
    ['○ JPY Coin', 'JPYC'],
    ['€ETH', 'ETH'],
  ])('what was marked with such a sign beside it is marked still: %s', (symbol, listed) => {
    expect(imitated('ethereum', symbol)).toBe(listed);
  });

  it.each(['USD₮', 'USD₮0', 'EUR₮', 'XAU₮', '₿TC', '₿', '€', '¥', '¥en', '€URC', 'EUR€', 'GYEN', 'JP¥', 'JPY¥', 'CO¥N', '$', 'CA$H', 'A$AP', '⭕', 'O⭕O', 'US¢', 'US€', '€€', '$EUR€', '$€TH2', 'JPY•', 'DOG•GO•TO•THE•MOON', '°C'])(
    'an ordinary symbol with one is not: %s',
    (symbol) => {
      expect(imitated('ethereum', symbol)).toBeUndefined();
      expect(networkCurrencyPassesFor(symbol)).toBeUndefined();
      expect(customToken('ethereum', A, symbol, 18).note).toBe('追加したトークン');
    },
  );

  it('no row of the bundled lists and no currency of a chain viem knows is newly marked', () => {
    const rows = Object.values(majorList.networks).flat() as [string, string, string, number][];
    expect(rows.length).toBeGreaterThan(700);
    expect(rows.filter(([, symbol, name]) => imitated('ethereum', symbol, name)).map(([, symbol, name]) => `${symbol} / ${name}`)).toEqual([]);
    const own = Object.values(chains as Record<string, { name?: string; nativeCurrency?: { symbol: string; name: string } }>);
    const said = [...new Set(own.flatMap((c) => (c?.nativeCurrency ? [c.nativeCurrency.symbol, c.nativeCurrency.name] : [])))];
    expect(said.filter((s) => imitated('ethereum', s)).sort()).toEqual(['ETH', 'Ether', 'POL', 'eth'].sort());
  });
});
