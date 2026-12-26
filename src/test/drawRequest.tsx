/**
 * A site's request on its sheet, for the tests of what that says of amounts (the owner's decisions D7 and D8 of
 * 2026-12-24): calls as sites encode them, read as the app reads them, and the words that are drawn. With the stand-ins
 * of requestMocks.ts, which a test file has to take itself.
 */
import { act, cleanup, fireEvent, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from 'viem';

import { FEE_OVER } from '@/components/browser/Fees';
import { RequestSheet, type SheetRequest } from '@/components/browser/RequestSheet';
import { NETWORKS } from '@/core/chain/networks';
import type { Flow, Trial } from '@/core/chain/trial';
import { decodeTransaction, decodeTypedData, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { shortAddress } from '@/core/extensions/describe';
import { renderWithTheme } from '@/test/render';

import { LISTED, sources } from './requestMocks';
import { ME, SOON } from './signatures';

export { ME, permit, permitBatch, PERMIT2, permitSingle, signed, SOON } from './signatures';

// Public development addresses, public contracts and made-up ones, no real funds.
export const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
export const BROKEN = getAddress('0x000000000000000000000000000000000000dEaD');
export const POOL = getAddress('0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2');
export const ROUTER = getAddress('0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af');
export const PORTAL = getAddress('0x49048044D57e1C92A77f79988d21Fa8fAF74E97e');
export const DEBT = getAddress('0x72E95b8931767C79bA4EeE721354d6E99a61D004');
export const SERVICE = getAddress('0x5e4e65926BA27467555EB562121fac00D24E9dD2');
export const STAKES = getAddress('0x0000BBdDc7CE488642fb579F8B00f3a590007251');
export const { JPYC, USDC, WETH, DAI } = LISTED;
export const E18 = 10n ** 18n;
export const MAX = 2n ** 256n - 1n;

const abi = parseAbi([
  'function transfer(address,uint256)',
  'function approve(address,uint256)',
  'function increaseAllowance(address,uint256)',
  'function transferFrom(address,address,uint256)',
  'function safeTransferFrom(address,address,uint256)',
  'function setApprovalForAll(address,bool)',
  'function multicall(bytes[] data)',
  'function claim()',
  'function transferOwnership(address)',
  'function renounceOwnership()',
  'function grantRole(bytes32,address)',
  'function setPayout(address)',
  'function redeem(uint256 shares, address receiver, address owner)',
  'function withdraw(address asset, uint256 amount, address to)',
  'function execute(bytes commands, bytes[] inputs, uint256 deadline)',
  'function allow(address,bool)',
  'function setAuthorization(address,bool)',
  'function setAccountOperator(address,address,bool)',
  'function approveDelegation(address,uint256)',
  'function delegateTo(address, (bytes signature, uint256 expiry) approval, bytes32 salt)',
  'function setClaimerFor(address)',
  'function setWithdrawalAddress(address,address,bool)',
  'function registerAllowedOrderSigner(address,bool)',
  'function ship(address to, bytes rules, address[] tokens, uint256[] amounts)',
  'function setPreSignature(bytes,bool)',
  'function updateAtomicRequest(address token, address wanted, (uint64 until, uint88 price, uint96 amount, bool solving) order)',
  'function approveHash(bytes32)',
  'function depositTransaction(address to, uint256 value, uint64 gas, bool create, bytes data)',
]);
export const permit2Abi = parseAbi(['function approve(address,address,uint160,uint48)']);
export const f = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
export const multi = (...calls: Hex[]) => f('multicall', calls as never);
export const hash = `0x${'07'.repeat(32)}` as Hex;

export const flow = (token: Address | null, symbol: string, amount: bigint, decimals = 18, also: Partial<Flow> = {}): Flow => ({ token, symbol, decimals, amount, listed: true, ...also });

/** A site's transaction, as the app reads it for the owner. */
export const read = (to: Address, data: Hex, value = 0n): Decoded => withPayee(decodeTransaction({ to, data, value }), { to, data, value: value.toString() }, ME);
const word = (name: string, type = 'uint256') => ({ name, type });
/** The same call, signed for anyone to carry out in the owner's name. */
export const carried = (to: Address, data: Hex, value = 0n): Decoded =>
  decodeTypedData(
    {
      types: { ForwardRequest: [word('from', 'address'), word('to', 'address'), word('value'), word('gas'), word('nonce'), word('deadline', 'uint48'), word('data', 'bytes')] },
      primaryType: 'ForwardRequest',
      domain: { name: 'X', version: '1', chainId: 1, verifyingContract: SERVICE },
      message: { from: ME, to, value: value.toString(), gas: '1', nonce: '0', deadline: SOON.toString(), data },
    },
    { self: ME },
  );

/** What trying a transaction showed. */
export const seen = (t: Partial<Extract<Trial, { kind: 'seen' }>> = {}): Trial => ({ kind: 'seen', out: [], in: [], nftsOut: [], nftsIn: [], ...t });

type Node = string | { type?: string; props?: Record<string, unknown>; children?: Node[] | null };
/** The words of a sheet, line by line. */
export function linesOf(n: Node | Node[] | null): string[] {
  if (!n) return [];
  if (typeof n === 'string') return [n];
  if (Array.isArray(n)) return n.flatMap(linesOf);
  const inside = (n.children ?? []).flatMap(linesOf);
  return n.type === 'Text' ? [inside.join('')] : inside;
}

/** The label of what the site takes: beside it, on the next line, how much (D22; what that says: siteFee.d22.test.tsx). */
const SITE_FEE = 'Webサイト';
/** What every sheet has, whatever it asks: who asks, the account, the network, what that and the site take, and the button that says no. */
const FRAME = new Set(['app.example からの依頼', 'Main', shortAddress(ME), 'ネットワーク', 'Ethereum', 'ことわる', 'くわしく見る', 'くわしく見る・上限を決める', 'とじる', '手数料', SITE_FEE]);
/** The words of a sheet that are about this request alone, its swipe with them: 「スワイプで許可する」 on a red one, 「スワイプで実行する」 on a blue. */
export const bodyOf = (lines: readonly string[]): string[] => lines.filter((l, i) => !FRAME.has(l) && !/^約 /.test(l) && lines[i - 1] !== SITE_FEE);
/** What くわしく見る adds, as its rows: a label and what it says. They stand below the fees; of a signature, above the first button. */
export const detailsOf = ({ closed, open }: { closed: string[]; open: string[] }): [string, string][] => {
  const fee = open.includes(SITE_FEE) ? SITE_FEE : '手数料';
  const row = open.indexOf(fee);
  const from = row < 0 ? 0 : row + (open[row + 2] === FEE_OVER ? 3 : 2);
  const rows = open.slice(from || closed.findIndex((l) => l === 'ことわる' || l.startsWith('スワイプで')), open.indexOf('ことわる'));
  return rows.flatMap((l, i): [string, string][] => (i % 2 ? [[rows[i - 1], l]] : []));
};
/** The large, coloured words in the title. */
export function largeOf(n: Node | Node[] | null): string[] {
  if (!n || typeof n === 'string') return [];
  if (Array.isArray(n)) return n.flatMap(largeOf);
  if (n.type === 'Text') return n.props?.accessibilityRole === 'header' ? (n.children ?? []).filter((x) => typeof x !== 'string').flatMap(linesOf) : [];
  return (n.children ?? []).flatMap(largeOf);
}

/** That how much is not known, of the request as a whole: said once. */
const HOW_MUCH = /いくら出ていくかは分かりません|どれだけ届くのかは読めません|いくら動くかは分かりません/;

/** Whether this ends with the name of somebody the owner knows, or with what a look-alike warning calls one (likeLabel). */
const isNamed = (before: string): boolean =>
  /(?:」|前に送ったアドレス|もう一つのアドレス|あずかる仕組み）)$/.test(before) || [...sources.contacts, ...(sources.own as { name: string }[])].some((x) => before.endsWith(x.name));

/** An address by fours stands in two lines (groupedLines): read as one. */
const joined = (all: readonly string[]): string[] =>
  all.flatMap((l, i) => (/^0x[0-9a-fA-F]{4}(?: [0-9a-fA-F]{4}){4}$/.test(l) ? [`${l} ${all[i + 1] ?? ''}`] : /^[0-9a-fA-F]{4}(?: [0-9a-fA-F]{4}){4}$/.test(l) ? [] : [l]));
/**
 * What stands twice: an amount, a sentence, an address (whole twice, by fours or in one piece; or whole and by its ends).
 * The list of the calls in a multicall names each of them by an earlier decision (audit A4-I26): left out, as the fee is.
 */
export function twice(sheetLines: readonly string[]): string[] {
  const all = joined(sheetLines);
  const lines = all.filter((l, i) => !/^操作 [\d-]+$/.test(all[i - 1] ?? '') && !/^約 /.test(l));
  const seenOnce = new Set<string>();
  const found: string[] = [];
  const once = (what: string, name = what) => (seenOnce.has(what) ? found.push(name) : seenOnce.add(what));
  const tight = (a: string) => a.replace(/[ ・]/g, '').toLowerCase();
  const byEnds = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const byFours = lines.flatMap((l) => l.match(/0x[0-9a-fA-F]{4}(?: [0-9a-fA-F]{4})+/g) ?? []).map(tight);
  const wholes = [...byFours, ...lines.flatMap((l) => l.match(/0x[0-9a-fA-F]{40,}/g) ?? []).map(tight)];
  // (Of two with the same ends, one may be whole in a sentence besides, where anybody else is by their ends.)
  const besides = new Set(lines.flatMap((l) => (/^0x\S+(?:\n|$)/.test(l) ? [] : (l.match(/0x[0-9a-fA-F]{40,}/g) ?? []))).map(tight).filter((a) => wholes.some((b) => b !== a && byEnds(b) === byEnds(a))));
  for (const a of wholes) if (!besides.delete(a)) once(a, byEnds(a));
  for (const [at, line] of lines.entries()) {
    // One who is whole, by the ends besides. (But of two with the same ends, the name right before them says which is
    // meant; and in a sentence, the ends say which of several who stand above by fours: what each of them gets by a
    // request inside this one. A title has whom something is moved from by the ends alone, whoever else has them.)
    for (const a of line.match(/0x[0-9a-fA-F]{4} ・・ [0-9a-fA-F]{4}/g) ?? []) {
      const who = [...new Set(wholes)].filter((x) => byEnds(x) === byEnds(tight(a)));
      const before = (line === a ? (lines[at - 1] ?? '') : line.slice(0, line.indexOf(a))).trimEnd();
      const tells = who.length > 1 ? isNamed(before) || line.endsWith('か？') : !line.endsWith(a) && byFours.length > 1 && byFours.includes(who[0]);
      if (who.length && !tells) found.push(byEnds(tight(a)));
      else once(byEnds(tight(a)));
    }
    for (const [amount] of line.matchAll(/(?<![\d.,])\d[\d,]*(?:\.\d+)? (?:[A-Za-z]{2,}|個)/g)) once(amount);
    for (const [, held] of line.matchAll(/を全部（今は ([\d,.]+)/g)) once(`今は ${held}`);
    for (const sentence of line.split(/(?<=。)/)) if (sentence.length > 7 && sentence.endsWith('。')) once(sentence.trim());
  }
  const unknown = lines.flatMap((l) => l.split(/(?<=。)/)).filter((s) => HOW_MUCH.test(s));
  return [...found, ...(unknown.length > 1 ? [`not known, ${unknown.length} times: ${unknown.join(' / ')}`] : [])];
}

const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const signer = { name: 'Main', address: ME, icon: 'user', color: 'blue' } as const;
type Sign = Extract<SheetRequest, { kind: 'sign' }>;
/** A request as the browser hands it to the sheet. */
export const requestOf = (decoded: Decoded, isTransaction: boolean, trial?: Trial | null, more: Partial<Sign> = {}): Sign => ({
  kind: 'sign',
  host: 'app.example',
  self: ME,
  signer,
  decoded,
  isTransaction,
  fee: isTransaction ? fee : null,
  feeSymbol: 'ETH',
  ...(trial === undefined ? null : { trial }),
  ...more,
});
export const sheet = (request: SheetRequest | null, requestKey = 1, more: Partial<ComponentProps<typeof RequestSheet>> = {}) => (
  <RequestSheet request={request} requestKey={requestKey} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} {...more} />
);
/** The words on the screen now, line by line. */
export const wordsNow = (): string[] => linesOf(screen.toJSON() as never);
export async function openDetails(): Promise<void> {
  const more = screen.queryByText(/^くわしく見る/);
  if (more) await act(async () => void fireEvent.press(more));
}
/** Draws one sheet: its words as it opens, and with くわしく見る open; and the large ones in its title. */
export async function drawn(decoded: Decoded, isTransaction: boolean, trial?: Trial | null, more?: Partial<Sign>): Promise<{ closed: string[]; open: string[]; large: string[] }> {
  await renderWithTheme(sheet(requestOf(decoded, isTransaction, trial, more)));
  await act(async () => {});
  const [closed, large] = [wordsNow(), largeOf(screen.toJSON() as never)];
  await openDetails();
  const open = wordsNow();
  await cleanup();
  return { closed, open, large };
}
