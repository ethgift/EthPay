import {
  COUPON_PER_DAY_MAX,
  addNode,
  addShop,
  allItems,
  canAddGroup,
  canAddItem,
  cartCount,
  cartLines,
  cartTotal,
  cartUnpriced,
  countInGroup,
  changeToken,
  couponMinimum,
  editShop,
  findShop,
  isGroup,
  menuAt,
  MAX_SHOPS,
  newShop,
  parseShop,
  parseShops,
  positiveUnits,
  priceIn,
  removeNode,
  removeShop,
  renameGroup,
  replaceShop,
  setCouponMinimum,
  setMoreTokens,
  setQuantity,
  SHOP_LIMITS,
  ShopError,
  shopTokens,
  strictShop,
  strictShops,
  tokenKey,
  updateItem,
  validateShop,
  type Shop,
} from '../shop';

const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const COUPON = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512';

const shop = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  version: 1,
  name: 'ことり珈琲',
  chainId: 31337,
  token: JPYC,
  items: [
    { id: 'aaaaaaaa', name: 'コーヒー', price: '450000000000000000000' },
    { id: 'bbbbbbbb', name: 'ケーキ', price: '600000000000000000000' },
  ],
  coupon: { token: COUPON, amount: '1' },
  locked: true,
  ...over,
});

const good = (over: Record<string, unknown> = {}): Shop => {
  const check = validateShop(shop(over));
  if (!check.ok) throw new Error(check.issues.join(','));
  return check.shop;
};

describe('validateShop', () => {
  it('accepts a shop and gives back a clean copy', () => {
    const check = validateShop({ ...shop(), extra: 'x', items: [{ id: 'aaaaaaaa', name: ' コーヒー ', price: '450', note: 'x' }] });
    expect(check).toEqual({
      ok: true,
      shop: { version: 1, name: 'ことり珈琲', chainId: 31337, token: JPYC, items: [{ id: 'aaaaaaaa', name: 'コーヒー', price: '450' }], coupon: { token: COUPON, amount: '1' }, locked: true },
    });
  });

  it('accepts the network coin, an empty menu and no coupon', () => {
    const check = validateShop(shop({ token: null, items: [], coupon: undefined }));
    expect(check.ok && check.shop.token).toBeNull();
    expect(check.ok && 'coupon' in check.shop).toBe(false);
  });

  it('keeps a joined emoji in a name (audit A4-I131)', () => {
    expect(good({ name: 'まちの食堂 👩‍🍳' }).name).toBe('まちの食堂 👩‍🍳');
    expect(validateShop(shop({ name: 'a\u200db' })).ok).toBe(false);
    expect(validateShop(shop({ name: '\u0301\ufe0f' })).ok).toBe(false);
  });

  it('reads more coupons a day than can be set as the most that can be (audit A4-L74): the coupon is kept', () => {
    expect(COUPON_PER_DAY_MAX).toBe(100);
    for (const [saved, read] of [[99, 99], [100, 100], [101, 100], [400, 100], [999, 100]]) expect(good({ coupon: { token: COUPON, amount: '1', perDay: saved } }).coupon).toEqual({ token: COUPON, amount: '1', perDay: read });
  });

  it('writes addresses in checksum form', () => {
    expect(good({ token: JPYC.toLowerCase() }).token).toBe(JPYC);
  });

  it.each([
    ['not an object', null],
    ['a list', []],
    ['another version', shop({ version: 2 })],
    ['no name', shop({ name: '  ' })],
    ['a name that is too long', shop({ name: 'あ'.repeat(SHOP_LIMITS.name + 1) })],
    ['a name with a line break', shop({ name: 'a\nb' })],
    ['a name with a hidden character', shop({ name: 'a‮b' })],
    ['a chain that is not a number', shop({ chainId: '1' })],
    ['a chain of zero', shop({ chainId: 0 })],
    ['a token that is not an address', shop({ token: '0x1234' })],
    ['a missing token', shop({ token: undefined })],
    ['items that are not a list', shop({ items: {} })],
    ['too many items', shop({ items: Array.from({ length: SHOP_LIMITS.items + 1 }, (_, i) => ({ id: `aaaaa${String(i).padStart(3, '0')}`, name: 'x', price: '1' })) })],
    ['an item without a name', shop({ items: [{ id: 'aaaaaaaa', name: '', price: '1' }] })],
    ['a price of zero', shop({ items: [{ id: 'aaaaaaaa', name: 'x', price: '0' }] })],
    ['a price with a sign', shop({ items: [{ id: 'aaaaaaaa', name: 'x', price: '-1' }] })],
    ['a price with a fraction', shop({ items: [{ id: 'aaaaaaaa', name: 'x', price: '1.5' }] })],
    ['a price as a number', shop({ items: [{ id: 'aaaaaaaa', name: 'x', price: 1 }] })],
    ['a price past uint256', shop({ items: [{ id: 'aaaaaaaa', name: 'x', price: (2n ** 256n).toString() }] })],
    ['a bad item id', shop({ items: [{ id: 'A', name: 'x', price: '1' }] })],
    ['the same id twice', shop({ items: [{ id: 'aaaaaaaa', name: 'x', price: '1' }, { id: 'aaaaaaaa', name: 'y', price: '2' }] })],
    ['a coupon of the network coin', shop({ coupon: { token: null, amount: '1' } })],
    ['a coupon of nothing', shop({ coupon: { token: COUPON, amount: '0' } })],
    ['a coupon that is null', shop({ coupon: null })],
    ['a coupon from a payment of nothing', shop({ coupon: { token: COUPON, amount: '1', min: '0' } })],
    ['a least payment of nothing in a token', shop({ coupon: { token: COUPON, amount: '1', mins: { [JPYC.toLowerCase()]: '0' } } })],
    ['a least payment in a token the shop does not take', shop({ coupon: { token: COUPON, amount: '1', mins: { native: '5' } } })],
    ['least payments that are not a map', shop({ coupon: { token: COUPON, amount: '1', mins: ['5'] } })],
    ['both the old least payment and the new ones', shop({ coupon: { token: COUPON, amount: '1', min: '5', mins: { [JPYC.toLowerCase()]: '5' } } })],
    ['a coupon a day that is not a whole number', shop({ coupon: { token: COUPON, amount: '1', perDay: 1.5 } })],
    ['locked that is not yes or no', shop({ locked: 1 })],
  ])('refuses %s', (_name, v) => {
    expect(validateShop(v).ok).toBe(false);
  });

  it('parseShop gives null for what does not pass', () => {
    expect(parseShop(shop({ version: 9 }))).toBeNull();
    expect(parseShop(shop())?.name).toBe('ことり珈琲');
  });
});

