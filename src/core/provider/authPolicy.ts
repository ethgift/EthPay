import type { Address } from 'viem';

import type { Contact } from '@/core/contacts/contacts';
import { allowedBySignature, noLimit, takesBack, type Decoded } from '@/core/decode/decode';
import { summed } from '@/core/decode/lead';
import type { Right } from '@/core/decode/rights';
import { borrowsUpTo, isNobody } from '@/core/decode/weigh';
import type { SendRecord } from '@/core/history/history';
import type { Stamp } from '@/core/guard/stamp';
import { authAmount, sendNeedsAuth, usedInWindow, type Limits } from '@/core/limits/limits';

/**
 * When a request from a site needs Face ID or the PIN after the swipe.
 * The owner chooses in Settings; the swipe itself is always needed.
 *
 * - `always`: every signature and every transaction.
 * - `money`: every one that can move money or cost a fee (movesMoney): every transaction, and a signature that sends,
 *   lets somebody take something out, or sells.
 * - `large`: of those, only the ones that move or allow more than the owner lets
 *   go with the swipe alone (送金認証の設定), or a token that is not in the
 *   wallet's list, or that the app cannot size. Recommended, and the default.
 * - `never`: the swipe alone.
 *
 * Whatever is chosen, four things are always confirmed, and Settings names them (the owner's decisions D27 of 2026-12-25
 * and D28 of 2026-12-26): what lets somebody take without a limit, what the app cannot tell the content of (alwaysAsked),
 * a fee that has changed much since the owner's yes (feeQuote.ts), and what goes to somebody who only looks like an
 * address the owner knows, as in the app's own send (SheetSaw in requestFlow.ts). So is any send while the last 24 hours
 * cannot be relied on (`unsureSend`): the app says so when that is. Nothing else is. Until D27 every sheet with the red
 * mark was, and a send made by a signature alone (D34 of 2026-12-09), which now goes by the same rule as any other send.
 * The colour of the sheet asks nothing: the red words are enough (D15 of 2026-12-24).
 */
export type SiteAuth = 'always' | 'money' | 'large' | 'never';

export const DEFAULT_SITE_AUTH: SiteAuth = 'large';
/** What a tampered or unreadable setting falls back to (fail closed). */
export const STRICT_SITE_AUTH: SiteAuth = 'always';

export function parseSiteAuth(v: unknown): SiteAuth {
  return v === 'always' || v === 'money' || v === 'large' || v === 'never' ? v : STRICT_SITE_AUTH;
}

export type SiteRequest = {
  /** It can move money, or cost a fee (see movesMoney). */
  movesMoney: boolean;
  /** Confirmed whatever the owner chose: alwaysAsked, and what only the sheet knows (SheetSaw): what it could not tell, and a look-alike. */
  always: boolean;
  /** More than goes with the swipe alone, or of a size the app cannot tell (see sizeRequest). */
  large?: boolean;
  /** It moves or allows a token that is not in the wallet's list. */
  unregistered?: boolean;
  /** It gives an allowance that is unlimited or past its token's 送金認証の設定 (see allowanceExcess). Not looked at under `never`. */
  bigAllowance?: boolean;
  /**
   * It sends something while the last 24 hours cannot be relied on: the send history was changed outside the app less
   * than 24 hours ago (D134), or the phone's clock was set since the unlock (D84). The app then says that every send
   * asks (audit A4-C313).
   */
  unsureSend?: boolean;
};

export function needsAuth(policy: SiteAuth, request: SiteRequest): boolean {
  if (request.always || request.unsureSend) return true;
  if (policy === 'never') return false;
  if (policy === 'always') return true;
  if (!request.movesMoney) return false;
  // `large`. A request that says nothing about its size is treated as large.
  return policy === 'money' || request.large !== false || !!request.unregistered || !!request.bigAllowance;
}

/** Whether a request can move money, or cost a fee: any but a text or a sign-in, and a signature that only takes an allowance back. */
export const movesMoney = (d: Decoded): boolean => d.kind !== 'message' && !(d.kind === 'permit' && d.revoke);

/**
 * Why a request is confirmed whatever the owner chose, in the words of Settings (the owner's decision D27 of 2026-12-25);
 * null for one that goes by the choice.
 *
 * - 'unlimited' (「無制限の金額の引き出し許可」): somebody may take all of a token, a whole collection, or what the owner has
 *   at a service, now and later; so may who gets a contract, its money from now on, or a validator's whole stake (not where
 *   nobody gets it: a contract that is given up, or taken over by the owner). Allowances of one token that come to all of it
 *   together are one without a limit, as the sheet says them: the reader marks them (withAllTogether in decode.ts).
 * - 'unknown' (「内容がわからない署名」): the app cannot tell what is asked, or not all of it, and says so on the sheet. Not
 *   an ordinary call to a contract that it does not read in full: that one is yellow, and can take nothing that was not
 *   allowed before. But it is one where it is done in the owner's name, by a signature or on another network
 *   (`inTheirName`): it can do anything there that the owner can. So is the giving up or taking over of a contract there:
 *   what comes of it the sheet cannot tell in full (audit A4-J272).
 *
 * What is known and has a limit is named here, and anything else is asked. (What the sheet cannot tell besides, such as a
 * token that is not read as one, and whether somebody only looks like an address the owner knows, it says with the swipe:
 * SheetSaw in requestFlow.ts.)
 */
