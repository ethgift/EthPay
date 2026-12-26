import { zeroAddress, type Address } from 'viem';

import type { Decoded } from './decode';
import type { Right } from './rights';

/**
 * How much somebody can take by what a request gives them, in which order its calls are told, and who is nobody. One place
 * for all three: the request sheet (components/browser/RequestSheet.tsx) and the question after its swipe
 * (wallet/requestFlow.ts) have to speak of the same call and the same person first, in whatever order a site puts them
 * (audit A4-C281, the owner's decisions D7 and D8 of 2026-12-24).
 */

/** The zero address is nobody: what goes there is no one's. */
export const isNobody = (a: Address): boolean => a === zeroAddress;

/** Everyone who gets a lasting right, by address. (A key has none, nor has one that cannot be read.) */
export const holdersOf = (r: Right): Address[] => [...(r.to ? [r.to] : []), ...(r.more ?? [])].filter((a) => !isNobody(a));

/** Whether what is deposited is given to nobody for good, at the two contracts that take that (rights.ts): it is lost then. */
export const isLost = (r: Right): boolean => !!r.over && !!r.to && isNobody(r.to);

/** What a right lets be taken of the wallet, each token once: all of it where a row of its has no limit, else in all (D3). */
export function takesOf(r: Right): { token: Address; amount: bigint | null }[] {
  const rows = r.takes ?? [];
  return [...new Set(rows.map((x) => x.token))].map((token) => ({ token, amount: rows.filter((x) => x.token === token).reduce<bigint | null>((all, x) => (all === null || x.amount === null ? null : all + x.amount), 0n) }));
}

/** A send, an allowance or a move of an amount of a token. */
export const isOfToken = (d: Decoded): d is Extract<Decoded, { kind: 'send-token' | 'approve' | 'move' }> => d.kind === 'send-token' || d.kind === 'approve' || (d.kind === 'move' && d.shape === 'transferFrom');

/** An allowance that lets somebody use something: an amount, or the NFT number 0. */
const allows = (d: Extract<Decoded, { kind: 'approve' }>): boolean => d.amount > 0n || !!d.nft0;

/** Who gets something by one call: what it sends, the use of what it allows, a lasting right, or a contract, or its money from now on, that is handed to them. (Taking an allowance back lets nobody use anything: audit A4-J62.) */
export function gettersOf(d: Decoded): Address[] {
  switch (d.kind) {
    case 'send-native':
    case 'send-token':
    case 'move':
      return [d.to];
    case 'approve':
      return allows(d) ? [d.spender] : [];
    case 'approve-all':
      return d.approved ? [d.operator] : [];
    case 'contract-call':
      return d.right ? holdersOf(d.right) : d.handedTo && !isNobody(d.handedTo) ? [d.handedTo] : [];
    default:
      return [];
  }
}

/** How strange somebody is to the account that signs: above 0 whom its owner does not know, below 0 that account and nobody (contacts/lookalike.ts, strangenessOf). */
export type Strange = (address: string) => number;

/** Whether somebody gets something by a call whom the owner does not know. (One that cannot be read, and a key, are somebody's too.) */
export const isToStranger = (c: Decoded, strange: Strange): boolean =>
  gettersOf(c).some((a) => strange(a) > 0) || (c.kind === 'contract-call' && (c.handedTo === null || (!!c.right && !c.right.to)));
/** How strange the strangest of those is who get something by a call. */
export const strangest = (c: Decoded, strange: Strange): number => Math.max(isToStranger(c, strange) ? 1 : -1, ...gettersOf(c).map(strange));

/**
 * Whether a call is for nobody but the account that signs: what it sends stays with the owner, or comes to them. An
 * allowance, a right or a contract for nobody at all gives nothing to anyone either. (What is sent to nobody is gone.)
 */
export const isForOneself = (c: Decoded, strange: Strange): boolean => {
  const all = gettersOf(c);
  const isSent = c.kind === 'send-native' || c.kind === 'send-token' || c.kind === 'move';
  return all.length > 0 && all.every((a) => strange(a) < 0 && !(isSent && isNobody(a))) && !isToStranger(c, strange);
};

/**
 * The scale: a whole collection handed over; the owner's place at a service, for good; to take out what lies there; all
 * of a token, and to borrow on what lies there, which are alike; what goes once, or up to a limit, or lies in a contract
 * that is handed over; to act there for the owner; to be paid the rewards. Then any other call, one that is not read among
 * them, and what gives nothing.
 */