describe('positiveUnits', () => {
  it('reads whole positive numbers only', () => {
    expect(positiveUnits('12')).toBe(12n);
    expect(positiveUnits((2n ** 256n - 1n).toString())).toBe(2n ** 256n - 1n);
    for (const bad of ['0', '', '01', '1e3', ' 1', '0x10', 12, null]) expect(positiveUnits(bad)).toBeNull();
  });
});

describe('strictShop', () => {
  it('keeps the menu, hands out nothing and stays locked', () => {
    const s = strictShop(good({ locked: false }));
    expect(s.items).toHaveLength(2);
    expect(s.coupon).toBeUndefined();
    expect(s.locked).toBe(true);
  });

  it('A3B-L8: drops the fee cap too (「手数料はお店」 is off until the owner sets it again)', () => {
    const s = strictShop({ ...good({ locked: false }), feeCap: { currency: 'jpy', value: '5000000000' } });
    expect(s.feeCap).toBeUndefined();
    expect('feeCap' in s).toBe(false);
  });
});

describe('changing a shop', () => {
  it('starts empty and locked', () => {
    expect(newShop({ name: 'みせ', chainId: 1, token: null })).toEqual({ version: 1, name: 'みせ', chainId: 1, token: null, items: [], locked: true });
    expect(() => newShop({ name: '', chainId: 1, token: null })).toThrow(ShopError);
  });

  it('edits the name, the lock and the coupon', () => {
    const s = editShop(good(), { name: 'あたらしい名前', locked: false });
    expect([s.name, s.locked]).toEqual(['あたらしい名前', false]);
    expect(editShop(good(), { coupon: null }).coupon).toBeUndefined();
    expect(editShop(good(), { coupon: { token: COUPON, amount: '5' } }).coupon).toEqual({ token: COUPON, amount: '5' });
    expect(() => editShop(good(), { coupon: { token: COUPON, amount: '0' } })).toThrow(ShopError);
  });

  it('adds, updates and removes items', () => {
    let s = addNode(good(), null, { id: 'cccccccc', name: '紅茶', price: '400' });
    expect(s.items.map((x) => x.name)).toEqual(['コーヒー', 'ケーキ', '紅茶']);
    s = updateItem(s, 'cccccccc', { name: 'ミルクティー', price: '480' });
    expect(s.items[2]).toEqual({ id: 'cccccccc', name: 'ミルクティー', price: '480' });
    expect(removeNode(s, 'aaaaaaaa').items.map((x) => x.id)).toEqual(['bbbbbbbb', 'cccccccc']);
    expect(() => updateItem(s, 'dddddddd', { name: 'x', price: '1' })).toThrow(ShopError);
    expect(() => removeNode(s, 'dddddddd')).toThrow(new ShopError('missing'));
    expect(() => addNode(s, null, { id: 'cccccccc', name: 'x', price: '1' })).toThrow(ShopError);
    expect(() => addNode(s, null, { id: 'eeeeeeee', name: 'x', price: '0' })).toThrow(ShopError);
  });

  it('does not take more items than the limit', () => {
    const full = good({ items: Array.from({ length: SHOP_LIMITS.items }, (_, i) => ({ id: `aaaaa${String(i).padStart(3, '0')}`, name: 'x', price: '1' })) });
    expect(canAddItem(full)).toBe(false);
    expect(() => addNode(full, null, { id: 'ffffffff', name: 'y', price: '1' })).toThrow(new ShopError('full'));
  });

  it('empties the menu when the token changes, since prices are in its unit', () => {
    expect(changeToken(good(), 31337, JPYC.toLowerCase() as `0x${string}`)).toEqual(good());
    const other = changeToken(good(), 31337, null);
    expect([other.token, other.items, other.coupon]).toEqual([null, [], { token: COUPON, amount: '1' }]);
    const moved = changeToken(good(), 1, JPYC);
    expect([moved.chainId, moved.items, moved.coupon]).toEqual([1, [], undefined]);
    // The least payment for a coupon was in the old token; the count a day stays (D143: the old token is no longer taken).
    const priced = good({ coupon: { token: COUPON, amount: '1', mins: { [tokenKey(JPYC)]: '500' }, perDay: 4 } });
    expect(priced.coupon).toEqual({ token: COUPON, amount: '1', mins: { [tokenKey(JPYC)]: '500' }, perDay: 4 });
    expect(changeToken(priced, 31337, null).coupon).toEqual({ token: COUPON, amount: '1', perDay: 4 });
  });
});

