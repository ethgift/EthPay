import { parseUnits, zeroAddress, type Address } from 'viem';

import { PERMIT2, payoutsOf, type Decoded } from '@/core/decode/decode';
import { allCalls, gettersOf, type Strange } from '@/core/decode/weigh';
import { isSend, type SendRecord } from '@/core/history/history';
import { findToken } from '@/core/tokens/registry';

import type { Contact } from './contacts';

/**
 * An address the owner knows (audit M16): someone in the address book, one of the owner's own accounts, or someone
 * the owner sent to from this app (on any network; see countsAsKnown). Never an address that only sent to the owner:
 * received transfers are where "poisoned" look-alike addresses come from, and the app does not list them.
 * `warned`: one of two look-alikes the app warned about since it was opened (audit A2-L2, D126). It is listed only so
 * that the other of the pair is still a look-alike; it is not known for that (recipientKind, isKnown).
 * `paid`: someone the owner paid from the app's own send screen with less than makes them known, or with a token that
 * never does (USDC and the like; see countsAsKnown). Listed for the same reason, and not known either: 「はじめて」 is
 * still said of it (audit A4-L48, D126).
 * `permit2`: Uniswap's Permit2, which nobody lists and everybody allows (alikeOf).
 */
export type KnownAddress = {
  address: Address;
  kind: 'contact' | 'own' | 'sent' | 'paid' | 'warned' | 'permit2';
  name?: string;
  /** One of the owner's own accounts, listed as something else: it is in the address book too, or was sent to. */
  own?: true;
  /** The account that signs, where the vault has not given its address since the unlock (audit L31): only compared with. */
  unsure?: true;
  /** Of one warned about: the others of its pairs, and it is compared with these alone (lookalikeOf). */
  of?: readonly Address[];
};

/** Those an address is only compared with: being listed as one does not make it known. */
const comparedOnly = (k: KnownAddress) => k.kind === 'warned' || k.kind === 'paid' || !!k.unsure;

/** Whether it is one of the owner's own accounts, under whatever it is listed. */
const isOwn = (k: KnownAddress) => k.kind === 'own' || !!k.own;

/** What the known addresses are worked out from (knownAddresses). */
export type KnownSources = {
  contacts: readonly Pick<Contact, 'address' | 'name'>[];
  history: readonly SendRecord[];
  own: readonly { address: Address; name?: string }[];
  /** The account that signs a request: compared with also while the vault has not given its address yet, when `own` is without it. */
  self?: Address;
  /** Pairs of look-alikes warned about since the app was opened (wallet/lookalikeMemory). */
  warned?: readonly (readonly [Address, Address])[];
};

/**
 * The least one send of a listed currency must be, in whole units, for its recipient to count as someone the owner
 * sent to (audit A2-L2, D126: not after a small trial send). About a real payment, well above a test of 1 JPYC.
 * Claude's call of 2026-12-13, to be confirmed by the owner (docs/security/DECISIONS.md, D91). By symbol of the listed
 * currency, on every network that lists it: ETH on Base and Sepolia too. Tokens the owner added, an added network's
 * own currency, and any currency not here never count.
 */
export const KNOWN_AFTER: Readonly<Record<string, string>> = {
  JPYC: '1000',
  COINU: '1000',
  ETH: '0.003',
  POL: '30',
};

/** A send from the app's own send screens (or a shop paid with 「手数料はお店」) that is in a block, of any token and any amount. */
export const paidHere = (s: SendRecord) => isSend(s) && s.status === 'confirmed' && !s.fromSite;

/**
 * Whether a recorded send makes its recipient someone the owner sent to (audit A2-L2, D126): really sent (not an
 * allowance or a signature), from the app's own send screens (not at a site's request: a site can have a trifle sent
 * to any address), in a block (not still on its way, nor failed), of a listed currency, and at least KNOWN_AFTER of
 * it. One paid look-alike would otherwise be the known one, and the real address called the swap.
 */
