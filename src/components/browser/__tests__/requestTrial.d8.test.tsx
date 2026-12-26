/**
 * What trying a site's transaction showed, on its sheet (the owner's decision D8 of 2026-12-24): what is expected to
 * leave, what to come, and what the box then says, word for word as decided. A trial is only 「見込み」: it never makes a
 * red sheet blue, and nothing that the request's own data says is said again.
 */
import { getAddress, zeroAddress, type Address } from 'viem';

import type { Trial } from '@/core/chain/trial';
import type { Decoded } from '@/core/decode/decode';
import { bodyOf, BROKEN, DAI, detailsOf, drawn, E18, f, flow, JPYC, multi, POOL, read, ROUTER, seen, SERVICE, SOON, THIEF, USDC, WETH } from '@/test/drawRequest';
import { COLLECTION, has, nobodySays, sources, VAULT } from '@/test/requestMocks';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

const M = 10n ** 6n;
const RED = 'スワイプで許可する';
const BLUE = 'スワイプで実行する';
const TRIED = '送る前に試した結果です。よく知っているサイトのときだけ実行してください。';
const NOT_ALL_READ = '中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。';
const PLAIN = 'このサイトの操作を実行しますか？';
const IN = '入ってくる見込み';
const NONE_IN = [IN, 'なし'];

const eth = (tenths: bigint) => flow(null, 'ETH', (tenths * E18) / 10n);
const usdc = (n: bigint) => flow(USDC, 'USDC', n * M, 6);
const weth = (hundredths: bigint) => flow(WETH, 'WETH', (hundredths * E18) / 100n);
/** By its own contract's word: a token the wallet does not list, one that calls itself USDC, and one that says nothing of itself. */
const receipt = flow(BROKEN, 'aEthUSDC', 100n * M, 6, { listed: false });
const poser = flow(BROKEN, 'USDC', 100n * M, 6, { listed: false, posing: true });
const mute = flow(VAULT, null as never, 100n, null as never, { listed: false });
const nfts = (count: bigint) => [{ token: COLLECTION, count }];

const claim = read(SERVICE, f('claim'));
const withCoin = read(SERVICE, f('claim'), E18 / 10n);
const twoCalls = read(SERVICE, multi(f('claim'), f('claim')));

beforeEach(() => {
  Object.assign(has, nobodySays());
  sources.contacts = [];
});
const said = async (d: Decoded, trial?: Trial | null, more?: Parameters<typeof drawn>[3]) => bodyOf((await drawn(d, true, trial, more)).closed);

describe('what leaves: in the title', () => {
  it.each([
    ['only the coin sent along', withCoin, seen({ out: [eth(1n)] }), 'サイトの操作で\n0.1 ETH 出ていきます', '0.1 ETH'],
    ['more of the coin than was sent along: the whole of it', withCoin, seen({ out: [eth(5n)] }), 'サイトの操作で\n0.5 ETH 出ていく見込みです', '0.5 ETH'],
    ['a token', claim, seen({ out: [usdc(100n)] }), 'サイトの操作で\n100 USDC 出ていく見込みです', '100 USDC'],
    ['the coin and a token', withCoin, seen({ out: [eth(1n), usdc(100n)] }), 'サイトの操作で\n0.1 ETH と 100 USDC 出ていく見込みです', '0.1 ETH と 100 USDC'],
    ['NFTs, counted', claim, seen({ nftsOut: nfts(2n) }), 'サイトの操作で\nNFT 2 個 出ていく見込みです', 'NFT 2 個'],
    ['a token the wallet does not know, when nothing else leaves', claim, seen({ out: [receipt] }), 'サイトの操作で\n100 aEthUSDC 出ていく見込みです', '100 aEthUSDC'],
    ['one that calls itself like a known one: no amount', claim, seen({ out: [poser] }), 'サイトの操作で\n「USDC」と名乗る別のトークン 出ていく見込みです', '「USDC」と名乗る別のトークン'],
    ['one that says nothing of itself', claim, seen({ out: [mute] }), 'サイトの操作で\n読めないトークン 出ていく見込みです', '読めないトークン'],
  ])('%s', async (_name, d, trial, title, large) => {
    const x = await drawn(d, true, trial);
    expect(bodyOf(x.closed)).toEqual([title, ...NONE_IN, TRIED, BLUE]);
    expect(x.large).toEqual([large]);
  });
  it('more than two: the first two, how many more there are, and those in a row; what the wallet knows first', async () => {
    const trial = seen({ out: [receipt, eth(1n), usdc(100n), weth(100n), flow(DAI, 'DAI', E18)], nftsOut: nfts(2n) });
    expect(await said(withCoin, trial)).toEqual(['サイトの操作で\n0.1 ETH と 100 USDC、ほか 4 種類 出ていく見込みです', 'ほかに出ていく見込み', '1 WETH、1 DAI、NFT 2 個、100 aEthUSDC', ...NONE_IN, TRIED, BLUE]);
  });
  it('nothing: the title as it was', async () => {
    expect((await said(claim, seen({ in: [usdc(5n)] })))[0]).toBe(PLAIN);
    expect((await said(twoCalls, seen({ in: [usdc(5n)] })))[0]).toBe('このサイトの 2 件の操作をまとめて実行しますか？');
  });
});

