/**
 * What a call to an NFT market takes from the owner, and who gets it (the security review of 2026-12-23, A4-M17 and
 * A4-M18). An allowance for a market covers a whole collection and has no end, and whoever has sold one NFT has given it.
 * The market's own call can then send away all of it, and the sheet was the blue one of a call that is not read:
 * - A4-M17: the bulk transfers of OpenSea and LooksRare send what the caller holds to whom the call names.
 * - A4-M18: Seaport's orders (OpenSea's contract, and those made from it). One of somebody else's may ask for the
 *   owner's NFTs and offer nothing. One in the owner's own name needs no signature when the owner sends it: it offers all
 *   there is, and the call's last word names who gets it.
 * Read by the function, at any contract (forms from the verified sources, tried on a copy of the chain's state). An
 * ordinary purchase, paid in coin or in a token, stays as it was, whatever its price (the owner's decision D39): so does
 * a token paid for something worthless. An NFT of the owner's never leaves on a blue sheet. What comes back for it is
 * told apart (`sold`): the call is then a sale, and not a gift. A4-L128: an order put up by a call (`validate`) is the
 * order a signature puts up, and as red. A4-J110: a call can name a collection as a token, and the number of an NFT as
 * its amount; both are moved by the same function, so the NFT goes. Which of its tokens are collections is asked of the
 * chain (`marketTokens`, src/wallet/marketRead.ts), and the call then read with it (`nfts`).
 */
import { decodeAbiParameters, getAddress, parseAbi, toFunctionSelector, type AbiFunction, type Address, type Hex } from 'viem';

import type { Nft, Payout } from './decode';

const ABI = parseAbi([
  'struct Offered { uint8 kind; address token; uint256 id; uint256 start; uint256 end; }',
  'struct Asked { uint8 kind; address token; uint256 id; uint256 start; uint256 end; address to; }',
  'struct Order { address offerer; address zone; Offered[] offers; Asked[] asks; uint8 form; uint256 from; uint256 until; bytes32 zoneHash; uint256 salt; bytes32 conduit; uint256 count; }',
  'struct Signed { Order order; bytes signature; }',
  'struct Part { Order order; uint120 part; uint120 whole; bytes signature; bytes more; }',
  'struct Named { uint256 order; uint8 side; uint256 item; uint256 id; bytes32[] proof; }',
  'struct Place { uint256 order; uint256 item; }',
  'struct Match { Place[] offers; Place[] asks; }',
  'struct Share { uint256 amount; address to; }',
  'struct Basic { address asked; uint256 askedId; uint256 askedAmount; address offerer; address zone; address offered; uint256 offeredId; uint256 offeredAmount; uint8 form; uint256 from; uint256 until; bytes32 zoneHash; uint256 salt; bytes32 conduit; bytes32 ownConduit; uint256 count; Share[] shares; bytes signature; }',
  'struct Thing { uint8 kind; address token; uint256 id; uint256 amount; }',
  'struct Parcel { Thing[] things; address to; bool careful; }',
  'struct Lot { address token; uint8 kind; uint256[] ids; uint256[] amounts; }',
  'function fulfillBasicOrder(Basic order)',
  'function fulfillBasicOrder_efficient_6GL6yc(Basic order)',
  'function fulfillOrder(Signed order, bytes32 conduit)',
  'function fulfillAdvancedOrder(Part order, Named[] names, bytes32 conduit, address to)',
  'function fulfillAvailableOrders(Signed[] orders, Place[][] offers, Place[][] asks, bytes32 conduit, uint256 most)',
  'function fulfillAvailableAdvancedOrders(Part[] orders, Named[] names, Place[][] offers, Place[][] asks, bytes32 conduit, address to, uint256 most)',
  'function matchOrders(Signed[] orders, Match[] matches)',
  'function matchAdvancedOrders(Part[] orders, Named[] names, Match[] matches, address to)',
  'function matchAdvancedOrders(Part[] orders, Named[] names, Match[] matches)',
  'function validate(Signed[] orders)',
  'function bulkTransfer(Parcel[] parcels, bytes32 conduit)',
  'function transferBatchItemsAcrossCollections(Lot[] lots, address from, address to)',
  'function transferItemsERC721(address token, address from, address to, uint256[] ids, uint256[] amounts)',
  'function transferItemsERC1155(address token, address from, address to, uint256[] ids, uint256[] amounts)',
  'function transferItemERC721(address token, address from, address to, uint256 id)',
  'function transferItemERC1155(address token, address from, address to, uint256 id, uint256 amount)',
  'function transferERC20(address token, address from, address to, uint256 amount)',
]) as readonly AbiFunction[];
const CALLS = new Map(ABI.map((f) => [toFunctionSelector(f) as string, f]));

