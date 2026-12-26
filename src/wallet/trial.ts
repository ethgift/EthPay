import type { Address } from 'viem';

import { carriesAuthorization, type TxRequest } from '@/core/chain/fees';
import type { Network, NetworkId } from '@/core/chain/networks';
import { readTrial, worstOf, type Flow, type Known, type Trial } from '@/core/chain/trial';
import { decodeTransaction, payoutsOf, type Decoded } from '@/core/decode/decode';
import { heldKey, siteFeeOf, uniswapPayee, withPayee } from '@/core/decode/payee';
import { READINGS, readsAs } from '@/core/tokens/lookalike';
import { majorTokensIfRead, prepareMajorTokens, type MajorToken } from '@/core/tokens/majorList';
import { customToken, imitationCheck, isAdded } from '@/core/tokens/registry';

import { opinions } from './opinions';
import { allTokens, removedTokens } from './tokenState';

/**
 * How long the sheet waits for a trial before it goes on with what there is. Each server is asked once or twice, one
 * after the other: 20 to 530 ms each time from a fixed line (the app's six public ones, 2026-12-24).
 */
export const TRIAL_WAIT_MS = 4_000;

/**
 * The gas a transaction is tried with. Not without a limit: a hostile contract would use up what a node allows for the
 * whole request, and nothing could be read after it. On Base and Polygon it is the most a transaction may have there
 * (EIP-7825: 2^24; MaxTxGas in Bor's source: 2^25). On Ethereum it was 2^24 as well, but from Glamsterdam on what a
 * transaction stores is paid for on top of that (EIP-8037; on Sepolia, writing 200 new values took 22 million,
 * 2026-12-24). 40 million has room for that, and fits with the readings into Ethereum's block of 60 million. It does
 * not into the 50 million that publicnode allows for a whole request (found by trying, 2026-12-24): should a hostile
 * contract and its tokens use up all they are given, that server's first answer counts, beside the other one's second.
 */
const TRIED_WITH: Partial<Record<NetworkId, bigint>> = { ethereum: 40_000_000n, sepolia: 40_000_000n, base: 1n << 24n, polygon: 1n << 25n };

/**
 * Tokens much of what is traded on Base and Polygon is priced in, and that the list the app carries does not have (as
 * marketRead.ts's ALSO_KNOWN): Circle's own USDC, and Base's WETH. Names and decimals read on the chain on 2026-12-24.
 * Without them the real ones would stand there as strangers, and a fake USDC would have nothing to be compared with.
 */
const ALSO_KNOWN: Partial<Record<NetworkId, Record<string, Known>>> = {
  base: {
    '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': { symbol: 'USDC', decimals: 6 },
    '0x4200000000000000000000000000000000000006': { symbol: 'WETH', decimals: 18 },
  },
  polygon: { '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359': { symbol: 'USDC', decimals: 6 } },
};

/**
 * What a transaction would take from the owner and bring them, as far as trying it shows (core/chain/trial.ts; the
 * owner's decision D8 of 2026-12-24). Two servers try it side by side, and the worse of what they say counts: one that
 * lies cannot make it look harmless while the other answers. They are the two that are given the whole call for its fee
 * anyway (feeQuote.ts), each held to one server: the wallet's own client would go on to a third when the first cannot do
 * it. 'unknown' when neither can, or none has answered within TRIAL_WAIT_MS. Never throws.
 */
export async function tryCall(network: Network, tx: TxRequest): Promise<Trial> {
  // With a delegation signed along: not every node takes one into account (feeQuote.ts), and no site's request has one.
  if (carriesAuthorization(tx)) return { kind: 'unknown' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, TRIAL_WAIT_MS);
    });
    // The list the app carries is read long before a site can ask for anything; if not, it is while the servers answer.
    prepareMajorTokens(network.id).catch(() => {});
    const { symbol, decimals } = network.chain.nativeCurrency;
    // At one of Uniswap's own contracts, with all who are paid by it. (One that adds to a position has yet to be asked whose that is.)
    const read = uniswapPayee(tx.to, tx.data ?? '0x', tx.from, tx.value);
    const exchange = (read?.kind === 'ok' || read?.kind === 'other') && !read.positions;
    const call = { to: tx.to, data: tx.data ?? '0x', value: tx.value.toString() };
    const d = withPayee(decodeTransaction(call), call, tx.from);
    const options = { coin: { symbol, decimals }, knows: knownTokens(network), wraps: (token: string) => heldKey(token) === 'wrapped', exchange, paid: paidBy(d), fees: (!isElsewhere(d) && siteFeeOf(d)) || undefined, gas: TRIED_WITH[network.id], late };
    const trials = await Promise.all(opinions(network).slice(0, 2).map((client) => readTrial(client, tx, options)));
    return withPosing(network, trials.reduce(worstOf, { kind: 'unknown' }));
  } catch {
    return { kind: 'unknown' };
  } finally {
    clearTimeout(timer);
  }
}

