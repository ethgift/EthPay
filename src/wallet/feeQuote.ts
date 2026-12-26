import { bytesToHex, getAddress, type Address, type FeeHistory, type Hex } from 'viem';
import { recoverAuthorizationAddress } from 'viem/utils';

import type { ChainClient } from '@/core/chain/client';
import { capsFor, guardMarket, medianTip, priced, TokenGasTooHigh, TRANSFER_GAS_CEILING, type MarketView } from '@/core/chain/feeGuard';
import { AUTHORIZATION_GAS, GAS_HEADROOM_PERCENT, REMOVAL_GAS, type FeeQuote, type TxRequest } from '@/core/chain/fees';
import { findNetwork, type Network, type NetworkId } from '@/core/chain/networks';
import { CALIBUR_DESIGNATION } from '@/core/sponsored/calibur';
import { cleanupGasFloor } from '@/core/sponsored/cleanup';
import { formatAmount } from '@/core/tokens/amount';
import { randomBytes } from '@/core/crypto/random';
import { chainFee } from '@/core/tokens/balances';
import type { Token } from '@/core/tokens/registry';
import { buildTransfer } from '@/core/tokens/transfer';
import { t } from '@/i18n';

import { getClient } from './chainState';
import { opinions } from './opinions';

/** 「残った鍵を消す」's gas over the higher estimate (D153): its removals must never run out of gas. */
export const CLEANUP_HEADROOM_PERCENT = 150n;
/** The most gas 「残った鍵を消す」 is sent with: 8 keys, 8 allowances and the entry point need less, also after Glamsterdam (D153; audit A4, C299). */
export const CLEANUP_GAS_MAX = 3_000_000n;

/** How long a second RPC's view is waited for before the quote goes on without it. */
const SECOND_WAIT_MS = 4_000;
/** ERC-20 `transfer(address,uint256)`. */
const TRANSFER = '0xa9059cbb';

const within = <T,>(ms: number, p: Promise<T>): Promise<T | null> =>
  new Promise((resolve) => {
    const id = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      () => {
        clearTimeout(id);
        resolve(null);
      },
    );
  });

/**
 * The next block's base fee and the median tip of recent blocks, as eth_feeHistory gives them; null when it gives no
 * base fee. The next block's base fee or a tip in it that no chain can charge throws (chainFee, audit A2-L18): the history
 * is then one that failed.
 */
function fromHistory(history: FeeHistory): Pick<MarketView, 'baseFee' | 'tipMedian'> | null {
  const bases = history.baseFeePerGas ?? [];
  const next = bases.length ? bases[bases.length - 1] : undefined;
  if (typeof next !== 'bigint') return null;
  const tips = (history.reward ?? []).map((r) => r?.[0]).filter((x): x is bigint => typeof x === 'bigint');
  return { baseFee: chainFee(next), tipMedian: medianTip(tips.map((x) => chainFee(x))) };
}

/**
 * One RPC's view of the market: eth_feeHistory over the last 10 blocks (base fee of the next one, median tip), else the
 * latest block's base fee. A fee no chain can charge is a read that failed, as one that throws (chainFee, audit
 * A2-L18): a history with one goes to the latest block, as a history that failed does; a tip or a block with one fails
 * the view.
 */
async function viewOf(client: ChainClient): Promise<MarketView> {
  const [history, tipSuggested] = await Promise.all([
    client.getFeeHistory({ blockCount: 10, rewardPercentiles: [50] }).then(fromHistory).catch(() => null),
    client.estimateMaxPriorityFeePerGas().then((tip) => chainFee(tip)),
  ]);
  if (history) return { ...history, tipSuggested };
  const block = await client.getBlock({ blockTag: 'latest' });
  if (block.baseFeePerGas === null || block.baseFeePerGas === undefined) throw new Error('No base fee.');
  return { baseFee: chainFee(block.baseFeePerGas), tipMedian: null, tipSuggested };
}