describe('an order', () => {
  it('adds up lines in the menu order', () => {
    const s = good();
    let cart = setQuantity({}, 'bbbbbbbb', 2);
    cart = setQuantity(cart, 'aaaaaaaa', 1);
    expect(cartLines(s, cart).map((l) => [l.item.name, l.quantity, l.amount])).toEqual([
      ['コーヒー', 1, 450000000000000000000n],
      ['ケーキ', 2, 1200000000000000000000n],
    ]);
    expect(cartTotal(s, cart)).toBe(1650000000000000000000n);
    expect(cartCount(s, cart)).toBe(3);
  });

  it('keeps quantities between none and the limit', () => {
    expect(setQuantity({ a: 3 }, 'a', 0)).toEqual({});
    expect(setQuantity({}, 'a', -2)).toEqual({});
    expect(setQuantity({}, 'a', 1000)).toEqual({ a: SHOP_LIMITS.quantity });
    expect(setQuantity({}, 'a', 2.9)).toEqual({ a: 2 });
    expect(setQuantity({}, 'a', Number.NaN)).toEqual({});
  });

  it('leaves out what is no longer on the menu, and odd quantities', () => {
    const s = good();
    expect(cartTotal(s, { gone: 3, aaaaaaaa: -1, bbbbbbbb: 1.7 })).toBe(600000000000000000000n);
    expect(cartTotal(s, {})).toBe(0n);
  });
});

describe('the list of shops', () => {
  const entry = (id: string, over: Record<string, unknown> = {}) => ({ id, shop: shop(over), createdAt: 1, updatedAt: 2 });

  it('reads back what was saved, and drops what does not pass', () => {
    const list = parseShops([entry('aaaaaaaa'), entry('bbbbbbbb', { version: 9 }), entry('aaaaaaaa', { name: 'twice' }), { id: 'X', shop: shop() }, null, entry('cccccccc', { name: 'べつの店' })]);
    expect(list.map((e) => [e.id, e.shop.name])).toEqual([
      ['aaaaaaaa', 'ことり珈琲'],
      ['cccccccc', 'べつの店'],
    ]);
    expect(parseShops('x')).toEqual([]);
    expect(parseShops(Array.from({ length: MAX_SHOPS + 3 }, (_, i) => entry(`aaaaaa${String(i).padStart(2, '0')}`)))).toHaveLength(MAX_SHOPS);
  });

  it('adds newest first, replaces in place, and removes', () => {
    let list = addShop([], { id: 'aaaaaaaa', shop: good(), now: 10 });
    list = addShop(list, { id: 'bbbbbbbb', shop: good({ name: '二号店' }), now: 20 });
    expect(list.map((e) => [e.id, e.createdAt])).toEqual([
      ['bbbbbbbb', 20],
      ['aaaaaaaa', 10],
    ]);
    list = replaceShop(list, 'aaaaaaaa', (s) => editShop(s, { name: '本店' }), 30);
    expect(findShop(list, 'aaaaaaaa')).toMatchObject({ shop: { name: '本店' }, createdAt: 10, updatedAt: 30 });
    expect(findShop(list, 'bbbbbbbb')?.updatedAt).toBe(20);
    expect(removeShop(list, 'bbbbbbbb').map((e) => e.id)).toEqual(['aaaaaaaa']);
    expect(findShop(list, null)).toBeUndefined();
  });

  it('refuses a second shop with the same id, a change to one that is not there, a change that breaks the shape, and one too many', () => {
    const list = addShop([], { id: 'aaaaaaaa', shop: good(), now: 1 });
    expect(() => addShop(list, { id: 'aaaaaaaa', shop: good(), now: 2 })).toThrow(ShopError);
    expect(() => replaceShop(list, 'zzzzzzzz', (s) => s, 2)).toThrow(new ShopError('missing'));
    expect(() => replaceShop(list, 'aaaaaaaa', (s) => ({ ...s, name: '' }), 2)).toThrow(new ShopError('shape'));
    const full = Array.from({ length: MAX_SHOPS }, (_, i) => ({ id: `aaaaaa${String(i).padStart(2, '0')}`, shop: good(), createdAt: 0, updatedAt: 0 }));
    expect(() => addShop(full, { id: 'ffffffff', shop: good(), now: 1 })).toThrow(new ShopError('full'));
  });

  it('a list edited outside the app keeps its menus, hands out nothing and locks every register', () => {
    const list = strictShops([{ id: 'aaaaaaaa', shop: good({ locked: false }), createdAt: 0, updatedAt: 0 }]);
    expect([list[0].shop.items.length, list[0].shop.coupon, list[0].shop.locked]).toEqual([2, undefined, true]);
  });
});