/** Its first four bytes are zeros, and many a contract that has nothing to do with Seaport is called with them: read at Seaport's own addresses only (1.2 to 1.6). */
const EFFICIENT = '0x00000000';
const SEAPORTS = new Set([
  '0x00000000000006c7676171937c444f6bde3d6282',
  '0x0000000000000ad24e80fd803c6ac37206a45f15',
  '0x00000000000001ad428e4906ae43d8f9852d0dd6',
  '0x00000000000000adc04c56bf30ac9d3c0aaf14dc',
  '0x0000000000000068f116a894984e2db1123eb395',
]);

/** Something an order moves: `kind` as Seaport counts them (0 coin, 1 a token, 2 and 4 an NFT, 3 and 5 one of which there are several; 4 and 5 are "any of the collection", the number then being said beside). */
type Item = { kind: number; token: Address; id: bigint; start: bigint; end: bigint; to?: Address };
type Order = { offerer: Address; offers: readonly Item[]; asks: readonly Item[]; form: number };
type Place = { order: bigint; item: bigint };
/** Something of the owner's that leaves, and who gets it. */
type Out = { to: Address; item: Item; amount: bigint; id: bigint | null };

const isNft = (kind: number) => kind >= 2;
const least = (a: bigint, b: bigint) => (a < b ? a : b);
const most = (a: bigint, b: bigint) => (a > b ? a : b);
const key = (p: Place) => `${p.order}:${p.item}`;

type Call = { name: string; args: readonly unknown[] };
function read(to: string, data: Hex): Call | null {
  const selector = data.slice(0, 10).toLowerCase();
  const fn = CALLS.get(selector);
  if (!fn || (selector === EFFICIENT && !SEAPORTS.has(to.toLowerCase()))) return null;
  return { name: fn.name, args: decodeAbiParameters(fn.inputs, `0x${data.slice(10)}`) };
}

/** Whether a call puts up an order of `self`'s own, for anyone to take. Throws when it cannot be read. */
export function putsUpOrder(to: string, data: Hex, self: string): boolean {
  const call = read(to, data);
  return call?.name === 'validate' && (call.args[0] as readonly { order: Order }[]).some((x) => x.order.offerer.toLowerCase() === self.toLowerCase());
}

/** The most NFTs that are told one by one, in くわしく見る: as many as the decoder takes of one contract's. */
const MOST_NFTS = 100;
/** What is known beside a call's own words: the coin sent along, and which contracts are NFT collections, in small letters (A4-J110). */
export type Beside = { value?: bigint; nfts?: ReadonlySet<string> };

/** Everyone who is not `self` that such a call gives something of `self`'s to; null for any other call. Throws when it cannot be read, or takes more NFTs than are told. */
export function marketPayees(to: string, data: Hex, self: string, beside: Beside = {}): Payout[] | null {
  const all = payeesOf(to, data, self, beside);
  if (all && all.filter((x) => x.nfts).length > MOST_NFTS) throw new Error('Too many.');
  return all;
}

type Parcel = { to: Address; things: readonly { kind: number; token: Address; id: bigint; amount: bigint }[] };
type Lot = { token: Address; ids: readonly bigint[]; amounts: readonly bigint[] };
type Part = { order: Order; part?: bigint; whole?: bigint };
const partsOf = ({ name, args }: Call): readonly Part[] => (name.startsWith('fulfillBasicOrder') ? [{ order: plain(args[0] as Basic) }] : ((Array.isArray(args[0]) ? args[0] : [args[0]]) as readonly Part[]));
const itemsOf = (orders: readonly { order: Order }[]) => orders.flatMap((x) => [...x.order.offers, ...x.order.asks]);

