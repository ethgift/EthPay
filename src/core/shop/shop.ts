import { getAddress, isAddress, type Address, type Hex } from 'viem';

import { hasHiddenInName, hasSomethingToSee } from '@/core/extensions/recipe';
import { isSponsoredChain } from '@/core/sponsored/calibur';
import { readFeeCap, type FeeCap } from '@/core/sponsored/feeCap';

/**
 * お店のレジ (docs/SHOP.md): the shop feature, an option of its own. Like
 * a recipe, a shop is data and never code: its name, the token it is paid
 * in (a レジ may take a few more, each with its own prices: the money
 * comes to the same address either way), a menu with prices (in groups within groups, as deep as the limit
 * allows), an optional coupon handed out after a payment, and whether the
 * register screen can only be left after Face ID or the PIN. The owner can
 * have several. The fixed code in this folder checks the shape and
 * anything outside it is refused (fail closed).
 *
 * What a shop cannot express, on purpose: where the money goes (always the
 * wallet's own address at the time), a coupon amount that depends on
 * anything, and a call to any contract other than the two token transfers.
 */
export const SHOP_VERSION = 1;

export const SHOP_LIMITS = {
  name: 40,
  /** Items in the whole menu, at every depth together. */
  items: 200,
  /** Groups in the whole menu. */
  groups: 60,
  /** Groups within groups: ドリンク → ホット → お茶 is three deep. */
  depth: 5,
  /** The name of an item or of a group. */
  itemName: 30,
  /** How many of one item go into one order. */
  quantity: 99,
  /** The tokens a レジ takes, the main one counted. */
  tokens: 4,
} as const;

/**
 * Something that is sold. `price` is in the smallest unit of the shop's token, as a decimal string
 * (JSON has no bigint). `prices` are its prices in the further tokens the shop takes, by `tokenKey`:
 * each is typed by the owner. Nothing here converts one token into another, so an item with no
 * price in a token is not sold in that token.
 */
export type ShopItem = { id: string; name: string; price: string; prices?: Record<string, string> };

/** How a token is named inside a shop: its address in lower case, or `native` for the network's own coin. */
export const NATIVE_KEY = 'native';
export const tokenKey = (token: string | null): string => (token === null ? NATIVE_KEY : token.toLowerCase());

/** A group of the menu: it holds items and further groups. */
export type ShopGroup = { id: string; name: string; children: MenuNode[] };

export type MenuNode = ShopItem | ShopGroup;

export const isGroup = (n: MenuNode): n is ShopGroup => 'children' in n;

/**
 * A fixed amount of one ERC-20 token, sent to whoever paid, once per payment.
 * - `mins`: the least payment a coupon is handed out for, in each token the register takes (by `tokenKey`), each set
 *   by the owner after Face ID or the PIN. A payment in a token with none gets no coupon: the cheapest item's price
 *   is no longer the least, so changing the menu or the tokens, which asks nothing, can never lower it (couponMinimum,
 *   audit R2-L16, A2-L61, decision D143). A token the register stops taking loses its least; one it newly takes has
 *   none until the owner sets it. A coupon saved before D143 with one `min` (in the main token) is read with that as
 *   the main token's least.
 * - `perDay`: coupons that go out on the swipe alone in 24 hours; past them, and with none, every coupon asks for
 *   Face ID or the PIN. It is the coupon's own count: the token's 送金認証の設定 is not used for coupons,
 *   and is not raised for them (audit R2-L17).
 */
export type ShopCoupon = { token: Address; amount: string; mins?: Record<string, string>; perDay?: number };

/**
 * The most coupons a day that can be let go out on the swipe alone. Well under what the send history keeps, which they
 * are counted from: at 301 and more the count never got there, and none asked again (audit A4-L74). It was 999 before:
 * a larger number that was saved is read as this one.
 */
export const COUPON_PER_DAY_MAX = 100;

/**
 * A shop that has a contract of its own on the chain (docs/SHOP_CONTRACT.md).
 * What is kept here is only what this phone needs to find it and to act as
 * one of its tills; what the shop is (its owner, where the money goes, its
 * coupons) is read from the contract each time.
 */
