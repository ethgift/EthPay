import type { Address } from 'viem';

import { riskOf, type Decoded } from './decode';
import { allCalls, borrowsUpTo, gettersOf, handsOver, isForOneself, isToStranger, keepsIt, strangest, takesOf, WEIGHT, weighs, type Strange } from './weigh';

/**
 * Which call of a multicall a request is spoken of by, what its calls let go in all, and which of them come to nothing. The
 * request sheet (components/browser/RequestSheet.tsx) has it in its title, and the question after its swipe
 * (wallet/requestFlow.ts) says the same: a site puts the calls in any order, and as many beside them as it likes (the
 * owner's decision D8 of 2026-12-24).
 */

/** A call the app does not read: none that sends, allows or moves something, gives a lasting right, or hands a contract over. */
export const isUnread = (c: Decoded): boolean => c.kind === 'contract-call' && !c.right && !handsOver(c);

/** A send or a move of nothing: an amount of 0 (of a contract that is `unread`, no token, it may be the NFT number 0). */
export const movesNothing = (d: Decoded, unread: boolean): boolean =>
  d.kind === 'send-token' || (d.kind === 'move' && d.shape === 'transferFrom') ? d.amount === 0n && !unread : d.kind === 'move' && d.shape === 'multi' && d.items.every((x) => x.amount === 0n);

/**
 * The calls of a request (or some of them) but for those that are for the account that signs alone (isForOneself), where
 * any other one does something. A site can put one of these before a call that lets a stranger take everything: the title,
 * the amounts and the question after the swipe would be of that one, and the only one named the owner.
 */
export function toOthers<T extends Decoded>(calls: readonly T[], strange: Strange | undefined, unread = false): readonly T[] {
  const rest = strange ? calls.filter((c) => !isForOneself(c, strange)) : calls;
  return rest.some((c) => weighs(c) > WEIGHT.nothing && !movesNothing(c, unread)) ? rest : calls;
}

/**
 * The token sends of a request that send something, those inside a multicall too, in order. One of 0 is none: a site can
 * put it before a call that takes everything. Nor is one to the account that signs, beside any other call (toOthers).
 */
export const realSends = (d: Decoded, strange?: Strange, unread = false) =>
  toOthers(allCalls(d), strange, unread).filter((c): c is Extract<Decoded, { kind: 'send-token' }> => c.kind === 'send-token' && c.amount > 0n);

/**
 * The heaviest of the red ones among a batch's calls, nested ones too: the one the sheet speaks of (audit A4-C281), by the
 * same scale as who gets the most by it (weigh.ts). Every lasting right leads as an allowance without a limit does (D7), so
 * before any call that gives none. A move comes last, for what it takes is said beside any other. Of two that weigh the
 * same, the one for somebody whom the owner does not know (`strange`), then the larger amount of a token, as of two moves,
 * or of what may be borrowed at one market; of two rights over several tokens each, the first; of two that hand over the
 * same thing the last, who keeps it (as in heaviestFirst); and then the one for whoever is the strangest. (An extension's
 * step has the first of these, and the larger move.) One that moves nothing never leads.
 */