/** The contracts such a call names as tokens, and those it names as NFT collections; null for any other call, and for one that only puts up an order (red as it is). Throws when it cannot be read. */
export function marketTokens(to: string, data: Hex): { tokens: Address[]; nfts: Address[] } | null {
  const call = read(to, data);
  if (!call || call.name === 'validate') return null;
  const { name, args } = call;
  const lots = typeof args[0] === 'string' ? [{ token: args[0] as Address }] : (args[0] as readonly Lot[]);
  const all: readonly { kind: number; token: Address }[] =
    name === 'bulkTransfer' ? (args[0] as readonly Parcel[]).flatMap((p) => p.things) : name.startsWith('transfer') ? lots.map((l) => ({ kind: name === 'transferERC20' ? 1 : 3, token: l.token })) : itemsOf(partsOf(call));
  const of = (is: (kind: number) => boolean) => [...new Set(all.filter((x) => is(x.kind)).map((x) => getAddress(x.token)))];
  return { tokens: of((kind) => kind === 1), nfts: of(isNft) };
}

/** Where a call says who gets what the caller has coming. */
const AT_ITS_END: Partial<Record<string, number>> = { fulfillAdvancedOrder: 3, fulfillAvailableAdvancedOrders: 5, matchAdvancedOrders: 3 };

function payeesOf(to: string, data: Hex, self: string, { value = 0n, nfts = new Set() }: Beside): Payout[] | null {
  const call = read(to, data);
  if (!call || call.name === 'validate') return null;
  const { name, args } = call;
  const mine = (a: string) => a.toLowerCase() === self.toLowerCase();
  const isOne = (x: { kind: number; token: Address }) => x.kind === 1 && nfts.has(x.token.toLowerCase());
  if (name === 'bulkTransfer') return (args[0] as readonly Parcel[]).flatMap((p) => (mine(p.to) ? [] : p.things.map((x) => (isOne(x) ? given(p.to, { ...x, kind: 2 }, x.amount, 1n) : given(p.to, x, x.id, x.amount)))));
  if (name.startsWith('transfer')) {
    // LooksRare's: only the caller's own things move without another's leave.
    const [from, into] = args.slice(1) as [Address, Address];
    if (!mine(from) || mine(into)) return [];
    if (name === 'transferERC20') {
      const [token, amount] = [args[0] as Address, args[3] as bigint];
      return [isOne({ kind: 1, token }) ? given(into, { kind: 2, token }, amount, 1n) : given(into, { kind: 1, token }, null, amount)];
    }
    const one = name.startsWith('transferItemE');
    const lots = typeof args[0] !== 'string' ? (args[0] as readonly Lot[]) : [{ token: args[0] as Address, ids: one ? [args[3] as bigint] : (args[3] as readonly bigint[]), amounts: (one ? [args[4] ?? 1n] : args[4]) as readonly bigint[] }];
    return lots.flatMap((l) => l.ids.map((id, i) => given(into, { kind: 3, token: l.token }, id, l.amounts[i] ?? 1n)));
  }
  const orders = partsOf(call).map((x): Filled => {
    const [part, whole] = [x.part ?? 1n, x.whole ?? 1n];
    if (part < 1n || part > whole || whole >= 2n ** 120n) throw new Error('Not read.');
    // A collection named as a token: the "amount" is then the number of the NFT that moves. Seaport adds amounts up on
    // the way (those for one receiver, and what is left over from one match to the next), and lets a contract's order ask
    // for less than the call says, so what leaves is another number than any that stands here (audit A4-J110, A4-J131,
    // A4-J167, A4-J168). No honest order does it: not read.
    const order = sound(x.order);
    if (itemsOf([{ order }]).some(isOne)) throw new Error('Not read.');
    return { order, part, whole };
  });
  // One contract by amounts and by numbers: the owner's own WETH, called an NFT, was not counted against the WETH that seemed to come back for it (A4-J111). No honest call does it.
  const by = (nft: boolean) => new Set(itemsOf(orders).flatMap((x) => (x.kind && isNft(x.kind) === nft ? [x.token.toLowerCase()] : [])));
  const numbers = by(true);
  if ([...by(false)].some((a) => numbers.has(a))) throw new Error('Not read.');
  // (The advanced forms have the numbers of "any of the collection" second, and all that follows one place later.)
  const advanced = name.includes('Advanced');
  const next = args[advanced ? 2 : 1];
  const how: How = { mine, to: (args[AT_ITS_END[name] ?? -1] as Address | undefined) ?? null, names: advanced ? (args[1] as readonly Named[]) : undefined };
  const list = name.startsWith('match') ? matched(orders, { ...how, matches: next as readonly Match[] }) : taken(orders, { ...how, listed: name.startsWith('fulfillAvailable') ? (next as readonly (readonly Place[])[]) : undefined });
  // A contract's order may say only when it is carried out that it gives coin: the coin sent along, for the one named at the end (A4-J113).
  const dest = stranger(how);
  return dest && value > 0n && orders.some((x) => x.order.form === CONTRACT) ? [...list, { payee: dest, takes: [] }] : list;
}