export type ShopContract = {
  address: Address;
  /** This phone's till number. */
  till: number;
  /** `owner`: this wallet made the shop. `staff`: this phone was let in as a till. */
  role: 'owner' | 'staff';
  /** The owner's own names for the tills, by number. They stay on the owner's phone. */
  tillNames?: Record<string, string>;
  /** What one coupon of a kind takes off the total, in the shop token's smallest unit, by the kind's number. */
  offs?: Record<string, string>;
  /** What the shop was made with: the same value leads to the same address, so making it can be tried again. */
  salt?: Hex;
  /** The block this phone reads the shop's records from. */
  fromBlock?: number;
  /** The version of the published menu this phone holds. */
  menuVersion?: number;
  /** The hash the contract gave for that menu, when it was taken in (audit L22). Kept in lower case. */
  menuHash?: Hex;
  /**
   * Who owns the shop and where its money goes, as this phone last agreed (audit R2-L14, R2-L15): the account that
   * made it, or what a staff phone was shown when it joined. The register stops when the chain says otherwise.
   */
  owner?: Address;
  payout?: Address;
};

export const CONTRACT_LIMITS_LOCAL = { tills: 32, tillName: 20, kinds: 255 } as const;

export type Shop = {
  version: typeof SHOP_VERSION;
  name: string;
  /** A shop is pinned to one chain, like a recipe. */
  chainId: number;
  /** The token the shop is paid in; null for the network's own coin. */
  token: Address | null;
  /** レジ only: further tokens it takes, chosen at the register for each order. Never the main one again. */
  more?: (Address | null)[];
  /** The menu, from its top: items and groups. Ids are unique across the whole menu. */
  items: MenuNode[];
  /** かんたんな形 only: a token of the wallet's, sent by hand after each payment. */
  coupon?: ShopCoupon;
  /** コントラクトの形: the shop's own contract. Without it the shop is the simple kind, paid by plain transfers. */
  contract?: ShopContract;
  /**
   * レジ on Ethereum only: 「手数料はお店」 is on (docs/EIP7702.md §8), and the most the register pays for one customer's
   * fee before the person at the register is asked. Set by the shop when it turns the feature on: no value to start from.
   */
  feeCap?: FeeCap;
  /** The register cannot be left without Face ID or the PIN (a phone left at the counter). */
  locked: boolean;
};

export type ShopCheck = { ok: true; shop: Shop } | { ok: false; issues: string[] };

const ID = /^[0-9a-f]{8,32}$/;
const UINT = /^(?:0|[1-9]\d{0,77})$/;
const UINT_MAX = 2n ** 256n - 1n;

/** A positive whole number that fits a uint256, or null. */
export function positiveUnits(v: unknown): bigint | null {
  if (typeof v !== 'string' || !UINT.test(v)) return null;
  const n = BigInt(v);
  return n > 0n && n <= UINT_MAX ? n : null;
}

function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || Array.from(s).length > max || s.includes('\n') || hasHiddenInName(s) || !hasSomethingToSee(s)) return null;
  return s;
}

type MenuCount = { ids: Set<string>; items: number; groups: number; issues: string[]; more: Set<string> };

/** Reads one level of the menu and what is under it. `depth` is how many groups this level is inside. */
function readNodes(v: unknown, depth: number, path: string, count: MenuCount): MenuNode[] {
  if (!Array.isArray(v)) {
    count.issues.push(path);
    return [];
  }
  const out: MenuNode[] = [];
  v.forEach((x, i) => {
    const at = `${path}.${i}`;
    const n = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const name = cleanText(n.name, SHOP_LIMITS.itemName);
    if (!name || typeof n.id !== 'string' || !ID.test(n.id) || count.ids.has(n.id)) return void count.issues.push(at);
    count.ids.add(n.id);
    if ('children' in n) {
      // A group has no price of its own, and groups do not go deeper than the limit.
      if ('price' in n || depth >= SHOP_LIMITS.depth) return void count.issues.push(at);
      count.groups += 1;
      out.push({ id: n.id, name, children: readNodes(n.children, depth + 1, at, count) });
      return;
    }
    const price = positiveUnits(n.price);
    if (!price) return void count.issues.push(at);
    // A price in a further token: only in one the shop takes, and a positive whole number like the main one.
    let prices: Record<string, string> | undefined;
    if (n.prices !== undefined) {
      if (!n.prices || typeof n.prices !== 'object' || Array.isArray(n.prices)) return void count.issues.push(at);
      for (const [key, value] of Object.entries(n.prices as Record<string, unknown>)) {
        const units = positiveUnits(value);
        if (!count.more.has(key) || !units) return void count.issues.push(at);
        (prices ??= {})[key] = units.toString();
      }
    }
    count.items += 1;
    out.push({ id: n.id, name, price: price.toString(), ...(prices ? { prices } : null) });
  });
  return out;
}

