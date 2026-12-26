import type { Address, Hex } from 'viem';

import type { NetworkId } from '@/core/chain/networks';
import { gap, parseStamp, type Stamp } from '@/core/guard/stamp';
import { sponsorName } from '@/core/sponsored/qr';
import { cleanTokenText } from '@/core/tokens/lookalike';
import { isAdded, type Token } from '@/core/tokens/registry';
import { t } from '@/i18n';

/**
 * - pending: sent, the outcome not known yet
 * - confirmed: in a block, and it ran
 * - failed: turned back (a receipt said so)
 * - unsure: one endpoint said it was turned back, and that could not be checked
 * - replaced: the app itself signed another transaction for the same number (nonce) in its place; only one of the
 *   two can get in, and that one is kept as its own row
 */
export type SendStatus = 'pending' | 'confirmed' | 'failed' | 'unsure' | 'replaced';
const STATUSES: readonly string[] = ['pending', 'confirmed', 'failed', 'unsure', 'replaced'];

/** Whether it may have reached the recipient: on its way or in a block. */
export const went = (s: Pick<SendRecord, 'status'>) => s.status === 'pending' || s.status === 'confirmed';

/** One send made from this app (docs/SCREENS.md 2-1: received payments are not listed). */
export type SendRecord = {
  hash: Hex;
  network: NetworkId;
  tokenId: string;
  from: Address;
  to: Address;
  /** Smallest unit, as a decimal string (JSON has no bigint). */
  amount: string;
  /** When it was sent, by the phone's clock (for showing; and for the 24-hour window when there is no `stamp`). */
  at: number;
  /** When it was sent, on the clock nobody can set: the 24-hour window is measured with it (audit M3). */
  stamp?: Stamp;
  status: SendStatus;
  /**
   * - allowance: an allowance given to a site (approve), with `to` the one allowed to spend. Nothing was sent, so it
   *   is not listed among sends; but it lets that much be taken, so it counts toward 送金認証の設定
   *   exactly like a send.
   * - signed: a send made by a signature alone (EIP-3009), `hash` being the signed digest. It may never reach the
   *   chain, and is not listed among sends (D37); it counts toward the 24-hour total all the same (audit H1).
   */
  kind?: 'allowance' | 'signed';
  /**
   * In the record when it was found changed outside the app (D134, audit A2-L43): shown and counted toward the 24-hour
   * total as before, but its address is not taken as one the owner has sent to (it could have been put in).
   */
  doubt?: true;
  /**
   * Which record of its transaction this is, when one transaction makes more than one (the sends and allowances
   * inside a multicall, audit H2). None for 0.
   */
  part?: number;
  /**
   * Sent at a site's request (or a recipe's step, or as a register's coupon to the address the customer picked), not
   * from the app's own send screens: its recipient is not counted
   * as someone the owner sent to (audit A2-L2, D126), since a site can ask for a trifle to any address. Rows written
   * before 2026-12-13 have no mark.
   */
  fromSite?: true;
  /**
   * A register's coupon that went to an address the customer showed: the account that had paid (audit A4-I83), so that
   * the hour between two coupons for one customer goes by it too.
   */
  payer?: Address;
  /**
   * A 「手数料はお店」 signature (kind 'signed', docs/EIP7702.md §8): Calibur's sequence number it was signed for and its
   * deadline (the chain's seconds), so that it can be watched until it is used or runs out, also after the payment
   * screen was closed or the app restarted (D155), and counted as "sent to the same recipient a moment ago" while the
   * shop may still send it (D155). Decimal strings (JSON has no bigint). `name`: the shop's, as its QR gave it, for the
   * payment's row in the history (audit A4-I86).
   */
  sponsored?: { seq: string; deadline: string; block?: string; name?: string };
  /**
   * A send by signature given to a site (kind 'signed', EIP-3009): until when the site may use it (validBefore, the
   * chain's seconds, a decimal string). For the notice about paying twice (audit A4 C278).
   */
  until?: string;
  /**
   * 'failed' because the network's only endpoint turned it away: one server's word, which may have passed it on all the
   * same (audit A4-L64). It counts for the notice about paying twice (recentTwin).
   */
  oneSaid?: true;
  /**
   * A 「手数料はお店」 signature, 'failed' because its time is over, while nobody but the usual endpoint could say that
   * the shop was not paid (audit A4 C367), or because it was used and no payment was found (A4-L140). Once its own time
   * is over it counts for the notice about paying twice (recentTwin) as a payment.
   */
  unsettled?: true;
  /**
   * Of a token that is not on the app's own list: its symbol (as it is cleaned everywhere) and decimals, so that the
   * row still says what went once the owner has taken the token off their list (audit A4-J200). `claimed`: the owner had
   * not registered it, and its symbol was only what it called itself. None in a row written before 2026-12-24.
   */
  named?: { symbol: string; decimals: number; claimed?: true };
};