/**
 * An order whose small numbers are what they may be. Seaport drops what stands above them in their word and goes on;
 * viem reads it all: a part of 100000 * 2^120 + 1 in 2^120 + 1, which is 1 of 1 to Seaport, had the sheet say that 100
 * WETH come back for an NFT where 0.001 did. No honest order has any.
 */
function sound(order: Order): Order {
  if (order.form > 4 || [...order.offers, ...order.asks].some((x) => x.kind > 5)) throw new Error('Not read.');
  return order;
}

type Named = { order: bigint; side: number; item: bigint; id: bigint };
type Match = { offers: readonly Place[]; asks: readonly Place[] };
type Basic = { asked: Address; askedId: bigint; askedAmount: bigint; offerer: Address; offered: Address; offeredId: bigint; offeredAmount: bigint; form: number; shares: readonly { amount: bigint; to: Address }[] };

/** Seaport's short form of an order, as the long one: which kinds of things it moves is in `form` (its route, four of each). */
function plain(b: Basic): Order {
  const route = Math.floor(b.form / 4);
  if (route > 5) throw new Error('Not read.');
  const item = (kind: number, token: Address, id: bigint, amount: bigint, to?: Address): Item => ({ kind, token, id, start: amount, end: amount, ...(to ? { to } : null) });
  // 0 and 1: an NFT for coin; 2 and 3: an NFT for a token; 4 and 5: a token for the caller's NFT, the shares paid out of it.
  const sells = route >= 4;
  const [pay, paid] = route < 2 ? [0, b.asked] : [1, sells ? b.offered : b.asked];
  const nft = route % 2 ? 3 : 2;
  return {
    offerer: b.offerer,
    form: b.form % 4,
    offers: [sells ? item(1, b.offered, 0n, b.offeredAmount) : item(nft, b.offered, b.offeredId, b.offeredAmount)],
    asks: [sells ? item(nft, b.asked, b.askedId, b.askedAmount, b.offerer) : item(pay, paid, 0n, b.askedAmount, b.offerer), ...b.shares.map((x) => item(pay, paid, 0n, x.amount, x.to))],
  };
}

/** One thing of the owner's that `payee` gets: coin, a token's amount, or an NFT. A contract's order may leave open who gets it (0), and name them only when it is carried out: that is not read. */
function given(payee: Address, x: { kind: number; token: Address }, id: bigint | null, amount: bigint): Payout {
  if (x.kind > 5 || BigInt(payee) === 0n) throw new Error('Not read.');
  if (!isNft(x.kind)) return { payee, takes: x.kind ? [{ token: getAddress(x.token), amount }] : [] };
  const nft: Nft = { token: getAddress(x.token), id, amount: x.kind % 2 ? amount : 1n };
  return { payee, nfts: [nft] };
}

/** One order of a call, and the share of it that is filled. */
type Filled = { order: Order; part: bigint; whole: bigint };
/** What a call says beside its orders. `to`: who gets what the caller has coming (null, or the zero address: the caller). */
type How = { mine: (a: string) => boolean; to: Address | null; names?: readonly Named[] };