function readContract(v: unknown): ShopContract | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const c = v as Record<string, unknown>;
  if (typeof c.address !== 'string' || !isAddress(c.address, { strict: false })) return null;
  if (typeof c.till !== 'number' || !Number.isInteger(c.till) || c.till < 0 || c.till > 0xffffffff) return null;
  if (c.role !== 'owner' && c.role !== 'staff') return null;
  const out: ShopContract = { address: getAddress(c.address), till: c.till, role: c.role };
  if (c.tillNames !== undefined) {
    if (!c.tillNames || typeof c.tillNames !== 'object' || Array.isArray(c.tillNames)) return null;
    const names: Record<string, string> = {};
    const entries = Object.entries(c.tillNames as Record<string, unknown>);
    if (entries.length > CONTRACT_LIMITS_LOCAL.tills) return null;
    for (const [k, name] of entries) {
      const text = cleanText(name, CONTRACT_LIMITS_LOCAL.tillName);
      if (!/^(?:0|[1-9]\d{0,9})$/.test(k) || Number(k) > 0xffffffff || !text) return null;
      names[k] = text;
    }
    out.tillNames = names;
  }
  if (c.offs !== undefined) {
    if (!c.offs || typeof c.offs !== 'object' || Array.isArray(c.offs)) return null;
    const offs: Record<string, string> = {};
    for (const [k, amount] of Object.entries(c.offs as Record<string, unknown>)) {
      const n = positiveUnits(amount);
      if (!/^[1-9]\d{0,2}$/.test(k) || Number(k) > CONTRACT_LIMITS_LOCAL.kinds || !n) return null;
      offs[k] = n.toString();
    }
    out.offs = offs;
  }
  if (c.salt !== undefined) {
    if (typeof c.salt !== 'string' || !/^0x[0-9a-f]{64}$/.test(c.salt)) return null;
    out.salt = c.salt as Hex;
  }
  if (c.menuHash !== undefined) {
    if (typeof c.menuHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(c.menuHash)) return null;
    out.menuHash = c.menuHash.toLowerCase() as Hex;
  }
  for (const key of ['owner', 'payout'] as const) {
    const a = c[key];
    if (a === undefined) continue;
    if (typeof a !== 'string' || !isAddress(a, { strict: false })) return null;
    out[key] = getAddress(a);
  }
  for (const key of ['fromBlock', 'menuVersion'] as const) {
    const n = c[key];
    if (n === undefined) continue;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return null;
    out[key] = n;
  }
  return out;
}

/**
 * A coupon's least payments, by token (D143): each a positive whole number, in a token the shop takes. A coupon saved
 * before D143 has one `min`, in the main token: it is read as that token's (the further tokens had the cheapest item,
 * which is no longer a least). undefined: none set; null: not in the shape.
 */
function readMins(c: Record<string, unknown>, taken: string[], main: string): Record<string, string> | undefined | null {
  if (c.min !== undefined && c.mins !== undefined) return null;
  if (c.min !== undefined) {
    const min = positiveUnits(c.min);
    return min ? { [main]: min.toString() } : null;
  }
  if (c.mins === undefined) return undefined;
  if (!c.mins || typeof c.mins !== 'object' || Array.isArray(c.mins)) return null;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(c.mins as Record<string, unknown>)) {
    const units = positiveUnits(value);
    if (!taken.includes(key) || !units) return null;
    out[key] = units.toString();
  }
  return Object.keys(out).length ? out : undefined;
}

