// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { getAddress, isAddress, type Address } from 'viem';

import { shownName } from './chain';

/**
 * お客さんの側の覚え書き (docs/SHOP_CONTRACT.md 危ない所): the contract
 * shops this wallet has paid, by chain and address, with the name each had.
 *
 * The factory can say that a contract is a real shop contract. It cannot
 * say whose shop it is: anyone can make a shop and give it any name. So
 * the wallet remembers where it paid before, says so when a shop is new to
 * it, and warns when a name it knows turns up at another address.
 *
 * The same list is where the owner's coupons are looked for, and where a
 * shop is hidden (its name and its coupons are text written by someone
 * else; hiding takes them off the screens and refuses its orders).
 */
export type KnownShop = {
  chainId: number;
  address: Address;
  /** The name it had the last time it was paid (or when it was hidden). */
  name: string;
  firstAt: number;
  lastAt: number;
  /** Payments made to it from this wallet. */
  count: number;
  hidden?: true;
};

export const MAX_KNOWN = 200;

const same = (a: KnownShop, chainId: number, address: string) => a.chainId === chainId && a.address.toLowerCase() === address.toLowerCase();

/** Letters of other alphabets that are drawn like a Latin one. Not every such letter there is: the common ones. */
export const LOOKS_LIKE: Record<string, string> = {
  // Cyrillic
  '\u0430': 'a', '\u0432': 'b', '\u0435': 'e', '\u043a': 'k', '\u043c': 'm', '\u043d': 'h', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c', '\u0442': 't',
  '\u0443': 'y', '\u0445': 'x', '\u0456': 'i', '\u0458': 'j', '\u0455': 's', '\u0501': 'd', '\u051b': 'q', '\u051d': 'w',
  // Greek
  '\u03b1': 'a', '\u03b2': 'b', '\u03b5': 'e', '\u03b9': 'i', '\u03ba': 'k', '\u03bd': 'v', '\u03bf': 'o', '\u03c1': 'p', '\u03c4': 't', '\u03c5': 'u', '\u03c7': 'x',
  // A dotless i, a click letter drawn as l, and the dashes
  '\u0131': 'i', '\u01c0': 'l', '\u30fc': '-', '\u2010': '-', '\u2011': '-', '\u2013': '-', '\u2014': '-', '\u2212': '-',
};

/** Marks that sit on a letter, and selectors that only choose how it is drawn: they can hide in a name unseen. */
function unseen(c: number): boolean {
  return (
    (c >= 0x300 && c <= 0x36f) ||
    (c >= 0x1ab0 && c <= 0x1aff) ||
    (c >= 0x1dc0 && c <= 0x1dff) ||
    (c >= 0x20d0 && c <= 0x20ff) ||
    (c >= 0xfe00 && c <= 0xfe0f) ||
    (c >= 0xfe20 && c <= 0xfe2f) ||
    (c >= 0xe0000 && c <= 0xe0fff)
  );
}

/**
 * Two names that read the same have the same key: width, case, spaces,
 * unseen marks and selectors, and letters of another alphabet that are
 * drawn like a Latin one do not make another name. (It errs toward
 * calling names the same: the cost of that is a warning, the cost of the
 * other is none when one was due.)
 */
export function nameKey(name: string): string {
  let out = '';
  for (const ch of shownName(name, 120).normalize('NFKC').toLowerCase()) {
    if (/\s/.test(ch) || unseen(ch.codePointAt(0)!)) continue;
    out += LOOKS_LIKE[ch] ?? ch;
  }
  return out;
}

/** Keeps the list within its size: what is hidden is kept before what is merely remembered. */
function trim(list: KnownShop[]): KnownShop[] {
  if (list.length <= MAX_KNOWN) return list;
  const out = [...list];
  for (let i = out.length - 1; i >= 0 && out.length > MAX_KNOWN; i--) if (!out[i].hidden) out.splice(i, 1);
  return out.slice(0, MAX_KNOWN);
}

