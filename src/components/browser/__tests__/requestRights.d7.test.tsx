/**
 * Lasting rights over what the owner has deposited are red, name everyone who gets one, whole, and say what is at stake
 * now (the owner's decisions D7 and D8 of 2026-12-24), word for word as decided. What a right is, and which functions
 * give one: core/decode/rights.ts and its tests.
 */
import { encodeFunctionData, getAddress, parseAbi, zeroAddress, type Address, type Hex } from 'viem';

import type { Decoded } from '@/core/decode/decode';
import type { StepView } from '@/core/extensions/describe';
import { bodyOf, BROKEN, carried, DEBT, detailsOf, drawn, E18, f, hash, JPYC, MAX, ME, multi, PORTAL, read, seen, SERVICE, USDC, WETH } from '@/test/drawRequest';
import { BASE_USDC, COLLECTION, COMET, FAKE_USDC, has, nobodySays, sources, VAULT } from '@/test/requestMocks';
import type { Amount, Deposits } from '@/wallet/holdings';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses, no real funds.
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const OTHER = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const RED = 'スワイプで許可する';
const WHOLE = ['0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC'];
const OTHER_WHOLE = ['0x90F7 9bf6 EB2c 4f87 0365', 'E785 982E 1f10 1E93 b906'];

/** Functions of services that the shared table does not name. */
const abi = parseAbi([
  'function transferLockOwnership(address token, uint256 index, uint256 lock, address to)',
  'function changeOwner(address from, address to)',
  'function approveWithdraw(address, address, uint256)',
  'function setAuthPubkeyHash(bytes, uint32)',
  'function upgradeTo(address)',
  'function grantPermissions(address token, address to)',
  'function setTradingDelegate(address)',
]);
const g = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);

const amount = (symbol: string, n: bigint, decimals = 18): Amount => ({ symbol, amount: n, decimals });
const WE = amount('WETH', (32n * E18) / 10n);
const HUNDRED = amount('USDC', 100_000_000n, 6);
const lies = (amounts: Amount[], also: Partial<Extract<Deposits, { kind: 'known' }>> = {}): Deposits => ({ kind: 'known', amounts, unnamed: 0, ...also });
const NOTHING = lies([]);

beforeEach(() => {
  Object.assign(has, nobodySays(), { markets: new Set([COMET.toLowerCase()]) });
  sources.contacts = [];
});
const said = async (d: Decoded, what: Partial<typeof has> = {}) => {
  Object.assign(has, what);
  return bodyOf((await drawn(d, true, seen())).closed);
};
const signed = async (d: Decoded, what: Partial<typeof has> = {}) => {
  Object.assign(has, what);
  return bodyOf((await drawn(d, false)).closed);
};

const allow = read(COMET, f('allow', WHO, true));
const TAKE = (what: string) => `預けてある\n${what}\nの引き出し許可を相手に与えますか？`;
const ALL = 'この相手が、いつでも全部を引き出せるようになります。これから預ける分も同じです。';
const NOT_KNOWN = 'いくら預けてあるかは分かりません。';
const REACHES = 'このサービスに送金を許可してあるトークンは、ウォレットの中の分も、この相手が動かせるようになります。';
const CAN = ['使えるようになる相手', ...WHOLE];