/** Only the least payments of the tokens in `taken` (D143): a token no longer taken keeps none. */
function keepMins(coupon: ShopCoupon, taken: (Address | null)[]): ShopCoupon {
  const { mins, ...rest } = coupon;
  const keep = new Set(taken.map(tokenKey));
  const left = Object.entries(mins ?? {}).filter(([k]) => keep.has(k));
  return left.length ? { ...rest, mins: Object.fromEntries(left) } : rest;
}

/** Checks a shop against the shape. What comes back is a clean copy: nothing that is not in the shape is carried along. */
export function validateShop(v: unknown): ShopCheck {
  const issues: string[] = [];
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, issues: ['shop'] };
  const s = v as Record<string, unknown>;
  if (s.version !== SHOP_VERSION) issues.push('version');
  const name = cleanText(s.name, SHOP_LIMITS.name);
  if (!name) issues.push('name');
  const chainId = typeof s.chainId === 'number' && Number.isSafeInteger(s.chainId) && s.chainId > 0 ? s.chainId : null;
  if (!chainId) issues.push('chainId');
  let token: Address | null = null;
  if (s.token !== null) {
    if (typeof s.token === 'string' && isAddress(s.token, { strict: false })) token = getAddress(s.token);
    else issues.push('token');
  }
  // Further tokens: a few, each once, none the main one again.
  const more: (Address | null)[] = [];
  if (s.more !== undefined) {
    const seen = new Set<string>([tokenKey(token)]);
    if (!Array.isArray(s.more) || s.more.length === 0 || s.more.length > SHOP_LIMITS.tokens - 1) issues.push('more');
    else
      for (const x of s.more) {
        const one = x === null ? null : typeof x === 'string' && isAddress(x, { strict: false }) ? getAddress(x) : undefined;
        if (one === undefined || seen.has(tokenKey(one))) {
          issues.push('more');
          break;
        }
        seen.add(tokenKey(one));
        more.push(one);
      }
  }
  const count: MenuCount = { ids: new Set(), items: 0, groups: 0, issues, more: new Set(more.map(tokenKey)) };
  const items = readNodes(s.items, 0, 'items', count);
  if (count.items > SHOP_LIMITS.items || count.groups > SHOP_LIMITS.groups) issues.push('items');
  let coupon: ShopCoupon | undefined;
  if (s.coupon !== undefined) {
    const c = (s.coupon && typeof s.coupon === 'object' ? s.coupon : {}) as Record<string, unknown>;
    const amount = positiveUnits(c.amount);
    const mins = readMins(c, [token, ...more].map(tokenKey), tokenKey(token));
    const perDay = c.perDay === undefined ? undefined : typeof c.perDay === 'number' && Number.isSafeInteger(c.perDay) && c.perDay >= 0 ? Math.min(c.perDay, COUPON_PER_DAY_MAX) : null;
    if (typeof c.token === 'string' && isAddress(c.token, { strict: false }) && amount && mins !== null && perDay !== null) {
      coupon = { token: getAddress(c.token), amount: amount.toString(), ...(mins ? { mins } : null), ...(perDay ? { perDay } : null) };
    } else issues.push('coupon');
  }
  let contract: ShopContract | undefined;
  if (s.contract !== undefined) {
    const c = readContract(s.contract);
    // A contract shop hands out its own coupons: the wallet's tokens are not sent by hand as well.
    // It is paid in the token its tickets name: further tokens are the simple register's.
    if (c && !coupon && !more.length) contract = c;
    else issues.push('contract');
  }
  let feeCap: FeeCap | undefined;
  if (s.feeCap !== undefined) {
    // The register's 「手数料はお店」: Ethereum (and Sepolia in a development build) only, and a token's payments (EIP7702.md §8).
    const cap = readFeeCap(s.feeCap);
    if (cap && chainId !== null && isSponsoredChain(chainId) && !contract) feeCap = cap;
    else issues.push('feeCap');
  }
  if (typeof s.locked !== 'boolean') issues.push('locked');
  if (issues.length || !name || !chainId) return { ok: false, issues };
  return {
    ok: true,
    shop: { version: SHOP_VERSION, name, chainId, token, ...(more.length ? { more } : null), items, ...(coupon ? { coupon } : null), ...(contract ? { contract } : null), ...(feeCap ? { feeCap } : null), locked: s.locked as boolean },
  };
}

