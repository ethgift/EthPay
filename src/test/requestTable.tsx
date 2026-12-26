/**
 * Every kind of a site's request, in every wrapping, with everything that can be read of what the owner has and every
 * way that trying it can end, with coin and without (the owner's decision D8 of 2026-12-24). Of each sheet, closed and
 * with くわしく見る open, by the words that are drawn:
 *   how much is at stake is on it as it opens, or that it is not known; never a bare "…" once nothing is read any more;
 *   no amount, no address and no sentence is there twice;
 *   who gets something by it is there whole, to be compared, at the latest in くわしく見る;
 *   it is as red as with nothing read or tried;
 *   a 0 is said with what comes in later, and what is not known never looks like a 0;
 *   a token the wallet does not know does not stand before those it knows, and one with the name of another is said to be one.
 * And of the question after the swipe, that it says the same as the sheet, and leaves nothing out (questionTable).
 * A new kind, a new wrapping or a new way for a trial to end is added here. The files that draw it (requestTable*.d8.test.tsx)
 * take a part each: Jest keeps what a file draws until its end.
 */
import { encodeFunctionData, getAddress, type Address, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { Flow, Trial } from '@/core/chain/trial';
import { allowanceWithCoin, type Decoded } from '@/core/decode/decode';
import { asksOf, isTried } from '@/wallet/atStake';

import { bodyOf, BROKEN, carried, DAI, DEBT, drawn, E18, f, flow, hash, JPYC, MAX, ME, multi, PERMIT2, permit2Abi, POOL, PORTAL, read, ROUTER, seen, SERVICE, SOON, STAKES, THIEF, twice, USDC, WETH } from './drawRequest';
import { BASE_USDC, COLLECTION, COMET, FAKE_USDC, has, sources, VAULT } from './requestMocks';

// (Drawn from here too by tests that began before drawRequest.tsx was a file of its own.)
export { drawn } from './drawRequest';

type Kind = {
  to: Address;
  data: Hex;
  /** How much its data says itself: on the sheet whatever is read. */
  much?: string;
  /** What its data says that leaves, which a trial shows too. */
  moves?: Flow[];
  nfts?: bigint;
  /** What is read for it when it comes alone, and the words of it above 0. */
  above?: string;
  /** Decimals of the token whose balance is read. */
  unit?: number;
  /** Its data names all that leaves, with the amount. */
  all?: true;
  /** It never says how much, whatever is read or tried. */
  mute?: true;
};
const KINDS: Record<string, Kind> = {
  'a call': { to: SERVICE, data: f('claim') },
  'a send': { to: JPYC, data: f('transfer', THIEF, 1000n * E18), much: '1,000 JPYC', moves: [flow(JPYC, 'JPYC', 1000n * E18)], all: true },
  'a send, not listed': { to: VAULT, data: f('transfer', THIEF, 1000n * E18), much: '1,000 steakUSDC', moves: [flow(VAULT, 'steakUSDC', 1000n * E18, 18, { listed: false })], all: true },
  'a move': { to: JPYC, data: f('transferFrom', ME, THIEF, 1000n * E18), much: '1,000 JPYC', moves: [flow(JPYC, 'JPYC', 1000n * E18)], all: true },
  'an NFT': { to: COLLECTION, data: f('safeTransferFrom', ME, THIEF, 777n), much: 'NFT（777 番）', nfts: 1n, all: true },
  'an allowance': { to: JPYC, data: f('approve', THIEF, 1000n * E18), much: '1,000 JPYC', all: true },
  'all of a token': { to: JPYC, data: f('approve', THIEF, MAX), above: '1,250', all: true },
  'all of a token, not listed': { to: VAULT, data: f('approve', THIEF, MAX), above: '1,250', all: true },
  'all of a token that is not read': { to: BROKEN, data: f('approve', THIEF, MAX), mute: true },
  'all of a token, by Permit2': { to: PERMIT2, data: encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [JPYC, THIEF, 2n ** 160n - 1n, Number(SOON)] }), above: '1,250', all: true },
  'all of a token at a market': { to: COMET, data: f('approve', THIEF, MAX), above: '3.2 WETH', all: true },
  'taken back': { to: JPYC, data: f('approve', THIEF, 0n), all: true },
  'taken back, by Permit2': { to: PERMIT2, data: encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [JPYC, THIEF, 0n, Number(SOON)] }), all: true },
  'a collection taken back': { to: COLLECTION, data: f('setApprovalForAll', THIEF, false), all: true },
  'a collection': { to: COLLECTION, data: f('setApprovalForAll', THIEF, true), above: '3 個', all: true },
  'an owner': { to: SERVICE, data: f('transferOwnership', THIEF), mute: true },
  'an admin': { to: SERVICE, data: f('grantRole', `0x${'00'.repeat(32)}`, THIEF), mute: true },
  'a payout address': { to: SERVICE, data: f('setPayout', THIEF), mute: true },
  'a vault paid out': { to: VAULT, data: f('redeem', 1000n * E18, THIEF, ME), much: '1,000 steakUSDC', moves: [flow(VAULT, 'steakUSDC', 1000n * E18, 18, { listed: false })], all: true },
  'Aave paid out': { to: POOL, data: f('withdraw', JPYC, 1000n * E18, THIEF), much: '1,000 JPYC', all: true },
  'Uniswap, not read': { to: ROUTER, data: f('execute', '0x3f', ['0x'], SOON) },
  'take, Compound': { to: COMET, data: f('allow', THIEF, true), above: '3.2 WETH', all: true },
  'take, Morpho': { to: SERVICE, data: f('setAuthorization', THIEF, true), mute: true },
  'take, Euler': { to: SERVICE, data: f('setAccountOperator', ME, THIEF, true), mute: true },
  'take over': { to: SERVICE, data: f('setWithdrawalAddress', ME, THIEF, true), mute: true },
  'borrow, no limit': { to: DEBT, data: f('approveDelegation', THIEF, MAX), above: '3.2 WETH', all: true },
  'borrow, up to': { to: DEBT, data: f('approveDelegation', THIEF, 5000n * E18), above: '5,000 JPYC', all: true },
  entrust: { to: SERVICE, data: f('delegateTo', THIEF, { signature: '0x', expiry: 0n }, hash), above: '3.2 WETH', all: true },
  rewards: { to: SERVICE, data: f('setClaimerFor', THIEF), mute: true },
  'what was let': { to: SERVICE, data: f('registerAllowedOrderSigner', THIEF, true), mute: true },
  'tokens that were let': { to: SERVICE, data: f('ship', THIEF, '0x', [JPYC, WETH], [1000n * E18, 2n * E18]), much: '1,000 JPYC', all: true },
  'all of a token that was let': { to: SERVICE, data: f('ship', THIEF, '0x', [JPYC], [MAX]), above: '1,250', all: true },
  'an order': { to: SERVICE, data: f('setPreSignature', hash, true), mute: true },
  'an order that sells': { to: SERVICE, data: f('updateAtomicRequest', JPYC, USDC, { until: SOON, price: 1n, amount: 1000n * E18, solving: false }), much: '1,000 JPYC', all: true },
  'a hash': { to: SERVICE, data: f('approveHash', hash), mute: true },
  'a stake': { to: STAKES, data: `0x${'a1'.repeat(48)}${'b2c3'.repeat(24)}`, mute: true },
  'on Base, all of a token': { to: PORTAL, data: f('depositTransaction', BASE_USDC, 0n, 100000n, false, f('approve', THIEF, MAX)), above: '1,250 USDC', unit: 6, all: true },
  'on Base, a collection': { to: PORTAL, data: f('depositTransaction', COLLECTION, 0n, 100000n, false, f('setApprovalForAll', THIEF, true)), above: 'NFT 3 個', all: true },
  'on Base, a call': { to: PORTAL, data: f('depositTransaction', SERVICE, 0n, 100000n, false, f('claim')) },
  'on Base, a multicall': { to: PORTAL, data: f('depositTransaction', BASE_USDC, 0n, 100000n, false, multi(f('claim'), f('approve', THIEF, MAX))), above: '1,250', unit: 6 },
};

