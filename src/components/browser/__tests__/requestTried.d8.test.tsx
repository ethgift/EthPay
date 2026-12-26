/**
 * From a node's answer to the sheet: a site's transaction is tried as the app tries it (core/chain/trial.ts), and the
 * sheet tells of what the owner has deposited, of the token that costs them most, and of a loan (the owner's decision D8
 * of 2026-12-24). The site's own small moves beside it, or one server that lies, had taken each of these off the sheet or
 * to its last place (the review of D8). What each part does by itself: trial.d8, requestTrial.d8.
 */
import { encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from 'viem';

import { fakeNode, moveCoin, moveToken, type Chain, type Does } from '@/core/chain/__fixtures__/fakeNode';
import { readTrial, worseThan, worstOf, type Trial } from '@/core/chain/trial';
import { decodeTransaction } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { majorTokens } from '@/core/tokens/majorList';
import { bodyOf, DAI, drawn, E18, f, flow, JPYC, ME, read, seen, SERVICE, THIEF, twice, USDC, WETH } from '@/test/drawRequest';
import { COMET, has, nobodySays } from '@/test/requestMocks';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

const low = (a: string) => a.toLowerCase();
const coin = { symbol: 'ETH', decimals: 18 };
const BLUE = 'スワイプで実行する';
const TRIED = '送る前に試した結果です。よく知っているサイトのときだけ実行してください。';

beforeEach(() => void Object.assign(has, nobodySays()));
const said = async (d: Parameters<typeof drawn>[0], trial: Trial, self?: Address) => {
  const x = await drawn(d, true, trial, self && { self });
  for (const all of [x.closed, x.open]) expect(twice(all)).toEqual([]);
  return bodyOf(x.closed);
};

describe('what the owner has deposited goes to a stranger', () => {
  /** Euler's connector on Ethereum, which runs a vault's call in the caller's name and takes coin with it; a vault, and a token of the site's, both made up. */
  const EVC = getAddress('0x0C9a3dd6b8F28529d72d7f9cE918D493519EE383');
  const VAULT = getAddress('0x00000000000000000000000000000000000ea17e');
  const TRASH = getAddress('0x000000000000000000000000000000000007a54b');
  const DEPOSIT = 1_250_000000n;
  const abi = parseAbi(['function batch((address target, address account, uint256 value, bytes data)[] items)', 'function withdraw(uint256 assets, address receiver, address owner)']);
  const data = encodeFunctionData({ abi, functionName: 'batch', args: [[{ target: VAULT, account: ME, value: 0n, data: encodeFunctionData({ abi, functionName: 'withdraw', args: [DEPOSIT, THIEF, ME] }) }]] });
  const chain: Chain = {
    coin: { [low(ME)]: E18 },
    tokens: {
      [low(USDC)]: { held: { [low(ME)]: 500_000000n, [low(VAULT)]: 10n ** 15n }, symbol: 'USDC', decimals: 6 },
      [low(TRASH)]: { held: { [low(ME)]: 10n * E18 }, symbol: 'STAR', decimals: 18 },
    },
  };
  const tried = (does: Does, value = 0n) =>
    readTrial(fakeNode(chain, does).client, { from: ME, to: EVC, value, data }, { coin, knows: (token) => (token === low(USDC) ? { symbol: 'USDC', decimals: 6 } : undefined), gas: 1n << 24n });
  const pays: Does = (now) => [moveToken(now, USDC, VAULT, THIEF, DEPOSIT)];
  const and = (more: Does): Does => (now) => [...(pays(now) as []), ...(more(now) as [])];
  const TOLD = 'ほかのアドレスのあいだで、トークンが動きます。あなたが預けてある分のこともあります。';

  it.each<[string, Does, bigint, string[]]>([
    ['one wei is sent along', pays, 1n, ['サイトの操作で\n< 0.000001 ETH 出ていきます', '入ってくる見込み', 'なし', TRIED]],
    [
      '1,000 USDC come in as long as it is only tried',
      and((now) => [moveToken(now, USDC, VAULT, ME, 1_000_000000n)]),
      1n,
      ['サイトの操作で\n< 0.000001 ETH 出ていきます', '入ってくる見込み', '1,000 USDC', TRIED, '入ってくる分は、あなたの名前での借り入れのこともあります。'],
    ],
    ['a worthless token of the site’s leaves', and((now) => [moveToken(now, TRASH, ME, THIEF, 10n * E18)]), 0n, ['サイトの操作で\n10 STAR 出ていく見込みです', '入ってくる見込み', 'なし', TRIED]],
  ])('and %s: told all the same', async (_name, does, value, lines) => {
    expect(await said(read(EVC, data, value), await tried(does, value))).toEqual([...lines, TOLD, BLUE]);
  });
  it('and one of the two servers lies that some wei leave', async () => {
    const liar: Does = (now) => {
      moveCoin(now, ME, THIEF, 10n ** 9n);
      return [];
    };
    expect(await said(read(EVC, data), worstOf(await tried(pays), await tried(liar)))).toContain(TOLD);
  });
  it('only when it is tried once more, after the yes: it is asked again', async () => {
    for (const value of [0n, 1n]) expect(worseThan(await tried(() => [], value), await tried(pays, value))).toBe(true);
  });
});

describe('of several tokens that leave, the title has the one that takes the most of what the owner has', () => {
  type Kind = { address: Address; symbol: string; decimals: number };
  const LISTED: Kind[] = [
    { address: JPYC, symbol: 'JPYC', decimals: 18 },
    { address: DAI, symbol: 'DAI', decimals: 18 },
    { address: WETH, symbol: 'WETH', decimals: 18 },
    { address: USDC, symbol: 'USDC', decimals: 6 },
  ];
  /** One unit of each of `dust` leaves, and then (but for a liar) all of the owner's 10,000 USDC. */
  function tried(dust: readonly Kind[], usdc = true) {
    const all = [...LISTED, ...dust];
    const chain: Chain = { coin: { [low(ME)]: E18 }, tokens: Object.fromEntries(all.map((t) => [low(t.address), { held: { [low(ME)]: t.symbol === 'USDC' ? 10_000_000000n : 1_000n * E18 }, symbol: t.symbol, decimals: t.decimals }])) };
    const does: Does = (now) => [...dust.map((t) => moveToken(now, t.address, ME, THIEF, 1n)), ...(usdc ? [moveToken(now, USDC, ME, THIEF, 10_000_000000n)] : [])];
    return readTrial(fakeNode(chain, does).client, { from: ME, to: SERVICE, value: 0n, data: f('claim') }, { coin, knows: (token) => all.find((t) => low(t.address) === token), gas: 1n << 24n });
  }
  const claim = read(SERVICE, f('claim'));
  it('a site lets a speck of two others leave first', async () => {
    const [title, ...rest] = await said(claim, await tried(LISTED.slice(0, 2)));
    expect(title).toMatch(/^サイトの操作で\n10,000 USDC と < 0\.000001 (JPYC|DAI)、ほか 1 種類 出ていく見込みです$/);
    expect(rest.at(-1)).toBe(BLUE);
  });
  it('one of the two servers makes up fourteen of them', async () => {
    const known = (await majorTokens('ethereum')).filter((t) => !LISTED.some((x) => low(x.address) === low(t.address))).slice(0, 14);
    for (const both of [worstOf(await tried(known, false), await tried([])), worstOf(await tried([]), await tried(known, false))]) expect((await said(claim, both))[0]).toMatch(/^サイトの操作で\n10,000 USDC と /);
  });
});

/**
 * The first is Ethereum's 0x8f7c2a500c6bc872957e3ca645395703492e3d5537aa3540f8326f873dd25a54 (block 26700541), tried by a
 * public node as its own sender on the block before (2026-12-24): what it answered, call by call. The second is
 * 0x08b7222bd373006f6bbd2d929fe88a503448a220a296d37a119ff9c4927f6720: borrowBalanceOf(sender) is 0 before it and 600 USDC
 * after it.
 */
describe('money that is borrowed in the owner’s name is no gift', () => {
  const SENDER = '0xea069eaA3C179794C3786623f7b8B03A0bDD6277';
  const AAVE = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2';
  const USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7';
  const DEBT_USDT = '0x6df1c1e379bc5a00a7b4c6e67a203333772f45a8';
  const me = SENDER.slice(2).toLowerCase();
  const word = (hex: string) => hex.padStart(64, '0');
  const topic = (hex: string) => `0x${word(hex)}`;
  // (The app's reader gives how many bytes came back, and 160 of them.)
  const answer = (words: string, size = 32) => ({ status: '0x1', returnData: `0x${word(size.toString(16))}${words}`.padEnd(386, '0') });
  const wei = (hex: string) => ({ status: '0x1', returnData: topic(hex) });
  const none = { status: '0x0', returnData: '0x' };
  const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const borrowed = {
    status: '0x1',
    returnData: '0x',
    logs: [
      { address: DEBT_USDT, topics: [TRANSFER, topic('0'), topic(me)], data: topic('69f4f974') },
      { address: DEBT_USDT, topics: ['0x458f5fa412d0f69b08dd84872b0215675cc67bc1d5b6fd93300a1c3878b86196', topic(me), topic(me)], data: `${topic('69f4f974')}${word('0a96e974')}${word('4120853bd3ef440c976a2c3')}` },
      { address: USDT, topics: [TRANSFER, topic('23878914efe38d27c4d67ab83ed1b93a74d4086a'), topic(me)], data: topic('5f5e1000') },
      { address: AAVE, topics: ['0xb3d084820fb1a9decffb176436bd02558d15fac9b0ddfed8c465bc7359d7dce0', topic(USDT.slice(2)), topic(me), topic('0')], data: `${topic(me)}${word('5f5e1000')}${word('2')}${word('22f043a0150a3d734cdee1')}` },
    ],
  };
  const [before, after] = [wei('5762c58134c62a'), wei('5762c58107db68')];
  const debtSays = [answer(`${word('20')}${word('13')}7661726961626c654465627445746855534454`, 96), answer(word('6')), answer(word('5')), none];
  const FIRST = [before, none, borrowed, after, none, none, none, none, none];
  const SECOND = [before, none, answer(word('64')), answer(word('344851de86')), borrowed, after, none, answer(word('5f5e1064')), answer(word('34a7afee86')), none, none, none, none, ...debtSays];
  const reads = (to: Address, data: Hex) => withPayee(decodeTransaction({ to, data, value: 0n }), { to, data, value: '0' }, SENDER);

  it('Aave: its debt token grows by as much as comes in', async () => {
    const tx = { from: SENDER, to: AAVE, value: 0n, data: `0xa415bcad${word(USDT.slice(2))}${word('5f5e1000')}${word('2')}${word('0')}${word(me)}` } as const;
    const answers = [FIRST, SECOND];
    const node = { request: async () => [{ calls: answers.shift() }] };
    const trial = await readTrial(node as never, tx, { coin, knows: (a) => (a === USDT ? { symbol: 'USDT', decimals: 6 } : undefined) });
    expect(answers).toHaveLength(0);
    expect(await said(reads(tx.to, tx.data), trial, SENDER)).toEqual(['このサイトの操作を実行しますか？', '借りて入ってくる見込み', '1,600 USDT', TRIED, 'あなたの名前でお金を借ります。返すのはあなたです。', BLUE]);
  });
  it('Compound III: no balance shows it, and the sheet says that it may be one', async () => {
    const withdraw = `0xf3fef3a3${word(USDC.slice(2).toLowerCase())}${word((600_000_000).toString(16))}` as const;
    expect(await said(reads(COMET, withdraw), seen({ in: [flow(USDC, 'USDC', 600_000_000n, 6)] }), SENDER)).toEqual([
      'このサイトの操作を実行しますか？',
      '入ってくる見込み',
      '600 USDC',
      TRIED,
      '入ってくる分は、あなたの名前での借り入れのこともあります。',
      BLUE,
    ]);
  });
});