/** Reads a saved shop: null when there is none, or when what is saved no longer passes the check. */
export function parseShop(v: unknown): Shop | null {
  const check = validateShop(v);
  return check.ok ? check.shop : null;
}

/**
 * What a saved shop that failed its tamper check becomes: the menu is
 * kept, but nothing is handed out and the register stays locked until the
 * owner has looked at it and saved it again. Its fee cap goes too (audit
 * A3B-L8): 「手数料はお店」 is off until the owner sets the cap again, behind
 * Face ID or the PIN as always; a cap written outside the app is never used.
 */
export function strictShop(shop: Shop): Shop {
  const { coupon: _dropped, feeCap: _cap, ...rest } = shop;
  return { ...rest, locked: true };
}

export class ShopError extends Error {
  constructor(public readonly code: 'shape' | 'full' | 'missing') {
    super(code);
  }
}

function checked(v: unknown): Shop {
  const check = validateShop(v);
  if (!check.ok) throw new ShopError('shape');
  return check.shop;
}

/** A new shop with an empty menu. With `contract`, one that has its own contract on the chain. */
export function newShop(p: { name: string; chainId: number; token: Address | null; more?: (Address | null)[]; contract?: ShopContract }): Shop {
  return checked({ version: SHOP_VERSION, name: p.name, chainId: p.chainId, token: p.token, ...(p.more?.length ? { more: p.more } : null), items: [], ...(p.contract ? { contract: p.contract } : null), locked: true });
}

/** Changes what this phone keeps about a shop's contract. A key set to `undefined` is taken away. */
export function editContract(shop: Shop, change: Partial<ShopContract>): Shop {
  if (!shop.contract) throw new ShopError('shape');
  const next: Record<string, unknown> = { ...shop.contract, ...change };
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
  return checked({ ...shop, contract: next });
}

/** Puts another menu in the place of the shop's (a staff phone taking the published one). */
export function replaceMenu(shop: Shop, items: MenuNode[]): Shop {
  return checked({ ...shop, items });
}

/** Every change goes through the check: nothing is saved that would not be read back. */
export function editShop(shop: Shop, change: Partial<Pick<Shop, 'name' | 'locked'>> & { coupon?: ShopCoupon | null; feeCap?: FeeCap | null }): Shop {
  const { coupon, feeCap, ...rest } = change;
  const next: Record<string, unknown> = { ...shop, ...rest };
  if (coupon === null) delete next.coupon;
  else if (coupon) next.coupon = coupon;
  if (feeCap === null) delete next.feeCap;
  else if (feeCap) next.feeCap = feeCap;
  return checked(next);
}

/**
 * Changing the token the shop is paid in: prices are in that token's
 * smallest unit, so the menu would mean something else. It is emptied.
 */
export function changeToken(shop: Shop, chainId: number, token: Address | null): Shop {
  // A contract shop is on one chain, and its contract names the tokens it takes.
  if (shop.contract) throw new ShopError('shape');
  const sameChain = shop.chainId === chainId;
  const same = sameChain && (shop.token === null ? token === null : !!token && getAddress(shop.token) === getAddress(token));
  if (same) return shop;
  const next: Record<string, unknown> = { ...shop, chainId, token, items: [] };
  // A coupon is a token of the chain it was chosen on; so are the further tokens. The new main one is not taken twice.
  const more = sameChain ? (shop.more ?? []).filter((x) => tokenKey(x) !== tokenKey(token)) : [];
  // 「手数料はお店」 is Ethereum's only: another chain turns it off (and its cap with it).
  if (!sameChain) {
    delete next.coupon;
    delete next.feeCap;
  }
  // The old main token is no longer taken: its least for a coupon goes. A token still taken keeps its own (D143).
  else if (shop.coupon) next.coupon = keepMins(shop.coupon, [token, ...more]);
  if (more.length) next.more = more;
  else delete next.more;
  return checked(next);
}

