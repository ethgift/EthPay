/**
 * What one request does several times is one thing on its sheet (the owner's decisions D3 and D8 of 2026-12-24): one token
 * with what it comes to, one person, one sentence; and the box says what the title has not said. Each was there twice, or
 * added up to more than there is, in the review of D8.
 */
import { encodeFunctionData, getAddress, zeroAddress, type Address } from 'viem';

import type { Decoded } from '@/core/decode/decode';
import type { StepView } from '@/core/extensions/describe';
import { bodyOf, drawn, E18, f, JPYC, MAX, ME, multi, permit2Abi, permitBatch, read, seen, SERVICE, SOON, THIEF, twice, USDC, WETH } from '@/test/drawRequest';
import { COLLECTION, has, nobodySays, VAULT } from '@/test/requestMocks';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));
/** Whether the allowances are within what the owner set (送金認証の設定). Nothing is set, so that otherwise any is past it. */
let mockWithin = false;
jest.mock('@/wallet/spending', () => {
  const real = jest.requireActual<typeof import('@/wallet/spending')>('@/wallet/spending');
  return {
    ...real,
    allowanceExcessNow: (...of: Parameters<typeof real.allowanceExcessNow>) => (mockWithin ? null : real.allowanceExcessNow(...of)),
    allowancesPastNow: (...of: Parameters<typeof real.allowancesPastNow>) => (mockWithin ? [] : real.allowancesPastNow(...of)),
  };
});

const RED = 'スワイプで許可する';
const BLUE = 'スワイプで実行する';
const M = 10n ** 6n;
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const OTHER = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const CAN = '使えるようになる相手';
const whole = (a: Address) => [`0x${a.slice(2, 6)} ${a.slice(6, 10)} ${a.slice(10, 14)} ${a.slice(14, 18)} ${a.slice(18, 22)}`, `${a.slice(22, 26)} ${a.slice(26, 30)} ${a.slice(30, 34)} ${a.slice(34, 38)} ${a.slice(38)}`];
const lines = async (d: Decoded, isTransaction = true, trial?: Parameters<typeof drawn>[2]) => bodyOf((await drawn(d, isTransaction, trial)).closed);

beforeEach(() => {
  Object.assign(has, nobodySays());
  mockWithin = false;
});

describe('several allowances of a token are one amount, whatever a later one seems to take the place of', () => {
  const approve = (to: Address, jpyc: bigint) => f('approve', to, jpyc * E18);
  it.each<[string, string, Decoded, string]>([
    // (The second call may fail, and whoever a call between the two reaches may have used the first by then.)
    ['100, then 200, to one', '300 JPYC', read(JPYC, multi(approve(THIEF, 100n), approve(THIEF, 200n))), JPYC],
    ['200, then 100, to one', '300 JPYC', read(JPYC, multi(approve(THIEF, 200n), approve(THIEF, 100n))), JPYC],
    ['300, and then nothing any more', '300 JPYC', read(JPYC, multi(approve(THIEF, 300n), approve(THIEF, 0n))), JPYC],
    ['100 to one, and 200 to another', '300 JPYC', read(JPYC, multi(approve(THIEF, 100n), approve(WHO, 200n))), JPYC],
    ['100, a call that is not read, and 200', '300 JPYC', read(JPYC, multi(approve(THIEF, 100n), f('claim'), approve(THIEF, 200n))), JPYC],
  ])('%s: %s', async (_name, sum, d) => {
    const PAST = `設定した額より多い許可です。取り消すまで、後から入れたお金も含めて、${sum} まで動かせます。`;
    expect((await lines(d, true, seen())).slice(-2)).toEqual([PAST, BLUE]);
    mockWithin = true;
    expect((await lines(d, true, seen())).slice(-2)).toEqual([`使えるようになる量：${sum}`, BLUE]);
  });
  it('the rows of one signature for Permit2: the larger one of each token, as where it is the only token', async () => {
    const d = permitBatch(WHO, [[USDC, 100n * M], [USDC, 200n * M], [WETH, 5n * E18]]);
    expect(await lines(d, false)).toContain('設定した額より多い許可です。許可が終わる日まで、後から入れたお金も含めて、200 USDC、5 WETH まで動かせます。');
    mockWithin = true;
    expect(await lines(d, false)).toContain('引き出せるようになる量：200 USDC、5 WETH');
    expect((await lines(permitBatch(WHO, [[USDC, 100n * M], [USDC, 200n * M]]), false))[0]).toBe('200 USDC の\n引き出し権限を与える\n署名をしますか？');
  });
});

