// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { concat, encodeAbiParameters, erc20Abi, getAddress, getContractAddress, keccak256, parseEventLogs, type Address, type Hex, type Log } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import { withoutHiddenCharacters } from '@/core/extensions/recipe';

import { shopAbi, shopFactoryAbi } from './abi';
import { NATIVE, type Ticket, type Use } from './ticket';

/**
 * Reading a shop's contract (docs/SHOP_CONTRACT.md). Everything here only
 * reads. What comes back is what the chain says, which is not the same as
 * what is true about the shop: a name is whatever its owner typed.
 */

/**
 * Where the factory is, by chain id. Only the local development chain:
 * nothing is put on a real chain before an outside audit, and each chain
 * is the operator's decision. A chain that is not here has no contract
 * shops in this app.
 */
export const SHOP_FACTORIES: Record<number, Address> = {
  // anvil, from its ninth test account at nonce 0 (scripts/dev-chain.sh).
  31337: '0x95bD8D42f30351685e96C62EDdc0d0613bf9a87A',
};

export function factoryFor(chainId: number): Address | null {
  return SHOP_FACTORIES[chainId] ?? null;
}

/** The contract's own limits (contracts/src/Shop.sol). */
export const CONTRACT_LIMITS = { tokens: 8, tills: 32, kinds: 255, rules: 4, text: 120, menu: 24_000 } as const;

export type Kind = {
  id: number;
  name: string;
  transferable: boolean;
  /** No longer handed out. Coupons already out stay usable. */
  stopped: boolean;
  /** Last second it can be handed out or used. 0: never ends. */
  expiresAt: number;
};

/** Coupons given for one payment: nothing under `min`; otherwise `fixedAmount` plus `each` for every full `per` paid, up to `cap` (0: no cap). */
export type Rule = { kind: number; min: bigint; per: bigint; fixedAmount: bigint; each: bigint; cap: bigint };

export type Till = { till: number; signer: Address };

export type ShopOnChain = {
  name: string;
  owner: Address;
  pendingOwner: Address;
  payout: Address;
  /**
   * A payout address or an owner that was asked for and is waiting (audit L17): the zero address when none. Each
   * can take over from its `…ReadyAt` second (chain time) on, unless the owner takes it back first.
   */
  pendingPayout: Address;
  payoutReadyAt: number;
  ownerReadyAt: number;
  closed: boolean;
  tokens: Address[];
  tills: Till[];
  kinds: Kind[];
  orderCount: number;
  menu: { version: number; block: bigint; hash: Hex };
};

export type OrderRecord = { amount: bigint; blockNumber: bigint; till: number; seq: number };

/**
 * A name read from a contract, made safe to show: nothing unseen in it,
 * one line, and no longer than the screens expect. An empty result means
 * there was nothing to see.
 */
export function shownName(v: unknown, max = 40): string {
  if (typeof v !== 'string') return '';
  const s = withoutHiddenCharacters(v).replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, max).join('');
}

const expired = (k: Kind, now: number) => k.expiresAt !== 0 && now > k.expiresAt;

/** Whether a kind's coupons can still be handed in. `now` in seconds. */
export function kindUsable(k: Kind, now: number): boolean {
  return !expired(k, now);
}

/** Whether a kind is still handed out. */
export function kindIssued(k: Kind, now: number): boolean {
  return !k.stopped && !expired(k, now);
}

/**
 * What the rules give for a payment: the contract's own arithmetic, so
 * that the customer is told beforehand. The contract decides; this is
 * shown as what is expected.
 */
export function rewardFor(rules: Rule[], kinds: Kind[], amount: bigint, now: number): Use[] {
  const total = new Map<number, bigint>();
  for (const r of rules) {
    if (amount < r.min) continue;
    const kind = kinds.find((k) => k.id === r.kind);
    if (!kind || !kindIssued(kind, now)) continue;
    let n = r.fixedAmount;
    if (r.per !== 0n) n += (amount / r.per) * r.each;
    if (r.cap !== 0n && n > r.cap) n = r.cap;
    if (n === 0n) continue;
    total.set(r.kind, (total.get(r.kind) ?? 0n) + n);
  }
  return [...total].map(([kind, n]) => ({ kind, amount: n })).sort((a, b) => a.kind - b.kind);
}