describe('a menu in groups', () => {
  // ドリンク → ホット → お茶 → ほうじ茶, as the owner described it.
  const tree = () =>
    good({
      items: [
        {
          id: 'd0000000',
          name: 'ドリンク',
          children: [
            {
              id: 'd1000000',
              name: 'ホット',
              children: [
                { id: 'd1100000', name: 'お茶', children: [{ id: 'aaaaaaaa', name: 'ほうじ茶', price: '300' }, { id: 'bbbbbbbb', name: '緑茶', price: '280' }] },
                { id: 'cccccccc', name: 'コーヒー', price: '450' },
              ],
            },
            { id: 'd2000000', name: 'アイス', children: [] },
          ],
        },
        { id: 'eeeeeeee', name: 'ケーキ', price: '600' },
      ],
    });

  it('is read back as it was written, groups and items alike', () => {
    const s = tree();
    expect(isGroup(s.items[0])).toBe(true);
    expect(allItems(s.items).map((x) => x.name)).toEqual(['ほうじ茶', '緑茶', 'コーヒー', 'ケーキ']);
  });

  it('follows a path of groups, as far as it still leads somewhere', () => {
    const s = tree();
    const tea = menuAt(s, ['d0000000', 'd1000000', 'd1100000']);
    expect(tea.groups.map((g) => g.name)).toEqual(['ドリンク', 'ホット', 'お茶']);
    expect(tea.nodes.map((n) => n.name)).toEqual(['ほうじ茶', '緑茶']);
    expect(menuAt(s, []).nodes.map((n) => n.name)).toEqual(['ドリンク', 'ケーキ']);
    const gone = menuAt(s, ['d0000000', 'zzzzzzzz', 'd1100000']);
    expect(gone.groups.map((g) => g.name)).toEqual(['ドリンク']);
    // An item's id is not a group to go into.
    expect(menuAt(s, ['eeeeeeee']).groups).toEqual([]);
  });

  it('adds inside a group, renames a group, and removes a group with all that is in it', () => {
    let s = addNode(tree(), 'd2000000', { id: 'ffffffff', name: 'アイスティー', price: '350' });
    expect(menuAt(s, ['d0000000', 'd2000000']).nodes).toEqual([{ id: 'ffffffff', name: 'アイスティー', price: '350' }]);
    s = addNode(s, 'd2000000', { id: 'd2100000', name: 'ソーダ', children: [] });
    s = updateItem(s, 'aaaaaaaa', { name: 'ほうじ茶（大）', price: '380' });
    expect(menuAt(s, ['d0000000', 'd1000000', 'd1100000']).nodes[0]).toEqual({ id: 'aaaaaaaa', name: 'ほうじ茶（大）', price: '380' });
    s = renameGroup(s, 'd1000000', 'あたたかい');
    expect(menuAt(s, ['d0000000', 'd1000000']).groups[1].name).toBe('あたたかい');
    s = removeNode(s, 'd1000000');
    expect(allItems(s.items).map((x) => x.name)).toEqual(['アイスティー', 'ケーキ']);
    expect(() => addNode(s, 'd1000000', { id: '99999999', name: 'x', price: '1' })).toThrow(new ShopError('missing'));
    expect(() => addNode(s, 'eeeeeeee', { id: '99999999', name: 'x', price: '1' })).toThrow(new ShopError('missing'));
  });

  it('adds up an order across groups, and counts what is inside each', () => {
    const s = tree();
    const cart = { aaaaaaaa: 2, cccccccc: 1, eeeeeeee: 1 };
    expect(cartLines(s, cart).map((l) => [l.item.name, l.quantity])).toEqual([['ほうじ茶', 2], ['コーヒー', 1], ['ケーキ', 1]]);
    expect(cartTotal(s, cart)).toBe(300n * 2n + 450n + 600n);
    const drinks = s.items[0];
    expect(isGroup(drinks) && countInGroup(drinks, cart)).toBe(3);
    const hot = menuAt(s, ['d0000000', 'd1000000', 'd1100000']).groups[2];
    expect(countInGroup(hot, cart)).toBe(2);
  });

  const nest = (depth: number): unknown => (depth === 0 ? [{ id: 'aaaaaaaa', name: '品', price: '1' }] : [{ id: `d${String(depth).padStart(7, '0')}`, name: `分類${depth}`, children: nest(depth - 1) }]);

  it('goes as deep as the limit and no deeper', () => {
    expect(validateShop(shop({ items: nest(SHOP_LIMITS.depth) })).ok).toBe(true);
    expect(validateShop(shop({ items: nest(SHOP_LIMITS.depth + 1) })).ok).toBe(false);
    const deepest = good({ items: nest(SHOP_LIMITS.depth) });
    const path = Array.from({ length: SHOP_LIMITS.depth }, (_, i) => `d${String(SHOP_LIMITS.depth - i).padStart(7, '0')}`);
    expect(menuAt(deepest, path).groups).toHaveLength(SHOP_LIMITS.depth);
    expect(canAddGroup(deepest, path)).toBe(false);
    expect(canAddGroup(deepest, path.slice(0, -1))).toBe(true);
    expect(() => addNode(deepest, path[path.length - 1], { id: 'ffffffff', name: 'もう一段', children: [] })).toThrow(new ShopError('shape'));
  });

  it.each([
    ['an id used by a group and an item', [{ id: 'aaaaaaaa', name: 'g', children: [{ id: 'aaaaaaaa', name: 'x', price: '1' }] }]],
    ['the same id in two groups', [{ id: 'd0000000', name: 'g', children: [{ id: 'aaaaaaaa', name: 'x', price: '1' }] }, { id: 'd1000000', name: 'h', children: [{ id: 'aaaaaaaa', name: 'y', price: '1' }] }]],
    ['a group with a price', [{ id: 'd0000000', name: 'g', price: '1', children: [] }]],
    ['children that are not a list', [{ id: 'd0000000', name: 'g', children: {} }]],
    ['a group without a name', [{ id: 'd0000000', name: ' ', children: [] }]],
    ['too many groups', Array.from({ length: SHOP_LIMITS.groups + 1 }, (_, i) => ({ id: `d${String(i).padStart(7, '0')}`, name: 'g', children: [] }))],
  ])('refuses %s', (_name, items) => {
    expect(validateShop(shop({ items })).ok).toBe(false);
  });
});

