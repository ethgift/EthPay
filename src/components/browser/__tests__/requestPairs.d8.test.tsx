/**
 * Two calls in one multicall: every pair of those that let someone take something, in one the owner makes, one that
 * someone else carries out, and one that is run on Base. Nothing stands twice on the sheet (the owner's decision D3 of
 * 2026-12-24), and whoever gets something is there whole, at the latest in くわしく見る (D7). One call at a time, with
 * everything that can be read and tried: requestTable*.d8.
 */
import { encodeFunctionData, getAddress, parseAbi, zeroAddress, type Address, type Hex } from 'viem';

import { bodyOf, carried, detailsOf, drawn, E18, f, hash, JPYC, MAX, ME, multi, PORTAL, read, seen, SERVICE, THIEF, twice, USDC, WETH } from '@/test/drawRequest';
import { COLLECTION, COMET, has, nobodySays, VAULT } from '@/test/requestMocks';
import type { Decoded } from '@/core/decode/decode';
import type { Deposits } from '@/wallet/holdings';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
// As the real ones: of a service that cannot be read nobody says what lies there; what may be borrowed is no deposit.
jest.mock('@/wallet/holdings', () => {
  const { holdings } = jest.requireActual('@/test/requestMocks');
  const lent: Deposits = { kind: 'known', amounts: [{ symbol: 'DAI', decimals: 18, amount: 44n * 10n ** 18n }], unnamed: 0 };
  return {
    ...holdings,
    depositsFor: async (...[network, owner, contract, right]: Parameters<typeof import('@/wallet/holdings').depositsFor>): Promise<Deposits> =>
      right.read === 'comet' ? holdings.depositsFor(network, owner, contract, right) : right.read === 'aave-debt' && jest.requireActual('@/test/requestMocks').has.balance ? lent : { kind: 'unknown' },
  };
});
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses, no real funds.
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const OTHER = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const abi = parseAbi(['function changeOwner(address from, address to)']);

/** Who gets it, and how much where the call says that: each of a pair another amount. */
const CALLS: Record<string, (to: Address, n: bigint) => Hex> = {
  'not read': () => f('claim'),
  'a send': (a, n) => f('transfer', a, (10n + n) * E18),
  'a move': (a, n) => f('transferFrom', ME, a, (20n + n) * E18),
  'an allowance': (a, n) => f('approve', a, (30n + n) * E18),
  'all of a token': (a) => f('approve', a, MAX),
  'a collection': (a) => f('setApprovalForAll', a, true),
  'take, Compound': (a) => f('allow', a, true),
  'take, Morpho': (a) => f('setAuthorization', a, true),
  'take, Euler': (a) => f('setAccountOperator', ME, a, true),
  'take over': (a) => f('setWithdrawalAddress', ME, a, true),
  'to nobody': () => encodeFunctionData({ abi, functionName: 'changeOwner', args: [ME, zeroAddress] }),
  borrow: (a) => f('approveDelegation', a, MAX),
  'borrow, up to': (a, n) => f('approveDelegation', a, (5000n + n) * E18),
  entrust: (a) => f('delegateTo', a, { signature: '0x', expiry: 0n }, hash),
  rewards: (a) => f('setClaimerFor', a),
  'what was let': (a) => f('registerAllowedOrderSigner', a, true),
  'tokens that were let': (a, n) => f('ship', a, '0x', [JPYC, WETH], [(1000n + n) * E18, (40n + n) * E18]),
  'all of a token that was let': (a) => f('ship', a, '0x', [USDC], [MAX]),
  'an owner': (a) => f('transferOwnership', a),
};
const names = Object.keys(CALLS);

const onBase = (to: Address, data: Hex) => read(PORTAL, f('depositTransaction', to, 0n, 100000n, false, data));
const WAYS = {
  'the owner’s own': { of: read, isTransaction: true },
  'carried out by someone else': { of: carried, isTransaction: false },
  'run on Base': { of: onBase, isTransaction: true },
};
const HAS: Record<string, Partial<typeof has>> = {
  something: { balance: 1250n * E18, nfts: 3n, deposits: { kind: 'known', amounts: [{ symbol: 'WETH', decimals: 18, amount: (32n * E18) / 10n }], unnamed: 0 }, lent: { symbol: 'JPYC', decimals: 18 } },
  nothing: { balance: 0n, nfts: 0n, deposits: { kind: 'known', amounts: [], unnamed: 0 }, lent: { symbol: 'JPYC', decimals: 18 } },
  'not known': { deposits: { kind: 'unknown', market: true } },
};