/**
 * The gas a transaction needs, as one RPC estimates it: gas no chain can charge for is an estimate that failed
 * (chainFee, audit A2-L18).
 *
 * With EIP-7702 authorizations (the register's 「手数料はお店」), an RPC may drop them without a word and estimate a
 * call to an address with no code: one of Ethereum's three public RPCs did so on 2026-12-14 (21,646 gas where the
 * others said 49,241). The lower of two answers is taken (guardedQuote), so the payment would go out with too little
 * gas and fail in its block, the shop paying for nothing. So the same call is also estimated with each signer's code
 * put to its delegation for the estimate only (a state override, which that RPC does honour), plus what each
 * authorization costs (AUTHORIZATION_GAS), and the larger of the two is taken. An RPC that takes the authorizations
 * gives about the same for both. Either estimate failing fails the whole.
 *
 * Since audit A4 (C250) an RPC that dropped the list has given no answer at all: its number is not made good with
 * AUTHORIZATION_GAS, which is too little after Glamsterdam (EIP-8037: an authorization costs 52,006, for an account
 * that does not exist yet 235,606), so that every new customer's first payment failed in its block. The list always
 * costs more than an account delegated already, so an estimate with it that is not above the one without its cost
 * tells it was dropped.
 */
async function estimate(client: ChainClient, tx: TxRequest): Promise<bigint> {
  const base = { account: tx.from, to: tx.to, value: tx.value, data: tx.data, ...(tx.estimateAt ? { blockTag: tx.estimateAt } : null) };
  // 「残った鍵を消す」 (D153): the delegation is signed only with the number, after the quote, so the account is read as
  // on Calibur v1.0.0 for the estimate (a state override), plus what the authorization costs.
  if (tx.cleanLeftovers) return chainFee(await client.estimateGas({ ...base, stateOverride: [{ address: tx.from, code: CALIBUR_DESIGNATION }] })) + AUTHORIZATION_GAS;
  const auths = tx.authorizationList ?? [];
  if (!auths.length) return chainFee(await client.estimateGas(base));
  const stateOverride = await Promise.all(
    auths.map(async (a) => ({ address: await recoverAuthorizationAddress({ authorization: a }), code: `0xef0100${a.address.slice(2).toLowerCase()}` as Hex })),
  );
  const [withAuth, overridden] = await Promise.all([
    client.estimateGas({ ...base, authorizationList: auths }),
    client.estimateGas({ ...base, stateOverride }),
  ]);
  if (withAuth <= overridden) throw new Error('The endpoint left the authorizations out.');
  const added = overridden + AUTHORIZATION_GAS * BigInt(auths.length);
  return chainFee(withAuth > added ? withAuth : added);
}

/**
 * The gas a recipient's code may use when it takes a plain send (no data), above what the same send to an address
 * without code needs (audit A3-L6). An EOA uses none; a Safe proxy, an EIP-7702 account (Calibur and the like) a few
 * thousand to some tens of thousands. A recipient that wants more is not sent to (RecipientGasTooHigh), as a token over
 * TRANSFER_GAS_CEILING is not sent (TokenGasTooHigh), and never makes the fee hundreds of times larger.
 */
export const PLAIN_SEND_CODE_GAS = 100_000n;

/**
 * A plain send whose recipient's code would use more gas to take it than the ceiling allows (audit A3-L6, D168): it
 * is not sent at all, rather than sent with the ceiling's gas to fail in its block. guardedQuote throws it, so every
 * caller that signs only with a quote (the send screen, a site's request, an extension's step, one that waited its
 * turn) refuses it; the send screen says why (「この相手は受け取る時に多くの手数料を使うため、送れません。」). No
 * "send anyway": that would be the way back to no ceiling.
 */
export class RecipientGasTooHigh extends Error {
  constructor(
    readonly estimate: bigint,
    readonly ceiling: bigint,
  ) {
    super('The recipient uses more gas to take a plain send than the wallet allows.');
  }
}