type Wrap = { of: (to: Address, data: Hex, value: bigint) => Decoded; isTransaction: boolean; /** Another call, not read, goes with it. */ beside?: true };
const WRAPS: Record<string, Wrap> = {
  alone: { of: read, isTransaction: true },
  'in a multicall': { of: (to, data, value) => read(to, multi(f('claim'), data), value), isTransaction: true, beside: true },
  'in a multicall in one': { of: (to, data, value) => read(to, multi(f('claim'), multi(f('claim'), data)), value), isTransaction: true, beside: true },
  'the only one in a multicall': { of: (to, data, value) => read(to, multi(data), value), isTransaction: true },
  'carried out by someone else': { of: carried, isTransaction: false },
  'in a multicall carried out by someone else': { of: (to, data, value) => carried(to, multi(f('claim'), data), value), isTransaction: false, beside: true },
};

const READS = ['above 0', '0', 'not known', 'being read'] as const;
type ReadName = (typeof READS)[number];
function setHoldings(state: ReadName, unit: number) {
  const pick = <T,>(above: T, none: T, unknown: T): T | undefined => (state === 'above 0' ? above : state === '0' ? none : state === 'not known' ? unknown : undefined);
  has.balance = pick<bigint | null>(1250n * 10n ** BigInt(unit), 0n, null);
  has.nfts = pick<bigint | null>(3n, 0n, null);
  has.deposits = pick<NonNullable<typeof has.deposits>>({ kind: 'known', amounts: [{ symbol: 'WETH', decimals: 18, amount: (32n * E18) / 10n }], unnamed: 0 }, { kind: 'known', amounts: [], unnamed: 0 }, { kind: 'unknown', market: true });
  has.lent = pick<typeof has.lent>({ symbol: 'JPYC', decimals: 18 }, { symbol: 'JPYC', decimals: 18 }, null) as typeof has.lent;
  has.markets = new Set([COMET.toLowerCase()]);
}