describe('what comes: a row of its own', () => {
  it.each([
    ['tokens the wallet knows', seen({ out: [usdc(100n)], in: [weth(3n), flow(JPYC, 'JPYC', 5n * E18)] }), '0.03 WETH、5 JPYC'],
    ['NFTs', seen({ out: [usdc(100n)], nftsIn: nfts(1n) }), 'NFT 1 個'],
    ['one it does not know: neither its name nor how much', seen({ out: [usdc(100n)], in: [receipt] }), '未登録のトークン'],
    ['several of those: counted', seen({ out: [usdc(100n)], in: [receipt, mute, flow(getAddress(`0x${'9'.repeat(40)}`), 'NEW', 5n, 18, { listed: false })] }), '未登録のトークン 3 種類'],
    ['one that calls itself like a known one', seen({ out: [usdc(100n)], in: [poser] }), '「USDC」と名乗る別のトークン'],
    ['nothing, although something leaves', seen({ out: [usdc(100n)] }), 'なし'],
  ])('%s', async (_name, trial, words) => {
    expect(await said(claim, trial)).toEqual(['サイトの操作で\n100 USDC 出ていく見込みです', IN, words, TRIED, BLUE]);
  });
});

describe('くわしく見る has the whole address of what the wallet does not know, and what the sheet did not say of it', () => {
  it('of a stranger that is named: the address alone, by its name; of one that is not: that it comes, and how much of it', async () => {
    const x = await drawn(claim, true, seen({ out: [receipt], in: [flow(VAULT, 'steakUSDC', 5n * E18, 18, { listed: false })], nftsIn: nfts(1n) }));
    expect(detailsOf(x)).toEqual([
      ['相手', SERVICE],
      ['関数', 'claim（0x4e71d92d）'],
      ['aEthUSDC（未登録のトークン）', BROKEN],
      ['入ってくる未登録のトークン', `${VAULT}\n量：5 steakUSDC`],
      ['コレクション', COLLECTION],
    ]);
  });
  it('a count that can be an amount (Polymarket’s shares are ERC-1155, counted by the million) is no number of pieces', async () => {
    const out = await drawn(claim, true, seen({ nftsOut: nfts(20_202_000n) }));
    expect(bodyOf(out.closed)).toEqual(['サイトの操作で\n読めないトークン 出ていく見込みです', ...NONE_IN, TRIED, BLUE]);
    expect(detailsOf(out)).toContainEqual(['コレクション', `${COLLECTION}\n量：20202000`]);
    expect(await said(claim, seen({ nftsIn: nfts(10_000n) }))).toEqual([PLAIN, IN, '未登録のトークン', TRIED, BLUE]);
    expect((await said(claim, seen({ nftsOut: nfts(9_999n) })))[0]).toBe('サイトの操作で\nNFT 9,999 個 出ていく見込みです');
  });
});