function heaviest(calls: readonly Decoded[], unread: boolean, strange?: Strange): Decoded | null {
  const weight = (c: Decoded) => (c.kind === 'move' ? WEIGHT.nothing : c.kind === 'contract-call' && !c.right ? WEIGHT.other : weighs(c));
  // Who gets something by the one, and by the other. (Of two that both give somebody something: an order, say, that stands
  // first stays first.)
  const given = (a: Decoded, b: Decoded, how: (c: Decoded, strange: Strange) => number): number =>
    strange && [a, b].every((c) => c.kind !== 'move' && (gettersOf(c).length > 0 || isToStranger(c, strange))) ? how(a, strange) - how(b, strange) : 0;
  // So much of a token that a call moves, or lets somebody take, or borrow (null: without a limit).
  const upTo = (c: Decoded): { token: Address; amount: bigint | null } | null => {
    if (c.kind === 'move') return c.shape === 'transferFrom' && !unread ? c : null;
    if (!strange) return null;
    if (c.kind === 'approve') return c.unlimited || (unread && c.via !== 'permit2') ? null : c;
    const right = c.kind === 'contract-call' ? c.right : undefined;
    if (c.kind !== 'contract-call' || !right) return null;
    const lent = borrowsUpTo(right);
    if (lent !== undefined) return { token: c.to, amount: lent };
    const all = takesOf(right);
    return all.length === 1 ? all[0] : null;
  };
  const larger = (a: Decoded, b: Decoded): boolean => {
    const [x, y] = [upTo(a), upTo(b)];
    return !!x && !!y && a.kind === b.kind && x.token === y.token && y.amount !== null && (x.amount === null || x.amount > y.amount);
  };
  // (`a` stands after `b`.)
  const before = (a: Decoded, b: Decoded): boolean => {
    const isLast = !!strange && handsOver(a) !== null && handsOver(a) === handsOver(b) && keepsIt(a);
    // Of several admins each stays one, whoever comes after them: there the strangest first.
    const [takesOver, joins] = handsOver(a) === 'admin' ? [false, isLast] : [isLast, false];
    const first =
      weight(a) - weight(b) ||
      given(a, b, (c, s) => Number(isToStranger(c, s))) ||
      Number(larger(a, b)) - Number(larger(b, a)) ||
      Number(takesOver) ||
      given(a, b, strangest) ||
      Number(joins);
    return first > 0;
  };
  return calls.filter((c) => riskOf(c) === 'danger' && !movesNothing(c, unread)).reduce<Decoded | null>((best, c) => (!best || before(c, best) ? c : best), null);
}

/**
 * A batch's heaviest red call (looked for inside nested batches too); any other request itself. A batch with no red call
 * whose token is not read as one (`unread`) is spoken of by its first allowance or token send (audit A2-L19), the first for
 * whoever is the strangest; and one with a single token send by that send, as when it is asked for alone (audit A4-L62).
 * So is a site's with one call in it, whatever that is, when it is read. What is for the account that signs alone it is
 * not spoken of by (toOthers). `strange`: of a site's request, who of those who get something are strangers to the owner;
 * without it it is an extension's step, which keeps its words.
 */
export function leadOf(d: Decoded, unread: boolean, strange?: Strange): Decoded {
  if (d.kind !== 'batch') return d;
  const calls = toOthers(allCalls(d), strange, unread);
  const red = heaviest(calls, unread, strange);
  if (red) return red;
  if (unread) {
    const own = calls.filter(isOfItsToken);
    return own.find((c) => !!strange && own.every((x) => strangest(x, strange) <= strangest(c, strange))) ?? own[0] ?? d;
  }
  // Red for who receives: never spoken of as the one send in it (audit A4-C280).
  if (d.redFlag) return d;
  const [only, ...others] = calls;
  if (strange && only && !others.length && only.kind !== 'contract-call') return only;
  const sends = realSends(d, strange, unread);
  return sends.length === 1 ? sends[0] : d;
}

/**
 * The contract a batch calls, when a call in it (a nested one too) sends, moves or allows it as a token; null for
 * anything else. An allowance by Permit2's form is of the token it names (audit A4-J235).
 */
export function ownTokenOf(d: Decoded): Address | null {
  if (d.kind !== 'batch') return null;
  const own = allCalls(d).find((c) => c.kind === 'send-token' || (c.kind === 'move' && c.shape === 'transferFrom') || (c.kind === 'approve' && c.via !== 'permit2'));
  return own && 'token' in own ? own.token : null;
}

/**
 * A batch's first allowance or token send (looked for inside nested batches too); null for anything else. Its calls
 * all go to the batch's contract, so its token is the one the batch's allowances and sends are of (audit A2-L19).
 */
const tokenCallOf = (d: Decoded): Decoded | null => (d.kind === 'batch' ? (allCalls(d).find(isOfItsToken) ?? null) : null);
const isOfItsToken = (c: Decoded): boolean => c.kind === 'approve' || c.kind === 'send-token';