const stranger = ({ mine, to }: How): Address | null => (to && BigInt(to) !== 0n && !mine(to) ? to : null);
/** The most of what leaves and the least of what comes: an amount may go from one to the other as time passes. */
const up = (x: Item, { part, whole }: Filled) => (most(x.start, x.end) * part + whole - 1n) / whole;
const down = (x: Item, { part, whole }: Filled) => (least(x.start, x.end) * part) / whole;
/** The number of an NFT of an order (`side` 0 what it offers, 1 what it asks): of "any of the collection" the one that the call names, or null. */
const numbered = (names: How['names']) => {
  const all = new Map((names ?? []).map((n) => [`${n.side}:${key(n)}`, n.id]));
  return (x: Item, side: 0 | 1, order: number, item: number) => (x.kind > 3 ? (all.get(`${side}:${key({ order: BigInt(order), item: BigInt(item) })}`) ?? null) : x.id);
};
/** There is one of each NFT of the first kind. An order for two of it moves it twice, the second time to someone else. */
function single(x: Item, amount: bigint): bigint {
  if ((x.kind === 2 || x.kind === 4) && amount !== 1n) throw new Error('Not read.');
  return amount;
}

/**
 * What Seaport's orders take from the owner. Each order by itself: of several, any may fail while the others go through,
 * so what one offers is no return for what another takes. `listed`: the offers that are handed over, for the calls that
 * say which; the older contracts leave any other where it is; an order that fails is then passed over, so of several no
 * amount is said to come.
 */
function taken(orders: readonly Filled[], how: How & { listed?: readonly (readonly Place[])[] }): Payout[] {
  const { mine } = how;
  const dest = stranger(how);
  const listed = how.listed && new Set(how.listed.flat().map(key));
  const id = numbered(how.names);
  return orders.flatMap((filled, i): Payout[] => {
    const { order } = filled;
    const out = (item: Item, side: 0 | 1, at: number, to: Address): Out => ({ to, item, amount: single(item, up(item, filled)), id: id(item, side, i, at) });
    const own = mine(order.offerer);
    const outs = order.asks.flatMap((x, j) => (mine(x.to!) ? [] : [out(x, 1, j, x.to!)]));
    if (own && dest) order.offers.forEach((x, j) => outs.push(out(x, 0, j, dest)));
    const back = own || dest ? [] : order.offers.filter((_, j) => !listed || listed.has(key({ order: BigInt(i), item: BigInt(j) })));
    // Bought for someone else, who gets it: how much is not said.
    const besides: Payout[] = !own && dest && order.offers.length ? [{ payee: dest }] : [];
    // What a token comes to in all: a sale's fees are paid out of what it brings.
    const net = new Map<Address, bigint>();
    for (const x of back) if (x.kind === 1) net.set(getAddress(x.token), (net.get(getAddress(x.token)) ?? 0n) + down(x, filled));
    for (const x of outs) if (x.item.kind === 1) net.set(getAddress(x.item.token), (net.get(getAddress(x.item.token)) ?? 0n) - x.amount);
    const gets = [...net].flatMap(([token, amount]) => (amount > 0n ? [{ token, amount }] : []));
    const traded = gets.length > 0 || back.some((x) => x.kind !== 1);
    // An ordinary purchase (D39).
    if (traded && !outs.some((x) => isNft(x.item.kind))) return besides;
    const gone = outs.filter((x) => x.item.kind !== 1 || net.get(getAddress(x.item.token))! < 0n);
    return [...gone.map((x, n) => ({ ...given(x.to, x.item, x.id, x.amount), ...(traded ? { sold: n || (listed && orders.length > 1) ? [] : gets } : null) })), ...besides];
  });
}

/** An order that a contract makes when the call is carried out: it may then ask for less than the call says, or for nothing. */
const CONTRACT = 4;

/**
 * An order that may be filled in parts (forms 1 and 3): of one that was filled in part before, only the rest goes
 * through, and less comes back than its words say (A4-J112). One that moves an NFT of which there is one has no parts.
 */
const partly = (form: number) => form === 1 || form === 3;
const inParts = ({ form, offers, asks }: Order) => partly(form) && ![...offers, ...asks].some((x) => x.kind === 2 || x.kind === 4);

