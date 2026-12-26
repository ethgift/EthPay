/**
 * Allowances of one token in one multicall that are without a limit only together (audit A4-J274): each by itself is an
 * amount, the largest of them half of what a number can hold, and so the sheet was blue and asked about 「2 件の操作」, while
 * the line below said 「USDC を全部」, and with 「たしかめない」 nothing was confirmed. Now they are what one of everything is:
 * in the title and the box, in the question after the swipe, in red, and always confirmed.
 */
import { getAddress, zeroAddress, type Address, type Hex } from 'viem';

import { riskOf, type Decoded } from '@/core/decode/decode';
import { alwaysAsked } from '@/core/provider/authPolicy';
import { bodyOf, carried, detailsOf, drawn, E18, f, JPYC, ME, multi, PORTAL, read, SERVICE, THIEF, twice, USDC } from '@/test/drawRequest';
import { has, nobodySays, sources, VAULT } from '@/test/requestMocks';
import { confirmQuestion, type SheetSaid } from '@/wallet/requestFlow';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

const OTHER = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const USDB = getAddress('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
const HALF = 2n ** 127n;
/** Half of it to the last digit, in USDC. */
const HALF_SAID = '170,141,183,460,469,231,731,687,303,715,884.105728 USDC';
const RED = 'スワイプで許可する';
const ask = (decoded: Decoded, isTransaction = true) => confirmQuestion({ decoded, isTransaction, networkId: 'ethereum', plain: 'サイトの依頼を確認します。', self: ME });
const [first, more] = [f('approve', THIEF, HALF), f('increaseAllowance', THIEF, HALF)];

beforeEach(() => {
  Object.assign(has, nobodySays());
  sources.contacts = [];
});

describe('A4-J274: allowances that are all of a token only together', () => {
  it.each<[string, Decoded, string, number]>([
    ['for one person', read(USDC, multi(first, more)), '0xBAd0…0Bad', 1],
    ['for two', read(USDC, multi(first, f('approve', OTHER, HALF))), '0xBAd0…0Bad など 2 人', 1],
    ['one of them in a multicall inside', read(USDC, multi(first, multi(more))), '0xBAd0…0Bad', 1],
    ['beside one that is taken back', read(USDC, multi(f('approve', OTHER, 0n), first, more)), '0xBAd0…0Bad', 2],
    ['in four parts', read(USDC, multi(...Array.from({ length: 4 }, () => f('increaseAllowance', THIEF, HALF / 2n)))), '0xBAd0…0Bad', 3],
  ])('%s: as one of everything', async (_, d, who, besides) => {
    const x = await drawn(d, true);
    expect(x.large.join('')).toContain('USDC 全部');
    const body = bodyOf(x.closed);
    expect(body[0]).toMatch(/^あなたの\s*USDC 全部\s*の送金許可を相手に与えますか？$/);
    expect(body.join('')).toContain(`ほかに ${besides} 件の操作もいっしょに実行します。`);
    expect(body.at(-1)).toBe(RED);
    expect(ask(d)).toBe(`USDC を全部、${who} が使える許可を出します。`);
    expect([riskOf(d), alwaysAsked(d), twice(x.open)]).toEqual(['danger', 'unlimited', []]);
    // No number stands for it, but in くわしく見る, where each call says its own.
    expect(x.closed.join('')).not.toMatch(/\d{3},\d{3},\d{3}/);
    expect(detailsOf(x).flat().join('\n')).not.toContain('無制限');
  });

  it('each call by its own number in くわしく見る', async () => {
    const x = await drawn(read(USDC, multi(first, more)), true);
    expect(detailsOf(x).slice(-2)).toEqual([
      ['操作 1', `approve ${THIEF} ${HALF_SAID}`],
      ['操作 2', `increaseAllowance ${THIEF} ${HALF_SAID}`],
    ]);
  });

  it('by a signature that someone else carries out, and on another network', async () => {
    const [signed, there] = [carried(USDC, multi(first, more)), read(PORTAL, f('depositTransaction', USDB, 0n, 1_000_000n, false, multi(first, more)))];
    for (const [d, isTransaction] of [[signed, false], [there, true]] as const) {
      const x = await drawn(d, isTransaction);
      expect(x.closed.join('')).toMatch(/USDC を全部（今の残高は分かりません）、.* が使えるようにする（2 件）/);
      expect([alwaysAsked(d), twice(x.open)]).toEqual(['unlimited', []]);
    }
  });

  // Nobody can use anything by one for the account that signs, or for nobody: these count for nothing (audit A4-J286).
  it.each<[string, Hex[]]>([
    ['for the account that signs', [f('approve', ME, 2n * HALF - 5_000_000n)]],
    ['for nobody', [f('approve', zeroAddress, 2n * HALF - 5_000_000n)]],
    ['for both', [f('approve', ME, HALF), f('approve', zeroAddress, HALF)]],
  ])('beside one %s, 5 USDC for somebody are 5 USDC', async (_, own) => {
    const calls = multi(...own, f('approve', THIEF, 5_000_000n));
    const [d, signed, there] = [read(USDC, calls), carried(USDC, calls), read(PORTAL, f('depositTransaction', USDB, 0n, 1_000_000n, false, calls))];
    const x = await drawn(d, true);
    expect(x.large).toEqual(['5 USDC まで']);
    expect([riskOf(d), alwaysAsked(d), alwaysAsked(signed), alwaysAsked(there), twice(x.open)]).toEqual(['caution', null, null, null, []]);
    expect(ask(d)).toBe('5 USDC まで、0xBAd0…0Bad が使える許可を出します。ほかの操作もいっしょに実行します。');
    for (const [y, isTransaction] of [[signed, false], [there, true]] as const) {
      const words = (await drawn(y, isTransaction)).closed.join('');
      expect(words).toContain('5 USDC まで、');
      expect(words).not.toContain('USDC を全部（今の残高は分かりません）、0xBAd0');
    }
  });

  // The box said 「USDC を全部」, on a blue sheet of which nothing is confirmed with 「たしかめない」 (audit A4-J293).
  it.each<[string, Address, Address, string]>([
    ['the account that signs', USDC, ME, '340,282,366,920,938,463,463,374,607,431,768.211456 USDC'],
    ['nobody', USDC, zeroAddress, '340,282,366,920,938,463,463,374,607,431,768.211456 USDC'],
    ['the account that signs, of a token that is not listed', VAULT, ME, '340,282,366,920,938,463,463.374607 steakUSDC'],
  ])('two halves for %s give nobody anything: so many, in the box as in the question', async (_, token, who, much) => {
    const d = read(token, multi(f('approve', who, HALF), f('increaseAllowance', who, HALF)));
    const x = await drawn(d, true);
    // (What the sheet has read of a token goes with the swipe.)
    const said: SheetSaid | undefined = token === VAULT ? { read: [{ address: VAULT, name: { symbol: 'steakUSDC', decimals: 18, stranger: true } }] } : undefined;
    const [body, question] = [bodyOf(x.closed), confirmQuestion({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'サイトの依頼を確認します。', self: ME, said })];
    expect(body[0]).toBe('このサイトの 2 件の操作をまとめて実行しますか？');
    expect(body.filter((l) => l.startsWith('使えるようになる量：'))).toEqual([expect.stringContaining(much)]);
    expect(question).toContain(much);
    expect([...x.closed, question].join('')).not.toContain('全部');
    expect([riskOf(d), alwaysAsked(d), twice(x.open)]).toEqual(['caution', null, []]);
  });

  // The box said 「79,228,162,514,264,337,593,543.95034 USDC」 (audit A4-J295).
  it.each<[string, Hex, Address, string]>([
    ['a collection', f('setApprovalForAll', THIEF, true), THIEF, 'USDC を全部（今の残高は分かりません）'],
    ['a collection, and a small one for somebody else', f('setApprovalForAll', THIEF, true), SERVICE, 'USDC を全部（今の残高は分かりません）'],
    ['a right', f('allow', THIEF, true), THIEF, 'USDC を全部（今の残高は分かりません）'],
  ])('beside one that is all of it by itself, a small one does not make it a number, under a title that speaks of %s', async (_, first, small, much) => {
    const d = read(USDC, multi(first, f('approve', THIEF, 2n ** 96n - 1n), f('approve', small, 5n)));
    const x = await drawn(d, true);
    const question = confirmQuestion({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'サイトの依頼を確認します。', self: ME });
    expect(bodyOf(x.closed).filter((l) => l.startsWith('使えるようになる量：'))).toEqual([expect.stringContaining(much)]);
    expect([...x.closed, question].join('')).not.toContain('79,228,162,514');
    expect([riskOf(d), alwaysAsked(d), twice(x.open)]).toEqual(['danger', 'unlimited', []]);
  });

  it('a unit less is an amount, as before; and beside one that is all of it by itself, the other stays what it is', async () => {
    const below = read(USDC, multi(first, f('increaseAllowance', THIEF, HALF - 2n)));
    const x = await drawn(below, true);
    expect(bodyOf(x.closed)[0]).toBe('このサイトの 2 件の操作をまとめて実行しますか？');
    expect(ask(below)).toBe('340,282,366,920,938,463,463,374,607,431,768.211454 USDC まで、0xBAd0…0Bad が使える許可を出します。');
    expect([riskOf(below), alwaysAsked(below)]).toEqual(['caution', null]);

    const beside = read(JPYC, multi(f('approve', THIEF, 5n * E18), f('approve', OTHER, 2n ** 256n - 1n)));
    expect(ask(beside)).toBe('JPYC を全部、0x3C44…93BC など 2 人 が使える許可を出します。');
    expect(detailsOf(await drawn(beside, true)).slice(-2)).toEqual([
      ['操作 1', `approve ${THIEF} 5 JPYC`],
      ['操作 2', `approve ${OTHER} 無制限`],
    ]);
  });
});