const STRANGER = flow('0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c', 'aEthUSDC', 100_000_000n, 6, { listed: false });
const POSER = flow('0x00000000000000000000000000000000000Da100', 'DAI', 5n * E18, 18, { listed: false, posing: true });
const MUTE_ONE: Flow = { token: '0x0000000000000000000000000000000000005e7e', symbol: null, decimals: null, amount: 5n, listed: false };
const USDC100 = flow(USDC, 'USDC', 100_000_000n, 6);
const WETH003 = flow(WETH, 'WETH', (3n * E18) / 100n);
const NFTS2 = { token: getAddress('0x00000000000000000000000000000000000c0115'), count: 2n };
/** How trying it ends, besides what the data says itself; and what the sheet then has to say. */
const TRIALS: Record<string, { is: Trial | null | undefined; says?: (string | RegExp)[] }> = {
  'left out': { is: undefined },
  'being tried': { is: null },
  'cannot be tried': { is: { kind: 'unknown' } },
  fails: { is: { kind: 'fails' } },
  'only what its data says': { is: seen({}) },
  'something leaves and comes': { is: seen({ out: [USDC100], in: [WETH003] }), says: ['100 USDC', '0.03 WETH'] },
  'something comes': { is: seen({ in: [WETH003], nftsIn: [NFTS2] }), says: ['0.03 WETH', 'NFT 2 個'] },
  'a loan comes': { is: seen({ in: [USDC100], owed: [USDC100] }), says: ['100 USDC', '借りて入ってくる見込み', '返すのはあなたです。'] },
  'several leave': { is: seen({ out: [USDC100, flow(DAI, 'DAI', 7n * E18), WETH003, STRANGER], nftsOut: [NFTS2] }), says: ['100 USDC', '7 DAI', '0.03 WETH', '100 aEthUSDC'] },
  'a stranger leaves': { is: seen({ out: [STRANGER], in: [USDC100] }), says: ['100 USDC', '100 aEthUSDC'] },
  'one that poses': { is: seen({ out: [POSER], in: [MUTE_ONE] }), says: ['「DAI」と名乗る別のトークン', '未登録のトークン'] },
  'one that is not read': { is: seen({ out: [MUTE_ONE, USDC100] }), says: ['読めないトークン', '100 USDC'] },
  'NFTs leave': { is: seen({ nftsOut: [NFTS2] }) },
  'shares by the million': { is: seen({ out: [USDC100], nftsOut: [{ ...NFTS2, count: 20_202_000n }] }), says: ['100 USDC', '読めないトークン'] },
  'more than can be told': { is: seen({ out: [USDC100], more: true }), says: ['100 USDC', /額の分からないトークン/] },
  'others move': { is: seen({ others: true }), says: [/ほかのアドレスのあいだで/] },
  'others move beside what leaves': { is: seen({ out: [USDC100], others: true }), says: ['100 USDC', /ほかのアドレスのあいだで/] },
};
function trialOf(name: string, kind: Kind, coin: bigint): Trial | null | undefined {
  const { is } = TRIALS[name];
  if (is?.kind !== 'seen') return is;
  const moves = kind.moves ?? [];
  const out = [...(coin ? [flow(null, 'ETH', coin)] : []), ...moves.filter((m) => m.listed), ...is.out, ...moves.filter((m) => !m.listed)];
  return { ...is, out, nftsOut: [...(kind.nfts ? [{ token: COLLECTION, count: kind.nfts }] : []), ...is.nftsOut] };
}

const NOT_KNOWN = /分かりません|読めません|確かめられません/;
const NOTHING_NOW = /残高は 0|（今は 0|今は 0 個|持っていません|預けていません|借りられる額はありません/;
const LATER = /これから|その時まで|担保を預けると/;
const callsOf = (d: Decoded | null): Decoded[] => (!d ? [] : d.kind === 'batch' ? d.calls.flatMap(callsOf) : d.kind === 'meta-tx' ? callsOf(d.inner) : [d]);
/** Whether the app reads what the call does. (Who a call pays, and what it does on another network, it does not read in one that someone else carries out.) */
const isRead = (d: Decoded): boolean => ('redFlag' in d && d.redFlag === 'payee') || callsOf(d).some((c) => c.kind !== 'contract-call' || !!c.right || !!c.sells || !!c.there || !!c.redFlag);

/** Whether the app reads who gets something by it: tokens, an allowance, a contract, or a lasting right. */
const names = (d: Decoded | null): boolean =>
  callsOf(d).some((c) => ['send-token', 'move', 'approve', 'approve-all'].includes(c.kind) || (c.kind === 'contract-call' && (!!c.right || !!c.handedTo || names(c.there?.call ?? null))));