describe('the right to take out what is deposited', () => {
  it.each([
    ['two amounts', lies([WE, HUNDRED]), '3.2 WETH と 100 USDC', [], ALL, []],
    ['more: the rest in a row; what has no name is counted', lies([WE, HUNDRED, amount('DAI', E18), amount('wstETH', E18)], { unnamed: 2 }), '3.2 WETH と 100 USDC、ほか 2 種類', ['ほかに預けてある額', '1 DAI、1 wstETH'], ALL, ['名前を読めないものも 2 種類あります。']],
    ['nothing there now', NOTHING, 'お金やトークン', [], '今は、そこに何も預けていません。これから預ける分は、この相手がいつでも全部引き出せるようになります。', []],
    ['not known', { kind: 'unknown' } as Deposits, 'お金やトークン', [], NOT_KNOWN + ALL + REACHES, []],
    // Whoever holds Compound III's can have it take from the owner's wallet too, as far as the owner has let it.
    ['the wallet within reach', lies([WE], { wallet: [HUNDRED] }), '3.2 WETH', [], `${ALL}ウォレットにある 100 USDC も、この相手が動かせるようになります。`, []],
    ['and what comes into it later', lies([WE], { wallet: [HUNDRED], walletLater: true }), '3.2 WETH', [], `${ALL}ウォレットにある 100 USDC も、この相手が動かせるようになります。これから入る分も同じです。`, []],
    ['what comes into it later alone', lies([WE], { walletLater: true }), '3.2 WETH', [], `${ALL}これからウォレットに入るトークンも、この相手が動かせることがあります。`, []],
    ['nothing there, but in the wallet', lies([], { wallet: [HUNDRED] }), 'お金やトークン', [], '今は、そこに何も預けていませんが、ウォレットにある 100 USDC を、この相手がいつでも動かせるようになります。これから預ける分も同じです。', []],
    ['nothing in either, but later', lies([], { walletLater: true }), 'お金やトークン', [], '今は、そこに何も預けていません。これから預ける分は、この相手がいつでも全部引き出せるようになります。これからウォレットに入るトークンも、この相手が動かせることがあります。', []],
  ])('%s', async (_name, deposits, what, row, box, lines) => {
    expect(await said(allow, { deposits })).toEqual([TAKE(what), ...CAN, ...row, box, ...lines, RED]);
  });
  it('while it is read: 「…」', async () => {
    expect((await said(allow, { deposits: undefined }))[0]).toBe(TAKE('…'));
  });
  it('a service whose deposits cannot be read; one that reaches the wallet by its own rules; one with a limit', async () => {
    expect(await said(read(SERVICE, f('setAuthorization', WHO, true)))).toEqual([TAKE('お金やトークン'), ...CAN, NOT_KNOWN + ALL, RED]);
    expect(await said(read(SERVICE, f('setAccountOperator', ME, WHO, true)))).toEqual([TAKE('お金やトークン'), ...CAN, NOT_KNOWN + ALL + REACHES, RED]);
    expect(await said(read(SERVICE, g('approveWithdraw', WHO, WHO, 5n)))).toEqual([TAKE('お金やトークン'), ...CAN, 'この相手が、決められた量まで、いつでも引き出せるようになります。その量と、いくら預けてあるかは、このアプリでは読めません。', RED]);
  });
  it('くわしく見る: the contract that is called, and it alone', async () => {
    has.deposits = lies([WE]);
    expect(detailsOf(await drawn(allow, true, seen()))).toEqual([
      ['コントラクト', COMET],
      ['関数', '0x110496e5'],
    ]);
  });
});

describe('an allowance without a limit at a market of Compound III is that right', () => {
  const approve = read(COMET, f('approve', WHO, MAX));
  it.each([
    ['what lies there', lies([WE], { wallet: [HUNDRED] }), '3.2 WETH', `${ALL}ウォレットにある 100 USDC も、この相手が動かせるようになります。`],
    ['it is one, and no more could be read', { kind: 'unknown', market: true } as Deposits, 'お金やトークン', NOT_KNOWN + ALL + REACHES],
  ])('%s', async (_name, deposits, what, box) => {
    expect(await said(approve, { deposits, balance: 5_000_000n })).toEqual([TAKE(what), ...CAN, box, RED]);
  });
  it('the amount cannot be lowered there: a smaller one fails', async () => {
    has.deposits = lies([WE]);
    const { open } = await drawn(approve, true);
    expect(open.join('\n')).not.toMatch(/上限を決める|許可する量/);
    // Any other token, as before.
    has.markets = new Set();
    has.balance = 5_000_000n;
    expect((await drawn(approve, true)).open.join('\n')).toContain('許可する量（cUSDCv3）');
  });
  it('any other token: its balance', async () => {
    expect((await said(approve, { markets: new Set(), balance: 5_000_000n }))[0]).toBe('あなたの\n5 cUSDCv3\nの送金許可を相手に与えますか？');
  });
});