export const WEIGHT = { collection: 8, over: 7, take: 6, allowance: 5, borrow: 5, once: 4, entrust: 3, rewards: 2, other: 1, nothing: 0 } as const;

/** How much a lasting right weighs. One to take the tokens that its call names is an allowance of them: of all of one, or up to a limit. */
export const weighsRight = (r: Right): number => (r.over ? WEIGHT.over : r.takes?.length ? (r.takes.some((x) => x.amount === null) ? WEIGHT.allowance : WEIGHT.once) : WEIGHT[r.kind]);

/** How much a call weighs. */
export function weighs(d: Decoded): number {
  switch (d.kind) {
    case 'approve-all':
      return d.approved ? WEIGHT.collection : WEIGHT.nothing;
    case 'approve':
      return d.unlimited ? WEIGHT.allowance : allows(d) ? WEIGHT.once : WEIGHT.nothing;
    case 'send-native':
    case 'send-token':
    case 'move':
      return WEIGHT.once;
    case 'contract-call':
      return d.right ? weighsRight(d.right) : d.sells || d.handedTo !== undefined ? WEIGHT.once : WEIGHT.other;
    default:
      return WEIGHT.other;
  }
}

/** Every call a request carries out, those of batches inside it too, in order. */
export const allCalls = (d: Decoded): Decoded[] => (d.kind === 'batch' ? d.calls.flatMap(allCalls) : [d]);
/** grantRole(bytes32,address), read as an owner's call for the role of an admin alone (decode.ts). */
const ADDS_ADMIN = '0x2f2ff15d';
/** What a call hands over: the place of a contract's owner, or of an admin beside them, or where its money goes; null for any other. */
export function handsOver(d: Decoded): 'owner' | 'admin' | 'payout' | null {
  if (d.kind !== 'contract-call' || (d.redFlag !== 'owner' && d.redFlag !== 'payout')) return null;
  return d.redFlag === 'payout' ? 'payout' : d.selector.toLowerCase() === ADDS_ADMIN ? 'admin' : 'owner';
}

/** Whether what a call hands over is somebody's then: of several who are handed the same, the last one keeps it, but for nobody, to whom nothing is given. */
export const keepsIt = (d: Decoded): boolean => d.kind === 'contract-call' && d.handedTo !== undefined && (d.handedTo === null || !isNobody(d.handedTo));

/** The most that a right lets somebody borrow, null without a limit, in units that are the same at one contract; undefined for any other right, and where the app does not know the units. */
export const borrowsUpTo = (r: Right): bigint | null | undefined => (r.kind === 'borrow' && r.read === 'aave-debt' ? (r.upTo ?? null) : undefined);

/** What stays until it is taken back. */
const lasts = (d: Decoded): boolean => (d.kind === 'approve' ? d.unlimited : d.kind === 'approve-all' ? d.approved : d.kind === 'contract-call' && !!d.right);

/**
 * Every call of a request, those of multicalls inside it too, in the order they are told in: first the one that weighs the
 * most; then all that lasts, the heaviest first, for a crowd of small sends would hide it; then what goes once, of each
 * token the larger amount first; and last what takes something back. Of several who are handed the same contract, the last
 * one first, who keeps it (audit A4-J37; keepsIt). After all of them what is for the account that signs alone (`strange`).
 * `unread`: its own contract is not read as a token, where an amount may be the number of an NFT, and none is larger.
 */
export function heaviestFirst(d: Decoded, strange?: Strange, unread = false): Decoded[] {
  const all = allCalls(d);
  const tokens = [...new Set(all.flatMap((c) => (isOfToken(c) ? [c.token] : [])))];
  const [ofToken, amount] = [(c: Decoded) => (isOfToken(c) ? tokens.indexOf(c.token) : -1), (c: Decoded) => (isOfToken(c) && (!unread || (c.kind === 'approve' && c.via === 'permit2')) ? c.amount : 0n)];
  const handed = (c: Decoded) => (keepsIt(c) ? all.indexOf(c) : -1);
  const own = (c: Decoded) => Number(!!strange && isForOneself(c, strange));
  const order = (a: Decoded, b: Decoded) => own(a) - own(b) || weighs(b) - weighs(a) || ofToken(a) - ofToken(b) || Number(amount(b) > amount(a)) - Number(amount(b) < amount(a)) || handed(b) - handed(a);
  const [most] = [...all].sort(order);
  return [...all].sort((a, b) => own(a) - own(b) || Number(b === most) - Number(a === most) || Number(lasts(b)) - Number(lasts(a)) || order(a, b));
}