export function countsAsKnown(s: SendRecord): boolean {
  if (!paidHere(s)) return false;
  const token = findToken(s.tokenId);
  const least = token ? KNOWN_AFTER[token.symbol] : undefined;
  if (!token || least === undefined) return false;
  try {
    return BigInt(s.amount) >= parseUnits(least, token.decimals);
  } catch {
    return false;
  }
}

/**
 * Who a recipient is to the owner:
 * - `known`: a contact, an own account or someone sent to before, that looks like no other known address.
 * - `lookalike`: its head and tail match a different known address (`like`): the shape of an address swap; or it is
 *   one of a pair already warned about since the app was opened, `like` being the other (audit A2-L2, D126). A contact
 *   or an own account too (audit A2-M5, D91): of two such addresses the app cannot tell which is real, so both follow
 *   the look-alike rule while both are known. Of a contact and an address sent to, only the contact can be changed
 *   (edited or deleted): the other stays known until its record leaves the send history (MAX_RECORDS), so a real
 *   contact next to a look-alike once paid stays a look-alike until then.
 * - `first`: none of these.
 */
export type RecipientKind = 'known' | 'first' | 'lookalike';

const hex = (a: string) => a.slice(2).toLowerCase();

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i;
}

function commonSuffix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}

/** Two addresses that share this many hex characters at the head and at the tail look alike (see lookalikeOf). */
const alike = (head: number, tail: number) => (head >= 4 && tail >= 4) || head >= 6 || tail >= 6;

/** Which ends make `a` look like `b`: both, or one alone. */
export function alikeEnds(a: Address, b: Address): 'both' | 'head' | 'tail' {
  const [head, tail] = [commonPrefix(hex(a), hex(b)), commonSuffix(hex(a), hex(b))];
  return head >= 4 && tail >= 4 ? 'both' : head > tail ? 'head' : 'tail';
}

/**
 * The known address that `addr` looks like without being it: the same first 4 and last 4 hex characters, or the same
 * first 6, or the same last 6 (letter case aside). The first such in `known`, so put named ones first. One of a pair that
 * was warned about is compared with the other of that pair alone: a site can have an address of its making warned about,
 * with a friend's head and the tail of a contract that everybody uses, and this one would look like that from then on.
 */
export function lookalikeOf(addr: Address, known: readonly KnownAddress[]): KnownAddress | undefined {
  const a = hex(addr);
  return known.find(({ address, of }) => {
    const b = hex(address);
    if (a === b || (of && !of.some((x) => hex(x) === a))) return false;
    return alike(commonPrefix(a, b), commonSuffix(a, b));
  });
}

/**
 * What the owner knows, named ones first: contacts, own accounts (with their names), then those sent to (countsAsKnown),
 * then those paid without becoming known, the account that signs where it is none of these, and the look-alikes warned
 * about since the app was opened (the last three only to be compared with: isKnown).
 */
export function knownAddresses(o: KnownSources): KnownAddress[] {
  const out: KnownAddress[] = [];
  const seen = new Set<string>();
  const ours = new Set([...o.own.map((a) => a.address), ...(o.self ? [o.self] : [])].map(hex));
  const add = (k: KnownAddress) => {
    const key = hex(k.address);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(ours.has(key) && !isOwn(k) ? { ...k, own: true } : k);
  };
  for (const c of o.contacts) add({ address: c.address, kind: 'contact', name: c.name });
  for (const a of o.own) add({ address: a.address, kind: 'own', ...(a.name ? { name: a.name } : {}) });
  // Sends from the app's own screens that reached them, more than a trifle (audit A2-L2, D126). Not a record found in a
  // history changed outside the app (D134): its address could have been put in.
  for (const s of o.history) if (countsAsKnown(s) && !s.doubt) add({ address: s.to, kind: 'sent' });
  // Only to be compared with (audit A4-L48): any other payment from those screens. Not one a site asked for, nor a
  // record in doubt: either could put a look-alike here, and the real address would be the one called alike.
  for (const s of o.history) if (paidHere(s) && !s.doubt) add({ address: s.to, kind: 'paid' });
  if (o.self) add({ address: o.self, kind: 'own', unsure: true });
  // Last, and never known for this: a pair warned about stays a pair, whichever of the two is picked next.
  const warned = (o.warned ?? []).flatMap(([a, b]) => [[a, b], [b, a]] as const);
  for (const [address] of warned) add({ address, kind: 'warned', of: warned.flatMap(([a, other]) => (hex(a) === hex(address) ? [other] : [])) });
  return out;
}