export type AlwaysAsked = 'unlimited' | 'unknown';
export function alwaysAsked(d: Decoded | null | undefined, inTheirName = false): AlwaysAsked | null {
  switch (d?.kind) {
    case 'send-native':
    case 'send-token':
    case 'signed-transfer':
    case 'move':
    case 'message':
    case 'deploy':
      return null;
    case 'approve':
      return d.unlimited || noLimit(d.amount) ? 'unlimited' : d.contract ? 'unknown' : null;
    case 'approve-all':
      return d.approved ? 'unlimited' : null;
    case 'permit':
      if (d.revoke) return null;
      if (d.unlimited || allowedBySignature(d).some((x) => noLimit(x.amount))) return 'unlimited';
      // An order goes with it that is not read, or it is of Permit2's form and not for Permit2.
      return d.witness || d.contract !== undefined ? 'unknown' : null;
    case 'batch': {
      if (d.silent || d.redFlag === 'router' || d.redFlag === 'unreadable') return 'unknown';
      const all = d.calls.map((c) => alwaysAsked(c, inTheirName));
      return all.includes('unlimited') ? 'unlimited' : (all.find((x) => x !== null) ?? null);
    }
    case 'order':
      // One in words says what is sold, and for how much (audit A4-J138).
      return d.price === undefined ? 'unknown' : null;
    case 'meta-tx':
      return d.target ? alwaysAsked(d.inner, true) : 'unknown';
    case 'contract-call':
      if (d.tokenShaped || d.silent) return 'unknown';
      switch (d.redFlag) {
        case undefined:
        case 'payee':
          return inTheirName ? 'unknown' : null;
        case 'elsewhere':
          return d.there?.network ? alwaysAsked(d.there.call, true) : 'unknown';
        case 'right':
          return d.right && hasLimit(d.right) ? null : 'unlimited';
        case 'payout':
        case 'owner': {
          // One without a name in it is the owner's own to give up or to take over; but whom a shop's money goes to by
          // acceptPayout stands in its contract alone.
          const nobody = d.handedTo === undefined ? d.redFlag === 'owner' : d.handedTo !== null && isNobody(d.handedTo);
          return !nobody ? 'unlimited' : inTheirName ? 'unknown' : null;
        }
        case 'stake':
          return 'unlimited';
        default:
          return 'unknown';
      }
    default:
      return 'unknown';
  }
}

/** Whether a lasting right ends at an amount that the call says, in units the app can know: of each token it names, or of what a debt token lends. */
function hasLimit(r: Right): boolean {
  const most = r.takes?.length ? r.takes.map((x) => x.amount) : [borrowsUpTo(r) ?? null];
  return !r.over && !r.wallet && most.every((x) => x !== null && !noLimit(x));
}

export type RequestSize = { large: boolean; unregistered: boolean };

type SizeContext = {
  /** The wallet's tokens on this network (listed ones, the owner's additions included). */
  tokens: { id: string; address: string | null }[];
  /** The id of the network's own coin. */
  nativeId: string;
  limits: Limits;
  history: SendRecord[];
  contacts: Contact[];
  now: Stamp;
};

/**
 * How a request from a site stands against 送金認証の設定: is it over what
 * goes with the swipe alone, and is its token one the wallet knows?
 *
 * - Sending the network's own coin or a listed token, by a signature too: the same rule as a
 *   send made in the app (24-hour total; 「認証なしOK」 people are never asked about).
 * - Allowing a listed token, by a signature too: the same rule again, with the one allowed to
 *   spend in the place of the recipient. Allowances already given in the
 *   last 24 hours count like sends (they are kept in the same history), so
 *   many small ones cannot add up unasked. Taking one back lets nobody use anything, and does not ask, nor do several
 *   of these in one multicall.
 * - A token that is not listed: `unregistered`, whatever the amount; the
 *   app cannot tell what it is worth.
 * - A signature that lets someone else carry out a call: as that call.
 * - Any other call to a contract, or making one: `large`. What it moves
 *   cannot be read from the request.
 * - Taking back an allowance for a whole collection moves nothing.
 */