/** `named` for the record of a send of `token`; nothing for a currency of the app's own list or a network's. */
export function keptName(token: Pick<Token, 'id' | 'network' | 'address' | 'symbol' | 'decimals'>, claimed = false): Pick<SendRecord, 'named'> {
  const named = isAdded(token) ? namedOf({ symbol: token.symbol, decimals: token.decimals, ...(claimed ? { claimed } : null) }) : undefined;
  return named ? { named } : {};
}

/** The symbol and decimals a row is shown with: the token's, on a list still (`token`), else as the row kept them (audit A4-J200). */
export function namesOf(s: Pick<SendRecord, 'named'>, token: Pick<Token, 'symbol' | 'decimals'> | undefined): { symbol: string; decimals: number } | undefined {
  if (token || !s.named) return token;
  return { decimals: s.named.decimals, symbol: s.named.claimed ? t('自称「{symbol}」', { symbol: s.named.symbol }) : s.named.symbol };
}

/** A kept name as it may be shown: the symbol cleaned as an added token's (customToken), decimals as they are taken there. */
function namedOf(v: unknown): SendRecord['named'] {
  if (!v || typeof v !== 'object') return undefined;
  const { symbol, decimals, claimed } = v as { symbol?: unknown; decimals?: unknown; claimed?: unknown };
  const shown = typeof symbol === 'string' ? cleanTokenText(symbol, 12) : '';
  if (!shown || typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) return undefined;
  return { symbol: shown, decimals, ...(claimed === true ? { claimed } : null) };
}

const partOf = (x: Pick<SendRecord, 'part'>) => x.part ?? 0;

/** Whether the list already has this record (the same transaction, the same part of it). */
export function hasRecord(list: SendRecord[], hash: Hex, part = 0): boolean {
  return list.some((x) => x.hash === hash && partOf(x) === part);
}

/** Really sent from here: neither an allowance nor a send by signature (whose recipient may be anyone's). */
export const isSend = (x: Pick<SendRecord, 'kind'>) => x.kind === undefined;

/**
 * Keeps the newest sends; older ones are dropped. Not one of the last 24 hours, up to MAX_DAY_RECORDS: the 24-hour
 * total and a register's coupons are counted from here (audit A4-L74).
 */
export const MAX_RECORDS = 300;
export const MAX_DAY_RECORDS = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Whether `x` went less than 24 hours before `r`: by the clock nobody can set where both have it. */
const sameDay = (x: SendRecord, r: Pick<SendRecord, 'at' | 'stamp'>) => (x.stamp && r.stamp ? gap(x.stamp, r.stamp).ms : r.at - x.at) < DAY_MS;

/** What is kept of a list, the 24 hours counted back from `now`. */
export const keepNewest = (list: SendRecord[], now: Pick<SendRecord, 'at' | 'stamp'>): SendRecord[] => list.filter((x, i) => i < MAX_RECORDS || (i < MAX_DAY_RECORDS && sameDay(x, now)));

export function addSend(list: SendRecord[], r: SendRecord): SendRecord[] {
  return keepNewest([r, ...list.filter((x) => x.hash !== r.hash || partOf(x) !== partOf(r))], r);
}