/** The same list with the account that signs in it, to compare with: whoever asks may have made the list without it. */
export const withSigner = (known: readonly KnownAddress[], self?: Address): readonly KnownAddress[] =>
  !self || known.some((k) => k.kind !== 'warned' && hex(k.address) === hex(self)) ? known : [...known, { address: self, kind: 'own', unsure: true }];

/** Whether `addr` is an address the owner knows (a contact, an own account, someone sent to): not one only compared with. */
export function isKnown(addr: Address, known: readonly KnownAddress[]): boolean {
  const a = hex(addr);
  return known.some((k) => !comparedOnly(k) && hex(k.address) === a);
}

/** Who `addr` is to the owner (see RecipientKind); `like` is the known address it looks like. */
export function recipientKind(addr: Address, known: readonly KnownAddress[]): { kind: RecipientKind; like?: KnownAddress } {
  // A contact or an own account is not taken out of the test: a look-alike saved in the address book would be the
  // trusted one and the real one called the swap (audit A2-M5).
  const like = lookalikeOf(addr, known);
  if (like) return { kind: 'lookalike', like };
  return { kind: isKnown(addr, known) ? 'known' : 'first' };
}

/** Every address a request sends tokens or the native currency to, inside batches too. */
export function recipientsOf(d: Decoded): Address[] {
  switch (d.kind) {
    case 'send-native':
    case 'send-token':
    case 'signed-transfer':
    case 'move':
      return [d.to];
    case 'batch':
      return d.calls.flatMap(recipientsOf);
    default:
      return [];
  }
}

const RANK: Record<RecipientKind, number> = { known: 0, first: 1, lookalike: 2 };

/** A head or tail that is one character over and over (0000…, 1111…). */
const oneRun = (s: string) => /^(.)\1*$/.test(s);

/**
 * Whether two addresses look alike as lookalikeOf has it, but for one end alone that is a run of one character (audit
 * A2-L22): contracts at vanity addresses share their zeros or ones with the burn address and test addresses (Seaport, Blur
 * and Permit2 with 0x…dEaD; 1inch with 0x1111…1111). Where the other end is alike too a run counts as anything else: who
 * copies an address that ends in 8888 copies its 8888.
 */
function alikePastRuns(a: string, b: string): boolean {
  const [head, tail] = [commonPrefix(a, b), commonSuffix(a, b)];
  return a !== b && alike(head, tail) && ((head >= 4 && tail >= 4) || !oneRun(head > tail ? a.slice(0, head) : a.slice(a.length - tail)));
}

const PERMIT2_ITSELF: KnownAddress = { address: PERMIT2, kind: 'permit2' };

/**
 * The address that somebody only looks like who gets something by a request other than a send (the use of a token, a right,
 * a contract, what a call pays out, coin with a call), or undefined: one that the owner knows, or Permit2, which stands on
 * the sheets of every service that uses it. Never by a run alone (alikePastRuns), and never of an account of the owner's
 * own, whose address the vault gave: it is theirs, whatever has been made to look like it. A pair warned about counts for
 * sends alone, whose recipient the owner picks (D126): a friend stays the friend here, also after a site has shown
 * something that looks like them.
 */
export function alikeOf(address: Address, known: readonly KnownAddress[]): KnownAddress | undefined {
  const a = hex(address);
  if (!addressHere(address) || known.some((k) => isOwn(k) && hex(k.address) === a)) return undefined;
  return [...known, PERMIT2_ITSELF].find((k) => k.kind !== 'warned' && alikePastRuns(a, hex(k.address)));
}