it('several who may borrow besides the one in the title: how much that is in all, once', async () => {
  Object.assign(has, { lent: { symbol: 'JPYC', decimals: 18 } });
  const lend = (to: Address, jpyc: bigint) => f('approveDelegation', to, jpyc * E18);
  const ALSO = (n: string) => `あなたの担保で借りる許可も出ます。借りられるのは ${n} JPYC までです。`;
  for (const [calls, sum] of [
    [[lend(OTHER, 900n), lend(THIEF, 5n), lend(WHO, 1000n)], '905'],
    // (As much as in the title, too.)
    [[lend(OTHER, 1000n), lend(WHO, 1000n)], '1,000'],
  ] as const) {
    const { closed, open } = await drawn(read(SERVICE, multi(...calls)), true, seen());
    expect(closed.join('\n').split('あなたの担保で借りる許可も出ます。')).toHaveLength(2);
    expect(closed.join('\n')).toContain(ALSO(sum));
    if (sum === '905') expect([twice(closed), twice(open)]).toEqual([[], []]);
  }
});

describe('one token named twice by a right is one token', () => {
  const ship = (tokens: Address[], amounts: bigint[]) => read(SERVICE, f('ship', THIEF, '0x', tokens, amounts));
  it('all of it: with what the owner has of it once', async () => {
    Object.assign(has, { balance: 1250n * M });
    for (const amounts of [[MAX, MAX], [5n * M, MAX]]) {
      expect(await lines(ship([USDC, USDC], amounts))).toEqual([
        'あなたの\n1,250 USDC\nの送金許可を相手に与えますか？',
        CAN,
        ...whole(THIEF),
        'この相手が、いつでも全部を動かせるようになります。これから入る USDC も同じです。',
        RED,
      ]);
    }
  });
  it('up to an amount: one sum', async () => {
    expect((await lines(ship([USDC, WETH, USDC], [M, E18, 2n * M])))[0]).toBe('あなたの\n3 USDC と 1 WETH\nの送金許可を相手に与えますか？');
  });
});

describe('one sentence', () => {
  it('for all that sends and moves of a token come to', async () => {
    const d = read(JPYC, multi(f('transferFrom', ME, THIEF, 20n * E18), f('transferFrom', ME, OTHER, 10n * E18), f('transfer', WHO, 10n * E18)));
    const said = await lines(d);
    expect(said[0]).toBe('20 JPYC を送りますか？');
    expect(said.at(-2)).toMatch(/ほかに 2 件の操作もいっしょに実行します。20 JPYC も出ていきます。$/);
  });
  it('for the site that one had better refuse, where two calls have it', async () => {
    const said = await lines(read(COLLECTION, multi(f('approve', THIEF, 77n), f('claim'))), true, seen());
    expect(said).toContain('この NFT を、このサイトがあなたの許可なく動かせるようになります。Uniswap への、読み解けない形の操作です。受け取り先を確かめられません。よく知らないサイトなら、ことわってください。ほかに 1 件の操作もいっしょに実行します。');
  });
  it('and where one of them is a multicall that cannot be read', async () => {
    const broken = `0xac9650d8${'ff'.repeat(32)}` as const;
    const router = 'Uniswap への、読み解けない形の操作です。受け取り先を確かめられません。よく知らないサイトなら、ことわってください。ほかに 1 件の操作もいっしょに実行します。';
    expect(await lines(read(COLLECTION, multi(broken, f('claim'))), true, seen())).toContain(router);
    // Alone it says so itself.
    expect((await lines(read(COLLECTION, broken), true, seen())).join('\n')).toMatch(/よく知らないサイトなら、ことわってください。/);
    // (A step of an extension keeps the box it had.)
    const view: StepView = { step: [1, 1], label: null, contract: { address: COLLECTION, name: 'Uniswap', standing: 'exact' }, functionName: 'multicall', signature: 'multicall(bytes[])', args: [], raw: [], fixed: [], allowanceTo: null, value: null, values: [] };
    const step = await drawn(read(COLLECTION, multi(broken, f('claim'))), true, undefined, { host: '', signer: undefined, extension: { name: '整理', view, simulation: { kind: 'moves', out: [], in: [] } } });
    expect(bodyOf(step.closed)).toContain(`中身を読み解けない、まとめた操作です。よく知らないサイトなら、ことわってください。${router}`);
  });
  it('for two more who may borrow, how much not being known', async () => {
    const lend = (to: Address, amount: bigint) => f('approveDelegation', to, amount * E18);
    const said = await lines(read(SERVICE, multi(lend(THIEF, 5000n), lend(OTHER, 5001n), lend(WHO, 5002n))), true, seen());
    expect(said.filter((l) => l.includes('あなたの担保で借りる許可も出ます。'))).toEqual(['あなたの担保で借りる許可も出ます。いくら借りられるかは分かりません。']);
    // All three are there whole.
    for (const a of [THIEF, OTHER, WHO]) expect(said).toEqual(expect.arrayContaining(whole(a)));
  });
});