/**
 * The gas a plain send (no data) needs, never under 21,000: asked of `client` and of `second` side by side, the second
 * waited for SECOND_WAIT_MS at most, and the HIGHER answer within the ceiling is taken (audit A4, C253). It was the
 * lower, and 21,000 when the usual one could not estimate: after Glamsterdam (EIP-8037) a send to an address never used
 * needs 204,600, so one RPC still on the old rules, or one failed estimate, had it signed with 21,000, to fail in its
 * block, fee paid. Gas that is not used is not paid for. No answer from either throws, with the usual one's reason: a
 * send that cannot be estimated is not signed.
 *
 * The ceiling (audit A3-L6): up to 21,000 + PLAIN_SEND_CODE_GAS nothing more is asked. Above it the same send to a fresh
 * random address without code is estimated too (random, so no one can have made it an existing account beforehand), by
 * both RPCs (review of A3-L6, R-A2-4); the higher answer plus PLAIN_SEND_CODE_GAS is the most taken, and never more than
 * TRANSFER_GAS_CEILING, whatever the RPCs say. An answer above that is not used: one RPC that says millions neither lifts
 * the ceiling nor stops an honest recipient the other one can estimate. No answer within the ceiling: the recipient
 * wants more, and is not sent to (RecipientGasTooHigh, D168). But when one RPC could not estimate the fresh address,
 * that ceiling may be too low for a new account, so it neither refuses a recipient under TRANSFER_GAS_CEILING nor lets
 * the lower answer stand: that is an estimate that failed.
 */
async function plainGas(client: ChainClient, second: ChainClient | null, tx: TxRequest): Promise<bigint> {
  let why: unknown = null;
  /** Both RPCs' answers, under 21,000 as 21,000; null for none. */
  const ask = async (t: TxRequest) => {
    const said = await Promise.all([
      Promise.resolve()
        .then(() => estimate(client, t))
        .catch((e: unknown) => {
          why ??= e;
          return null;
        }),
      ...(second ? [within(SECOND_WAIT_MS, Promise.resolve().then(() => estimate(second, t)))] : []),
    ]);
    return said.map((g) => (g !== null && g < 21_000n ? 21_000n : g));
  };
  const known = (list: (bigint | null)[]) => list.filter((g): g is bigint => g !== null);
  const highest = (list: bigint[]) => list.reduce((a, b) => (a > b ? a : b), 0n);
  const failed = () => why ?? new Error('No estimate.');

  const said = known(await ask(tx));
  if (!said.length) throw failed();
  if (highest(said) <= 21_000n + PLAIN_SEND_CODE_GAS) return highest(said);
  const fresh = await ask({ ...tx, to: getAddress(bytesToHex(randomBytes(20))) });
  const bare = highest([21_000n, ...known(fresh).filter((g) => g <= TRANSFER_GAS_CEILING)]) + PLAIN_SEND_CODE_GAS;
  const ceiling = bare < TRANSFER_GAS_CEILING ? bare : TRANSFER_GAS_CEILING;
  const taken = highest(said.filter((g) => g <= ceiling));
  if (fresh.includes(null) && highest(said.filter((g) => g <= TRANSFER_GAS_CEILING)) > taken) throw failed();
  if (!taken) throw new RecipientGasTooHigh(said.reduce((a, b) => (a < b ? a : b)), ceiling);
  return taken;
}

