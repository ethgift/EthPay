/**
 * Review of A3-L16 (R-A2-5): withoutHidden took the zero-width non-joiner (U+200C) and joiner (U+200D) out of every
 * added network's name and fee currency, so a Persian name written with the ZWNJ (شبکه + ZWNJ + ها) was kept and shown in
 * another form. Now they stay between two Arabic or Indic characters; anywhere else they go, as before, with every
 * direction mark and other hidden character (A3-L16, A3-L17). Names are still compared without them.
 */
import { addedNetworkName, addedNetworkSymbol, nameOfBuiltinNetwork } from '@/core/chain/networkAdd';

import { readsAs, withoutHidden } from '../lookalike';

const ZWNJ = '\u200c';
const ZWJ = '\u200d';

describe('R-A2-5: the ZWNJ and ZWJ of a Persian or Indic name are kept', () => {
  it.each([
    [`شبکه${ZWNJ}ها`, 'Persian: network + plural'],
    [`می${ZWNJ}روم`, 'Persian: the prefix mi-'],
    [`क्${ZWJ}ष`, 'Devanagari: a half form with ZWJ after the virama'],
    [`क्${ZWNJ}ष`, 'Devanagari: no conjunct, ZWNJ after the virama'],
  ])('%s (%s) is kept as written', (name) => {
    expect(withoutHidden(name)).toBe(name);
    expect(addedNetworkName(name)).toBe(name);
  });

  it.each([
    [`Ethe${ZWNJ}reum`, 'Ethereum', 'between Latin letters'],
    [`👨${ZWJ}👩${ZWJ}👧`, '👨👩👧', 'in an emoji, as before'],
    [`شبکه${ZWNJ}`, 'شبکه', 'at the end'],
    [`${ZWNJ}ها`, 'ها', 'at the start'],
    [`شبکه\u202e${ZWNJ}ها`, 'شبکهها', 'beside a right-to-left override, which goes too'],
    [`شبکه${ZWNJ}\u200fها`, 'شبکهها', 'beside a right-to-left mark'],
    [`شبکه${ZWNJ}${ZWNJ}ها`, 'شبکهها', 'two in a row'],
    [`\u202emuerehtE\u202c`, 'muerehtE', 'the override of A3-L16'],
    [`شبکه${ZWNJ}a`, 'شبکهa', 'between an Arabic and a Latin letter'],
  ])('%s goes (%s → %s)', (name, kept) => {
    expect(withoutHidden(name)).toBe(kept);
  });

  it('a symbol keeps them too, and names and symbols are still compared without them', () => {
    expect(addedNetworkSymbol(`تو${ZWNJ}کن`)).toBe(`تو${ZWNJ}کن`);
    expect(readsAs(`شبکه${ZWNJ}ها`)).toBe(readsAs('شبکهها'));
    expect(nameOfBuiltinNetwork(`Ethe${ZWNJ}reum`)).toBe(true);
  });
});
