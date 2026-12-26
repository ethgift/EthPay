/**
 * D22 (the owner's decision of 2026-12-25): the sheet of a site's transaction has two fees under one heading, what the
 * network takes and what the site takes. Up to 1 % the sheet stays blue; past it the site's row is red, under it
 * 「サイトの手数料が1%を超えています。」, and so is the sheet. (A service's 0.25 % was red with the words of a call that takes
 * everything, audit A4-J54, and then with a sentence of its own.) How much a call says that is: decode's siteFee.d22.test.ts.
 */
import { act, cleanup, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { concatHex, encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, numberToHex, parseAbi, parseAbiParameters, zeroAddress, type Address, type Hex } from 'viem';

import { FEE_OVER } from '@/components/browser/Fees';
import type { Trial } from '@/core/chain/trial';
import type { Decoded } from '@/core/decode/decode';
import { setLanguage, t } from '@/i18n';
import { bodyOf, detailsOf, drawn, E18, f, flow, JPYC, ME, permit, PORTAL, read, requestOf, ROUTER, seen, SERVICE as CLAIMS, sheet, THIEF, twice, USDC, WETH, wordsNow } from '@/test/drawRequest';
import { renderWithTheme } from '@/test/render';
import { has, nobodySays, sources } from '@/test/requestMocks';
import { confirmQuestion } from '@/wallet/requestFlow';

import { PAYEE_WARNING } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

/** Made-up services that take a fee. */
const [SERVICE, OTHER] = ['0xfee5000000000000000000000000000000000001', '0xfee6000000000000000000000000000000000002'].map((a) => getAddress(a));
const HERE = numberToHex(2, { size: 20 });
const SENDER = numberToHex(1, { size: 20 });
const RED = 'スワイプで許可する';
const BLUE = 'スワイプで実行する';
/** 1 % of a trade, and a hundredth of that, on the router's own scale. */
const PERCENT = E18 / 100n;
const BIP = PERCENT / 100n;

const enc = (types: string, values: unknown[]) => encodeAbiParameters(parseAbiParameters(types as never) as never, values as never) as Hex;
const three = (a: Hex, b: Hex, c: bigint) => enc('address, address, uint256', [a, b, c]);
type Step = [Hex, Hex];
const take = (share: bigint, to: Address = SERVICE, token: Hex = JPYC): Step => ['0x07', three(token, to, share)];
const send = (to: Address, amount: bigint): Step => ['0x05', three(JPYC, to, amount)];
/** WETH for JPYC at Uniswap: bought onto the router, `steps`, and what is left to the owner. */
const swap = (...steps: Step[]): Decoded => {
  const all: Step[] = [
    ['0x00', enc('address, uint256, uint256, bytes, bool', [HERE, E18, 1n, encodePacked(['address', 'uint24', 'address'], [WETH, 500, JPYC]), true])],
    ...steps,
    ['0x04', three(JPYC, SENDER, 1n)],
  ];
  return read(ROUTER, f('execute', concatHex(all.map(([c]) => c)), all.map(([, x]) => x), 9999999999n));
};
const jpyc = (tenths: bigint) => flow(JPYC, 'JPYC', (tenths * E18) / 10n);
const usdc = (n: bigint) => flow(USDC, 'USDC', n * 10n ** 6n, 6);
/** A WETH out, 14,962.5 JPYC in, and the fee. */
const tried = (...fee: ReturnType<typeof flow>[]): Trial => seen({ out: [flow(WETH, 'WETH', E18)], in: [jpyc(149_625n)], ...(fee.length ? { fee } : null) });

/** What stands in the site's row, and whether the red sentence is under it. */
const rowOf = (lines: readonly string[]): [string, boolean] => {
  const at = lines.indexOf('Webサイト');
  expect(lines.slice(at - 4, at - 1)).toEqual(['Ethereum', '手数料', 'ネットワーク']);
  return [lines[at + 1], lines[at + 2] === FEE_OVER];
};
const swipeOf = (lines: readonly string[]) => lines.find((l) => l.startsWith('スワイプで'));
const ask = (d: Decoded, said?: object) => confirmQuestion({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'サイトの依頼を確認します。', self: ME, ...(said ? { said } : null) });

beforeEach(() => {
  Object.assign(has, nobodySays());
  sources.contacts = [];
});
afterEach(() => act(() => setLanguage('ja')));

describe('D22: what stands in the site’s row', () => {
  it.each<[string, Decoded, Trial | null | undefined, string, boolean]>([
    ['the share alone, where it was not tried', swap(take(25n * BIP)), undefined, '0.25%', false],
    ['nor yet', swap(take(25n * BIP)), null, '0.25%', false],
    ['or nobody could', swap(take(25n * BIP)), { kind: 'unknown' }, '0.25%', false],
    ['how much that is, by trying it', swap(take(25n * BIP)), tried(jpyc(375n)), '約 37.5 JPYC（0.25%）', false],
    ['of several tokens', swap(take(25n * BIP), take(5n * BIP, SERVICE, USDC)), tried(jpyc(375n), usdc(2n)), '約 37.5 JPYC、2 USDC（0.3%）', false],
    ['of the coin', swap(take(25n * BIP)), tried(flow(null, 'ETH', E18 / 400n)), '約 0.0025 ETH（0.25%）', false],
    ['too little to be written: never nothing', swap(take(1n)), tried(jpyc(1n)), '約 0.1 JPYC（0.01%）', false],
    ['one percent', swap(take(PERCENT)), undefined, '1%', false],
    ['the least more than that: rounded up, and red', swap(take(PERCENT + 1n)), undefined, '1.01%', true],
    ['three percent', swap(take(3n * PERCENT)), tried(jpyc(4_500n)), '約 450 JPYC（3%）', true],
    ['several together', swap(take(60n * BIP), take(60n * BIP, OTHER)), undefined, '1.2%', true],
    ['past five', swap(take(30n * PERCENT)), undefined, '30%', true],
    // (The second takes its part of what the first has left: a fiftieth is the owner's.)
    ['two that would be more than all of it', swap(take(80n * PERCENT), take(90n * PERCENT, OTHER)), undefined, '98%', true],
    ['nobody takes one', swap(), tried(), 'なし', false],
    ['a send', read(THIEF, '0x', E18), undefined, 'なし', false],
    ['an allowance', read(USDC, f('approve', THIEF, 5n)), undefined, 'なし', false],
    ['a contract that nobody has read', read(CLAIMS, f('claim')), seen({ out: [usdc(5n)] }), '分かりません', false],
    ['an exchange’s call that is not read', read(ROUTER, '0x12345678'), undefined, '分かりません', false],
  ])('%s', async (_, d, trial, text, over) => {
    const x = await drawn(d, true, trial);
    expect(rowOf(x.closed)).toEqual([text, over]);
    expect(rowOf(x.open)).toEqual([text, over]);
    expect(twice(x.open)).toEqual([]);
  });

  it('while the app still asks the chain about the request, that nobody takes one is not said: it may come out as not known', async () => {
    const [none, some, unread] = await Promise.all([swap(), swap(take(25n * BIP)), read(CLAIMS, f('claim'))]);
    const says = async (d: Decoded, reading: boolean) => rowOf((await drawn(d, true, undefined, { reading })).closed);
    expect([await says(none, true), await says(none, false)]).toEqual([['見積もっています', false], ['なし', false]]);
    // What it knows it says at once.
    for (const reading of [true, false]) expect([await says(some, reading), await says(unread, reading)]).toEqual([['0.25%', false], ['分かりません', false]]);
  });

  it('a send that hands its receiver data, which nobody has read: not known', async () => {
    const abi = parseAbi(['function transferAndCall(address to, uint256 amount, bytes data)']);
    const says = async (data: Hex) => rowOf((await drawn(read(USDC, encodeFunctionData({ abi, args: [THIEF, 5_000_000n, data] })), true)).closed);
    expect([await says('0x12345678'), await says('0x')]).toEqual([['分かりません', false], ['なし', false]]);
  });

  it('of what a call has another network do, what is taken there; who gets it in くわしく見る, or past 5 % whole on the sheet', async () => {
    const [URB, USDB, WETHB] = ['0x6ff5693b99212da76ad316178a184ab56d299b43', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', '0x4200000000000000000000000000000000000006'].map((a) => getAddress(a));
    const there = (share: bigint) => {
      const inner = f('execute', '0x000704', [enc('address, uint256, uint256, bytes, bool', [HERE, 100_000000n, 1n, encodePacked(['address', 'uint24', 'address'], [USDB, 500, WETHB]), true]), three(WETHB, SERVICE, share), three(WETHB, SENDER, 1n)], 9999999999n);
      return read(PORTAL, f('depositTransaction', URB, 0n, 1_000_000n, false, inner));
    };
    for (const [share, text, over, payout] of [[25n * BIP, '0.25%', false, false], [3n * PERCENT, '3%', true, false], [6n * PERCENT, '6%', true, true]] as const) {
      const x = await drawn(there(share), true);
      // (Red in any case: it is done on another network.)
      expect([rowOf(x.closed), swipeOf(x.closed)]).toEqual([[text, over], RED]);
      const inDetails = detailsOf(x).filter(([, v]) => v === SERVICE).map(([k]) => k);
      // Up to 5 % no other sheet has it either, nor does the question name them (audit A4-J283).
      expect([inDetails, x.closed.join('').replace(/\s/g, '').includes(SERVICE)]).toEqual(payout ? [[], true] : [['手数料の受け取り先'], false]);
      expect(twice(x.open)).toEqual([]);
      const acts = 'Base にあるあなたのお金やトークンを動かす操作をします。';
      expect(ask(there(share))).toBe(payout ? `${acts}相手は 0xfeE5…0001 です。` : over ? `${acts}サイトの手数料が 3% かかります。` : acts);
    }
    // One that only looks like somebody the owner knows stands whole all the same, for what they are.
    sources.contacts = [{ id: 'c1', address: getAddress(`0xfee5${'7'.repeat(32)}0001`), name: 'たろう', icon: 'user', color: 'blue', trusted: true, createdAt: 1 }];
    const alike = await drawn(there(3n * PERCENT), true);
    expect(alike.closed).toContain('手数料の受け取り先');
    expect([alike.closed.join(' ').includes('たろう'), detailsOf(alike).flat().includes(SERVICE), twice(alike.open)]).toEqual([true, false, []]);
  });

  it('who takes it and gets something else there too is called by both (audit A4-J287)', async () => {
    const [R02, USDB, WETHB] = ['0x13f4EA83D0bd40E75C8222255bc855a974568Dd4', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', '0x4200000000000000000000000000000000000006'].map((a) => getAddress(a));
    const abi = parseAbi([
      'function exactInputSingle((address,address,uint24,address,uint256,uint256,uint160)) payable',
      'function sweepTokenWithFee(address,uint256,address,uint256,address) payable',
    ]);
    const swapped = encodeFunctionData({ abi, functionName: 'exactInputSingle', args: [[USDB, WETHB, 500, HERE, 100_000000n, 1n, 0n]] });
    const feeTo = (to: Address, bips: bigint, rest: Address) => encodeFunctionData({ abi, functionName: 'sweepTokenWithFee', args: [WETHB, 1n, rest, bips, to] });
    const there = (...more: Hex[]) => read(PORTAL, f('depositTransaction', R02, 0n, 1_000_000n, false, f('multicall', [swapped, feeTo(SERVICE, 300n, ME), ...more])));
    const rows = async (d: Decoded) => {
      const x = await drawn(d, true);
      expect([rowOf(x.closed)[0], twice(x.open)]).toEqual(['3%', []]);
      const label = x.closed.find((l) => l.includes('手数料の受け取り先'));
      return [label, detailsOf(x).filter(([k]) => k.startsWith('手数料の受け取り先')).map(([, v]) => v)];
    };
    expect(await rows(there(f('approve', SERVICE, 5n)))).toEqual(['手数料の受け取り先、使えるようになる相手', []]);
    // One who only takes the fee stands in くわしく見る alone, and one who only gets something else is no taker of it.
    expect(await rows(there(f('approve', OTHER, 5n)))).toEqual([undefined, [SERVICE]]);
    expect(await rows(there())).toEqual([undefined, [SERVICE]]);
  });

  // Some languages have one word for whom something is sent to and for who receives, by which it was told whether they are
  // called the fee's taker already; and one who is only sent something besides was called that in none.
  it.each(['ja', 'en', 'de', 'fr', 'it', 'zh-Hant', 'zh-Hans'] as const)('who takes it and is sent something besides is called by both, in %s too (audit A4-J292)', async (lang) => {
    await act(async () => setLanguage(lang));
    const abi = parseAbi([
      'function exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160)) payable',
      'function sweepTokenWithFee(address,uint256,address,uint256,address) payable',
    ]);
    const swapped = encodeFunctionData({ abi, functionName: 'exactInputSingle', args: [[USDC, WETH, 500, CLAIMS, 9999999999n, 100_000000n, 1n, 0n]] });
    const fee = encodeFunctionData({ abi, functionName: 'sweepTokenWithFee', args: [WETH, 1n, ME, 50n, SERVICE] });
    const takes = t('手数料の受け取り先');
    const with_ = async (...more: Hex[]) => {
      const x = await drawn(read(CLAIMS, f('multicall', [swapped, fee, ...more])), true);
      expect(twice(x.open)).toEqual([]);
      return { called: x.closed.filter((l) => l.startsWith(takes)), inDetails: detailsOf(x).filter(([k]) => k === takes).map(([, v]) => v) };
    };
    const both = [takes, t('送り先')].join(t('、'));
    expect(await with_(f('transfer', SERVICE, 5n), f('approve', SERVICE, 5n))).toEqual({ called: [[both, t('使えるようになる相手')].join(t('、'))], inDetails: [] });
    expect(await with_(f('transfer', SERVICE, 5n))).toEqual({ called: [both], inDetails: [] });
    // Somebody else who is sent something is not called that; and who only takes it stands in くわしく見る (opened in Japanese alone here).
    expect(await with_(f('transfer', OTHER, 5n))).toEqual({ called: [], inDetails: lang === 'ja' ? [SERVICE] : [] });
  });

  it('the contract that a call there runs stands in くわしく見る where the sheet names whom it pays (audit A4-J289)', async () => {
    const VAULT = getAddress('0xBeeF01735c132Ada46AA9aA4c54623cAA92A64CB');
    const at = async (to: Address) => {
      const x = await drawn(read(PORTAL, f('depositTransaction', VAULT, 0n, 1_000_000n, false, f('redeem', 1000n, to, ME))), true);
      expect(twice(x.open)).toEqual([]);
      return [['受け取り先', '実行される相手'].filter((l) => x.closed.includes(l)), detailsOf(x).filter(([k]) => k === 'コントラクト').map(([, v]) => v)];
    };
    expect(await at(OTHER)).toEqual([['受け取り先'], [VAULT]]);
    // (To the owner: the contract itself stands on the sheet, whole.)
    expect(await at(ME)).toEqual([['実行される相手'], []]);
  });

  it('no such row for a signature, which has no fee', async () => {
    const { closed } = await drawn(permit(USDC, THIEF, 5n), false);
    expect(closed).not.toContain('手数料');
    expect(closed).not.toContain('Webサイト');
  });
});

describe('D22: up to 1 % the sheet is what it is without a fee', () => {
  it('blue, with the same words and the same question; who gets it is in くわしく見る alone', async () => {
    const [without, with_] = [await drawn(swap(), true, tried()), await drawn(swap(take(PERCENT)), true, tried(jpyc(1_500n)))];
    expect(bodyOf(with_.closed)).toEqual(bodyOf(without.closed));
    expect(swipeOf(with_.closed)).toBe(BLUE);
    expect(with_.closed.join(' ')).not.toMatch(/fee5/i);
    expect(detailsOf(with_)).toEqual([...detailsOf(without), ['手数料の受け取り先', SERVICE]]);
    const leaves = { leaves: { title: '1 WETH', rest: null } };
    expect(ask(swap(take(PERCENT)), leaves)).toBe(ask(swap(), leaves));
  });

  it('several who get it: each, by a number', async () => {
    expect(detailsOf(await drawn(swap(take(25n * BIP), take(25n * BIP, OTHER)), true)).slice(-2)).toEqual([
      ['手数料の受け取り先 1', SERVICE],
      ['手数料の受け取り先 2', OTHER],
    ]);
  });
});

describe('D22: past 1 % the sheet is red for it, and says that alone', () => {
  it('the same words as without a fee, but red, and nothing of a payout', async () => {
    const d = swap(take(3n * PERCENT));
    const x = await drawn(d, true, tried(jpyc(4_500n)));
    expect(bodyOf(x.closed)).toEqual(['サイトの操作で\n1 WETH 出ていく見込みです', '入ってくる見込み', '14,962.5 JPYC', FEE_OVER, RED]);
    expect(x.closed.join(' ')).not.toMatch(/受け取り先|fee5/i);
    expect(detailsOf(x).slice(-1)).toEqual([['手数料の受け取り先', SERVICE]]);
    // In red: the row, and the sentence in its box.
    await renderWithTheme(sheet(requestOf(d, true, tried(jpyc(4_500n)))));
    await act(async () => {});
    const colour = (text: string) => screen.getByText(text, { includeHiddenElements: true }).props.style.flat().find((s: { color?: string } | null) => s?.color)?.color;
    expect(colour('Webサイト')).toBe(colour(FEE_OVER));
    expect(colour('約 450 JPYC（3%）')).toBe(colour(FEE_OVER));
    expect(colour('手数料')).not.toBe(colour(FEE_OVER));
  });

  it('what else there is to say has the box to itself', async () => {
    const d = swap(take(3n * PERCENT));
    expect(bodyOf((await drawn(d, true, { kind: 'unknown' })).closed)).toEqual(['このサイトの操作を実行しますか？', 'いくら出ていくかは分かりません。', FEE_OVER, RED]);
    const failed = bodyOf((await drawn(d, true, { kind: 'fails' })).closed);
    expect(failed.slice(1, -2).join('')).toMatch(/^送る前に試したところ、失敗しました。/);
  });

  it('the question after the swipe', () => {
    const d = swap(take(3n * PERCENT));
    expect(ask(d)).toBe('サイトの手数料が 3% かかる操作をします。');
    expect(ask(d, { leaves: { title: '1 WETH', rest: null } })).toBe('1 WETH が出ていく見込みの操作をします。サイトの手数料が 3% かかります。');
  });

  it('who gets it only looks like somebody the owner knows: whole, with that warning, as anyone', async () => {
    const friend = getAddress(`0xfee5${'7'.repeat(32)}0001`);
    sources.contacts = [{ id: 'c1', address: friend, name: 'たろう', icon: 'user', color: 'blue', trusted: true, createdAt: 1 }];
    const x = await drawn(swap(take(3n * PERCENT)), true);
    expect(x.closed).toContain('手数料の受け取り先');
    expect(x.closed.join(' ')).toMatch(/たろう/);
    expect(twice(x.open)).toEqual([]);
    expect(detailsOf(x).flat()).not.toContain(SERVICE);
  });
});

describe('D22: past 5 %, or beside somebody who receives: as any payout, and the fee’s row besides', () => {
  it('past 5 %', async () => {
    const d = swap(take(5n * PERCENT + 1n));
    const x = await drawn(d, true, tried(jpyc(7_500n)));
    expect(rowOf(x.closed)).toEqual(['約 750 JPYC（5.01%）', true]);
    expect(x.closed.filter((l) => l === PAYEE_WARNING)).toHaveLength(1);
    expect(x.closed).toContain('受け取り先');
    expect(x.closed).not.toContain('受け取り先にどれだけ届くのかは読めません。');
    expect(twice(x.open)).toEqual([]);
    expect(ask(d)).toMatch(/^受け取り先があなたではない操作をします。/);
  });

  it('a small one beside a payout: the row is not red, the sheet is', async () => {
    const x = await drawn(swap(take(25n * BIP), send(THIEF, 5n)), true);
    expect(rowOf(x.closed)).toEqual(['0.25%', false]);
    expect(swipeOf(x.closed)).toBe(RED);
    expect(x.closed.filter((l) => l === PAYEE_WARNING)).toHaveLength(1);
    expect(detailsOf(x).slice(-1)).toEqual([['手数料の受け取り先', SERVICE]]);
  });

  const HOW_MUCH = '受け取り先にどれだけ届くのかは読めません。';
  it.each([25n * BIP, 3n * PERCENT, 6n * PERCENT])('one who takes a fee (%s) and is paid something else too: that how much reaches them is not read', async (share) => {
    // Bought for them, sent to them, all that is left to them; tried or not. (What they have more of is no fee then: trial.ts.)
    const bought: Step = ['0x00', enc('address, uint256, uint256, bytes, bool', [SERVICE, E18, 1n, encodePacked(['address', 'uint24', 'address'], [WETH, 500, USDC]), true])];
    for (const more of [bought, send(SERVICE, 5n), ['0x04', three(JPYC, SERVICE, 1n)] as Step]) {
      for (const trial of [undefined, tried()]) {
        const x = await drawn(swap(take(share), more), true, trial);
        expect(x.closed.filter((l) => l === HOW_MUCH)).toHaveLength(1);
        expect(x.closed.filter((l) => l === PAYEE_WARNING)).toHaveLength(1);
        expect(x.closed).toContain('受け取り先');
        expect(twice(x.open)).toEqual([]);
      }
    }
    // Of the fee alone the row says how much.
    for (const trial of [undefined, tried()]) expect((await drawn(swap(take(share)), true, trial)).closed).not.toContain(HOW_MUCH);
  });

  it('no share of the trade: who gets it, and that the site’s fee is not known', async () => {
    // The owner's own put there first: a share of that too.
    const own: Step = ['0x02', enc('address, address, uint160', [JPYC, HERE, E18])];
    const x = await drawn(swap(own, take(BIP)), true);
    expect(rowOf(x.closed)).toEqual(['分かりません', false]);
    expect(swipeOf(x.closed)).toBe(RED);
    expect(x.closed).toEqual(expect.arrayContaining([PAYEE_WARNING, '受け取り先にどれだけ届くのかは読めません。']));
  });
});

describe('D22: at another exchange, whose functions are read and whose code nobody has', () => {
  const FORK = getAddress('0x13f4EA83D0bd40E75C8222255bc855a974568Dd4');
  const abi = parseAbi([
    'function multicall(bytes[] data)',
    'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 least, uint160 limit) p)',
    'function sweepTokenWithFee(address token, uint256 least, address recipient, uint256 feeBips, address feeRecipient)',
  ]);
  /** WETH for JPYC onto the router, and all of that to the owner but for `bips`, which go to `to`. */
  const fork = (bips: bigint, to = SERVICE): Decoded =>
    read(
      FORK,
      encodeFunctionData({
        abi,
        functionName: 'multicall',
        args: [
          [
            encodeFunctionData({ abi, functionName: 'exactInputSingle', args: [{ tokenIn: WETH, tokenOut: JPYC, fee: 500, recipient: HERE, amountIn: E18, least: 1n, limit: 0n }] }),
            encodeFunctionData({ abi, functionName: 'sweepTokenWithFee', args: [JPYC, 1n, ME, bips, to] }),
          ],
        ],
      }),
    );

  it('the share that its call names: red past 1 % as at Uniswap', async () => {
    const [one, three_] = [await drawn(fork(100n), true, tried(jpyc(1_500n))), await drawn(fork(300n), true, tried(jpyc(4_500n)))];
    expect(rowOf(one.closed)).toEqual(['約 150 JPYC（1%）', false]);
    expect(one.closed).not.toContain(PAYEE_WARNING);
    expect(rowOf(three_.closed)).toEqual(['約 450 JPYC（3%）', true]);
    expect(swipeOf(three_.closed)).toBe(RED);
    expect(three_.closed).not.toContain(PAYEE_WARNING);
    for (const x of [one, three_]) {
      expect(detailsOf(x).filter(([label]) => label === '手数料の受け取り先')).toEqual([['手数料の受け取り先', SERVICE]]);
      expect(twice(x.open)).toEqual([]);
    }
  });

  it('kept by the exchange’s own contract: red, for what is left there; its address stands once', async () => {
    const x = await drawn(fork(100n, FORK), true, tried());
    expect(rowOf(x.closed)).toEqual(['分かりません', false]);
    expect(swipeOf(x.closed)).toBe(RED);
    expect(x.closed.filter((l) => /^受け取り先があなたではない/.test(l))).toHaveLength(1);
    expect(twice(x.open)).toEqual([]);
    // (By fours, on two lines.)
    expect(x.open.join('').replace(/\s/g, '').toLowerCase().split(FORK.toLowerCase())).toHaveLength(2);
  });
});

describe('D22: what a screen reader hears', () => {
  const at = async (d: Decoded, more: Parameters<typeof requestOf>[3] = {}, trial?: Trial) => {
    await cleanup();
    await renderWithTheme(sheet(requestOf(d, true, trial, more)));
    await act(async () => {});
  };
  it('each row with the heading, which is not read by itself', async () => {
    await at(swap(take(25n * BIP)), {}, tried(jpyc(375n)));
    expect(screen.getByTestId('fee-row').props.accessibilityLabel).toMatch(/^手数料、ネットワーク、約 0\.0001 ETH/);
    expect(screen.getByTestId('site-fee').props.accessibilityLabel).toBe('手数料、Webサイト、約 37.5 JPYC（0.25%）');
    expect(screen.queryByText('手数料')).toBeNull();
    expect(screen.getByText('手数料', { includeHiddenElements: true })).toBeTruthy();
  });
  it('the network’s while it is read, and when nobody could', async () => {
    for (const more of [{ fee: null }, { fee: null, feeFailed: true }]) {
      await at(swap(), more);
      expect(screen.getByLabelText('手数料、ネットワーク')).toBeTruthy();
    }
    await at(swap(), { fee: null, feeFailed: true, feeWhy: 'この操作は失敗しそうです' });
    expect(screen.getByTestId('fee-why').props.accessibilityLabel).toBe('手数料、ネットワーク、この操作は失敗しそうです');
    // Why there is none is a sentence: it goes under the label where there is no room beside it.
    expect(StyleSheet.flatten(screen.getByTestId('fee-why').props.style)).toMatchObject({ flexWrap: 'wrap' });
  });
});

describe('D22: in every language', () => {
  it.each([
    ['en', 'Fees', 'Website', 'About 450 JPYC (3%)', 'The site’s fee is over 1%.', 'Not known', 'None'],
    ['de', 'Gebühren', 'Website', 'ca. 450 JPYC (3\u00a0%)', 'Die Gebühr der Website liegt über 1\u00a0%.', 'Nicht bekannt', 'Keine'],
    ['fr', 'Frais', 'Site web', '≈ 450 JPYC (3\u00a0%)', 'Les frais du site dépassent 1\u00a0%.', 'Inconnus', 'Aucun'],
    ['it', 'Commissioni', 'Sito web', 'Circa 450 JPYC (3%)', "La commissione del sito supera l'1%.", 'Non note', 'Nessuna'],
    ['zh-Hant', '費用', '網站', '約 450 JPYC（3%）', '網站的服務費超過 1%。', '無法得知', '無'],
    ['zh-Hans', '费用', '网站', '约 450 JPYC（3%）', '网站的服务费超过 1%。', '无法得知', '无'],
  ] as const)('%s', async (language, title, site, much, over, unknown, none) => {
    for (const [d, trial, text] of [
      [swap(take(3n * PERCENT)), tried(jpyc(4_500n)), much],
      [read(CLAIMS, f('claim')), undefined, unknown],
      [swap(), undefined, none],
    ] as const) {
      await cleanup();
      await act(async () => setLanguage(language));
      await renderWithTheme(sheet(requestOf(d, true, trial)));
      await act(async () => {});
      const lines = wordsNow();
      const row = lines.indexOf(site);
      expect(lines[row + 1]).toBe(text);
      expect(lines).toContain(title);
      expect(lines.includes(over)).toBe(text === much);
    }
  });
});

describe('zero is nobody', () => {
  it('a fee to the zero address is somebody’s all the same: it is gone from the trade', async () => {
    expect(rowOf((await drawn(swap(take(3n * PERCENT, getAddress(zeroAddress))), true)).closed)).toEqual(['3%', true]);
  });
});