describe('a shop with a contract of its own', () => {
  const CONTRACT = '0x1111111111111111111111111111111111111111';
  const contract = (over: Record<string, unknown> = {}) => ({ address: CONTRACT, till: 1, role: 'owner', ...over });
  const with_ = (c: unknown) => validateShop(shop({ coupon: undefined, contract: c }));

  it('carries where it is, this phone’s till number and its role, and only what is in shape beside them', () => {
    const check = with_({ ...contract({ address: CONTRACT.toUpperCase().replace('0X', '0x') }), tillNames: { '2': ' ホール ' }, offs: { '3': '100' }, salt: `0x${'ab'.repeat(32)}`, fromBlock: 12, menuVersion: 2, extra: 'x' });
    expect(check.ok && check.shop.contract).toEqual({ address: CONTRACT, till: 1, role: 'owner', tillNames: { '2': 'ホール' }, offs: { '3': '100' }, salt: `0x${'ab'.repeat(32)}`, fromBlock: 12, menuVersion: 2 });
  });

  it('carries who owns it and where its money goes, as this phone agreed (audit R2-L14)', () => {
    const owner = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
    const check = with_(contract({ owner, payout: owner }));
    expect(check.ok && check.shop.contract).toMatchObject({ owner: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', payout: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' });
    expect(with_(contract({ owner: 'x' })).ok).toBe(false);
    expect(with_(contract({ payout: 12 })).ok).toBe(false);
  });

  it('carries the hash of the menu a staff phone took in, in lower case (audit L22)', () => {
    const check = with_(contract({ role: 'staff', menuVersion: 3, menuHash: `0x${'AB'.repeat(32)}` }));
    expect(check.ok && check.shop.contract).toMatchObject({ menuVersion: 3, menuHash: `0x${'ab'.repeat(32)}` });
    expect(with_(contract({ menuHash: '0x12' })).ok).toBe(false);
    expect(with_(contract({ menuHash: 5 })).ok).toBe(false);
  });

  it.each([
    ['no address', contract({ address: 'x' })],
    ['a till number that is not one', contract({ till: -1 })],
    ['another role', contract({ role: 'admin' })],
    ['a till name with a line feed', contract({ tillNames: { '1': 'a\nb' } })],
    ['a till name under what is not a number', contract({ tillNames: { x: 'a' } })],
    ['an amount off for a kind that cannot be', contract({ offs: { '256': '1' } })],
    ['an amount off of nothing', contract({ offs: { '1': '0' } })],
    ['a salt that is not one', contract({ salt: '0x12' })],
    ['a block that is not a number', contract({ fromBlock: '12' })],
    ['a list', []],
  ])('refuses %s', (_name, c) => {
    expect(with_(c).ok).toBe(false);
  });

  it('does not also send the wallet’s tokens by hand', () => {
    expect(validateShop(shop({ contract: contract() })).ok).toBe(false);
  });

  it('stays on its chain and its token', () => {
    const s = good({ coupon: undefined, contract: contract() });
    expect(() => changeToken(s, 31337, null)).toThrow(ShopError);
  });

  it('is kept through the saved list', () => {
    const s = good({ coupon: undefined, contract: contract({ offs: { '1': '5' } }) });
    const list = addShop([], { id: 'aaaaaaaa', shop: s, now: 1 });
    expect(parseShops(JSON.parse(JSON.stringify(list)))[0].shop.contract).toEqual({ address: CONTRACT, till: 1, role: 'owner', offs: { '1': '5' } });
  });
});