describe('the box of a blue one', () => {
  it('while it is being tried: a row that says so, and nothing of how much', async () => {
    expect(await said(claim, null)).toEqual([PLAIN, '出ていく見込み', '調べています…', NOT_ALL_READ, BLUE]);
    expect(await said(withCoin, null)).toEqual(['サイトの操作で\n0.1 ETH 出ていきます', '出ていく見込み', '調べています…', NOT_ALL_READ, BLUE]);
  });
  it('nothing of the wallet’s moved: that it was only tried, and what that does not show', async () => {
    const MOVED = '送る前に試したところ、あなたのウォレットの残高は動きませんでした。預けてある分を動かす操作や、あとから動かせる許可を出す操作のこともあります。よく知っているサイトのときだけ実行してください。';
    expect(await said(claim, seen())).toEqual([PLAIN, MOVED, BLUE]);
    expect(await said(twoCalls, seen())).toEqual(['このサイトの 2 件の操作をまとめて実行しますか？', `その中身は読めません。${MOVED}`, BLUE]);
  });
  it('nothing of the wallet’s, but tokens between others', async () => {
    expect(await said(claim, seen({ others: true }))).toEqual([
      PLAIN,
      '送る前に試したところ、あなたのウォレットの残高は動きませんでしたが、ほかのアドレスのあいだでトークンが動きました。あなたが預けてある分や、あなたの名前での借り入れのこともあります。よく知っているサイトのときだけ実行してください。',
      BLUE,
    ]);
    expect(await said(claim, seen({ in: [weth(100n)], others: true }))).toEqual([PLAIN, IN, '1 WETH', TRIED, '入ってくる分は、あなたの名前での借り入れのこともあります。', 'ほかのアドレスのあいだで、トークンが動きます。あなたが預けてある分のこともあります。', BLUE]);
  });
  it('tokens move whose amounts nobody can say', async () => {
    expect(await said(claim, seen({ out: [usdc(100n)], more: true }))).toEqual(['サイトの操作で\n100 USDC 出ていく見込みです', TRIED, 'ほかにも、額の分からないトークンが動きます。', BLUE]);
    expect(await said(claim, seen({ more: true }))).toEqual([PLAIN, TRIED, '額の分からないトークンが動きます。', BLUE]);
  });
  it('it failed', async () => {
    const FAILED = '送る前に試したところ、失敗しました。送っても、手数料だけがかかることがあります。';
    expect(await said(claim, { kind: 'fails' })).toEqual([PLAIN, `${FAILED}うまくいった時に、いくら出ていくかは分かりません。`, BLUE]);
    expect(await said(withCoin, { kind: 'fails' })).toEqual(['サイトの操作で\n0.1 ETH 出ていきます', `${FAILED}うまくいった時に、ほかに何がいくら出ていくかは分かりません。`, BLUE]);
  });
  it('it failed, and the fee’s row says so already: not twice', async () => {
    const lines = await said(claim, { kind: 'fails' }, { fee: null, feeFailed: true, feeWhy: 'この操作は失敗しそうです' });
    expect(lines).toEqual([PLAIN, NOT_ALL_READ, 'いくら出ていくかは分かりません。', 'この操作は失敗しそうです', BLUE]);
  });
  it('nobody could try it, or it was not tried: that how much is not known', async () => {
    for (const trial of [{ kind: 'unknown' }, undefined] as const) {
      expect(await said(claim, trial)).toEqual([PLAIN, NOT_ALL_READ, 'いくら出ていくかは分かりません。', BLUE]);
      expect(await said(withCoin, trial)).toEqual(['サイトの操作で\n0.1 ETH 出ていきます', NOT_ALL_READ, 'ほかに何がいくら出ていくかは分かりません。', BLUE]);
    }
  });
  it('in a multicall that sentence alone is another', async () => {
    expect(await said(twoCalls, seen({ out: [usdc(100n)], in: [weth(100n)] }))).toEqual(['サイトの操作で\n100 USDC 出ていく見込みです', IN, '1 WETH', `2 件の操作をまとめて実行します。その中身は読めません。${TRIED}`, BLUE]);
  });
});

