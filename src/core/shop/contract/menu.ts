// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { hexToString, size, stringToHex, type Hex } from 'viem';

import { isGroup, SHOP_LIMITS, validateShop, type MenuNode, type Shop } from '../shop';

import { CONTRACT_LIMITS } from './chain';

/**
 * The menu as it is published on the chain for a shop's other phones
 * (docs/SHOP_CONTRACT.md 端末の共有). It is data and nothing else: names
 * and prices in groups, and what a coupon of each kind takes off. No
 * links, no formulas, nothing that runs.
 *
 *   {"v":1,"m":[["コーヒー","450"],["ドリンク",[["お茶","300"]]]],"o":{"1":"100"}}
 *
 * An item is [name, price]; a group is [name, [children]]. Ids are not
 * published: a phone that reads the menu numbers the lines itself.
 *
 * What is published can be read by anyone and cannot be taken back.
 */
export const MENU_VERSION = 1;

export type PublishedMenu = { items: MenuNode[]; offs: Record<string, string> };

type Line = [string, string] | [string, Line[]];

const pack = (nodes: MenuNode[]): Line[] => nodes.map((n) => (isGroup(n) ? [n.name, pack(n.children)] : [n.name, n.price]));

export class MenuTooLarge extends Error {}

/** The bytes to publish for a shop's menu. Throws `MenuTooLarge` when the contract would not take them. */
export function encodeMenu(shop: Pick<Shop, 'items' | 'contract'>): Hex {
  const json = JSON.stringify({ v: MENU_VERSION, m: pack(shop.items), o: shop.contract?.offs ?? {} });
  const data = stringToHex(json);
  if (size(data) > CONTRACT_LIMITS.menu) throw new MenuTooLarge();
  return data;
}

function unpack(lines: unknown, next: { n: number }, depth = 0): unknown[] | null {
  // Deeper than a menu can be is not a menu (and is not followed down).
  if (!Array.isArray(lines) || depth > SHOP_LIMITS.depth) return null;
  const out: unknown[] = [];
  for (const line of lines) {
    if (!Array.isArray(line) || line.length !== 2 || typeof line[0] !== 'string') return null;
    // Numbered in reading order; the shape check below holds the count to the menu's limits.
    const id = (next.n++).toString(16).padStart(8, '0');
    if (typeof line[1] === 'string') out.push({ id, name: line[0], price: line[1] });
    else {
      const children = unpack(line[1], next, depth + 1);
      if (!children) return null;
      out.push({ id, name: line[0], children });
    }
    if (next.n > 1000) return null;
  }
  return out;
}

/**
 * Reads published bytes. They come from the chain, so nothing is taken on
 * trust: the same check as a saved shop (names, prices, depth, counts)
 * decides, and anything outside the shape makes the whole menu unread.
 */
export function decodeMenu(data: Hex): PublishedMenu | null {
  let v: unknown;
  try {
    if (size(data) > CONTRACT_LIMITS.menu) return null;
    v = JSON.parse(hexToString(data));
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const m = v as Record<string, unknown>;
  if (m.v !== MENU_VERSION) return null;
  const items = unpack(m.m, { n: 1 });
  if (!items) return null;
  // A stand-in shop carries the menu and the amounts through the one check there is.
  const check = validateShop({
    version: 1,
    name: 'menu',
    chainId: 1,
    token: null,
    items,
    locked: true,
    contract: { address: '0x0000000000000000000000000000000000000001', till: 0, role: 'staff', offs: m.o ?? {} },
  });
  if (!check.ok) return null;
  return { items: check.shop.items, offs: check.shop.contract?.offs ?? {} };
}

/** One line of what a new menu changes, by the item's place and name ("ドリンク › お茶"). Prices in the token's smallest unit. */
export type MenuChange = { kind: 'price'; name: string; from: bigint; to: bigint } | { kind: 'added'; name: string; price: bigint } | { kind: 'removed'; name: string; price: bigint };
/** What one coupon of a kind takes off at the register, before and after; null where it takes nothing off. */
export type OffChange = { kind: number; from: bigint | null; to: bigint | null };
export type MenuChanges = { items: MenuChange[]; offs: OffChange[] };

function priced(nodes: MenuNode[], path: string[] = []): { name: string; price: bigint }[] {
  return nodes.flatMap((n) => (isGroup(n) ? priced(n.children, [...path, n.name]) : [{ name: [...path, n.name].join(' › '), price: BigInt(n.price) }]));
}

/**
 * What a staff phone is shown before it takes in a menu its owner published (audit L22): every item whose price
 * differs, every item that comes or goes, and every coupon whose amount off differs. Items are matched by their place
 * and name (the reader numbers lines afresh); two of the same name are matched in order. Prices and amounts are
 * compared, not their spelling.
 */
export function menuChanges(before: PublishedMenu, after: PublishedMenu): MenuChanges {
  const old = new Map<string, bigint[]>();
  for (const it of priced(before.items)) old.set(it.name, [...(old.get(it.name) ?? []), it.price]);
  const items: MenuChange[] = [];
  for (const it of priced(after.items)) {
    const was = old.get(it.name)?.shift();
    if (was === undefined) items.push({ kind: 'added', name: it.name, price: it.price });
    else if (was !== it.price) items.push({ kind: 'price', name: it.name, from: was, to: it.price });
  }
  // What is left over is gone, in the old menu's order.
  for (const [name, left] of old) for (const price of left) items.push({ kind: 'removed', name, price });
  const kinds = [...new Set([...Object.keys(before.offs), ...Object.keys(after.offs)])].map(Number).sort((a, b) => a - b);
  const amount = (offs: Record<string, string>, kind: number) => (offs[kind] === undefined ? null : BigInt(offs[kind]));
  const offs = kinds.flatMap((kind) => {
    const from = amount(before.offs, kind);
    const to = amount(after.offs, kind);
    return from === to ? [] : [{ kind, from, to }];
  });
  return { items, offs };
}