/**
 * The fee the wallet shows and signs with, at 1× of the current price (audit M12, docs/security/fixes/clock-send.md
 * §8). The wallet's ordinary client and a second RPC of the network (opinions) are asked side by side; the lower
 * base fee, tips and gas (of a call) are taken (too low only delays a transaction, or fails it for the small fee), and the tip is
 * held under the network's cap (feeGuard). A network with one RPC (one the owner added) has only its own view, still
 * under the cap. A plain send (no data) is estimated too (audit A2-L5): one to an address with code (a contract
 * wallet, an EIP-7702 delegation) needs more than 21,000 gas, and with 21,000 it fails in its block, fee paid; so does
 * one to a new account where the chain charges for making one (EIP-8037 in Glamsterdam: about 207,000 gas on Sepolia,
 * read on 2026-12-13). Its gas is the higher of the two estimates (audit A4, C253; plainGas), never under 21,000, and
 * gets the headroom only above it, so a send to an existing address without code stays at exactly 21,000. Throws when
 * the ordinary client cannot give a fee, or the gas of a call with data (the call would be turned back, or no answer,
 * or one no chain can charge: chainFee), or neither RPC the gas of a plain send. A plain send's gas has a ceiling (audit
 * A3-L6, plainGas): the recipient's code gets at most PLAIN_SEND_CODE_GAS above a send to an address without code; a
 * recipient that wants more throws RecipientGasTooHigh, and there is no quote to sign it with (D168). Data of `0x` is no data: such a send
 * is a plain send, ceiling and all. An ERC-20 `transfer` that needs more than TRANSFER_GAS_CEILING throws
 * TokenGasTooHigh (audit A4-M10); only the headroom is ever cut at the ceiling, never what the transfer needs. The fee
 * at another ratio: feeGuard.priced on what this returns.
 */
export async function guardedQuote(network: Network, tx: TxRequest): Promise<FeeQuote> {
  const primary = getClient(network.id);
  const second = opinions(network)[1] ?? null;
  // The removal of the account's delegation: fixed gas, nothing estimated through the current delegate's code (audit
  // A3B-L10). Only in the one shape signWithNonce signs a removal in.
  const removal = !!tx.removeDelegation;
  if (removal && (tx.authorizationList?.length || tx.to.toLowerCase() !== tx.from.toLowerCase() || tx.value !== 0n || (tx.data && tx.data !== '0x'))) throw new Error('Not a removal.');
  // Data of `0x` calls nothing: a plain send, under the plain send's ceiling (audit A3-L6).
  const data = !!tx.data && tx.data !== '0x';
  const [own, other, gasOwn, gasOther] = await Promise.all([
    viewOf(primary),
    second ? within(SECOND_WAIT_MS, viewOf(second)) : Promise.resolve(null),
    // A plain send's is asked of both RPCs in there (audit A4, C253).
    removal ? Promise.resolve(REMOVAL_GAS) : data ? estimate(primary, tx) : plainGas(primary, second, tx),
    second && !removal && data ? within(SECOND_WAIT_MS, Promise.resolve().then(() => estimate(second, tx))) : Promise.resolve(null),
  ]);
  const market = guardMarket(other ? [own, other] : [own], capsFor(network.id));
  if (removal) return priced({ gas: REMOVAL_GAS, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, maxFee: 0n, likelyFee: 0n, market }, 1);
  if (tx.cleanLeftovers) {
    // 「残った鍵を消す」 (D153): too little gas would turn the removals back while the delegation stays (it is taken
    // before the call runs), and with it the old keys would come alive. So the HIGHER of the two estimates, with half
    // again on top: gas that is not used is not paid for.
    if (tx.authorizationList?.length || tx.to.toLowerCase() !== tx.from.toLowerCase() || tx.value !== 0n || !tx.data) throw new Error('Not a cleanup.');
    // Both endpoints must estimate: one alone that lies low, or drops the code put in its place, is not taken.
    if (gasOther === null) throw new Error('No second estimate.');
    const higher = gasOther > gasOwn ? gasOther : gasOwn;
    const floor = cleanupGasFloor(tx.from, tx.data);
    const headroom = (higher * CLEANUP_HEADROOM_PERCENT) / 100n;
    const gas = headroom > floor ? headroom : floor;
    // More than any real removal needs (an endpoint that says millions): not sent at all, rather than with too little.
    if (gas > CLEANUP_GAS_MAX) throw new Error('Cleanup gas out of range.');
    return priced({ gas, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, maxFee: 0n, likelyFee: 0n, market }, 1);
  }
  // (An answer under 21,000 is not taken: before Glamsterdam no transaction could use less.)
  const lower = gasOther !== null && gasOther >= 21_000n && gasOther < gasOwn ? gasOther : gasOwn;
  // A plain send gets the headroom only above 21,000 (code at the recipient, a new account where the chain charges for
  // making one, or an L2 that counts its L1 cost in gas), and never less than 21,000: a send to an existing address
  // without code stays at exactly 21,000 (audit A2-L5).
  let gas = data || lower > 21_000n ? (lower * GAS_HEADROOM_PERCENT) / 100n : 21_000n;
  if (data && tx.data!.slice(0, 10).toLowerCase() === TRANSFER && gas > TRANSFER_GAS_CEILING) {
    // It needs more than the ceiling itself: signed with the ceiling's gas it could only fail in its block, fee paid
    // (audit A4-M10). Never signed with less than the lower of the two estimates.
    if (lower > TRANSFER_GAS_CEILING) throw new TokenGasTooHigh(lower);
    gas = TRANSFER_GAS_CEILING;
  }
  return priced({ gas, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, maxFee: 0n, likelyFee: 0n, market }, 1);
}