/** Whether the factory of this chain made this contract: its code is then the shop contract, and nothing else. */
export async function isFactoryShop(client: ChainClient, chainId: number, shop: Address): Promise<boolean> {
  const factory = factoryFor(chainId);
  if (!factory) return false;
  return client.readContract({ address: factory, abi: shopFactoryAbi, functionName: 'isShop', args: [shop] });
}

/**
 * Whether `shop` is a shop this chain's factory made, owned by `account` (audit L17): both asked at once. A contract
 * the factory did not make is no shop, whoever owns it. Throws when either cannot be read (owner() of a contract
 * that has none included).
 */
export async function ownsFactoryShop(client: ChainClient, chainId: number, shop: Address, account: Address): Promise<boolean> {
  const factory = factoryFor(chainId);
  if (!factory) return false;
  const [made, owner] = await Promise.all([
    client.readContract({ address: factory, abi: shopFactoryAbi, functionName: 'isShop', args: [shop] }),
    client.readContract({ address: shop, abi: shopAbi, functionName: 'owner' }),
  ]);
  return made === true && typeof owner === 'string' && owner.toLowerCase() === account.toLowerCase();
}

/** The first bytes and the last bytes of a minimal clone (EIP-1167), as OpenZeppelin's Clones writes it. */
const CLONE_HEAD = '0x3d602d80600a3d3981f3363d3d373d3d3d363d73';
const CLONE_TAIL = '0x5af43d82803e903d91602b57fd5bf3';

/**
 * Where `factory` puts a shop made by `owner` with `salt`, worked out on the phone (audit R2-L14): the factory's
 * template is the contract it made first (nonce 1), and the shop is a CREATE2 clone of it under
 * keccak256(abi.encode(owner, salt)). Nothing is asked of an RPC, which could name an address of its own choosing.
 */
export function cloneAddress(factory: Address, owner: Address, salt: Hex): Address {
  const template = getContractAddress({ from: factory, nonce: 1n });
  return getContractAddress({
    opcode: 'CREATE2',
    from: factory,
    salt: keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [owner, salt])),
    bytecode: concat([CLONE_HEAD, template, CLONE_TAIL]),
  });
}

/** Where this chain's factory puts a shop made by `owner` with `salt`; null on a chain with no factory. */
export function shopAddressOf(chainId: number, owner: Address, salt: Hex): Address | null {
  const factory = factoryFor(chainId);
  return factory ? cloneAddress(factory, owner, salt) : null;
}

/** Whether a transaction's logs say the factory made `shop` for `owner` (audit R2-L14). */
export function madeByFactory(chainId: number, logs: Log[], shop: Address, owner: Address): boolean {
  const factory = factoryFor(chainId);
  if (!factory) return false;
  const made = parseEventLogs({ abi: shopFactoryAbi, eventName: 'ShopCreated', logs, strict: true });
  return made.some((l) => l.address.toLowerCase() === factory.toLowerCase() && l.args.shop.toLowerCase() === shop.toLowerCase() && l.args.owner.toLowerCase() === owner.toLowerCase());
}

/** Where the factory would put a shop made by `owner` with `salt`, as an RPC says (checked against cloneAddress). */
export function predictShop(client: ChainClient, chainId: number, owner: Address, salt: Hex): Promise<Address> {
  const factory = factoryFor(chainId);
  if (!factory) throw new Error('No factory on this chain.');
  return client.readContract({ address: factory, abi: shopFactoryAbi, functionName: 'predict', args: [owner, salt] });
}

function toKind(id: number, k: { name: string; transferable: boolean; stopped: boolean; expiresAt: bigint }): Kind {
  return { id, name: shownName(k.name), transferable: k.transferable, stopped: k.stopped, expiresAt: Number(k.expiresAt) };
}

export async function readKinds(client: ChainClient, shop: Address, ids: number[]): Promise<Kind[]> {
  const got = await Promise.all(ids.map((id) => client.readContract({ address: shop, abi: shopAbi, functionName: 'kinds', args: [BigInt(id)] })));
  return got.map((k, i) => toKind(ids[i], k));
}

export async function readRules(client: ChainClient, shop: Address, token: Address | null): Promise<Rule[]> {
  const rules = await client.readContract({ address: shop, abi: shopAbi, functionName: 'rulesOf', args: [token ?? NATIVE] });
  return rules.map((r) => ({ kind: Number(r.kind), min: r.min, per: r.per, fixedAmount: r.fixedAmount, each: r.each, cap: r.cap }));
}