describe('the least payment a coupon is handed out for (audit R2-L16, A2-L61, D143)', () => {
  const OTHER = '0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0';
  const items = [
    { id: 'aaaaaaaa', name: 'コーヒー', price: '450', prices: { native: '7' } },
    { id: 'bbbbbbbb', name: 'ケーキ', price: '600' },
  ];

  it('is what the owner set for each token, and none where nothing is set: never the cheapest item', () => {
    expect(couponMinimum(good({ items, more: [null] }), JPYC)).toBeNull();
    expect(couponMinimum(good({ items, more: [null] }), null)).toBeNull();
    const s = good({ items, more: [null], coupon: { token: COUPON, amount: '1', mins: { [tokenKey(JPYC)]: '1000', native: '9' } } });
    expect(couponMinimum(s, JPYC)).toBe(1000n);
    expect(couponMinimum(s, null)).toBe(9n);
    expect(couponMinimum(good({ items: [] }), JPYC)).toBeNull();
  });

  it('a coupon saved with one least payment keeps it for the main token only', () => {
    const old = good({ items, more: [null], coupon: { token: COUPON, amount: '1', min: '1000', perDay: 2 } });
    expect(old.coupon).toEqual({ token: COUPON, amount: '1', mins: { [tokenKey(JPYC)]: '1000' }, perDay: 2 });
    expect(couponMinimum(old, JPYC)).toBe(1000n);
    expect(couponMinimum(old, null)).toBeNull();
  });

  it('is set for one token the shop takes at a time', () => {
    const s = setCouponMinimum(good({ items, more: [null] }), null, 5n);
    expect(s.coupon?.mins).toEqual({ native: '5' });
    expect(couponMinimum(s, JPYC)).toBeNull();
    expect(couponMinimum(setCouponMinimum(s, JPYC, 300n), null)).toBe(5n);
    expect(() => setCouponMinimum(s, OTHER, 5n)).toThrow(ShopError);
    expect(() => setCouponMinimum(good({ coupon: undefined }), JPYC, 5n)).toThrow(ShopError);
  });

  it('is not lowered by changing the menu, and goes with a token no longer taken; a newly taken one has none', () => {
    const s = good({ items, more: [null], coupon: { token: COUPON, amount: '1', mins: { [tokenKey(JPYC)]: '1000', native: '9' } } });
    // A cheaper item asks nothing, and changes nothing.
    expect(couponMinimum(addNode(s, null, { id: 'cccccccc', name: '水', price: '1', prices: { native: '1' } }), JPYC)).toBe(1000n);
    expect(couponMinimum(removeNode(s, 'bbbbbbbb'), JPYC)).toBe(1000n);
    // Taking the coin away and back: its least is gone until the owner sets it again.
    const without = setMoreTokens(s, []);
    expect(without.coupon?.mins).toEqual({ [tokenKey(JPYC)]: '1000' });
    expect(couponMinimum(setMoreTokens(without, [null]), null)).toBeNull();
    expect(couponMinimum(setMoreTokens(s, [null, OTHER]), OTHER)).toBeNull();
    // A new main token: the old one is no longer taken; the coin, still taken, keeps its own.
    const swapped = changeToken(s, 31337, OTHER);
    expect(swapped.coupon?.mins).toEqual({ native: '9' });
    expect(couponMinimum(swapped, OTHER)).toBeNull();
    // The coin becomes the main token: it keeps its least.
    expect(couponMinimum(changeToken(s, 31337, null), null)).toBe(9n);
    // Another chain: no coupon at all.
    expect(changeToken(s, 1, JPYC).coupon).toBeUndefined();
  });
});