type Case = { kind: Kind; wrap: Wrap; state: ReadName; trial: string; is: Trial | null | undefined; coin: bigint; decoded: Decoded; asks: boolean };
/** What is wrong with a sheet; nothing, as a rule. */
function faultsOf(c: Case, { closed, open }: { closed: string[]; open: string[] }): string[] {
  const { kind, wrap, state, trial, is, coin, asks } = c;
  const tried = wrap.isTransaction && isTried(c.decoded);
  const faults: string[] = [];
  const says = (w: string | RegExp) => closed.some((l) => (typeof w === 'string' ? l.includes(w) : w.test(l)));
  const want = (what: string, ...words: (string | RegExp)[]) => words.forEach((w) => !says(w) && faults.push(`${what}: no ${w}`));
  const all = !!kind.all && isRead(c.decoded);
  // A token the wallet does not know has no name where someone else carries the call out: its contract could say anything.
  // (That one is a market of Compound III is not known at once.)
  const nameless = !wrap.isTransaction && (kind.to === VAULT || (kind === KINDS['all of a token at a market'] && state === 'being read'));
  if (kind.much && isRead(c.decoded) && !nameless) want('its data', kind.much);
  if (coin) want('coin', '0.5 ETH');
  if (asks && !nameless) {
    if (state === 'above 0' && kind.above) want('read', kind.above);
    if (state === '0' && kind.above && kind.above !== '5,000 JPYC') want('read as 0', NOTHING_NOW, LATER);
    if (state === 'not known') want('not known', NOT_KNOWN);
    // (Of a token that cannot be read as one the sheet says so at once.)
    if (state === 'being read' && !kind.mute) want('being read', /…/);
  }
  if (state !== '0' && NOTHING_NOW.test(closed.join('\n'))) faults.push('looks like 0');
  if (kind.mute || nameless) want('it cannot say how much', NOT_KNOWN);
  if (tried) {
    want('tried', ...(TRIALS[trial].says ?? []));
    if (['left out', 'cannot be tried', 'fails'].includes(trial) && (wrap.beside || !all)) want('not tried', NOT_KNOWN);
  } else if (!wrap.isTransaction && (wrap.beside || !all)) want('carried out by someone else', NOT_KNOWN);
  // Never a bare "…" once nothing is read any more.
  if (state !== 'being read' && !(tried && trial === 'being tried')) for (const l of open) if (/…/.test(l.replace(/0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}/g, ''))) faults.push(`a bare …: ${l}`);
  for (const [name, lines] of [['closed', closed], ['open', open]] as const) for (const x of twice(lines)) faults.push(`twice, ${name}: ${x}`);
  if (names(c.decoded) && !open.join('').replace(/ /g, '').toLowerCase().includes(THIEF.toLowerCase())) faults.push('who gets it is not whole, open');
  // A stranger's name never before one the wallet knows, nor in the title where that has another; one that poses only as one that poses.
  const known = is?.kind === 'seen' ? is.out.filter((x) => x.listed).length : 0;
  for (const [i, l] of closed.entries()) {
    if (/aEthUSDC.*\d (?:ETH|USDC|JPYC|WETH|DAI)\b/.test(l) || (i === 0 && known > 0 && l.includes('aEthUSDC'))) faults.push(`a stranger first: ${l}`);
    if (trial === 'one that poses' && l.replace(/「DAI」と名乗る別のトークン/g, '').includes('DAI')) faults.push(`taken for the real one: ${l}`);
  }
  return faults.map((x) => `${x}\n      ${JSON.stringify(x.includes('open') ? open : closed)}`);
}

/** Never matched: what the question has no words for, so that it has to say that there is more. */
const UNTOLD = /(?!)/;
/**
 * Calls of a multicall at a token that the wallet knows: one of each kind that the question speaks of, and of those it has
 * no words for. `told`: the words of it, also where the sheet adds it to another one's amount; null for one that comes to
 * nothing, of which nothing is said. (An allowance after 'more of it' takes its place.)
 */