export function sizeRequest(d: Decoded, ctx: SizeContext): RequestSize {
  const of = (address: string, to: string, amount: bigint): RequestSize => {
    const token = ctx.tokens.find((t) => t.address?.toLowerCase() === address.toLowerCase());
    return token ? { large: send(token.id, to, amount), unregistered: false } : { large: true, unregistered: true };
  };
  const send = (tokenId: string, to: string, amount: bigint) =>
    sendNeedsAuth({ limits: ctx.limits, history: ctx.history, contacts: ctx.contacts, tokenId, to, amount, now: ctx.now });
  switch (d.kind) {
    case 'send-native':
      return { large: send(ctx.nativeId, d.to, d.value), unregistered: false };
    case 'send-token':
    case 'signed-transfer':
      return of(d.token, d.to, d.amount);
    case 'approve': {
      const size = of(d.token, d.spender, d.amount);
      // (Of a contract that the wallet does not list, 0 may be the NFT number 0.)
      return takesBack(d) && !size.unregistered ? { large: false, unregistered: false } : size;
    }
    case 'approve-all':
      return { large: d.approved, unregistered: false };
    case 'batch': {
      // One that only takes back allowances of a listed token asks no more than each of them does alone (audit A4-J278).
      const onlyBack = d.value === 0n && !d.redFlag && !d.silent && d.calls.every((c) => (takesBack(c) || c.kind === 'batch') && !sizeRequest(c, ctx).large);
      return { large: !onlyBack, unregistered: false };
    }
    case 'permit': {
      const rows = d.revoke ? [] : allowedBySignature(d).map((x) => of(x.token, d.spender, x.amount));
      return { large: rows.some((x) => x.large), unregistered: rows.some((x) => x.unregistered) };
    }
    case 'meta-tx':
      return d.inner ? sizeRequest(d.inner, ctx) : { large: true, unregistered: false };
    default:
      return { large: true, unregistered: false };
  }
}

/** What an allowance in a request comes to against 送金認証の設定 (see allowanceExcess). */
export type AllowanceExcess = 'unlimited' | 'over' | 'unlisted' | null;

/**
 * Whether a request gives an allowance past what the owner lets go with the swipe alone, whoever is allowed (a
 * 「認証なしOK」 person too): audit M8, the owner's decision of 2026-12-11. It is confirmed with Face ID or the PIN unless
 * the owner chose 「たしかめない」 for sites (D26 of 2026-12-25; one without a limit there too: alwaysAsked), and the sheet
 * says that it is past the amount at any choice. An allowance stays until it is taken back, and reaches money put in later. No fixed number of tokens
 * and no balance is used: a billion of some token is worth little, and the owner sets each token's amount.
 *
 * - 'unlimited': without a limit (noLimit.ts), one of them or those of one token together.
 * - 'over': more than its token's 送金認証の設定, counted with the last 24 hours as sendNeedsAuth counts
 *   them (sends to 「認証なしOK」 people left out, as there; earlier allowances never, whoever got them: they stay
 *   too, and two increases to such a person must not each pass alone) and with the request's other allowances of
 *   the same token. At 0 (where every token starts), any allowance of something.
 * - 'unlisted': of a token the wallet does not list. It has no amount, so any allowance of something is past it.
 * - null: none of these (no allowance, an allowance of nothing, a take-back).
 *
 * An allowance is what the decoder reads as one: approve and its "increase" forms (the increase alone is measured),
 * Permit2's approve, an EIP-2612, DAI or Permit2 signature, those inside a multicall, and the one a
 * meta-transaction carries.
 */
export function allowanceExcess(d: Decoded, ctx: ExcessContext): AllowanceExcess {
  const grants = grantsOf(d);
  if (grants.some((g) => g.unlimited) || summed(grants).some((g) => noLimit(g.amount))) return 'unlimited';
  if (allowancesPast(d, ctx).length) return 'over';
  const unlisted = grants.some((g) => g.amount > 0n && !ctx.tokens.some((t) => t.address?.toLowerCase() === g.token.toLowerCase()));
  return unlisted ? 'unlisted' : null;
}

type ExcessContext = { tokens: { id: string; address: string | null }[]; limits: Limits; history: SendRecord[]; contacts: Contact[]; now: Stamp };

/** The listed tokens a request allows more of than their 送金認証の設定 (see allowanceExcess), with what it allows of each in all (audit A4-C330). */
export function allowancesPast(d: Decoded, ctx: ExcessContext): { id: string; amount: bigint }[] {
  const sends = ctx.history.filter((s) => s.kind !== 'allowance');
  const allowances = ctx.history.filter((s) => s.kind === 'allowance');
  const used = (id: string) => usedInWindow(sends, ctx.contacts, id, ctx.now) + usedInWindow(allowances, [], id, ctx.now);
  const sums = new Map<string, bigint>();
  for (const g of grantsOf(d)) {
    const token = g.amount > 0n ? ctx.tokens.find((t) => t.address?.toLowerCase() === g.token.toLowerCase()) : undefined;
    if (token) sums.set(token.id, (sums.get(token.id) ?? 0n) + g.amount);
  }
  return [...sums].filter(([id, total]) => used(id) + total > authAmount(ctx.limits, id)).map(([id, amount]) => ({ id, amount }));
}

/** The allowances a request gives (see allowanceExcess). */
function grantsOf(d: Decoded): { token: Address; amount: bigint; unlimited: boolean }[] {
  switch (d.kind) {
    case 'approve':
      return [{ token: d.token, amount: d.amount, unlimited: d.unlimited }];
    case 'permit':
      return d.revoke ? [] : allowedBySignature(d).map((x) => ({ ...x, unlimited: false }));
    case 'batch':
      return d.calls.flatMap(grantsOf);
    case 'meta-tx':
      return d.inner ? grantsOf(d.inner) : [];
    default:
      return [];
  }
}