/**
 * The least payment in `token` that a coupon is handed out for (audit R2-L16, A2-L61): what the owner set for that
 * token, after Face ID or the PIN. Null when none is set: no coupon for a payment in it (decision D143). Neither the
 * menu nor the other tokens change it.
 */
export function couponMinimum(shop: Shop, token: Address | null): bigint | null {
  const min = shop.coupon?.mins?.[tokenKey(token)];
  return min ? BigInt(min) : null;
}

/** Sets the least payment in one token the shop takes that a coupon is handed out for (D143). The caller asks first. */
export function setCouponMinimum(shop: Shop, token: Address | null, min: bigint): Shop {
  if (!shop.coupon || !shopTokens(shop).some((x) => tokenKey(x) === tokenKey(token))) throw new ShopError('shape');
  return checked({ ...shop, coupon: { ...shop.coupon, mins: { ...shop.coupon.mins, [tokenKey(token)]: min.toString() } } });
}

/** Every token the shop takes: the main one first. */
export function shopTokens(shop: Pick<Shop, 'token' | 'more'>): (Address | null)[] {
  return [shop.token, ...(shop.more ?? [])];
}

/** An item's price in one of the shop's tokens, or null when it has none there (it is not sold in that token). */
export function priceIn(shop: Pick<Shop, 'token'>, item: ShopItem, token: Address | null): bigint | null {
  if (tokenKey(token) === tokenKey(shop.token)) return BigInt(item.price);
  const price = item.prices?.[tokenKey(token)];
  return price ? BigInt(price) : null;
}

const dropPrices = (nodes: MenuNode[], keep: Set<string>): MenuNode[] =>
  nodes.map((n) => {
    if (isGroup(n)) return { ...n, children: dropPrices(n.children, keep) };
    const { prices, ...rest } = n;
    const left = Object.entries(prices ?? {}).filter(([k]) => keep.has(k));
    return left.length ? { ...rest, prices: Object.fromEntries(left) } : rest;
  });

/**
 * Which further tokens a レジ takes. The menu stays: prices in a token that is no longer taken
 * are dropped, and a newly taken token has no prices until the owner types them.
 */
export function setMoreTokens(shop: Shop, more: (Address | null)[]): Shop {
  if (shop.contract) throw new ShopError('shape');
  const { more: _old, coupon, ...rest } = shop;
  const keep = new Set(more.map(tokenKey));
  // A token no longer taken loses its least for a coupon; a newly taken one has none until the owner sets it (D143).
  const kept = coupon ? { coupon: keepMins(coupon, [shop.token, ...more]) } : null;
  return checked({ ...rest, ...(more.length ? { more } : null), items: dropPrices(shop.items, keep), ...kept });
}

/** Every item of the menu, at every depth, in the order the menu shows them. */
export function allItems(nodes: MenuNode[]): ShopItem[] {
  return nodes.flatMap((n) => (isGroup(n) ? allItems(n.children) : [n]));
}

function countNodes(nodes: MenuNode[]): { items: number; groups: number } {
  let items = 0;
  let groups = 0;
  for (const n of nodes) {
    if (!isGroup(n)) items += 1;
    else {
      const inside = countNodes(n.children);
      items += inside.items;
      groups += 1 + inside.groups;
    }
  }
  return { items, groups };
}

/**
 * Follows a path of group ids down from the top of the menu, as far as it
 * still leads somewhere (a group may have been removed since): the groups
 * passed through, and what the last of them holds.
 */
export function menuAt(shop: Shop, path: readonly string[]): { groups: ShopGroup[]; nodes: MenuNode[] } {
  const groups: ShopGroup[] = [];
  let nodes = shop.items;
  for (const id of path) {
    const next = nodes.find((n): n is ShopGroup => isGroup(n) && n.id === id);
    if (!next) break;
    groups.push(next);
    nodes = next.children;
  }
  return { groups, nodes };
}

/** Whether another group can be made inside the group this path leads to. */
export function canAddGroup(shop: Shop, path: readonly string[]): boolean {
  return menuAt(shop, path).groups.length < SHOP_LIMITS.depth && countNodes(shop.items).groups < SHOP_LIMITS.groups;
}

export function canAddItem(shop: Shop): boolean {
  return countNodes(shop.items).items < SHOP_LIMITS.items;
}

