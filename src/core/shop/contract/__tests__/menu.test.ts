import { hexToString, stringToHex } from 'viem';

import type { MenuNode } from '../../shop';
import { decodeMenu, encodeMenu, menuChanges, MenuTooLarge } from '../menu';

const items: MenuNode[] = [
  { id: 'aaaaaaaa', name: 'コーヒー', price: '450' },
  { id: 'bbbbbbbb', name: 'ドリンク', children: [{ id: 'cccccccc', name: 'お茶', price: '300' }, { id: 'dddddddd', name: 'ホット', children: [] }] },
];
const contract = { address: '0x1111111111111111111111111111111111111111', till: 1, role: 'owner', offs: { '2': '100' } } as const;
const bytes = (v: unknown) => stringToHex(JSON.stringify(v));

describe('the published menu', () => {
  it('carries names, prices and groups, and what a coupon takes off; ids are given again by the reader', () => {
    const data = encodeMenu({ items, contract });
    expect(hexToString(data)).toBe('{"v":1,"m":[["コーヒー","450"],["ドリンク",[["お茶","300"],["ホット",[]]]]],"o":{"2":"100"}}');
    expect(decodeMenu(data)).toEqual({
      items: [
        { id: '00000001', name: 'コーヒー', price: '450' },
        { id: '00000002', name: 'ドリンク', children: [{ id: '00000003', name: 'お茶', price: '300' }, { id: '00000004', name: 'ホット', children: [] }] },
      ],
      offs: { '2': '100' },
    });
  });

  it('an empty menu is a menu', () => {
    expect(decodeMenu(encodeMenu({ items: [] }))).toEqual({ items: [], offs: {} });
  });

  it('refuses to publish more than the contract takes', () => {
    const many: MenuNode[] = Array.from({ length: 200 }, (_, i) => ({ id: i.toString(16).padStart(8, '0'), name: '長'.repeat(30), price: '9'.repeat(40) }));
    expect(() => encodeMenu({ items: many })).toThrow(MenuTooLarge);
  });

  it.each([
    ['what is not JSON', stringToHex('{')],
    ['another version', bytes({ v: 2, m: [], o: {} })],
    ['a list', bytes([])],
    ['a line that is not a pair', bytes({ v: 1, m: [['a']], o: {} })],
    ['a price that is not a number', bytes({ v: 1, m: [['a', '1e3']], o: {} })],
    ['a price of nothing', bytes({ v: 1, m: [['a', '0']], o: {} })],
    ['a name with a line feed', bytes({ v: 1, m: [['a\nb', '1']], o: {} })],
    ['a name with an unseen character', bytes({ v: 1, m: [['a‮b', '1']], o: {} })],
    ['a name that is too long', bytes({ v: 1, m: [['あ'.repeat(31), '1']], o: {} })],
    ['groups past the depth', bytes({ v: 1, m: [['1', [['2', [['3', [['4', [['5', [['6', []]]]]]]]]]]]], o: {} })],
    ['more items than a menu holds', bytes({ v: 1, m: Array.from({ length: 201 }, () => ['a', '1']), o: {} })],
    ['an amount off for a kind that cannot be', bytes({ v: 1, m: [], o: { '0': '1' } })],
    ['an amount off that is not an amount', bytes({ v: 1, m: [], o: { '1': 'x' } })],
    ['extra structure in a line', bytes({ v: 1, m: [['a', { price: '1' }]], o: {} })],
  ])('does not read %s', (_name, data) => {
    expect(decodeMenu(data)).toBeNull();
  });

  it('ignores anything else that was put beside the menu', () => {
    expect(decodeMenu(bytes({ v: 1, m: [['a', '1']], o: {}, link: 'https://example.com', run: 'x' }))).toEqual({ items: [{ id: '00000001', name: 'a', price: '1' }], offs: {} });
  });
});

describe('what a new menu changes, shown to staff before it is taken in (audit L22)', () => {
  const item = (id: string, name: string, price: string) => ({ id, name, price });
  const old = {
    items: [item('00000001', 'コーヒー', '450'), { id: '00000002', name: 'ドリンク', children: [item('00000003', 'お茶', '300'), item('00000004', 'ジュース', '350')] }],
    offs: { '1': '100', '2': '50' },
  };

  it('says each price that differs, each item that comes or goes, by place and name, and each coupon amount that differs', () => {
    const next = {
      items: [item('00000001', 'コーヒー', '1'), { id: '00000002', name: 'ドリンク', children: [item('00000003', 'お茶', '300'), item('00000004', 'ほうじ茶', '320')] }],
      offs: { '1': '950', '3': '10' },
    };
    expect(menuChanges(old, next)).toEqual({
      items: [
        { kind: 'price', name: 'コーヒー', from: 450n, to: 1n },
        { kind: 'added', name: 'ドリンク › ほうじ茶', price: 320n },
        { kind: 'removed', name: 'ドリンク › ジュース', price: 350n },
      ],
      offs: [
        { kind: 1, from: 100n, to: 950n },
        { kind: 2, from: 50n, to: null },
        { kind: 3, from: null, to: 10n },
      ],
    });
  });

  it('the same menu numbered afresh changes nothing; an item moved to another group comes and goes', () => {
    const again = decodeMenu(encodeMenu({ items: old.items, contract: { ...contract, offs: old.offs } }))!;
    expect(menuChanges(old, again)).toEqual({ items: [], offs: [] });
    const moved = { items: [item('00000001', 'コーヒー', '450'), item('00000002', 'お茶', '300'), { id: '00000003', name: 'ドリンク', children: [item('00000004', 'ジュース', '350')] }], offs: old.offs };
    expect(menuChanges(old, moved).items).toEqual([
      { kind: 'added', name: 'お茶', price: 300n },
      { kind: 'removed', name: 'ドリンク › お茶', price: 300n },
    ]);
  });

  it('two items of one name are matched in order; the first menu taken in is all new', () => {
    const twice = { items: [item('00000001', 'セット', '500'), item('00000002', 'セット', '700')], offs: {} };
    const after = { items: [item('00000001', 'セット', '500'), item('00000002', 'セット', '1')], offs: {} };
    expect(menuChanges(twice, after).items).toEqual([{ kind: 'price', name: 'セット', from: 700n, to: 1n }]);
    expect(menuChanges(twice, { items: [item('00000001', 'セット', '700')], offs: {} }).items).toEqual([
      { kind: 'price', name: 'セット', from: 500n, to: 700n },
      { kind: 'removed', name: 'セット', price: 700n },
    ]);
    expect(menuChanges({ items: [], offs: {} }, twice).items).toEqual([
      { kind: 'added', name: 'セット', price: 500n },
      { kind: 'added', name: 'セット', price: 700n },
    ]);
  });
});