describe('the owner’s place, for good', () => {
  const OVER = '預けてある\nお金やトークン\nを相手に渡しますか？';
  it('somebody gets it', async () => {
    expect(await said(read(SERVICE, f('setWithdrawalAddress', ME, WHO, true)))).toEqual([OVER, '渡す相手', ...WHOLE, `${NOT_KNOWN}この相手が全部を引き出せるようになり、あなたは引き出せなくなります。`, RED]);
  });
  it.each([
    ['a lock', g('transferLockOwnership', JPYC, 0n, 5n, zeroAddress)],
    ['a wallet of the oldest kind', g('changeOwner', ME, zeroAddress)],
  ])('nobody gets it, and it is lost: %s', async (_name, data) => {
    const x = await drawn(read(SERVICE, data), true, seen());
    expect(bodyOf(x.closed)).toEqual(['預けてある\nお金やトークン\nを捨てますか？', '渡す相手', 'だれのものでもないアドレス', `${NOT_KNOWN}だれのものでもなくなり、もうだれも引き出せません。`, RED]);
    expect(x.open.join()).not.toContain('この相手');
    // (Nor as an address to be compared with anything.)
    expect(x.open.join()).not.toMatch(/0x0{4}/);
  });
});

describe('what the owner has let a contract move', () => {
  it('all of it', async () => {
    expect(await said(read(SERVICE, g('upgradeTo', WHO)))).toEqual([
      '前に許可を出した\nトークンや NFT\nを動かす許可を相手に与えますか？',
      ...CAN,
      'このコントラクトが動かせるあなたのトークンや NFT を、この相手も、いつでも動かせるようになります。いくらになるかは分かりません。',
      RED,
    ]);
  });
  const ship = (...rows: [`0x${string}`, bigint][]) => read(SERVICE, f('ship', WHO, '0x', rows.map(([t]) => t), rows.map(([, n]) => n)));
  it('tokens that the call names, each with its limit', async () => {
    expect(await said(ship([USDC, 100_000_000n], [WETH, E18]))).toEqual(['あなたの\n100 USDC と 1 WETH\nの送金許可を相手に与えますか？', ...CAN, 'この相手が、その量まで、いつでも動かせるようになります。', RED]);
  });
  it('one without a limit: what the owner has of it now, as an allowance', async () => {
    expect(await said(read(SERVICE, g('grantPermissions', USDC, WHO)), { balance: 1_250_000_000n })).toEqual(['あなたの\n1,250 USDC\nの送金許可を相手に与えますか？', ...CAN, 'この相手が、いつでも全部を動かせるようになります。これから入る USDC も同じです。', RED]);
  });
  it('one that calls itself USDC stands behind those the wallet knows; how much of it is not told, and said so', async () => {
    const lines = await said(ship([FAKE_USDC, 9_000_000n], [USDC, 100_000_000n]));
    expect(lines[0]).toBe('あなたの\n2 種類のトークン\nの送金許可を相手に与えますか？');
    expect(lines.at(-2)).toBe('使えるようになる量：100 USDC、「USDC」と名乗る別のトークン（いくらかは分かりません）');
    const alone = await said(ship([FAKE_USDC, 9_000_000n]));
    expect([alone[0], alone.at(-2)]).toEqual(['あなたの\n「USDC」と名乗る別のトークン\nの送金許可を相手に与えますか？', 'いくらかは分かりません。この相手が、いつでも動かせるようになります。']);
  });
  it('one whose name nobody says: that it is not known how much, and the number as it stands in くわしく見る', async () => {
    const x = await drawn(ship([BROKEN, 9_000_000n]), true, seen());
    expect(bodyOf(x.closed)).toEqual(['あなたの\n未登録のトークン\nの送金許可を相手に与えますか？', ...CAN, 'いくらかは分かりません。この相手が、いつでも動かせるようになります。', RED]);
    expect(detailsOf(x)).toContainEqual(['トークン', `${BROKEN}\n量：9000000`]);
  });
  it('a limit that no title can hold: every digit in くわしく見る', async () => {
    const x = await drawn(ship([WETH, 2n ** 127n]), true, seen());
    expect(x.closed[0]).toBe('あなたの\nとても大きな数の WETH\nの送金許可を相手に与えますか？');
    expect(detailsOf(x)).toContainEqual(['正確な量（WETH）', '170,141,183,460,469,231,731.687303715884105728']);
  });
});