describe('a レジ that takes several tokens', () => {
  const OTHER = '0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0';
  const K = tokenKey(OTHER);
  // The same menu, with the coffee priced in the other token too and the cake not.
  const several = (over: Record<string, unknown> = {}) =>
    good({
      more: [OTHER, null],
      items: [
        { id: 'aaaaaaaa', name: 'コーヒー', price: '450000000000000000000', prices: { [K]: '3', native: '1000' } },
        { id: 'bbbbbbbb', name: 'ケーキ', price: '600000000000000000000' },
      ],
      ...over,
    });

  it('names its further tokens after the main one, each once', () => {
    expect(shopTokens(several())).toEqual([JPYC, OTHER, null]);
    expect(shopTokens(good())).toEqual([JPYC]);
    // The lower-case form is read, and written back in checksum form.
    expect(good({ more: [OTHER.toLowerCase()] }).more).toEqual([OTHER]);
    for (const more of [[], [JPYC], [JPYC.toLowerCase()], [OTHER, OTHER.toLowerCase()], [null, null], ['0x12'], 'x', [OTHER, null, COUPON, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8']]) {
      expect(validateShop(shop({ more }))).toEqual({ ok: false, issues: ['more'] });
    }
    // The main token may be the network coin: it is not taken a second time either.
    expect(validateShop(shop({ token: null, more: [null] })).ok).toBe(false);
  });

  it('is the simple kind: a shop with a contract is paid in the token its tickets name', () => {
    const contract = { address: '0x95bD8D42f30351685e96C62EDdc0d0613bf9a87A', till: 1, role: 'owner' };
    expect(validateShop(shop({ coupon: undefined, contract })).ok).toBe(true);
    expect(validateShop(shop({ coupon: undefined, contract, more: [OTHER] })).ok).toBe(false);
    expect(() => setMoreTokens(good({ coupon: undefined, contract }), [OTHER])).toThrow(ShopError);
  });

  it('takes a price in a further token only for a token it takes, and only a positive whole number', () => {
    expect(allItems(several().items)[0].prices).toEqual({ [K]: '3', native: '1000' });
    const item = (prices: unknown) => ({ id: 'aaaaaaaa', name: 'コーヒー', price: '1', prices });
    expect(validateShop(shop({ items: [item({ [K]: '3' })] })).ok).toBe(false);
    for (const prices of [{ [OTHER]: '3' }, { [K]: '0' }, { [K]: '-1' }, { [K]: 3 }, { [tokenKey(JPYC)]: '3' }, { native: '3' }, [], 'x', null]) {
      expect(validateShop(shop({ more: [OTHER], items: [item(prices)] })).ok).toBe(false);
    }
    // No prices at all is the same as none written.
    expect(allItems(good({ more: [OTHER], items: [item({})] }).items)[0]).toEqual({ id: 'aaaaaaaa', name: 'コーヒー', price: '1' });
  });

  it('prices an order in the token it is paid in, and converts nothing', () => {
    const s = several();
    const [coffee, cake] = allItems(s.items);
    expect([priceIn(s, coffee, JPYC), priceIn(s, coffee, OTHER), priceIn(s, coffee, null)]).toEqual([450000000000000000000n, 3n, 1000n]);
    expect([priceIn(s, cake, JPYC.toLowerCase() as `0x${string}`), priceIn(s, cake, OTHER), priceIn(s, cake, COUPON)]).toEqual([600000000000000000000n, null, null]);

    const cart = { aaaaaaaa: 2, bbbbbbbb: 1 };
    expect(cartTotal(s, cart)).toBe(1500000000000000000000n);
    expect(cartUnpriced(s, cart)).toEqual([]);
    // In the other token the cake has no price: the total is of what has one, and the cake is named.
    expect(cartLines(s, cart, OTHER).map((l) => [l.item.name, l.amount])).toEqual([
      ['コーヒー', 6n],
      ['ケーキ', null],
    ]);
    expect(cartTotal(s, cart, OTHER)).toBe(6n);
    expect(cartUnpriced(s, cart, OTHER).map((i) => i.name)).toEqual(['ケーキ']);
    expect(cartTotal(s, { aaaaaaaa: 2 }, null)).toBe(2000n);
    expect(cartCount(s, cart)).toBe(3);
  });

  it('keeps the menu when a further token is added or taken away; prices in a token no longer taken go', () => {
    const added = setMoreTokens(good(), [OTHER]);
    expect([added.more, added.items]).toEqual([[OTHER], good().items]);
    const fewer = setMoreTokens(several(), [null]);
    expect(fewer.more).toEqual([null]);
    expect(allItems(fewer.items).map((i) => i.prices)).toEqual([{ native: '1000' }, undefined]);
    const none = setMoreTokens(several(), []);
    expect('more' in none).toBe(false);
    expect(allItems(none.items).every((i) => !('prices' in i))).toBe(true);
    expect(() => setMoreTokens(good(), [JPYC])).toThrow(ShopError);
  });

  it('writes an item\'s prices all at once', () => {
    const s = updateItem(several(), 'bbbbbbbb', { name: 'ケーキ', price: '5', prices: { [K]: '7' } });
    expect(allItems(s.items)[1]).toEqual({ id: 'bbbbbbbb', name: 'ケーキ', price: '5', prices: { [K]: '7' } });
    const cleared = updateItem(s, 'aaaaaaaa', { name: 'コーヒー', price: '5' });
    expect(allItems(cleared.items)[0]).toEqual({ id: 'aaaaaaaa', name: 'コーヒー', price: '5' });
    expect(() => updateItem(s, 'aaaaaaaa', { name: 'コーヒー', price: '5', prices: { [tokenKey(COUPON)]: '1' } })).toThrow(ShopError);
  });

  it('a new main token is not taken twice; another chain has none of these tokens', () => {
    const swapped = changeToken(several(), 31337, OTHER);
    expect([swapped.token, swapped.more, swapped.items]).toEqual([OTHER, [null], []]);
    const moved = changeToken(several(), 1, JPYC);
    expect(['more' in moved, moved.items]).toEqual([false, []]);
    expect(newShop({ name: 'レジ', chainId: 1, token: null, more: [JPYC] }).more).toEqual([JPYC]);
    expect('more' in newShop({ name: 'レジ', chainId: 1, token: null, more: [] })).toBe(false);
  });

  it('a list edited outside the app still takes its tokens (the money comes to the wallet either way)', () => {
    expect(strictShop(several()).more).toEqual([OTHER, null]);
  });
});

describe('characters drawn as nothing that Unicode keeps unassigned (audit A2-L1; A2-L67, round 6)', () => {
  // U+FFF0–FFF8, U+E0080–E00FF and U+E01F0–E0FFF draw nothing, and no keyboard types them. The shop's texts share
  // hasHiddenCharacters with recipes (extensions/recipe.ts), so a name holding one is refused as malformed, like one
  // with a zero-width space. A kanji with its variation selector (VS17 and on) and an emoji with VS16 are kept.
  const CONTRACT = '0x1111111111111111111111111111111111111111';
  const ch = (c: number) => String.fromCodePoint(c);

  it.each([
    ['FFF0', 0xfff0],
    ['FFF8', 0xfff8],
    ['E0080', 0xe0080],
    ['E00FF', 0xe00ff],
    ['E01F0', 0xe01f0],
    ['E0FFF', 0xe0fff],
  ])('refuses U+%s in the shop’s name, an item’s, a group’s and a till’s', (_l, c) => {
    const x = ch(c);
    expect(validateShop(shop({ name: `ことり${x}珈琲` })).ok).toBe(false);
    expect(validateShop(shop({ items: [{ id: 'aaaaaaaa', name: `コー${x}ヒー`, price: '450' }] })).ok).toBe(false);
    expect(validateShop(shop({ items: [{ id: 'd0000000', name: `飲み${x}物`, children: [] }] })).ok).toBe(false);
    expect(validateShop(shop({ coupon: undefined, contract: { address: CONTRACT, till: 1, role: 'owner', tillNames: { '2': `ホー${x}ル` } } })).ok).toBe(false);
    expect(() => editShop(good(), { name: `ことり${x}珈琲` })).toThrow(new ShopError('shape'));
    expect(() => updateItem(good(), 'aaaaaaaa', { name: `コー${x}ヒー`, price: '450' })).toThrow(new ShopError('shape'));
  });

  it('keeps a kanji with its variation selector and an emoji with its own', () => {
    const names = [`${ch(0x845b)}${ch(0xe0100)}飾の団子`, `ケーキ ${ch(0x2764)}${ch(0xfe0f)}`];
    const check = validateShop(shop({ name: `${ch(0x8fbb)}${ch(0xe0100)}珈琲`, items: names.map((name, i) => ({ id: `${'ab'[i]}`.repeat(8), name, price: '450' })) }));
    expect(check.ok && [check.shop.name, ...check.shop.items.map((n) => n.name)]).toEqual([`${ch(0x8fbb)}${ch(0xe0100)}珈琲`, ...names]);
  });
});
