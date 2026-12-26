/**
 * What the app does not read of a request is said beside what it does read (the owner's decision D8 of 2026-12-24: how
 * much is at stake, or that it is not known). A site that puts a call it can read for a cent in front of another had
 * chosen what the sheet says of both, and a function's name alone had told that a named amount was all (the review of D8).
 */
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import type { Trial } from '@/core/chain/trial';
import { bodyOf, detailsOf, drawn, E18, f, flow, JPYC, ME, multi, POOL, read, seen, SERVICE, THIEF, twice, USDC, WETH } from '@/test/drawRequest';
import { COLLECTION, has, nobodySays } from '@/test/requestMocks';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

const RED = 'スワイプで許可する';
const BLUE = 'スワイプで実行する';
const M = 10n ** 6n;
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const THIEF_WHOLE = ['0xBAd0 0000 0000 0000 0000', '0000 0000 0000 0000 0Bad'];
const MAY_BE = '預けてある分を動かす操作や、あとから動かせる許可を出す操作のこともあります。';
const MORE = 'ほかに何がいくら出ていくかは分かりません。';
/** Aave's withdraw: 0.01 USDC to a stranger. */
const cent = f('withdraw', USDC, 10_000n, THIEF);
const OUT = '出ていく量：0.01 USDC';
/** A bridge's: the coin that is sent along, to a stranger. It names no amount itself. */
const bridge = encodeFunctionData({ abi: parseAbi(['function bridgeETHTo(address,uint32,bytes)']), args: [THIEF, 200_000, '0x'] });

beforeEach(() => void Object.assign(has, nobodySays()));
const said = async (...of: Parameters<typeof drawn>) => {
  const x = await drawn(...of);
  for (const all of [x.closed, x.open]) expect(twice(all)).toEqual([]);
  return bodyOf(x.closed);
};

describe('beside a call that pays somebody else, one that is not read is told of, however trying them ended', () => {
  const box = (n: number) => `受け取り先があなたではない操作が入っています。中身を読めない操作も ${n} 件あります。${MAY_BE}`;
  const both = read(SERVICE, multi(cent, f('claim')));
  it.each<[string, Trial, string[]]>([
    ['nothing moved', seen(), [OUT]],
    ['tokens moved between others', seen({ others: true }), [OUT, 'ほかのアドレスのあいだで、トークンが動きます。あなたが預けてある分のこともあります。']],
    ['it could not be tried', { kind: 'unknown' }, [OUT, MORE]],
    ['it failed', { kind: 'fails' }, [OUT, `送る前に試したところ、失敗しました。送っても、手数料だけがかかることがあります。うまくいった時に、${MORE}`]],
  ])('%s', async (_name, trial, more) => {
    expect(await said(both, true, trial)).toEqual(['このサイトの 2 件の操作をまとめて実行しますか？', '受け取り先', ...THIEF_WHOLE, box(1), ...more, RED]);
  });
  it('what it may do is said once, where the other names no amount and trying them showed none', async () => {
    const [title, box1] = ['このサイトの 2 件の操作をまとめて実行しますか？', '受け取り先があなたではない操作が入っています。中身を読めない操作も 1 件あります。'];
    expect(await said(read(SERVICE, multi(bridge, f('claim'))), true, seen())).toEqual([title, '受け取り先', ...THIEF_WHOLE, box1, `送る前に試したところ、今は、あなたのウォレットの残高は動きませんでした。${MAY_BE}`, RED]);
  });
  it('how many; and none where all are read', async () => {
    expect(await said(read(SERVICE, multi(cent, f('claim'), f('claim'))), true, seen())).toContain(box(2));
    expect((await said(read(SERVICE, multi(cent, cent)), true, seen())).join('\n')).not.toMatch(/読めない/);
  });
});