/**
 * How strange somebody is to the owner who gets something by a request, for whom of several the sheet shows first and the
 * question after its swipe names: the most, one that only looks like an address that the owner knows; then one that they
 * do not know; then those that they know. Below 0 is who gets nothing by it: the account that signs (`self`), and nobody.
 * A site adds a call for one of these, or for a friend, at will, and who may take everything would stand behind them, as
 * one of 「2 人」. (Permit2 is as one that is known: what is allowed to it alone, nobody can take.) Of two that the owner
 * knows and that look alike the app cannot tell which is real (audit A2-M5); one that is not known makes neither strange.
 */
export function strangenessOf(known: readonly KnownAddress[], self?: string): Strange {
  const ranks = new Map<string, number>([...(self ? [[self.toLowerCase(), -1] as const] : []), [zeroAddress, -1], [PERMIT2.toLowerCase(), RANK.known]]);
  const really = known.filter((k) => !comparedOnly(k));
  const rankOf = (a: Address) => (isKnown(a, known) ? (alikeOf(a, really) ? RANK.lookalike : RANK.known) : alikeOf(a, known) ? RANK.lookalike : RANK.first);
  return (address) => {
    const at = address.toLowerCase();
    const rank = ranks.get(at) ?? rankOf(address as Address);
    ranks.set(at, rank);
    return rank;
  };
}

/**
 * The contract that a call (or a multicall) carries coin to, weighed as a recipient only when it looks like an address
 * the owner knows (audit A2-L22): the shape of an address swap with a contract put at the look-alike address (coin to
 * an address with no code is read as a plain send before it is shown: wallet/codeRead). Never as a first-time one: an
 * ordinary contract (a swap, a mint) is no one's recipient.
 */
function coinTarget(d: Decoded, known: readonly KnownAddress[]): Payee | null {
  if ((d.kind !== 'contract-call' && d.kind !== 'batch') || d.value <= 0n) return null;
  const like = alikeOf(d.to, known);
  return like ? { address: d.to, kind: 'lookalike', like } : null;
}

type Payee = { address: Address; kind: RecipientKind; like?: KnownAddress };

/**
 * Everyone a request pays whom the owner does not know, each once, those that look like a known address first (audit
 * A4-L62: a multicall may pay several, and naming one of them says that there is no other). The contract a call carries
 * coin to is among them when it looks like an address the owner knows (audit A2-L22).
 */
export function unknownRecipients(d: Decoded, known: readonly KnownAddress[]): Payee[] {
  const seen = new Set<string>();
  const out: Payee[] = [];
  const add = (p: Payee) => {
    if (seen.has(hex(p.address))) return;
    seen.add(hex(p.address));
    if (p.kind !== 'known') out.push(p);
  };
  for (const address of recipientsOf(d)) {
    // (Compared with Permit2 too, as whoever gets something else: a send of nothing would take the warning off them.)
    const { kind, like = alikeOf(address, known) } = recipientKind(address, known);
    add({ address, ...(like ? { kind: 'lookalike', like } : { kind }) });
  }
  const target = coinTarget(d, known);
  if (target) add(target);
  const last = (p: Payee) => Number(p.like?.kind === 'warned');
  out.sort((a, b) => RANK[b.kind] - RANK[a.kind] || last(a) - last(b));
  // Of a pair warned about since the app was opened both may be paid: one warning is enough, at the one that looks like an
  // address the owner knows. The other is who they are without it.
  const flagged = new Set(alikeGetters(d, known).map((x) => hex(x.address)));
  return out.flatMap((p): Payee[] => {
    if (p.like?.kind === 'warned' && flagged.has(hex(p.like.address))) return isKnown(p.address, known) ? [] : [{ address: p.address, kind: 'first' }];
    if (p.like) flagged.add(hex(p.address));
    return [p];
  });
}

/**
 * Everyone who gets something by a request, on this network or on another one, each once: what is sent, the use of a token
 * or of a collection, a lasting right, a contract, or what a call pays out. (What a call pays out is not read where the
 * call is inside a signature that somebody else carries out: that sheet is red, says so, and is always asked.)
 */