type Part = { data: Hex; told: RegExp | null };
const PARTS: Record<string, Part> = {
  'a call': { data: f('claim'), told: UNTOLD },
  'one that calls nothing': { data: '0x', told: UNTOLD },
  'one that cannot be read': { data: multi(), told: /中身を読み解けない操作/ },
  'a send': { data: f('transfer', ROUTER, 1000n * E18), told: /1,(?:0|7)00 JPYC/ },
  'a send of 0': { data: f('transfer', THIEF, 0n), told: null },
  'a move': { data: f('transferFrom', ME, THIEF, 700n * E18), told: /700 JPYC/ },
  'a move of 0': { data: f('transferFrom', ME, THIEF, 0n), told: null },
  "a move of somebody else's": { data: f('transferFrom', THIEF, ROUTER, 9000n * E18), told: /ほかのアドレスの 9,000 JPYC/ },
  'an NFT': { data: f('safeTransferFrom', ME, THIEF, 777n), told: /NFT（777 番）|NFT 2 種類/ },
  'another NFT': { data: f('safeTransferFrom', ME, THIEF, 778n), told: /NFT（778 番）|NFT 2 種類/ },
  'an allowance': { data: f('approve', ROUTER, 500n * E18), told: /(?:500|800) JPYC|JPYC を全部/ },
  'more of it': { data: f('increaseAllowance', ROUTER, 300n * E18), told: /(?:300|800) JPYC|JPYC を全部|500 JPYC まで/ },
  'all of a token': { data: f('approve', ROUTER, MAX), told: /JPYC を全部/ },
  'by Permit2': { data: encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [USDC, THIEF, 100_000_000n, Number(SOON)] }), told: /100 USDC/ },
  'taken back': { data: f('approve', ROUTER, 0n), told: null },
  'a collection': { data: f('setApprovalForAll', ROUTER, true), told: /NFT を全部/ },
  'a collection taken back': { data: f('setApprovalForAll', THIEF, false), told: null },
  take: { data: f('setAuthorization', THIEF, true), told: /いつでも引き出せる/ },
  'take, of the wallet too': { data: f('setAccountOperator', ME, THIEF, true), told: /預けてある分などを.*いつでも引き出せる/ },
  'take over': { data: f('setWithdrawalAddress', ME, THIEF, true), told: /に渡します/ },
  borrow: { data: f('approveDelegation', THIEF, 5000n * E18), told: /借りられる/ },
  entrust: { data: f('delegateTo', THIEF, { signature: '0x', expiry: 0n }, hash), told: /任せます/ },
  rewards: { data: f('setClaimerFor', THIEF), told: /報酬の受け取り先/ },
  'what was let': { data: f('registerAllowedOrderSigner', THIEF, true), told: /あなたのトークンや NFT を/ },
  'tokens that were let': { data: f('ship', THIEF, '0x', [JPYC, WETH], [900n * E18, 2n * E18]), told: /900 JPYC と 2 WETH/ },
  'an owner': { data: f('transferOwnership', THIEF), told: /持ち主を/ },
  'no owner any more': { data: f('renounceOwnership'), told: /持ち主を/ },
  'an admin': { data: f('grantRole', `0x${'00'.repeat(32)}`, THIEF), told: /管理者/ },
  'a payout address': { data: f('setPayout', THIEF), told: /お金の届け先/ },
  'an order': { data: f('setPreSignature', hash, true), told: /注文に署名します/ },
  'an order that sells': { data: f('updateAtomicRequest', JPYC, USDC, { until: SOON, price: 1n, amount: 60n * E18, solving: false }), told: /(?:60|100) JPYC を売る注文/ },
  'another one': { data: f('updateAtomicRequest', JPYC, WETH, { until: SOON, price: 1n, amount: 40n * E18, solving: false }), told: /(?:40|100) JPYC を売る注文/ },
  'a hash': { data: f('approveHash', hash), told: /中身の分からない承認/ },
  'paid out': { data: f('redeem', 1000n * E18, THIEF, ME), told: /受け取り先があなたではない/ },
};
const [PLAIN, MORE] = ['サイトの依頼を確認します。', 'ほかの操作もいっしょに実行します。'];
const AMOUNT = /(?<![\d.,])\d[\d,]*(?:\.\d+)? [A-Za-z]{2,}|NFT（\d+ 番[^）]*）/g;

/**
 * What is wrong with the question after the swipe, beside the sheet it comes after: it says no amount and names nobody
 * that is not on the sheet; it has the amount of the title, and what else the sheet says that goes out; it is not the
 * plain question where the title of a red sheet says what is done. `parts`: the calls of a multicall, none of which it
 * may leave out without saying that there is more; `alike`: several of them would have the same words.
 */
function faultsOfQuestion(question: string, { closed, open }: { closed: string[]; open: string[] }, parts: readonly { name: string; told: RegExp | null }[] = [], alike = false): string[] {
  const [all, title, body] = [open.join('\n'), bodyOf(closed)[0], closed.join('\n')];
  const whole = all.replace(/\s/g, '');
  const amounts = (text: string) => [...text.matchAll(AMOUNT)].map(([x]) => x);
  const faults = [
    ...amounts(question).filter((x) => !all.includes(x)).map((x) => `not on the sheet: ${x}`),
    ...[...question.matchAll(/(0x[0-9a-fA-F]{4})…([0-9a-fA-F]{4})/g)].filter(([, head, tail]) => !new RegExp(`${head}[0-9a-f]{32}${tail}`, 'i').test(whole)).map(([ends]) => `not on the sheet: ${ends}`),
  ];
  // (What is owned or lent now is only on the sheet.)
  const asks = /を送りますか？|を動かしますか？|使う許可を出しますか？|増やしますか？|を売る注文を出しますか？|出ていきます$|出ていく見込みです$/.test(title);
  if (asks) faults.push(...amounts(title).filter((x) => !question.includes(x)).map((x) => `in the title, and not asked: ${x}`));
  const goes = [...body.matchAll(/(\d[\d,]*(?:\.\d+)? [A-Za-z]{2,}|NFT（\d+ 番[^）]*）) (?:も出ていきます|を売る注文も出します)/g)].map(([, x]) => x);
  faults.push(...goes.filter((x) => !question.includes(x) && !(x.startsWith('NFT') && /NFT \d+ 種類 も/.test(question))).map((x) => `goes out as well, and not asked: ${x}`));
  if (closed.includes('スワイプで許可する') && question === PLAIN && !/^(?:この)?サイトの/.test(title)) faults.push('the plain question');
  // (「0.5 ETH が出ていく操作をします。」 alone is of the whole request, as the plain question is.)
  if (!question.startsWith(PLAIN) && !/^[^。]*が出ていく(?:見込みの)?操作をします。$/.test(question)) {
    const left = parts.filter((x) => x.told && !x.told.test(question));
    if (left.length && !question.includes(MORE)) faults.push(`left out: ${left.map((x) => x.name).join(', ')}`);
    if (parts.length && !left.length && !alike && question.includes(MORE)) faults.push('says that there is more, and there is not');
  }
  return faults.map((x) => `${x}\n      ${question}\n      ${JSON.stringify(closed)}`);
}
/** A multicall of these calls, drawn as a site's request, and what is wrong with its question. */
async function faultsOfParts(asked: () => string, names: readonly string[], coin = 0n, all: Record<string, Part> = PARTS, to: Address = JPYC, alike = false): Promise<string[]> {
  const parts = names.map((name) => ({ name, ...all[name] }));
  const sheet = await drawn(read(to, multi(...parts.map((x) => x.data)), coin), true, seen());
  return faultsOfQuestion(asked(), sheet, parts, alike).map((x) => `[${names.join(' + ')}${coin ? ', with coin' : ''}] ${x}`);
}