it('one who is sent some and may use the rest: once, whole, as both', async () => {
  Object.assign(has, { balance: 1250n * E18 });
  const said = await lines(read(JPYC, multi(f('transfer', THIEF, 10n * E18), f('approve', THIEF, MAX))));
  expect(said.slice(0, 4)).toEqual(['あなたの\n1,250 JPYC\nの送金許可を相手に与えますか？', `送り先、${CAN}`, ...whole(THIEF)]);
  expect(said.join('\n').match(/0xBAd0/g)).toHaveLength(1);
});

describe('what goes to somebody by a payout is said, whatever stands beside it', () => {
  const pays = f('redeem', 900n * E18, THIEF, ME);
  const speck = encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [USDC, WHO, 1n, Number(SOON)] });
  const NOT_READ = '受け取り先にどれだけ届くのかは読めません。';
  // (A speck of a token that the wallet knows was enough, and the 900 could not be read: only one token more is read.)
  it.each<[string, Decoded, string]>([
    ['alone', read(VAULT, pays), '出ていく量：900 steakUSDC'],
    ['after an allowance of a speck', read(VAULT, multi(speck, pays)), '出ていく量：900 steakUSDC'],
    ['before it', read(VAULT, multi(pays, speck)), '出ていく量：900 steakUSDC'],
    ['after a payout of a speck', read(VAULT, multi(f('withdraw', USDC, 1n, WHO), pays)), '出ていく量：0.000001 USDC、900 steakUSDC'],
    ['before it, too', read(VAULT, multi(pays, f('withdraw', USDC, 1n, WHO))), '出ていく量：0.000001 USDC、900 steakUSDC'],
  ])('%s', async (_name, d, line) => {
    const said = await lines(d);
    expect(said).toContain(line);
    expect(said).not.toContain(NOT_READ);
  });
  it('to nobody: said in words, with nothing to compare', async () => {
    const said = await lines(read(VAULT, multi(f('redeem', 1000n * E18, zeroAddress, ME), f('transfer', zeroAddress, 5n * E18))));
    expect(said.slice(1, 3)).toEqual(['受け取り先', 'だれのものでもないアドレス']);
    expect(said.join('\n')).not.toContain('はじめて送る相手');
  });
});

describe('the box says what the title has not', () => {
  const NO_REASON = 'サイトに頼まれてすることはありません。ことわってください。';
  it.each<[string, Decoded, boolean, string, string]>([
    ['a new owner', read(SERVICE, f('transferOwnership', THIEF)), true, 'コントラクトの持ち主を変えますか？', `中のお金も、新しい持ち主が動かせるようになります。${NO_REASON}そこにいくら入っているかは分かりません。`],
    ['one more admin', read(SERVICE, f('grantRole', `0x${'00'.repeat(32)}`, THIEF)), true, 'コントラクトの管理者を増やしますか？', `新しい管理者は、持ち主と同じことができます。${NO_REASON}そこにいくら入っているかは分かりません。`],
    ['a new payout address', read(SERVICE, f('setPayout', THIEF)), true, 'お金の届け先\nを変えますか？', `これから入るお金が、ほかのアドレスに行くようになります。その額は分かりません。${NO_REASON}`],
    ['a signature for two tokens', permitBatch(THIEF, [[USDC, 100n * M], [WETH, E18]]), false, '2 種類のトークンの\n引き出し権限を与える\n署名をしますか？', '相手は、この署名を使ってそれぞれを引き出すことができるようになります（「くわしく見る」に全部あります）。よく知らないサイトなら、ことわってください。'],
  ])('%s', async (_name, d, isTransaction, title, box) => {
    const said = await lines(d, isTransaction);
    expect(said[0]).toBe(title);
    expect(said).toContain(box);
  });
});