/** Everything the owner's screens show about a shop. */
export async function readShop(client: ChainClient, shop: Address): Promise<ShopOnChain> {
  const c = { address: shop, abi: shopAbi } as const;
  const [name, owner, pendingOwner, payout, pendingPayout, payoutReadyAt, ownerReadyAt, closed, tokens, tillNumbers, kindCount, orderCount, menuVersion, menuBlock, menuHash] = await Promise.all([
    client.readContract({ ...c, functionName: 'name' }),
    client.readContract({ ...c, functionName: 'owner' }),
    client.readContract({ ...c, functionName: 'pendingOwner' }),
    client.readContract({ ...c, functionName: 'payout' }),
    client.readContract({ ...c, functionName: 'pendingPayout' }),
    client.readContract({ ...c, functionName: 'payoutReadyAt' }),
    client.readContract({ ...c, functionName: 'ownerReadyAt' }),
    client.readContract({ ...c, functionName: 'closed' }),
    client.readContract({ ...c, functionName: 'tokens' }),
    client.readContract({ ...c, functionName: 'tills' }),
    client.readContract({ ...c, functionName: 'kindCount' }),
    client.readContract({ ...c, functionName: 'orderCount' }),
    client.readContract({ ...c, functionName: 'menuVersion' }),
    client.readContract({ ...c, functionName: 'menuBlock' }),
    client.readContract({ ...c, functionName: 'menuHash' }),
  ]);
  const [signers, kinds] = await Promise.all([
    Promise.all(tillNumbers.map((t) => client.readContract({ ...c, functionName: 'tillSigner', args: [t] }))),
    readKinds(
      client,
      shop,
      Array.from({ length: Number(kindCount) }, (_, i) => i + 1),
    ),
  ]);
  return {
    name: shownName(name),
    owner: getAddress(owner),
    pendingOwner: getAddress(pendingOwner),
    payout: getAddress(payout),
    pendingPayout: getAddress(pendingPayout),
    payoutReadyAt: Number(payoutReadyAt),
    ownerReadyAt: Number(ownerReadyAt),
    closed,
    tokens: tokens.map((t) => getAddress(t)),
    tills: tillNumbers.map((till, i) => ({ till, signer: getAddress(signers[i]) })).sort((a, b) => a.till - b.till),
    kinds,
    orderCount,
    menu: { version: menuVersion, block: menuBlock, hash: menuHash },
  };
}

/** The record of a paid order, or null while it has not been paid. */
export async function readOrder(client: ChainClient, shop: Address, id: bigint): Promise<OrderRecord | null> {
  const [amount, blockNumber, till, seq] = await client.readContract({ address: shop, abi: shopAbi, functionName: 'orders', args: [id] });
  return blockNumber === 0n ? null : { amount, blockNumber, till, seq };
}

/** How many coupons of each kind an address holds. */
export async function readCoupons(client: ChainClient, shop: Address, holder: Address, kinds: number[]): Promise<Map<number, bigint>> {
  if (!kinds.length) return new Map();
  const got = await client.readContract({
    address: shop,
    abi: shopAbi,
    functionName: 'balanceOfBatch',
    args: [kinds.map(() => holder), kinds.map((k) => BigInt(k))],
  });
  return new Map(kinds.map((k, i) => [k, got[i]]));
}

/** What a customer's phone reads before it lets them pay a ticket. */
export type PaymentView = {
  name: string;
  payout: Address;
  closed: boolean;
  accepted: boolean;
  /** The address registered for the ticket's till; the zero address when there is none. */
  tillSigner: Address;
  paid: boolean;
  rules: Rule[];
  /** The kinds the ticket hands in and the kinds the rules name. */
  kinds: Kind[];
  /** The payer's coupons of the kinds the ticket hands in. */
  held: Map<number, bigint>;
  /** The payer's code: not empty for a contract (or a delegated account), which may not be able to take coupons. */
  payerHasCode: boolean;
  /** Chain time of the latest block, in seconds. */
  now: number;
};