/**
 * The question after the swipe, of every kind of a request in every wrapping, with coin and without. `asked`: what the
 * sheet drawn last would ask, which the test file listens for.
 */
export function questionTable(asked: () => string) {
  test.each(Object.entries(WRAPS))(
    '%s',
    async (name, wrap) => {
      const faults: string[] = [];
      for (const [kindName, kind] of Object.entries(KINDS)) {
        for (const coin of [0n, E18 / 2n]) {
          const decoded = wrap.of(kind.to, kind.data, coin);
          if (coin && !takesCoin(kind, name, decoded)) continue;
          setHoldings('above 0', kind.unit ?? 18);
          const sheet = await drawn(decoded, wrap.isTransaction, wrap.isTransaction ? trialOf('only what its data says', kind, coin) : undefined);
          faults.push(...faultsOfQuestion(asked(), sheet).map((x) => `[${kindName}${coin ? ', with coin' : ''}] ${x}`));
        }
      }
      expect(faults).toEqual([]);
    },
    120_000,
  );
}
/** The same of every two calls in one multicall, either first; of the calls that a file has, every `of`-th from `part`. */
export function questionPairs(asked: () => string, part: number, of: number) {
  test.each(Object.keys(PARTS).filter((_, i) => i % of === part))(
    '%s, and another call in the same multicall',
    async (one) => {
      setHoldings('above 0', 18);
      const faults = await faultsOfParts(asked, [one]);
      for (const other of Object.keys(PARTS)) if (other !== one) faults.push(...(await faultsOfParts(asked, [one, other])));
      expect(faults).toEqual([]);
    },
    120_000,
  );
}

/**
 * Contracts that the wallet does not know, by what the sheet reads of them, and how it speaks of so much there: `amount` as
 * it is, or in whole tokens. (Of a poser, and of one that nothing is read of, there is only the one word.)
 */
const ELSEWHERE: Record<string, { to: Address; of: (units: bigint, whole: string) => string }> = {
  'a token that is not listed': { to: VAULT, of: (_units, whole) => `${whole} steakUSDC` },
  'one that calls itself USDC': { to: FAKE_USDC, of: () => '「USDC」と名乗る別のトークン' },
  'an NFT collection': { to: COLLECTION, of: (units) => `NFT（${units} 番）` },
  'one that nothing is read of': { to: BROKEN, of: () => '読めないトークンか NFT' },
};
/** The calls that a token has, at each of these. */
function partsAt(of: (units: bigint, whole: string) => string): Record<string, Part> {
  const token = /steak|USDC/.test(of(1n, '1'));
  // (Two of a token may be told of as one amount. NFTs are told of by their numbers, or how many go out.)
  const told = ([units, whole]: [bigint, string], ...sums: [bigint, string][]) => new RegExp([of(units, whole), ...(token ? sums.map((x) => of(...x)) : ['NFT \\d 種類'])].join('|'));
  return {
    // (The collection is that of Uniswap's positions, whose calls have a form: one that is not read is said to be that.)
    'a call': { ...PARTS['a call'], told: /読み解けない形の操作/ },
    'a send': { data: f('transfer', ROUTER, 1000n * E18), told: told([1000n * E18, '1,000'], [1700n * E18, '1,700']) },
    'a move': { data: f('transferFrom', ME, THIEF, 700n * E18), told: told([700n * E18, '700'], [1700n * E18, '1,700']) },
    "a move of somebody else's": { data: f('transferFrom', THIEF, ROUTER, 9000n * E18), told: new RegExp(`ほかのアドレスの ${of(9000n * E18, '9,000')}`) },
    'an allowance': { data: f('approve', ROUTER, 500n * E18), told: told([500n * E18, '500'], [800n * E18, '800']) },
    'more of it': { data: f('increaseAllowance', ROUTER, 300n * E18), told: told([300n * E18, '300'], [800n * E18, '800'], [500n * E18, '500']) },
    // (Of an amount that is no token's nothing is taken back: it may be the NFT number 0.)
    'taken back': { data: f('approve', ROUTER, 0n), told: token ? null : told([0n, '0']) },
    'an NFT': { data: f('safeTransferFrom', ME, THIEF, 777n), told: /NFT（777 番）|NFT \d 種類/ },
    'a collection': { data: f('setApprovalForAll', ROUTER, true), told: /NFT を全部/ },
    take: PARTS.take,
    'an owner': PARTS['an owner'],
  };
}
/** The same of every two calls at a contract that the wallet does not know, either first. */
export function questionElsewhere(asked: () => string) {
  test.each(Object.entries(ELSEWHERE))(
    'at %s: every two calls in a multicall',
    async (_name, { to, of }) => {
      setHoldings('above 0', 18);
      const parts = partsAt(of);
      const faults: string[] = [];
      for (const one of Object.keys(parts)) {
        faults.push(...(await faultsOfParts(asked, [one], 0n, parts, to, to === BROKEN)));
        for (const other of Object.keys(parts)) if (other !== one) faults.push(...(await faultsOfParts(asked, [one, other], 0n, parts, to, to === BROKEN)));
      }
      expect(faults).toEqual([]);
    },
    120_000,
  );
}