/**
 * Orders set against each other (`matchOrders`). They go through together or not at all, and every ask is met: so
 * the owner's account is made over the whole call. Out: all that their own orders offer, and whatever coin an order of
 * anyone's offers, which is the coin sent along. In: all that is asked for them, whichever order asks it; how much, only
 * where the order cannot have been filled in part before (`inParts`). (Order by order, as this was read at first, a second order of the owner's hid that they paid themselves for their NFT, A4-J81; and buying
 * what was listed for them alone seemed to bring nothing, since there the seller's order says who gets it, A4-J82.)
 * What a row of a match takes goes to the one its asks name, and what no row takes to whom the call names at its end.
 */
function matched(orders: readonly Filled[], how: How & { matches: readonly Match[] }): Payout[] {
  const { mine } = how;
  const dest = stranger(how);
  const id = numbered(how.names);
  const found = (p: Place, side: 'offers' | 'asks'): Item => {
    const x = orders[Number(p.order)]?.order[side][Number(p.item)];
    // Seaport passes over one that is not there and goes on with the next of its row (A4-J80). No honest call names any.
    if (!x) throw new Error('Not read.');
    return x;
  };
  const rows = new Map<string, { to: Address[]; sure: boolean }>();
  for (const m of how.matches) {
    // All asks of a row are for the same one, or the call fails; but a contract may drop its own, and the next one counts.
    const to = m.asks.map((p) => found(p, 'asks').to!);
    const sure = m.asks.some((p) => orders[Number(p.order)].order.form !== CONTRACT);
    for (const p of m.offers) {
      found(p, 'offers');
      const at = rows.get(key(p));
      rows.set(key(p), { to: [...(at?.to ?? []), ...to], sure: sure || !!at?.sure });
    }
  }
  const net = new Map<string, bigint>();
  const thing = (x: Item, n: bigint | null, at: string) => (x.kind === 0 ? 'coin' : x.kind === 1 ? x.token.toLowerCase() : `${x.token.toLowerCase()}:${n ?? at}`);
  const add = (what: string, amount: bigint) => net.set(what, (net.get(what) ?? 0n) + amount);
  const gave: (Out & { what: string; all: Address[] })[] = [];
  let someBack = false;
  orders.forEach((filled, i) => {
    const { order } = filled;
    order.offers.forEach((x, j) => {
      if (!mine(order.offerer) && x.kind !== 0) return;
      const n = id(x, 0, i, j);
      const what = thing(x, n, `0:${i}:${j}`);
      const amount = single(x, up(x, filled));
      add(what, -amount);
      const row = rows.get(key({ order: BigInt(i), item: BigInt(j) }));
      // One NFT that others alone are sure to take is theirs, whole. Of all else there may be a rest.
      const whole = (x.kind === 2 || x.kind === 4) && !!row?.sure && !row.to.some(mine);
      const all = [...new Set([...(row?.to ?? []).filter((to) => !mine(to)), ...(dest && !whole ? [dest] : [])])];
      if (all.length) gave.push({ to: all[0], item: x, amount, id: n, what, all });
    });
    if (order.form === CONTRACT) return;
    order.asks.forEach((x, j) => {
      if (!mine(x.to!)) return;
      if (inParts(order)) someBack = true;
      else add(thing(x, id(x, 1, i, j), `1:${i}:${j}`), single(x, down(x, filled)));
    });
  });
  const gets = [...net].flatMap(([what, amount]) => (amount > 0n && what.length === 42 ? [{ token: getAddress(what), amount }] : []));
  const traded = someBack || [...net.values()].some((amount) => amount > 0n);
  const gone = gave.filter((x) => net.get(x.what)! < 0n);
  // An ordinary purchase (D39): what is paid goes to the seller and for the fees. Unless the rest of it goes to one the call names.
  if (traded && !gone.some((x) => isNft(x.item.kind))) return dest && gone.some((x) => x.all.includes(dest)) ? [{ payee: dest }] : [];
  // Others of a row, who get something: how much is not said.
  const besides = gone.flatMap((x) => x.all.slice(1).map((payee): Payout => ({ payee })));
  return [...gone.map((x, n) => ({ ...given(x.to, x.item, x.id, x.amount), ...(traded ? { sold: n ? [] : gets } : null) })), ...besides];
}