/** Whether it has another network do something: nothing of that is seen in a trial here. */
const isElsewhere = (d: Decoded): boolean => d.kind === 'contract-call' && d.redFlag === 'elsewhere';

/** What a call says itself that it pays to someone else, token by token: the sheet names it (TrialOptions.paid). */
function paidBy(d: Decoded): Map<string, bigint> {
  const paid = new Map<string, bigint>();
  for (const { token, amount } of payoutsOf(d).flatMap((x) => x.takes ?? [])) paid.set(token.toLowerCase(), (paid.get(token.toLowerCase()) ?? 0n) + amount);
  return paid;
}

/** The tokens on the owner's list, or taken off it, by their addresses in small letters. Not one that the app itself calls a possible fake (`imitates`). */
const ownTokens = (network: Network) =>
  new Map<string, Known>([...allTokens(network.id), ...removedTokens(network.id)].flatMap((t) => (t.address && !t.imitates ? [[t.address.toLowerCase(), t]] : [])));

/** The list the app carries, once that is read, with ALSO_KNOWN. */
function carriedTokens(network: Network): (token: string) => Known | undefined {
  let major: ReadonlyMap<string, Known> | null = null;
  return (token) => {
    const list = major ? null : majorTokensIfRead(network.id);
    if (list) major = new Map(list.map((t) => [t.address.toLowerCase(), t]));
    return major?.get(token) ?? ALSO_KNOWN[network.id]?.[token];
  };
}

/** The wallet's words for a token it knows by its address (in small letters): on the owner's list, or on the one the app carries, once that is read. */
export function knownTokens(network: Network): (token: string) => Known | undefined {
  const [own, carried] = [ownTokens(network), carriedTokens(network)];
  return (token) => own.get(token) ?? carried(token);
}

/** Whether the app itself brings a token (its address in small letters): one of its own currencies, or one on the list it carries. One that the owner added by hand can be anything. */
export function appTokens(network: Network): (token: string) => boolean {
  const own = new Set([...allTokens(network.id), ...removedTokens(network.id)].flatMap((t) => (t.address && !isAdded(t) ? [t.address.toLowerCase()] : [])));
  const carried = carriedTokens(network);
  return (token) => own.has(token) || carried(token) !== undefined;
}

const readings = new WeakMap<readonly MajorToken[], readonly string[]>();
/** How what the known tokens are called reads (lookalike readsAs): the app's list is a few hundred, so it is gone through once. */
function knownNames(network: Network): ReadonlySet<string> {
  const list = majorTokensIfRead(network.id) ?? [];
  const major = readings.get(list) ?? list.flatMap((t) => [t.symbol, t.says ?? '']).map((name) => readsAs(name));
  readings.set(list, major);
  const others = [...ownTokens(network).values(), ...Object.values(ALSO_KNOWN[network.id] ?? {})].map((t) => readsAs(t.symbol));
  return new Set([...major, ...others].filter(Boolean));
}

/** Whether a token the wallet does not know calls itself what one it knows is called: a "USDC" from another contract. */
export function posingCheck(network: Network): (token: Address, symbol: string) => boolean {
  const names = knownNames(network);
  // The app's own currencies and the network's coin, as an added token is checked; customToken knows where one of them is the real one (POL on Ethereum).
  const imitates = imitationCheck(network.id);
  return (token, symbol) =>
    // Behind an amount, "000 USDC" reads as thousands of them. (3Crv, with one digit, is a name of its own.)
    [symbol, symbol.replace(/^[\d\s.,]*\d\d[\s.,]*/, '')].some(
      (name) => READINGS.some((mode) => names.has(readsAs(name, mode))) || (imitates(name) !== undefined && customToken(network.id, token, name, 18).imitates !== undefined),
    );
}

/** Marks those of a trial (posingCheck). */
function withPosing(network: Network, trial: Trial): Trial {
  if (trial.kind !== 'seen' || [...trial.out, ...trial.in].every((f) => f.listed)) return trial;
  const poses = posingCheck(network);
  // The list the app carries may have been read since the token was looked for on it: the real USDC does not pose as itself.
  const knows = knownTokens(network);
  const marked = (f: Flow): Flow => {
    if (!f.token || f.listed) return f;
    const known = knows(f.token.toLowerCase());
    if (known) return { ...f, symbol: known.symbol, decimals: known.decimals, listed: true };
    return f.symbol && poses(f.token, f.symbol) ? { ...f, posing: true } : f;
  };
  // The known ones still go first.
  const [out, into] = [trial.out, trial.in].map((flows) => {
    const said = flows.map(marked);
    return [...said.filter((f) => f.listed), ...said.filter((f) => !f.listed)];
  });
  return { ...trial, out, in: into };
}