describe('beside a send, one that is not read is told of also where trying them showed something', () => {
  // (A site chooses that: a speck of a token that it sends along had taken the only word on such a call off the sheet.)
  const TRIED = '送る前に試した結果です。よく知っているサイトのときだけ実行してください。';
  const ONE = 'ほかに 1 件の操作もいっしょに実行します。';
  const [sends, speck] = [[f('transfer', WHO, 10_000n), f('transfer', THIEF, 20_000n)], flow(USDC, 'USDC', 1n, 6)];
  it.each<[string, Hex[], bigint, string]>([
    ['one send', [sends[0], f('claim')], 10_000n, `${ONE}その中身は読めません。`],
    ['one send, and two of them', [f('claim'), sends[0], f('claim')], 10_000n, 'ほかに 2 件の操作もいっしょに実行します。その中身は読めません。'],
    ['one send, a limited allowance, and one of them', [sends[0], f('approve', WHO, 5n * M), f('claim')], 10_000n, 'ほかに 2 件の操作もいっしょに実行します。そのうち 1 件は、中身を読めません。'],
    ['two sends', [...sends, f('claim')], 30_000n, `それぞれの額は「くわしく見る」にあります。${ONE}その中身は読めません。`],
  ])('%s', async (_name, calls, amount, box) => {
    const out = [flow(USDC, 'USDC', amount, 6)];
    for (const trial of [seen({ out, in: [speck] }), seen({ out: [flow(USDC, 'USDC', amount + M, 6)] }), seen({ out, others: true })]) {
      expect(await said(read(USDC, multi(...calls)), true, trial)).toContain(`${box}${TRIED}`);
    }
  });
  it('as before where it showed nothing else, or nobody could try them', async () => {
    const d = read(USDC, multi(sends[0], f('claim')));
    for (const trial of [seen({ out: [flow(USDC, 'USDC', 10_000n, 6)] }), { kind: 'unknown' } as const]) {
      expect(await said(d, true, trial)).toContain(`${ONE}中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。`);
    }
  });
});

describe('NFTs that somebody may move: each by its number', () => {
  const OTHERS = '使えるようになる量：NFT（222 番）';
  it.each<[string, Hex[], string]>([
    ['two that one may move', [f('approve', THIEF, 111n), f('approve', THIEF, 222n)], 'このサイトに\nNFT（111 番）を動かす許可を出しますか？'],
    ['two that two may move', [f('approve', THIEF, 111n), f('approve', SERVICE, 222n)], 'このサイトに\nNFT（111 番）を動かす許可を出しますか？'],
    ['one that goes, and one that may be moved', [f('safeTransferFrom', ME, THIEF, 111n), f('approve', THIEF, 222n)], 'NFT（111 番） を送りますか？'],
  ])('%s', async (_name, calls, title) => {
    const lines = await said(read(COLLECTION, multi(...calls)), true);
    expect(lines[0]).toBe(title);
    expect(lines).toContain(OTHERS);
  });
  it('of more than four, how many kinds', async () => {
    const lines = await said(read(COLLECTION, multi(...[1n, 2n, 3n, 4n, 5n, 6n].map((n) => f('approve', THIEF, n)))), true);
    expect(lines).toContain('使えるようになる量：NFT 5 種類');
  });
});