export function setStatus(list: SendRecord[], hash: Hex, status: SendStatus): SendRecord[] {
  return list.map((x) => (x.hash === hash ? { ...x, status } : x));
}

/**
 * Newest first, for one address on one network. A send turned back stays in the list (audit H3: a send that went
 * missing from the list would not be noticed); only the one the app put another in the place of is left out.
 */
export function recentSends(list: SendRecord[], from: Address, network: NetworkId, limit = 20): SendRecord[] {
  const f = from.toLowerCase();
  return list.filter((x) => x.from.toLowerCase() === f && x.network === network && x.status !== 'replaced' && isSend(x)).slice(0, limit);
}

/** Distinct recent recipients, newest first ("さいきん送った相手"). */
export function recentRecipients(list: SendRecord[], network: NetworkId, limit = 10): { address: Address; at: number }[] {
  const seen = new Set<string>();
  const out: { address: Address; at: number }[] = [];
  for (const x of list) {
    // Not a record found in a history changed outside the app (D134): its address could have been put in.
    if (x.network !== network || x.status === 'replaced' || !isSend(x) || x.doubt) continue;
    const k = x.to.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ address: x.to, at: x.at });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Text only: a pattern alone takes a list or an object by what it turns into, and one that turns into nothing threw, at the
 * start of the app, which then never opened (audit A4-J249).
 */
const isHex = (v: unknown): v is string => typeof v === 'string' && /^0x[0-9a-fA-F]+$/.test(v);
const isDigits = (v: unknown, most = Infinity): v is string => typeof v === 'string' && v.length <= most && /^\d+$/.test(v);

/** Reads the saved list; anything malformed is dropped rather than trusted. */
export function parseHistory(raw: string | null): SendRecord[] {
  if (!raw) return [];
  try {
    return parseSends(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** A shop's name as it was kept: only one a QR may carry. */
const nameOf = (v: unknown) => (typeof v === 'string' && sponsorName(v) === v ? { name: v } : null);

/** The sends of a parsed value (see parseHistory). */
export function parseSends(v: unknown): SendRecord[] {
  if (!Array.isArray(v)) return [];
  const kept = v.filter(
    (x): x is SendRecord =>
      !!x &&
      typeof x === 'object' &&
      isHex(x.hash) &&
      typeof x.network === 'string' &&
      typeof x.tokenId === 'string' &&
      isHex(x.from) &&
      isHex(x.to) &&
      isDigits(x.amount) &&
      typeof x.at === 'number' &&
      STATUSES.includes(x.status) &&
      (x.kind === undefined || x.kind === 'allowance' || x.kind === 'signed') &&
      (x.part === undefined || (Number.isSafeInteger(x.part) && x.part >= 0)) &&
      (x.fromSite === undefined || x.fromSite === true) &&
      (x.oneSaid === undefined || x.oneSaid === true) &&
      (x.unsettled === undefined || x.unsettled === true),
  );
  // A moment that does not read is left out (the record is then measured by the phone's clock), not the record.
  return kept.map((x) => {
    const { stamp, doubt, sponsored, payer, until, named: was, ...rest } = x;
    const s = parseStamp(stamp);
    const named = namedOf(was);
    const sp = sponsored && typeof sponsored === 'object' && isDigits(sponsored.seq, 30) && isDigits(sponsored.deadline, 30) ? { seq: sponsored.seq, deadline: sponsored.deadline, ...(isDigits(sponsored.block, 30) ? { block: sponsored.block } : null), ...nameOf(sponsored.name) } : null;
    return { ...rest, ...(s ? { stamp: s } : null), ...(doubt === true ? { doubt } : null), ...(isHex(payer) ? { payer } : null), ...(sp && x.kind === 'signed' ? { sponsored: sp } : null), ...(x.kind === 'signed' && isDigits(until, 78) ? { until } : null), ...(named ? { named } : null) };
  });
}