describe('the right to borrow against the owner’s collateral', () => {
  const BORROW = (what: string) => `あなたの担保で\n${what}借りる許可を相手に与えますか？`;
  const OWED = '借りたお金は相手に渡り、返すのはあなたです。';
  const MORE = '担保が増えると、借りられる額も増えます。';
  const all = read(DEBT, f('approveDelegation', WHO, MAX));
  const some = read(DEBT, f('approveDelegation', WHO, 5_000_000_000n));
  it.each([
    ['without a limit', all, { deposits: lies([amount('USDC', 3_000_000_000n, 6)]) }, BORROW('3,000 USDC\nを'), `この相手が、いつでも限度いっぱいまで借りられるようになります。${OWED}${MORE}`],
    ['without a limit, nothing to be borrowed now', all, { deposits: NOTHING }, BORROW('お金やトークン\nを'), `今は、あなたの担保で借りられる額はありませんが、担保を預けると、この相手がいつでも限度いっぱいまで借りられるようになります。${OWED}`],
    ['without a limit, not known', all, {}, BORROW('お金やトークン\nを'), `いくら借りられるかは分かりません。この相手が、いつでも限度いっぱいまで借りられるようになります。${OWED}${MORE}`],
    ['up to an amount', some, { lent: { symbol: 'USDC', decimals: 6 } }, BORROW('5,000 USDC まで\n'), `この相手が、いつでも借りられるようになります。${OWED}`],
    ['up to an amount whose units are not known', some, {}, BORROW('お金やトークン\nを'), `この相手が、決められた量まで、いつでも借りられるようになります。その量は、このアプリでは読めません。${OWED}`],
  ])('%s', async (_name, d, what, title, box) => {
    expect(await said(d, what as Partial<typeof has>)).toEqual([title, ...CAN, box, RED]);
  });
});

it('the rewards', async () => {
  const x = await drawn(read(SERVICE, f('setClaimerFor', WHO)), true, seen());
  expect(bodyOf(x.closed)).toEqual(['報酬の受け取り先\nを変えますか？', '新しい受け取り先', ...WHOLE, 'これからの報酬が、この相手に届くようになります。もうたまっている分も届くことがあります。報酬の額は分かりません。', RED]);
  expect(x.large).toEqual(['報酬の受け取り先']);
});

describe('what is deposited, entrusted to somebody', () => {
  const entrust = read(SERVICE, f('delegateTo', WHO, { signature: '0x', expiry: 0n }, hash));
  const BOX = 'この相手が、あなたの代わりに動かせるようになります。相手のしたことで、預けた分が減ったり、なくなったりすることがあります。';
  it.each([
    ['how much it is', lies([amount('stETH', (32n * E18) / 10n)]), '預けてある\n3.2 stETH\nを相手に任せますか？', BOX],
    ['not known', { kind: 'unknown' } as Deposits, '預けてある分\nを相手に任せますか？', BOX + NOT_KNOWN],
    ['nothing there now', NOTHING, '預けてある分\nを相手に任せますか？', `${BOX}これから預ける分も同じです。今は、そこに何も預けていません。`],
  ])('%s', async (_name, deposits, title, box) => {
    expect(await said(entrust, { deposits })).toEqual([title, '任せる相手', ...WHOLE, box, RED]);
  });
});