const wholeOn = (lines: string[], a: Address) => lines.join('').replace(/ /g, '').toLowerCase().includes(a.toLowerCase());
const isIn = (data: Hex, a: Address) => data.includes(a.slice(2).toLowerCase());

beforeEach(() => void Object.assign(has, nobodySays()));

// (At a market of Compound III only these two are something else than at any contract.)
const AT_A_MARKET = ['all of a token', 'take, Compound'];
describe.each([
  ['to a token the wallet does not know', VAULT, names],
  ['to a market of Compound III', COMET, AT_A_MARKET],
] as const)('%s', (_name, to, first) => {
  // (Up to 171 sheets each: more than the five seconds of a test on a busy Mac.)
  it.each([...first])(
    '%s, and each other',
    async (one) => {
      const faults: string[] = [];
      for (const other of to === COMET ? names : names.slice(names.indexOf(one))) {
        const calls = [CALLS[one](WHO, 1n), CALLS[other](OTHER, 2n)];
        for (const [way, { of, isTransaction }] of Object.entries(WAYS)) {
          for (const [much, what] of Object.entries(HAS)) {
            Object.assign(has, nobodySays(), what, { markets: new Set([COMET.toLowerCase()]) });
            const { closed, open } = await drawn(of(to, multi(...calls)), isTransaction, isTransaction ? seen() : undefined);
            const at = `${other}, ${way}, ${much}`;
            // (Two different things may both be 0.)
            for (const x of new Set([...twice(closed), ...twice(open)])) if (x !== '今は 0') faults.push(`${at}: twice: ${x}`);
            for (const [i, a] of [WHO, OTHER].entries()) if (isIn(calls[i], a) && !wholeOn(open, a)) faults.push(`${at}: ${a} is not whole`);
            // (On a blue sheet what trying it showed stands in place of that sentence.)
            if ([one, other].includes('not read') && !/読めません|読めない|読み解けない|送る前に試した/.test(closed.join())) faults.push(`${at}: not a word of the one that is not read`);
          }
        }
      }
      expect(faults).toEqual([]);
    },
    120_000,
  );
});