export function parseKnownShops(v: unknown): KnownShop[] {
  if (!Array.isArray(v)) return [];
  const out: KnownShop[] = [];
  for (const x of v.slice(0, MAX_KNOWN)) {
    if (!x || typeof x !== 'object') continue;
    const k = x as Record<string, unknown>;
    if (typeof k.chainId !== 'number' || !Number.isSafeInteger(k.chainId) || k.chainId <= 0) continue;
    if (typeof k.address !== 'string' || !isAddress(k.address, { strict: false })) continue;
    if (out.some((o) => same(o, k.chainId as number, k.address as string))) continue;
    const num = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0);
    out.push({
      chainId: k.chainId,
      address: getAddress(k.address),
      name: shownName(k.name),
      firstAt: num(k.firstAt),
      lastAt: num(k.lastAt),
      count: num(k.count),
      ...(k.hidden === true ? { hidden: true as const } : null),
    });
  }
  return out;
}

export function findKnown(list: KnownShop[], chainId: number, address: Address): KnownShop | undefined {
  return list.find((k) => same(k, chainId, address));
}

/** A shop paid before that has this name at another address (on any chain). */
export function sameNameElsewhere(list: KnownShop[], chainId: number, address: Address, name: string): KnownShop | undefined {
  const key = nameKey(name);
  if (!key) return undefined;
  return list.find((k) => k.count > 0 && !same(k, chainId, address) && nameKey(k.name) === key);
}

/**
 * Whether a payment is one to remember the shop by (audit L18): not one of nothing, and not one so small that a
 * shop could have it paid in passing to be "known" later. Small is under a hundredth of the token's
 * 送金認証の設定 (`authAmount`); where that is 0 (every send confirmed), every payment that moved something
 * counts. Provisional: what counts as small is the operator's to decide.
 */
export function countsAsPaid(amount: bigint, authAmount: bigint): boolean {
  return amount > 0n && amount * 100n >= authAmount;
}

/**
 * The shop as it is known by its name now (audit L18): `known` when it was paid before under this very name;
 * `formerName` when it was paid before under another (the mark is not shown then, and the payment is confirmed).
 */
export function knownByName(k: KnownShop | undefined, name: string): { known: KnownShop | undefined; formerName: string | undefined } {
  if (!k || k.count === 0) return { known: undefined, formerName: undefined };
  return k.name === shownName(name) ? { known: k, formerName: undefined } : { known: undefined, formerName: k.name };
}

/**
 * After a payment: the shop is known from now on. The newest are kept. A shop paid under another name before is not
 * known by the new one from what was paid under the old (audit L18): its count starts again with this payment, which
 * was made after the change of name was shown and confirmed.
 */
export function rememberPaid(list: KnownShop[], p: { chainId: number; address: Address; name: string; now: number }): KnownShop[] {
  const old = findKnown(list, p.chainId, p.address);
  const name = shownName(p.name);
  const renamed = !!old && old.count > 0 && old.name !== name;
  const next: KnownShop = {
    chainId: p.chainId,
    address: getAddress(p.address),
    name,
    firstAt: (!renamed && old?.firstAt) || p.now,
    lastAt: p.now,
    count: renamed ? 1 : (old?.count ?? 0) + 1,
    ...(old?.hidden ? { hidden: true as const } : null),
  };
  return trim([next, ...list.filter((k) => k !== old)]);
}

/** Hides a shop (or shows it again). A shop that was never paid can be hidden too. */
export function setHidden(list: KnownShop[], p: { chainId: number; address: Address; name: string; now: number }, hidden: boolean): KnownShop[] {
  const old = findKnown(list, p.chainId, p.address);
  if (!old) {
    if (!hidden) return list;
    return trim([{ chainId: p.chainId, address: getAddress(p.address), name: shownName(p.name), firstAt: p.now, lastAt: p.now, count: 0, hidden: true as const }, ...list]);
  }
  const { hidden: _was, ...rest } = old;
  // One that was only ever hidden has nothing left to remember once it is shown again.
  if (!hidden && old.count === 0) return list.filter((k) => k !== old);
  return list.map((k) => (k === old ? { ...rest, ...(hidden ? { hidden: true as const } : null) } : k));
}

/**
 * What a list that failed its tamper check becomes: nothing in it is
 * believed about where this wallet has paid, so every shop is new again;
 * but a shop that was hidden stays hidden.
 */
export function strictKnownShops(list: KnownShop[]): KnownShop[] {
  return list.filter((k) => k.hidden).map((k) => ({ ...k, count: 0 }));
}