describe('who gets it: everyone, whole', () => {
  it('by their name in the contacts, too', async () => {
    sources.contacts = [{ id: '1', address: WHO, name: 'Taro', icon: 'user', color: 'blue', trusted: false, createdAt: 0 }];
    expect((await said(allow, { deposits: lies([WE]) })).slice(1, 5)).toEqual(['使えるようになる相手', 'Taro', ...WHOLE]);
  });
  it('a key is no address, and nobody can say whose it is', async () => {
    expect(await said(read(SERVICE, g('setAuthPubkeyHash', '0x1234', 5)))).toEqual([TAKE('お金やトークン'), '使えるようになる相手', '鍵（アドレスではありません）', `${NOT_KNOWN}${ALL}相手は鍵で指定されていて、だれなのかは分かりません。`, RED]);
  });
  it('one that cannot be read', async () => {
    const d = { ...read(SERVICE, f('setAuthorization', WHO, true)), right: { kind: 'take', to: null } } as Decoded;
    expect((await said(d)).slice(1, 3)).toEqual(['使えるようになる相手', '読めません']);
  });
  it('several, in one right or in one multicall; one who gets two rights once, with both', async () => {
    const two = { ...read(SERVICE, f('setAuthorization', WHO, true)), right: { kind: 'take', to: WHO, more: [OTHER] } } as Decoded;
    expect((await said(two)).slice(1, 7)).toEqual(['使えるようになる相手', ...WHOLE, '使えるようになる相手', ...OTHER_WHOLE]);
    const both = read(SERVICE, multi(f('setAuthorization', WHO, true), f('setClaimerFor', WHO)));
    expect((await said(both)).slice(1, 4)).toEqual(['使えるようになる相手、新しい受け取り先', ...WHOLE]);
  });
});

describe('in a multicall', () => {
  it('it leads, as an allowance without a limit does; another right is told below, with who gets it above', async () => {
    const lines = await said(read(COMET, multi(f('claim'), f('setClaimerFor', OTHER), f('allow', WHO, true))), { deposits: lies([WE]) });
    expect(lines).toEqual([
      TAKE('3.2 WETH'),
      ...CAN,
      '新しい受け取り先',
      ...OTHER_WHOLE,
      expect.stringContaining(`${ALL}`),
      '報酬の受け取り先も変わります。報酬の額は分かりません。',
      RED,
    ]);
    expect(lines.at(-3)).toContain('ほかに 2 件の操作もいっしょに実行します。');
  });
  it('one that does not lead: that it is given too, with what lies there', async () => {
    const beside = (...more: Hex[]) => read(COMET, multi(f('approve', WHO, MAX), ...more));
    // (Not a market: an allowance of all of a token goes before a right to the rewards, and a right to a deposit before both.)
    const lines = await said(beside(f('setClaimerFor', OTHER)), { markets: new Set(), balance: 5_000_000n });
    expect(lines[0]).toBe('あなたの\n5 cUSDCv3\nの送金許可を相手に与えますか？');
    expect(lines).toContain('報酬の受け取り先も変わります。報酬の額は分かりません。');
    const taken = await said(read(SERVICE, multi(f('setAuthorization', WHO, true), f('setAuthorization', OTHER, true), f('setAccountOperator', ME, OTHER, true))));
    // Two that put the same at stake are said once, however many get one; one that reaches the wallet too is another.
    // That it is not known how much lies there is said of the first of them, and holds for both.
    expect(taken.filter((l) => l.startsWith('預けてある分を動かせる許可も出ます。'))).toEqual([`預けてある分を動かせる許可も出ます。${REACHES}`]);
    expect(taken.join().split(NOT_KNOWN)).toHaveLength(2);
    expect(taken.join()).toContain(OTHER_WHOLE.join());
  });
});

describe('in a call that someone else carries out', () => {
  const LEAD = '署名すると、ほかの人があなたの名前で、次の操作を実行できます：';
  const NO: Deposits = { kind: 'unknown' };
  it.each([
    // Not all that can be taken is a deposit: 「など」.
    ['take, at a service that reaches the wallet', COMET, f('allow', WHO, true), lies([WE]), '預けてある分など（3.2 WETH）を、0x3C44 ・・ 93BC がいつでも引き出せるようにする'],
    ['take', SERVICE, f('setAuthorization', WHO, true), NO, '預けてある分（いくらかは分かりません）を、0x3C44 ・・ 93BC がいつでも引き出せるようにする'],
    ['the owner’s place', SERVICE, f('setWithdrawalAddress', ME, WHO, true), NO, '預けてある分（いくらかは分かりません）を、0x3C44 ・・ 93BC に渡す'],
    ['to nobody', SERVICE, g('changeOwner', ME, zeroAddress), NO, '預けてある分（いくらかは分かりません）を捨てる（もうだれも引き出せなくなる）'],
    ['borrow', DEBT, f('approveDelegation', WHO, MAX), lies([HUNDRED]), 'あなたの担保で、0x3C44 ・・ 93BC がいつでも借りられるようにする（今は 100 USDC）'],
    ['rewards', SERVICE, f('setClaimerFor', WHO), NO, '報酬の受け取り先を、0x3C44 ・・ 93BC に変える（報酬の額は分かりません）'],
    ['entrust', SERVICE, f('delegateTo', WHO, { signature: '0x', expiry: 0n }, hash), NOTHING, '預けてある分（今は 0、これから預ける分も）を、0x3C44 ・・ 93BC に任せる'],
    ['what was allowed before', SERVICE, g('upgradeTo', WHO), NO, '前に許可を出したトークンや NFT（いくらかは分かりません）を、0x3C44 ・・ 93BC がいつでも動かせるようにする'],
  ])('%s', async (_name, to, data, deposits, line) => {
    expect(await signed(carried(to, data), { deposits })).toEqual(['このサイトに\nあなたの代わりの操作を任せますか？', LEAD + line, RED]);
  });
});

