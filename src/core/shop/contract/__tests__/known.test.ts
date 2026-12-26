import { countsAsPaid, findKnown, knownByName, MAX_KNOWN, nameKey, parseKnownShops, rememberPaid, sameNameElsewhere, setHidden, strictKnownShops, type KnownShop } from '../known';

const A = '0x1111111111111111111111111111111111111111';
const B = '0x2222222222222222222222222222222222222222';
const paid = (list: KnownShop[], address: `0x${string}`, name: string, now = 1, chainId = 1) => rememberPaid(list, { chainId, address, name, now });

describe('the shops this wallet has paid', () => {
  it('remembers a shop from its first payment, and counts the next ones', () => {
    let list = paid([], A, 'ことり珈琲', 10);
    list = paid(list, A, 'ことり珈琲', 20);
    expect(list).toEqual([{ chainId: 1, address: A, name: 'ことり珈琲', firstAt: 10, lastAt: 20, count: 2 }]);
    expect(findKnown(list, 1, A.toUpperCase().replace('0X', '0x') as `0x${string}`)?.count).toBe(2);
    expect(findKnown(list, 137, A)).toBeUndefined();
  });

  it('a shop paid under another name is not known by the new one: its count starts again (audit L18)', () => {
    let list = paid([], A, 'やさしい店', 10);
    list = paid(list, A, 'やさしい店', 15);
    expect(knownByName(list[0], 'やさしい店')).toEqual({ known: list[0], formerName: undefined });
    expect(knownByName(list[0], 'ことり珈琲')).toEqual({ known: undefined, formerName: 'やさしい店' });
    expect(knownByName(undefined, 'ことり珈琲')).toEqual({ known: undefined, formerName: undefined });
    list = paid(list, A, 'ことり珈琲', 20);
    expect(list).toEqual([{ chainId: 1, address: A, name: 'ことり珈琲', firstAt: 20, lastAt: 20, count: 1 }]);
    // A shop that was only hidden has no name to have been paid under.
    const hidden = setHidden([], { chainId: 1, address: B, name: 'x', now: 1 }, true);
    expect(knownByName(hidden[0], 'y')).toEqual({ known: undefined, formerName: undefined });
  });

  it('does not count a payment of nothing, or of under a hundredth of the amount that is confirmed (audit L18)', () => {
    expect(countsAsPaid(0n, 0n)).toBe(false);
    expect(countsAsPaid(1n, 0n)).toBe(true);
    expect(countsAsPaid(9n, 1000n)).toBe(false);
    expect(countsAsPaid(10n, 1000n)).toBe(true);
  });

  it('notices a known name at another address, however it is written', () => {
    const list = paid([], A, 'Kotori Coffee');
    expect(sameNameElsewhere(list, 1, B, 'ＫＯＴＯＲＩ　ｃｏｆｆｅｅ')?.address).toBe(A);
    expect(sameNameElsewhere(list, 1, B, 'kotori​ coffee')?.address).toBe(A);
    expect(sameNameElsewhere(list, 137, A, 'Kotori Coffee')?.address).toBe(A);
    expect(sameNameElsewhere(list, 1, A, 'Kotori Coffee')).toBeUndefined();
    expect(sameNameElsewhere(list, 1, B, 'Kotori Tea')).toBeUndefined();
    expect(sameNameElsewhere(list, 1, B, '')).toBeUndefined();
    expect(nameKey(' A  b ')).toBe('ab');
  });

  it('a shop that was only hidden is not one that was paid', () => {
    const list = setHidden([], { chainId: 1, address: A, name: 'x', now: 5 }, true);
    expect(list).toEqual([{ chainId: 1, address: A, name: 'x', firstAt: 5, lastAt: 5, count: 0, hidden: true }]);
    expect(sameNameElsewhere(list, 1, B, 'x')).toBeUndefined();
    expect(setHidden(list, { chainId: 1, address: A, name: 'x', now: 6 }, false)).toEqual([]);
  });

  it('hiding keeps what was remembered, and paying does not show a hidden shop again', () => {
    let list = paid([], A, 'x');
    list = setHidden(list, { chainId: 1, address: A, name: 'x', now: 2 }, true);
    expect(list[0]).toMatchObject({ count: 1, hidden: true });
    expect(paid(list, A, 'x', 3)[0]).toMatchObject({ count: 2, hidden: true });
    expect(setHidden(list, { chainId: 1, address: A, name: 'x', now: 4 }, false)[0]).toEqual({ chainId: 1, address: A, name: 'x', firstAt: 1, lastAt: 1, count: 1 });
  });

  it('reads back only what is in shape, each shop once', () => {
    const list = paid(paid([], A, 'a'), B, 'b');
    expect(parseKnownShops(JSON.parse(JSON.stringify(list)))).toEqual(list);
    expect(parseKnownShops([{ chainId: 1, address: 'x' }, { chainId: 0, address: A }, null, list[1], list[1], { chainId: 1, address: B, name: 'a‮b', count: -1 }])).toEqual([
      list[1],
      { chainId: 1, address: B, name: 'ab', firstAt: 0, lastAt: 0, count: 0 },
    ]);
    expect(parseKnownShops('x')).toEqual([]);
  });

  it('is not fooled by marks and selectors that are not seen, or by letters of another alphabet drawn like Latin ones', () => {
    const list = paid([], A, 'Cafe Kotori');
    for (const fake of ['Cafe\ufe0f Kotori', 'Cafe\u{e0100} Kotori', 'Ca\u0336fe Kotori', 'C\u0430fe K\u043et\u043eri', '\uff23\uff41\uff46\uff45\u3000\uff2b\uff4f\uff54\uff4f\uff52\uff49', 'CAFE  KOTORI']) {
      expect(sameNameElsewhere(list, 1, B, fake)?.address).toBe(A);
    }
    // Letters that really are other letters still make another name.
    expect(sameNameElsewhere(list, 1, B, 'Cafe Kotora')).toBeUndefined();
    expect(sameNameElsewhere(paid([], A, 'ことり'), 1, B, 'ごとり')).toBeUndefined();
  });

  it('keeps hidden shops when the list is full', () => {
    let list = setHidden([], { chainId: 1, address: A, name: 'hidden', now: 1 }, true);
    for (let i = 0; i < MAX_KNOWN + 5; i++) list = paid(list, `0x${(i + 16).toString(16).padStart(40, '0')}`, `shop ${i}`, i + 2);
    expect(list).toHaveLength(MAX_KNOWN);
    expect(findKnown(list, 1, A)?.hidden).toBe(true);
  });

  it('after tampering believes nothing about past payments, and keeps what was hidden hidden', () => {
    let list = paid(paid([], A, 'a'), B, 'b');
    list = setHidden(list, { chainId: 1, address: B, name: 'b', now: 9 }, true);
    expect(strictKnownShops(list)).toEqual([{ chainId: 1, address: B, name: 'b', firstAt: 1, lastAt: 1, count: 0, hidden: true }]);
  });
});