describe('a red one stays red, with today’s words, and what trying it showed beside them', () => {
  // Uniswap's router with a command whose recipient is read, and who gets how much is not.
  const pays = (to: Address) => read(ROUTER, f('execute', '0x05', [`0x${'00'.repeat(44)}${to.slice(2)}${'00'.repeat(32)}`], SOON));
  const elsewhere = pays(THIEF);
  const WHO = ['受け取り先', '0xBAd0 0000 0000 0000 0000', '0000 0000 0000 0000 0Bad'];
  const TODAY = ['受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。', '受け取り先にどれだけ届くのかは読めません。'];
  it.each([
    ['what leaves and comes', seen({ out: [usdc(100n)], in: [weth(100n)] }), ['サイトの操作で\n100 USDC 出ていく見込みです', ...WHO, IN, '1 WETH', ...TODAY]],
    ['nothing', seen(), [PLAIN, ...WHO, ...TODAY, '送る前に試したところ、今は、あなたのウォレットの残高は動きませんでした。預けてある分を動かす操作や、あとから動かせる許可を出す操作のこともあります。']],
    ['nothing, but tokens between others', seen({ others: true }), [PLAIN, ...WHO, ...TODAY, '送る前に試したところ、今は、あなたのウォレットの残高は動きませんでしたが、ほかのアドレスのあいだでトークンが動きました。あなたが預けてある分や、あなたの名前での借り入れのこともあります。']],
    // (How much is not known is said there already.)
    ['it failed', { kind: 'fails' } as const, [PLAIN, ...WHO, ...TODAY, '送る前に試したところ、失敗しました。送っても、手数料だけがかかることがあります。']],
    ['nobody could', { kind: 'unknown' } as const, [PLAIN, ...WHO, ...TODAY]],
  ])('%s', async (_name, trial, lines) => {
    expect(await said(elsewhere, trial)).toEqual([...lines, RED]);
  });
  it('paid to nobody: that is said in words, no address is nobody’s', async () => {
    expect(await said(pays(zeroAddress), { kind: 'unknown' })).toEqual([PLAIN, '受け取り先', 'だれのものでもないアドレス', ...TODAY, RED]);
  });
  it('one whose own data says who gets how much: not again', async () => {
    // Aave: 100 USDC taken out, to somebody else. Its receipt (aUSDC) is the same money in other words.
    const d = read(POOL, f('withdraw', USDC, 100n * M, THIEF));
    const lines = await said(d, seen({ out: [receipt] }));
    expect(lines).toEqual([PLAIN, '受け取り先', '0xBAd0 0000 0000 0000 0000', '0000 0000 0000 0000 0Bad', ...NONE_IN, TODAY[0], '出ていく量：100 USDC', RED]);
  });
  it('nobody answered what it is: as it was', async () => {
    const d = { ...claim, silent: true, redFlag: 'unreadable' } as Decoded;
    expect(await said(d, { kind: 'unknown' })).toEqual([PLAIN, '接続先が答えないので、この操作の中身を確かめられません。少し待ってから、サイトでもう一度操作してください。', RED]);
  });
});

describe('under a title of its own: what is not in it', () => {
  const right = read(SERVICE, f('setAuthorization', THIEF, true));
  const RIGHT = ['預けてある\nお金やトークン\nの引き出し許可を相手に与えますか？', '使えるようになる相手', '0xBAd0 0000 0000 0000 0000', '0000 0000 0000 0000 0Bad'];
  const BOX = 'いくら預けてあるかは分かりません。この相手が、いつでも全部を引き出せるようになります。これから預ける分も同じです。';
  it.each([
    ['something leaves and comes', seen({ out: [usdc(100n)], in: [weth(100n)] }), ['ほかに出ていく見込み', '100 USDC', IN, '1 WETH']],
    ['something leaves', seen({ out: [usdc(100n)] }), ['ほかに出ていく見込み', '100 USDC']],
    ['nothing moves', seen(), []],
    ['it is being tried (the swipe waits)', null, []],
    ['nobody could try it', { kind: 'unknown' } as const, []],
  ])('%s', async (_name, trial, rows) => {
    expect(await said(right, trial)).toEqual([...RIGHT, ...rows, BOX, RED]);
  });
  it('a send that a multicall is titled by: only what leaves beyond it', async () => {
    sources.contacts = [{ id: '1', address: THIEF, name: 'Taro', icon: 'user', color: 'blue', trusted: false, createdAt: 0 }];
    const d = read(JPYC, multi(f('transfer', THIEF, 5n * E18), f('claim')));
    const lines = await said(d, seen({ out: [flow(JPYC, 'JPYC', 8n * E18), usdc(1n)] }));
    expect(lines[0]).toBe('5 JPYC を送りますか？');
    expect(lines.slice(lines.indexOf('ほかに出ていく見込み')).slice(0, 2)).toEqual(['ほかに出ていく見込み', '3 JPYC、1 USDC']);
    // The same amount as the send's: nothing beyond it.
    expect(await said(d, seen({ out: [flow(JPYC, 'JPYC', 5n * E18)] }))).not.toContain('ほかに出ていく見込み');
  });
});

it('a request whose amounts are all in its data is not tried, and nothing of a trial is on its sheet', async () => {
  const send = read(JPYC, f('transfer', THIEF, 5n * E18));
  const lines = await said(send, seen({ out: [usdc(100n)], in: [weth(1n)] }));
  expect(lines.join()).not.toMatch(/見込み|100 USDC|WETH|試した/);
  expect(lines).toEqual(await said(send));
});