it.each<[string, (data: Hex) => Decoded, boolean, string]>([
  ['that someone else carries out', (data) => carried(SERVICE, data), false, '0x3C44 ・・ 93BC'],
  // (The one who gets the most is whole above, as of one that comes alone.)
  ['that is run on Base', (data) => read(PORTAL, f('depositTransaction', SERVICE, 0n, 100000n, false, data)), true, '上の相手'],
])('in a multicall %s: by their ends in the box, in one line, and whole in the list of its calls', async (_name, of, isTransaction, who) => {
  const x = await drawn(of(multi(f('setAuthorization', WHO, true), g('changeOwner', ME, zeroAddress), multi(f('setAuthorization', OTHER, true)))), isTransaction, seen());
  expect(x.closed).toContain(`預けてある分（いくらかは分かりません）を、${who} と 0x90F7 ・・ b906 がいつでも引き出せるようにする`);
  expect(isTransaction ? bodyOf(x.closed).slice(1, 4) : CAN).toEqual(CAN);
  expect(detailsOf(x).filter(([label]) => label.startsWith('操作'))).toEqual([
    ['操作 1', `0xeecea000 ${WHO}`],
    ['操作 2', expect.stringMatching(/^0x[0-9a-f]{8} だれのものでもないアドレス$/)],
    ['操作 3', expect.any(String)],
    ['操作 3-1', `0xeecea000 ${OTHER}`],
  ]);
});
it('in a multicall of the owner’s own: whole above, and not again in the list', async () => {
  const x = await drawn(read(SERVICE, multi(f('setAuthorization', WHO, true), f('claim'))), true, seen());
  expect(bodyOf(x.closed).slice(1, 4)).toEqual(CAN);
  expect(detailsOf(x)).toContainEqual(['操作 1', '0xeecea000']);
  expect(x.open.join()).not.toContain(WHO);
});

it('given on another network: what lies there, by its own words', async () => {
  const lines = await said(read(PORTAL, f('depositTransaction', COMET, 0n, 100000n, false, f('allow', WHO, true))), { deposits: lies([WE]) });
  expect(lines[0]).toBe('Base での操作を実行しますか？');
  expect(lines.slice(1, 4)).toEqual(CAN);
  expect(lines[4]).toBe(`Base で、あなたの名前の許可が出ます。預けてあるのは 3.2 WETH です。${ALL}そこでは、もう確認は出ません。心当たりがなければ、ことわってください。`);
  expect(has.asked).toEqual([`comet base ${COMET.toLowerCase()}`]);
});

it('taken back: the ordinary call it was, and nothing is read', async () => {
  const lines = await said(read(COMET, f('allow', WHO, false)));
  expect([lines[0], lines.at(-1)]).toEqual(['このサイトの操作を実行しますか？', 'スワイプで実行する']);
  expect(has.asked).toEqual([]);
});