export async function readPayment(client: ChainClient, shop: Address, t: Ticket, payer: Address): Promise<PaymentView> {
  const c = { address: shop, abi: shopAbi } as const;
  const [name, payout, closed, accepted, signer, order, rules, code, block] = await Promise.all([
    client.readContract({ ...c, functionName: 'name' }),
    client.readContract({ ...c, functionName: 'payout' }),
    client.readContract({ ...c, functionName: 'closed' }),
    client.readContract({ ...c, functionName: 'accepted', args: [t.token] }),
    client.readContract({ ...c, functionName: 'tillSigner', args: [t.till] }),
    readOrder(client, shop, t.id),
    readRules(client, shop, t.token),
    client.getCode({ address: payer }),
    client.getBlock({ blockTag: 'latest' }),
  ]);
  const used = t.uses.map((u) => u.kind);
  const ids = [...new Set([...used, ...rules.map((r) => r.kind)])].sort((a, b) => a - b);
  const [kinds, held] = await Promise.all([readKinds(client, shop, ids), readCoupons(client, shop, payer, used)]);
  return {
    name: shownName(name),
    payout: getAddress(payout),
    closed,
    accepted,
    tillSigner: getAddress(signer),
    paid: !!order,
    rules,
    kinds,
    held,
    payerHasCode: !!code && code !== '0x',
    now: Number(block.timestamp),
  };
}

/** What the payer has allowed the shop to move, and what they hold, of a token. */
export async function readAllowance(client: ChainClient, token: Address, owner: Address, shop: Address): Promise<bigint> {
  return client.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [owner, shop] });
}

/**
 * The published menu's bytes: read from the one block the contract says it
 * was published in, and only believed when they hash to what the contract
 * remembers. Null when nothing is published.
 */
export async function readMenuBytes(client: ChainClient, shop: Address, menu: ShopOnChain['menu']): Promise<Hex | null> {
  if (menu.version === 0) return null;
  const logs = await client.getContractEvents({ address: shop, abi: shopAbi, eventName: 'Menu', args: { version: menu.version }, fromBlock: menu.block, toBlock: menu.block });
  for (const log of logs) {
    const data = log.args.data;
    if (data && keccak256(data) === menu.hash) return data;
  }
  throw new Error('The published menu could not be read.');
}

export type PaidLog = { id: bigint; payer: Address; till: number; token: Address; amount: bigint; seq: number; blockNumber: bigint; hash: Hex };

/** The payments recorded between two blocks (inclusive), oldest first. */
export async function readPaid(client: ChainClient, shop: Address, fromBlock: bigint, toBlock: bigint): Promise<PaidLog[]> {
  const logs = await client.getContractEvents({ address: shop, abi: shopAbi, eventName: 'Paid', fromBlock, toBlock });
  return logs
    .flatMap((l) => {
      const a = l.args;
      if (a.id === undefined || !a.payer || a.till === undefined || !a.token || a.amount === undefined || a.seq === undefined || l.blockNumber === null || !l.transactionHash) return [];
      return [{ id: a.id, payer: getAddress(a.payer), till: a.till, token: getAddress(a.token), amount: a.amount, seq: a.seq, blockNumber: l.blockNumber, hash: l.transactionHash }];
    })
    .sort((a, b) => a.seq - b.seq);
}

/** What one payment's receipt says happened: who paid, and the coupons that came with it. */
export type PaidOutcome = { payer: Address | null; coupons: Use[]; couponsSkipped: boolean };

export function readPaidLogs(shop: Address, logs: Log[], id: bigint): PaidOutcome {
  const mine = logs.filter((l) => l.address.toLowerCase() === shop.toLowerCase());
  const events = parseEventLogs({ abi: shopAbi, logs: mine });
  let payer: Address | null = null;
  let couponsSkipped = false;
  const got = new Map<number, bigint>();
  for (const e of events) {
    if (e.eventName === 'Paid' && e.args.id === id) payer = getAddress(e.args.payer);
    if (e.eventName === 'CouponsSkipped' && e.args.id === id) couponsSkipped = true;
  }
  for (const e of events) {
    // Coupons handed out are transfers from nobody to the payer.
    if (!payer) break;
    if (e.eventName === 'TransferSingle' && e.args.from === NATIVE && getAddress(e.args.to) === payer) {
      got.set(Number(e.args.id), (got.get(Number(e.args.id)) ?? 0n) + e.args.value);
    }
    if (e.eventName === 'TransferBatch' && e.args.from === NATIVE && getAddress(e.args.to) === payer) {
      e.args.ids.forEach((kind, i) => got.set(Number(kind), (got.get(Number(kind)) ?? 0n) + e.args.values[i]));
    }
  }
  return { payer, coupons: [...got].map(([kind, amount]) => ({ kind, amount })).sort((a, b) => a.kind - b.kind), couponsSkipped };
}