/**
 * The token that a request is spoken of in. A batch's is that of its heaviest red call, when it has one. Without one, that
 * of its first allowance or token send, as it is for that call alone (audit A2-L19): one that is not read as a token (an
 * NFT's approve in its collection's own multicall) then leads the sheet, red, as it does alone (L8). So is the batch's own,
 * when a red call of another kind leads it: how much is sent or moved is said too (audit A4-L62, A4-J236).
 */
export function tokenOf(d: Decoded, strange?: Strange): Address | null {
  const lead = leadOf(d, false, strange);
  const of = tokenCallOf(lead) ?? lead;
  return of.kind === 'send-token' || of.kind === 'approve' || of.kind === 'permit' || of.kind === 'signed-transfer' || of.kind === 'move' ? of.token : ownTokenOf(d);
}

/**
 * Where the sheet says what trying a request showed. 'title': a sheet whose title names nothing in particular, and then
 * says that, or the coin that goes with it. 'own': the title speaks of one thing the request does, and the rest is said
 * below it. 'beside': the title says nothing in particular, but another call leads the sheet, or its box names amounts
 * already.
 */
export type Place = 'title' | 'own' | 'beside';

/** The red calls whose title says what they do: what trying them showed is then said below it. */
const TITLED: ReadonlySet<string | undefined> = new Set(['payout', 'owner', 'own-shop', 'self', 'order', 'stake', 'right', 'hash', 'elsewhere']);
const isTitled = (d: Decoded): boolean => (d.kind === 'contract-call' ? !!d.there || TITLED.has(d.redFlag) : d.kind !== 'batch');

/** Which of these it is: a multicall's title may be that of one call in it (`lead`), or of its several sends (realSends). */
export function placeOf(d: Decoded, lead: Decoded, strange?: Strange, unread = false): Place {
  if (lead !== d) return isTitled(lead) ? 'own' : 'beside';
  return isTitled(d) || (d.kind === 'batch' && !d.redFlag && realSends(d, strange, unread).length > 1) ? 'own' : 'title';
}

/** Amounts of tokens, each token once. */
export function summed(list: readonly { token: Address; amount: bigint }[]): { token: Address; amount: bigint }[] {
  const sums = new Map<Address, bigint>();
  for (const x of list) sums.set(x.token, (sums.get(x.token) ?? 0n) + x.amount);
  return [...sums].map(([token, amount]) => ({ token, amount }));
}

/** What the orders of a request sell that say it (rights.ts), but for the one its title speaks of (`lead`): each token once, in all. */
export const soldBeside = (d: Decoded, lead: Decoded): { token: Address; amount: bigint }[] => summed(allCalls(d).flatMap((c) => (c !== lead && c.kind === 'contract-call' && c.sells ? [c.sells] : [])));

/**
 * How much of each token the allowances of a multicall let go in all, besides the one its title speaks of (`lead`). Each
 * counts whole, whatever a later call seems to do to it: an approve takes the place of the one before it, and one of 0
 * takes it back, but a multicall may go on past a call that fails (Boring's batch, tryAggregate: a site has only to cut the
 * second one short), and whoever a call between the two reaches may have used the first by then. So it is never less than
 * what they can take, and the same as what the owner's own amounts are held against (allowancesPast of authPolicy.ts).
 */
export const allowedBeside = (calls: readonly Decoded[], lead: Decoded): { token: Address; amount: bigint }[] =>
  summed(calls.flatMap((c) => (c.kind === 'approve' && c !== lead && c.amount > 0n ? [{ token: c.token, amount: c.amount }] : [])));

/** Whether what arrives on another network is the coin sent along and more, out of what the owner holds there: said as one amount (audit A4-J59). */
export const addsToCoin = ({ network, call, coin }: NonNullable<Extract<Decoded, { kind: 'contract-call' }>['there']>): boolean => !!network && call?.kind === 'send-native' && call.value > coin;