/** What gives somebody something, and to whom: by the order that a site chooses, a friend of the owner's or the owner may stand first. */
const GIVES: Record<string, (to: Address) => Hex> = {
  'an allowance': (to) => f('approve', to, 500n * E18),
  'more of it': (to) => f('increaseAllowance', to, 300n * E18),
  'all of a token': (to) => f('approve', to, MAX),
  'by Permit2': (to) => encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [USDC, to, 100_000_000n, Number(SOON)] }),
  'a collection': (to) => f('setApprovalForAll', to, true),
  take: (to) => f('setAuthorization', to, true),
  'take over': (to) => f('setWithdrawalAddress', ME, to, true),
  borrow: (to) => f('approveDelegation', to, MAX),
  entrust: (to) => f('delegateTo', to, { signature: '0x', expiry: 0n }, hash),
  rewards: (to) => f('setClaimerFor', to),
  'what was let': (to) => f('registerAllowedOrderSigner', to, true),
  'tokens that were let': (to) => f('ship', to, '0x', [JPYC], [900n * E18]),
  'an owner': (to) => f('transferOwnership', to),
  'an admin': (to) => f('grantRole', `0x${'00'.repeat(32)}`, to),
  'a payout address': (to) => f('setPayout', to),
};
const FRIEND = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
/** A line of a sheet that is an address: whole in one, by fours in two (this is the first), or by its ends. (The account that signs is by its ends, above them all.) */
const NAMES = /^0x[0-9a-fA-F]{4}(?: |[0-9a-fA-F]{36}$)/;
/**
 * Whatever a site gives a friend of the owner's, or the owner, before or after it: a stranger who gets something is named
 * by the question, and is on the sheet as it opens; and where both get the same, the stranger stands first there.
 */
export function questionStrangers(asked: () => string, part: number, of: number) {
  const others = { 'a friend': FRIEND, 'the account that signs': ME };
  test.each(Object.keys(GIVES).filter((_, i) => i % of === part))(
    '%s for a stranger, and something for a friend or the owner',
    async (one) => {
      setHoldings('above 0', 18);
      Object.assign(sources, { contacts: [{ id: 'c', address: FRIEND, name: 'Friend', icon: 'user', color: 'blue', trusted: true, createdAt: 0 }], own: [{ address: ME, name: 'Main' }] });
      const faults: string[] = [];
      for (const [who, to] of Object.entries(others)) {
        for (const [name, give] of Object.entries(GIVES)) {
          const both = [give(to), GIVES[one](THIEF)];
          for (const calls of one === name ? [both, [...both].reverse()] : [both]) {
            const x = await drawn(read(JPYC, multi(...calls)), true, seen());
            const [question, first] = [asked(), x.closed.find((l) => NAMES.test(l) && l !== '0x7099 ・・ 79C8') ?? ''];
            const found = [
              ...(question.includes('0xBAd0…0Bad') ? [] : ['the stranger is not in the question']),
              ...(x.closed.some((l) => l.startsWith('0xBAd0')) ? [] : ['the stranger is not on the sheet as it opens']),
              ...(one === name && !first.startsWith('0xBAd0') ? ['the stranger does not stand first'] : []),
              // (A contract that is handed to the owner is: in a sentence of its own.)
              ...(/0x7099…79C8.*0xBAd0/.test(question) ? ['the account that signs is named before the stranger'] : []),
            ];
            faults.push(...found.map((l) => `[${name} for ${who}, ${one} for a stranger] ${l}\n      ${question}\n      ${JSON.stringify(x.closed)}`));
          }
        }
      }
      Object.assign(sources, { contacts: [], own: [] });
      expect(faults).toEqual([]);
    },
    120_000,
  );
}

/** Those who may stand beside each other: strangers, one who only looks like the friend, and the friend. */
const PEOPLE: Record<string, Address> = { 'a stranger': THIEF, 'another one': ROUTER, 'one who looks like a friend': getAddress('0x90f700000000000000000000000000000000b906'), 'the friend': FRIEND };
/** The first one who is named on a sheet below its title, or in a question: whole, or by their ends. */
const firstOnSheet = (closed: string[]): string => {
  const at = closed.findIndex((l, i) => i > 0 && NAMES.test(l) && l !== '0x7099 ・・ 79C8');
  return at < 0 ? '' : closed[at].includes('・・') ? closed[at].replace(' ・・ ', '…') : closed[at].length === 42 ? closed[at] : `${closed[at]}${closed[at + 1]}`.replace(/ /g, '');
};
const firstAsked = (question: string): string => /0x[0-9a-fA-F]{40}|0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}/.exec(question)?.[0] ?? '';
/**
 * Whoever gets something by two calls of one kind, in either order: the question names first whoever stands first on the
 * sheet. (One rule in two places: weigh.ts and lead.ts for the sheet, requestFlow.ts for the question.)
 */