describe('an amount that a call names is all of it only at a contract the app knows', () => {
  const STONE = getAddress('0x000000000000000000000000000000000057013e');
  const TO = ['受け取り先', ...THIEF_WHOLE];
  const PAID = '受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。';
  const PLAIN = 'このサイトの操作を実行しますか？';
  it('a million of a token that is on no list leaves too: said, and none came for it', async () => {
    const stone = seen({ out: [flow(STONE, 'STONE', 1_000_000n * E18, 18, { listed: false })] });
    expect(await said(read(SERVICE, cent), true, stone)).toEqual([PLAIN, ...TO, 'ほかに出ていく見込み', '1,000,000 STONE', '入ってくる見込み', 'なし', PAID, OUT, RED]);
  });
  it('as much of a token as the call names, which is a deposit’s receipt: only in くわしく見る', async () => {
    const receipt = seen({ out: [flow(STONE, 'aEthUSDC', 10_000n, 6, { listed: false })] });
    const x = await drawn(read(SERVICE, cent), true, receipt);
    expect(bodyOf(x.closed).join('\n')).not.toContain('aEthUSDC');
    expect(detailsOf(x)).toContainEqual(['aEthUSDC（未登録のトークン）', `${STONE}\n量：0.01 aEthUSDC`]);
  });
  it.each([POOL, SERVICE])('%s: when nobody could try it, more may leave', async (at) => {
    expect(await said(read(at, cent), true, { kind: 'unknown' })).toEqual([PLAIN, ...TO, PAID, OUT, MORE, RED]);
  });
  it('one that names none, with no coin: that how much is not known, or what trying it showed', async () => {
    expect(await said(read(SERVICE, bridge), true, { kind: 'unknown' })).toEqual([PLAIN, ...TO, PAID, 'いくら出ていくかは分かりません。', RED]);
    expect(await said(read(SERVICE, bridge), true, seen())).toEqual([PLAIN, ...TO, PAID, `送る前に試したところ、今は、あなたのウォレットの残高は動きませんでした。${MAY_BE}`, RED]);
    expect(await said(read(SERVICE, bridge, E18), true, { kind: 'unknown' })).toEqual(['サイトの操作で\n1 ETH 出ていきます', ...TO, PAID, MORE, RED]);
  });
});

describe('a multicall whose calls are not read', () => {
  const uniswap = parseAbi([
    'function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max))',
    'function unwrapWETH9(uint256, address)',
    'function sweepToken(address, uint256, address)',
    'function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum))',
  ]);
  const u = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi: uniswap, functionName, args } as never);
  it('does not send the owner to くわしく見る for what is not there: a position’s fees, as Uniswap has them collected', async () => {
    const all = 2n ** 128n - 1n;
    const collect = multi(u('collect', { tokenId: 1417491n, recipient: '0x0000000000000000000000000000000000000000', amount0Max: all, amount1Max: all }), u('unwrapWETH9', 2945129700114188n, ME), u('sweepToken', WETH, 1n, ME));
    const x = await drawn(read(COLLECTION, collect), true, seen({ in: [flow(null, 'ETH', 2945130000000000n)] }));
    expect(detailsOf(x).filter(([label]) => label.startsWith('操作 ')).map(([, call]) => call)).toEqual(['0xfc6f7865', '0x49404b7c', '0xdf2ab5bb']);
    expect(bodyOf(x.closed)[0]).toBe('このサイトの 3 件の操作をまとめて実行しますか？');
    expect(x.closed.join('\n')).not.toContain('「くわしく見る」にあります');
    expect(x.closed.join('\n')).toContain('その中身は読めません。');
  });
  it('of one call: asked as the one operation it is, with an amount and without', async () => {
    const router02 = getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45');
    const swap = read(router02, multi(u('exactInput', { path: `${USDC}000bb8${WETH.slice(2)}`, recipient: ME, amountIn: 100n * M, amountOutMinimum: 1n })));
    const swapped = seen({ out: [flow(USDC, 'USDC', 100n * M, 6)], in: [flow(WETH, 'WETH', (3n * E18) / 100n)] });
    const [plain, titled] = [await said(swap, true, seen()), await said(swap, true, swapped)];
    expect([plain[0], titled[0]]).toEqual(['このサイトの操作を実行しますか？', 'サイトの操作で\n100 USDC 出ていく見込みです']);
    for (const lines of [plain, titled]) {
      expect(lines.join('\n')).not.toMatch(/1 件|まとめて|それぞれ/);
      expect(lines.at(-1)).toBe(BLUE);
    }
    // One that is read has the title it has alone.
    expect((await said(read(JPYC, multi(f('transfer', WHO, 5n * E18))), true)).slice(0, 2)).toEqual(['5 JPYC を送りますか？', '送り先']);
  });
});