/** Applies `change` to the children of the group with this id (null: the top of the menu). Returns null when there is no such group. */
function inGroup(nodes: MenuNode[], groupId: string | null, change: (children: MenuNode[]) => MenuNode[]): MenuNode[] | null {
  if (groupId === null) return change(nodes);
  let found = false;
  const next = nodes.map((n) => {
    if (found || !isGroup(n)) return n;
    if (n.id === groupId) {
      found = true;
      return { ...n, children: change(n.children) };
    }
    const inside = inGroup(n.children, groupId, change);
    if (!inside) return n;
    found = true;
    return { ...n, children: inside };
  });
  return found ? next : null;
}

/** Applies `change` to the node with this id, wherever it is. `change` returning null removes it. Returns null when there is no such node. */
function atNode(nodes: MenuNode[], id: string, change: (n: MenuNode) => MenuNode | null): MenuNode[] | null {
  let found = false;
  const next: MenuNode[] = [];
  for (const n of nodes) {
    if (found) next.push(n);
    else if (n.id === id) {
      found = true;
      const changed = change(n);
      if (changed) next.push(changed);
    } else if (isGroup(n)) {
      const inside = atNode(n.children, id, change);
      if (inside) found = true;
      next.push(inside ? { ...n, children: inside } : n);
    } else next.push(n);
  }
  return found ? next : null;
}

/** Adds an item or an empty group at the end of a group (null: the top of the menu). */
export function addNode(shop: Shop, groupId: string | null, node: MenuNode): Shop {
  const count = countNodes(shop.items);
  if (isGroup(node) ? count.groups >= SHOP_LIMITS.groups : count.items >= SHOP_LIMITS.items) throw new ShopError('full');
  const items = inGroup(shop.items, groupId, (children) => [...children, node]);
  if (!items) throw new ShopError('missing');
  return checked({ ...shop, items });
}

/** An item's name and prices, all at once: `prices` left out or empty means it is sold in the main token only. */
export function updateItem(shop: Shop, id: string, change: { name: string; price: string; prices?: Record<string, string> }): Shop {
  const items = atNode(shop.items, id, (n) => {
    if (isGroup(n)) return n;
    const { prices: _old, ...rest } = n;
    return { ...rest, name: change.name, price: change.price, ...(change.prices && Object.keys(change.prices).length ? { prices: change.prices } : null) };
  });
  if (!items) throw new ShopError('missing');
  return checked({ ...shop, items });
}

export function renameGroup(shop: Shop, id: string, name: string): Shop {
  const items = atNode(shop.items, id, (n) => (isGroup(n) ? { ...n, name } : n));
  if (!items) throw new ShopError('missing');
  return checked({ ...shop, items });
}

/** Removes an item, or a group with everything in it. */
export function removeNode(shop: Shop, id: string): Shop {
  const items = atNode(shop.items, id, () => null);
  if (!items) throw new ShopError('missing');
  return checked({ ...shop, items });
}

/**
 * The owner's shops as they are kept on the phone: each with an id of its
 * own, newest first. The list is saved with a tamper check
 * (wallet/protectedStores.ts).
 */
/** `payee`: the address the simple register was started with, so a later change of it is seen (audit R2-M3). */
export type ShopEntry = { id: string; shop: Shop; createdAt: number; updatedAt: number; payee?: string };

export const MAX_SHOPS = 12;

/** Reads a saved list. Every shop is checked again; one that no longer passes is dropped. */
export function parseShops(v: unknown): ShopEntry[] {
  if (!Array.isArray(v)) return [];
  const out: ShopEntry[] = [];
  for (const x of v.slice(0, MAX_SHOPS)) {
    if (!x || typeof x !== 'object') continue;
    const e = x as Record<string, unknown>;
    if (typeof e.id !== 'string' || !ID.test(e.id) || out.some((o) => o.id === e.id)) continue;
    const shop = parseShop(e.shop);
    if (!shop) continue;
    const payee = typeof e.payee === 'string' && isAddress(e.payee, { strict: false }) ? getAddress(e.payee) : undefined;
    out.push({ id: e.id, shop, createdAt: typeof e.createdAt === 'number' ? e.createdAt : 0, updatedAt: typeof e.updatedAt === 'number' ? e.updatedAt : 0, ...(payee ? { payee } : null) });
  }
  return out;
}