/**
 * The gas a plain send of the network's own currency to `to` is quoted with on the confirm screen (audit A2-L5, D131):
 * worked out as guardedQuote does (plainGas; audit A4, C253), so that the amount screen keeps back what is signed and
 * the most there can be sent as it is. An address without code needs exactly 21,000; a contract wallet or an EIP-7702
 * account more. Estimated for 1 wei (what a send to a new account costs where the chain charges for making one, as
 * guardedQuote estimates with the value). It is never signed with, so it always gives a number: 21,000 when it cannot
 * be estimated (guardedQuote then says so), the ceiling for a recipient past it (guardedQuote then refuses it, D168).
 */
export async function plainSendGas(networkId: NetworkId, from: Address, to: Address): Promise<bigint> {
  // findNetwork: an added network removed meanwhile has no second, never Ethereum's in its place.
  const network = findNetwork(networkId);
  const second = network ? (opinions(network)[1] ?? null) : null;
  const gas = await plainGas(getClient(networkId), second, { from, to, value: 1n }).catch((e: unknown) => (e instanceof RecipientGasTooHigh ? e.ceiling : 21_000n));
  return gas > 21_000n ? (gas * GAS_HEADROOM_PERCENT) / 100n : 21_000n;
}

/**
 * The gas an ERC-20 `transfer` of `token` to `to` is quoted with on the confirm screen, at most (the usual client's
 * estimate, with the headroom), for the amount screen's 「手数料が足りません」; null when it cannot be estimated.
 * Estimated for the token's smallest unit, which costs what any amount does: a recipient who holds none needs more
 * than one who does, and after EIP-8037 much more than one number for every send could say (audit A4-M10).
 */
export async function tokenSendGas(networkId: NetworkId, from: Address, token: Token, to: Address): Promise<bigint | null> {
  try {
    const gas = await estimate(getClient(networkId), buildTransfer(token, from, to, 1n));
    return (gas * GAS_HEADROOM_PERCENT) / 100n;
  } catch {
    return null;
  }
}

/**
 * What a site's transaction that waited its turn asks when its fee now is past what the owner was shown (feeGuard
 * withinShown): the network it is on (audit A2-M6, D99), the old and the new likely fee, in that network's coin.
 * Asked in the PIN sheet first, Face ID / the fingerprint from its key (AuthOptions.sheetFirst, audit A2-L11, D116),
 * after any question asked before it (audit A2-L4, D103).
 */
export function feeUpQuestion(network: string, site: string | null, shown: FeeQuote, now: FeeQuote, symbol: string): string {
  const fee = (q: FeeQuote) => t('約 {amount} {symbol}', { amount: formatAmount(q.likelyFee, 18, 6), symbol });
  return site
    ? t('{network} の {site} の依頼の手数料が上がりました。承認した時は{before}、今は{now} です。このまま送りますか？', { network, site, before: fee(shown), now: fee(now) })
    : t('{network} の依頼の手数料が上がりました。承認した時は{before}、今は{now} です。このまま送りますか？', { network, before: fee(shown), now: fee(now) });
}