describe('in words', () => {
  const RED = 'スワイプで許可する';
  const LEAD = '署名すると、ほかの人があなたの名前で、次の操作を実行できます：';
  const CARRIED = ['このサイトに\nあなたの代わりの操作を任せますか？'];
  const draw = async (d: Decoded, isTransaction: boolean, what: Partial<typeof has> = {}) => {
    Object.assign(has, { markets: new Set([COMET.toLowerCase()]) }, what);
    const x = await drawn(d, isTransaction, isTransaction ? seen() : undefined);
    return { ...x, body: bodyOf(x.closed), rows: detailsOf(x) };
  };

  it('several who may take the same: in one line, with how much once; each whole in くわしく見る', async () => {
    const twoGet = multi(f('setApprovalForAll', WHO, true), f('setApprovalForAll', OTHER, true), f('setApprovalForAll', WHO, true));
    const x = await draw(carried(COLLECTION, twoGet), false, { nfts: 3n });
    expect(x.body).toEqual([...CARRIED, `${LEAD}NFT（0xC364 ・・ FE88）を全部（今は 3 個）、0x3C44 ・・ 93BC と 0x90F7 ・・ b906 が動かせるようにする`, RED]);
    expect(x.rows.filter(([label]) => label.startsWith('操作')).map(([, value]) => value)).toEqual([`setApprovalForAll ${WHO} 全部`, `setApprovalForAll ${OTHER} 全部`, `setApprovalForAll ${WHO} 全部`]);
    const right = await draw(carried(COMET, multi(f('allow', WHO, true), f('allow', OTHER, true))), false, HAS.something);
    expect(right.body[1]).toBe(`${LEAD}預けてある分など（3.2 WETH）を、0x3C44 ・・ 93BC と 0x90F7 ・・ b906 がいつでも引き出せるようにする`);
    const three = await draw(carried(USDC, multi(f('approve', WHO, MAX), f('approve', OTHER, MAX), f('approve', THIEF, MAX))), false, { balance: 1_250_000_000n });
    expect(three.body[1]).toBe(`${LEAD}USDC を全部（今は 1,250）、0x3C44 ・・ 93BC など 3 人 が使えるようにする`);
    expect(three.rows.filter(([label]) => label.startsWith('操作')).map(([, value]) => value)).toEqual([WHO, OTHER, THIEF].map((a) => `approve ${a} 無制限`));
  });
  it('the same call again, and those with an amount of their own: counted, and one by one', async () => {
    const again = await draw(carried(COLLECTION, multi(f('setApprovalForAll', WHO, true), f('setApprovalForAll', WHO, true))), false, { nfts: 3n });
    expect(again.body[1]).toBe(`${LEAD}NFT（0xC364 ・・ FE88）を全部（今は 3 個）、0x3C44 ・・ 93BC が動かせるようにする（2 件）`);
    const each = await draw(carried(USDC, multi(f('approve', WHO, 5_000_000n), f('approve', OTHER, 5_000_000n))), false);
    expect(each.body.slice(1, 3)).toEqual([`${LEAD}5 USDC まで、0x3C44 ・・ 93BC が使えるようにする`, '5 USDC まで、0x90F7 ・・ b906 が使えるようにする']);
  });
  it('many different ones: each on the sheet as it opens, the heaviest first', async () => {
    const sends = [1n, 2n, 3n, 4n, 5n, 6n].map((n) => f('transfer', WHO, n * 1_000_000n));
    const x = await draw(carried(USDC, multi(...sends, f('approve', OTHER, MAX))), false, { balance: 1_250_000_000n });
    expect(x.body.filter((l) => /USDC/.test(l))).toEqual([`${LEAD}USDC を全部（今は 1,250）、0x90F7 ・・ b906 が使えるようにする`, ...[6, 5, 4, 3, 2, 1].map((n) => `${n} USDC を 上の送り先 に送る`)]);
  });
  it('the address of a token that is not read stands once', async () => {
    const x = await draw(carried(VAULT, multi(f('approve', WHO, MAX), f('setApprovalForAll', WHO, true), f('approve', OTHER, 5n))), false);
    expect(x.body.slice(1)).toEqual([
      `${LEAD}NFT（0xBEEF ・・ 64CB）を全部（今いくつかは分かりません）、0x3C44 ・・ 93BC が動かせるようにする`,
      'トークン（上と同じ）を 0x3C44 ・・ 93BC が全部使えるようにする',
      // (Right after the first line on it.)
      'このトークンの名前と量は読めません。',
      'トークン（上と同じ）を 0x90F7 ・・ b906 が使えるようにする',
      RED,
    ]);
    // Whole in that sentence with くわしく見る open, and in no row.
    expect(x.open.filter((l) => l.includes(VAULT))).toEqual([expect.stringContaining(`NFT（${VAULT}）を全部`)]);
  });
  it('one on Base that pays somebody too: the contract is whole in the sentence, and in no row', async () => {
    const x = await draw(onBase(VAULT, multi(f('redeem', 1000n * E18, WHO, ME), f('approve', OTHER, MAX))), true);
    // Who can use all of it stands whole before who is paid.
    const whole = { other: ['0x90F7 9bf6 EB2c 4f87 0365', 'E785 982E 1f10 1E93 b906'], who: ['0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC'] };
    expect(x.body.slice(0, 7)).toEqual(['Base での操作を実行しますか？', '使えるようになる相手', ...whole.other, '受け取り先', ...whole.who]);
    expect(x.body.join()).toContain('トークン（0xBEEF ・・ 64CB）を 上の相手 が全部使えるようにする');
    expect(x.open.filter((l) => l.includes(VAULT))).toEqual([expect.stringContaining(`トークン（${VAULT}）を 上の相手 が全部使えるようにする`)]);
  });
  it('two rights over the same deposit: how much that is, or that it is not known, stands once', async () => {
    const x = await draw(read(SERVICE, multi(f('setAuthorization', WHO, true), f('setWithdrawalAddress', ME, OTHER, true))), true);
    expect(x.body[0]).toBe('預けてある\nお金やトークン\nを相手に渡しますか？');
    expect(x.body.slice(-3)).toEqual([
      'いくら預けてあるかは分かりません。この相手が全部を引き出せるようになり、あなたは引き出せなくなります。ほかに 1 件の操作もいっしょに実行します。',
      '預けてある分を動かせる許可も出ます。',
      RED,
    ]);
  });
});