/** What a list that failed its tamper check becomes (see `strictShop`). */
export function strictShops(list: ShopEntry[]): ShopEntry[] {
  return list.map((e) => ({ ...e, shop: strictShop(e.shop) }));
}

export function findShop(list: ShopEntry[], id: string | null | undefined): ShopEntry | undefined {
  return id ? list.find((e) => e.id === id) : undefined;
}

export function addShop(list: ShopEntry[], e: { id: string; shop: Shop; now: number }): ShopEntry[] {
  if (list.length >= MAX_SHOPS) throw new ShopError('full');
  if (!ID.test(e.id) || list.some((x) => x.id === e.id)) throw new ShopError('shape');
  return [{ id: e.id, shop: checked(e.shop), createdAt: e.now, updatedAt: e.now }, ...list];
}

/** Puts a changed shop in the place of the old one. */
export function replaceShop(list: ShopEntry[], id: string, change: (shop: Shop) => Shop, now: number): ShopEntry[] {
  if (!list.some((e) => e.id === id)) throw new ShopError('missing');
  return list.map((e) => (e.id === id ? { ...e, shop: checked(change(e.shop)), updatedAt: now } : e));
}

export function removeShop(list: ShopEntry[], id: string): ShopEntry[] {
  return list.filter((e) => e.id !== id);
}

/** One order being rung up: how many of each item, by the item's id. */
export type Cart = Record<string, number>;

const quantityOf = (cart: Cart, id: string) => Math.max(0, Math.min(SHOP_LIMITS.quantity, Math.trunc(cart[id] ?? 0) || 0));

export function setQuantity(cart: Cart, id: string, n: number): Cart {
  const q = Math.max(0, Math.min(SHOP_LIMITS.quantity, Math.trunc(n) || 0));
  const next = { ...cart };
  if (q === 0) delete next[id];
  else next[id] = q;
  return next;
}

/**
 * The lines of an order, in the menu's order, priced in one of the shop's tokens (the main one
 * when none is named). Items that are no longer on the menu are left out. A line whose item has
 * no price in that token has `amount` null: the order cannot be paid in that token as it stands.
 */
export function cartLines(shop: Shop, cart: Cart, token: Address | null = shop.token): { item: ShopItem; quantity: number; amount: bigint | null }[] {
  return allItems(shop.items)
    .map((item) => ({ item, quantity: quantityOf(cart, item.id) }))
    .filter((l) => l.quantity > 0)
    .map((l) => {
      const price = priceIn(shop, l.item, token);
      return { ...l, amount: price === null ? null : price * BigInt(l.quantity) };
    });
}

/** The total of the lines that have a price in the token. `cartUnpriced` says whether any has none. */
export function cartTotal(shop: Shop, cart: Cart, token: Address | null = shop.token): bigint {
  return cartLines(shop, cart, token).reduce((sum, l) => sum + (l.amount ?? 0n), 0n);
}

/** The items of the order that have no price in this token. */
export function cartUnpriced(shop: Shop, cart: Cart, token: Address | null = shop.token): ShopItem[] {
  return cartLines(shop, cart, token).flatMap((l) => (l.amount === null ? [l.item] : []));
}

export function cartCount(shop: Shop, cart: Cart): number {
  return cartLines(shop, cart).reduce((sum, l) => sum + l.quantity, 0);
}

/** How many things of an order are inside this group, at every depth. */
export function countInGroup(group: ShopGroup, cart: Cart): number {
  return allItems(group.children).reduce((sum, item) => sum + quantityOf(cart, item.id), 0);
}

/**
 * Whether the register shows 「手数料はお店」 first for an order in `token` (docs/EIP7702.md §8): the shop turned it on
 * (set its fee cap), on Ethereum (Sepolia too in a development build: sponsoredChains), for a token (a payment in ETH
 * itself is paid the ordinary way).
 */
export const sponsoredFor = (shop: Shop, token: Address | null): boolean => !!shop.feeCap && isSponsoredChain(shop.chainId) && !shop.contract && token !== null;