export function everyGetter(d: Decoded): Address[] {
  const { call: there = null, refund = null } = (d.kind === 'contract-call' && d.there) || {};
  const all = [
    ...((d.kind === 'permit' && !d.revoke) || d.kind === 'signed-transfer' ? [d.kind === 'permit' ? d.spender : d.to] : []),
    ...[d, ...(there ? [there] : [])].flatMap((x) => [...allCalls(x).flatMap(gettersOf), ...payoutsOf(x).map((p) => p.payee)]),
    ...(refund ? [refund] : []),
  ];
  return all.filter((a, i) => all.findIndex((b) => hex(b) === hex(a)) === i);
}

/**
 * Those of them that it sends nothing to on this network, and whose address only looks like one the owner knows (alikeOf).
 * The question after the swipe names who gets an allowance by their ends, and these are those of the owner's own account,
 * or of a friend: a site can find such an address for anyone. Never for being new, as a service's contract is no one's
 * recipient.
 */
export function alikeGetters(d: Decoded, known: readonly KnownAddress[]): { address: Address; like: KnownAddress }[] {
  const sentTo = new Set(recipientsOf(d).map(hex));
  return everyGetter(d).flatMap((address) => {
    const like = sentTo.has(hex(address)) ? undefined : alikeOf(address, known);
    return like ? [{ address, like }] : [];
  });
}

/**
 * A call that pays several others than the owner (decode's payoutsOf), the strangest to them first (strangenessOf; `self`:
 * the account that signs): whom the sheet shows first and the question after the swipe names (audit A4-C280). Any other
 * request as it is.
 */
export function unknownFirst(d: Decoded, known: readonly KnownAddress[], self?: string): Decoded {
  const all = payoutsOf(d);
  if ((d.kind !== 'contract-call' && d.kind !== 'batch') || all.length < 2) return d;
  const strange = strangenessOf(known, self);
  const payees = [...all].sort((a, b) => strange(b.payee) - strange(a.payee));
  return { ...d, payee: payees[0].payee, payees };
}

/** The recipient of a request that is the least known, and who that is (null when it sends to no one). */
export function worstRecipient(d: Decoded, known: readonly KnownAddress[]): Payee | null {
  const [worst] = unknownRecipients(d, known);
  if (worst) return worst;
  const [address] = recipientsOf(d);
  return address ? { address, kind: 'known' } : null;
}

/**
 * Which of a list's addresses (lower case) look like a known address or another address of the list (audit A2-L2,
 * D126): the rows of さいきん送った相手 that get the look-alike mark.
 */
export function alikeRows(list: readonly Address[], known: readonly KnownAddress[]): Set<string> {
  const all = [...known, ...list.map((address): KnownAddress => ({ address, kind: 'sent' }))];
  return new Set(list.filter((a) => !!lookalikeOf(a, all)).map((a) => a.toLowerCase()));
}

/** For showing a whole address to be compared character by character: 0x3C44 CdDd B6a9 00fa 2b58 5dd2 … */
export function grouped(a: Address): string {
  return groupedLines(a).join(' ');
}

/** The same in lines of five groups: two for an address, more for a longer one of another network (audit A4-M15). One without the 0x (Bitcoin's) is grouped from its start. */
export function groupedLines(a: Address): string[] {
  const head = a.startsWith('0x') ? '0x' : '';
  const g = a.slice(head.length).match(/.{1,4}/g) ?? [];
  return Array.from({ length: Math.max(1, Math.ceil(g.length / 5)) }, (_, i) => `${i ? '' : head}${g.slice(5 * i, 5 * i + 5).join(' ')}`);
}

/**
 * Whether it is an address as this network has them. One of another network (Solana's, Bitcoin's) is none, and may be the
 * owner's own there: the app cannot tell, and does not say that it is not (audit A4-J172).
 */
export const addressHere = (a: string): boolean => /^0x[0-9a-f]{40}$/i.test(a);