export function questionFirst(asked: () => string) {
  const all: Record<string, (to: Address) => Hex> = { ...GIVES, 'paid out': (to) => f('redeem', 1000n * E18, to, ME), 'so much of a loan': (to) => f('approveDelegation', to, to === ROUTER ? 700n * E18 : 5n * E18) };
  // (Each a number of its own: none is more than another.)
  const number = (to: Address) => f('approve', to, BigInt(5 + Object.values(PEOPLE).indexOf(to)));
  const kinds: [string, Address, (to: Address) => Hex][] = [...Object.entries(all).map(([name, give]): [string, Address, (to: Address) => Hex] => [name, JPYC, give]), ['an NFT by its number', COLLECTION, number], ['a number at a contract that is not read', BROKEN, number]];
  test.each(kinds)(
    '%s, for two people',
    async (_name, contract, give) => {
      setHoldings('above 0', 18);
      Object.assign(sources, { contacts: [{ id: 'c', address: FRIEND, name: 'Friend', icon: 'user', color: 'blue', trusted: true, createdAt: 0 }], own: [{ address: ME, name: 'Main' }] });
      const faults: string[] = [];
      for (const [one, a] of Object.entries(PEOPLE)) {
        for (const [other, b] of Object.entries(PEOPLE)) {
          if (one === other) continue;
          const { closed } = await drawn(read(contract, multi(give(a), give(b))), true, seen());
          const [question, sheet] = [firstAsked(asked()), firstOnSheet(closed)];
          const same = sheet.toLowerCase() === question.toLowerCase() || (sheet.length === 42 && `${sheet.slice(0, 6)}…${sheet.slice(-4)}`.toLowerCase() === question.toLowerCase());
          if (!sheet || !question || !same) faults.push(`[${one}, then ${other}] ${sheet} on the sheet, and asked: ${asked()}\n      ${JSON.stringify(closed)}`);
        }
      }
      Object.assign(sources, { contacts: [], own: [] });
      expect(faults).toEqual([]);
    },
    120_000,
  );
}

/** And of three to five of them, with coin and without, in an order that is mixed but always the same. */
export function questionMixes(asked: () => string, mixes: number, from = 20261224) {
  test('three to five calls in a multicall, mixed', async () => {
    let seed = from;
    // (Mulberry32: every run draws the same.)
    const next = (n: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) % n;
    };
    const faults: string[] = [];
    setHoldings('above 0', 18);
    for (let i = 0; i < mixes; i++) {
      const left = Object.keys(PARTS);
      const names = Array.from({ length: 3 + (i % 3) }, () => left.splice(next(left.length), 1)[0]);
      faults.push(...(await faultsOfParts(asked, names, i % 4 ? 0n : E18 / 2n)));
    }
    expect(faults).toEqual([]);
  }, 180_000);
}

/**
 * Whether a request is still of its kind with coin besides. An allowance is refused before any sheet (D42), and a send or a
 * move is a call shaped like one (audit A4-H1). In a call that someone else carries out the app reads no coin beside an
 * allowance. (Coin at the contract that moves a stake is its fee.)
 */
function takesCoin(kind: Kind, wrapName: string, decoded: Decoded): boolean {
  const inner = decoded.kind === 'meta-tx' ? decoded.inner : decoded;
  const refused = wrapName === 'alone' && allowanceWithCoin({ to: kind.to, data: kind.data, value: E18 });
  return !(refused || inner?.kind === 'approve' || inner?.kind === 'approve-all' || (inner?.kind === 'contract-call' && inner.tokenShaped));
}

/** Which of the kinds a file draws: every `of`-th, from `part`. */
export function requestTable(part: number, of: number) {
  const mine = Object.entries(KINDS).filter((_, i) => i % of === part);
  describe.each(mine)('%s', (_name, kind) => {
    test.each(Object.entries(WRAPS))(
      '%s',
      async (wrapName, wrap) => {
        const faults: string[] = [];
        for (const coin of [0n, E18 / 2n]) {
          const decoded = wrap.of(kind.to, kind.data, coin);
          if (coin && !takesCoin(kind, wrapName, decoded)) continue;
          const tried = wrap.isTransaction && isTried(decoded);
          const asks = asksOf(decoded, NETWORKS.ethereum).length > 0;
          let red: boolean | null = null;
          for (const state of asks ? READS : (['not known'] as const)) {
            for (const trial of tried ? Object.keys(TRIALS) : ['left out']) {
              setHoldings(state, kind.unit ?? 18);
              const is = tried ? trialOf(trial, kind, coin) : undefined;
              const sheet = await drawn(decoded, wrap.isTransaction, is);
              const isRed = sheet.closed.includes('スワイプで許可する');
              red ??= isRed;
              const found = faultsOf({ kind, wrap, state, trial, is, coin, decoded, asks }, sheet);
              if (isRed !== red) found.push('its colour changed');
              faults.push(...found.map((x) => `[${state}, ${tried ? trial : 'not a call that is tried'}${coin ? ', with coin' : ''}] ${x}`));
            }
          }
        }
        expect(faults).toEqual([]);
      },
      120_000,
    );
  });
}