describe('a step of an extension keeps its own sheet: its function in the title, and nothing is read for it', () => {
  const stepOf = async (address: Address, functionName: string, d: Decoded, title = `コントラクトの関数\n${functionName} を実行しますか？`) => {
    const view = { step: [1, 1], label: null, contract: { address, name: null, standing: 'exact' }, functionName, signature: `${functionName}(address)`, args: [], raw: [], fixed: [], allowanceTo: null, value: null, values: [] } as unknown as StepView;
    const x = await drawn(d, true, undefined, { host: '', signer: undefined, extension: { name: '金庫に預ける', view, simulation: { kind: 'moves', out: [], in: [] } } });
    expect(x.closed[0]).toBe(title);
    expect(has.asked).toEqual([]);
    return x;
  };
  it('a lasting right: what it is, without how much; the contract once', async () => {
    Object.assign(has, { deposits: lies([WE]) });
    const { closed, open } = await stepOf(COMET, 'allow', allow);
    expect(closed.join('\n')).not.toMatch(/3\.2 WETH|0x3C44/);
    expect(closed.join('\n')).toContain('引き出せるようになります');
    expect(open.filter((l) => l === COMET)).toHaveLength(1);
  });
  it('and the order of its calls, whoever gets the most', async () => {
    // (After those the contract it calls.)
    const people = ({ closed }: { closed: string[] }) => closed.filter((l) => /^0x/.test(l)).slice(0, 2);
    const sends = await stepOf(USDC, 'multicall', read(USDC, multi(f('transfer', WHO, 5n), f('transfer', OTHER, 6n))), '2 件の送金で、合計\n11 （0xA0b8 ・・ eB48 のトークン。送る数のまま） を送りますか？');
    expect(people(sends)).toEqual(['0x3C44 ・・ 93BC', '0x90F7 ・・ b906']);
    const owners = await stepOf(SERVICE, 'multicall', read(SERVICE, multi(f('transferOwnership', WHO), f('transferOwnership', OTHER))));
    expect(people(owners)).toEqual(['0x3C44 CdDd B6a9 00fa 2b58', '0x90F7 9bf6 EB2c 4f87 0365']);
  });
  // What trying the step showed stands on its sheet in a box of its own: no word that how much is not known.
  const onBase = (to: Address, data: Hex) => read(PORTAL, f('depositTransaction', to, 0n, 100000n, false, data));
  const NO_MORE = 'そこでは、もう確認は出ません。心当たりがなければ、ことわってください。';
  it.each<[string, Decoded, string]>([
    ['a contract’s money', read(SERVICE, f('setPayout', WHO)), 'お金の届け先を変える操作です。これから入るお金が、ほかのアドレスに行くようになります。サイトに頼まれてすることはありません。ことわってください。'],
    ['an owner', read(SERVICE, f('transferOwnership', WHO)), 'コントラクトの持ち主を変える操作です。中のお金も、新しい持ち主が動かせるようになります。サイトに頼まれてすることはありません。ことわってください。'],
    ['a call on Base', onBase(SERVICE, f('claim')), `Base で、中身をすべては読み解けない操作が、あなたの名前で実行されます。そこにあるお金やトークンが動くことがあります。${NO_MORE}`],
    ['a send there', onBase(VAULT, f('transfer', WHO, 5n)), `Base にあるあなたのトークンが、受け取り先に送られます。${NO_MORE}`],
    ['all of a token there', onBase(BASE_USDC, f('approve', WHO, MAX)), `Base にあるあなたの USDC を、いつでも全部動かせる許可が出ます。${NO_MORE}`],
    ['all of another there', onBase(VAULT, f('approve', WHO, MAX)), `Base にあるあなたのトークンを、いつでも動かせる許可が出ます。${NO_MORE}`],
    ['a collection there', onBase(COLLECTION, f('setApprovalForAll', WHO, true)), `Base にあるあなたの NFT を、いつでも全部動かせる許可が出ます。${NO_MORE}`],
  ])('%s: the words it had', async (name, d, box) => {
    const { closed, open } = await stepOf(SERVICE, 'doIt', d);
    expect(closed).toContain(box);
    expect(closed.join('\n')).not.toMatch(/分かりません/);
    // (The sentence on that one does not say that it is all of it: くわしく見る does.)
    expect(open.includes('無制限')).toBe(name === 'all of another there');
  });
});

it('one that somebody else’s vault gives is no different', async () => {
  expect((await said(read(VAULT, f('setAuthorization', WHO, true))))[0]).toBe(TAKE('お金やトークン'));
});
