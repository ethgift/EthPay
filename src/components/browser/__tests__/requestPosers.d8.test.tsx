/**
 * What a contract says of itself never stands where the owner looks for the real thing (I5 of the plan of the owner's
 * decision D8 of 2026-12-24). A token that calls itself like one the wallet knows is said to be another one, without an
 * amount, wherever its amount would stand; a name that could finish the wallet's own sentence stands in 「」; and decimals
 * that no token has are none.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { decodeFunctionResult, erc20Abi, getAddress } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { Decoded } from '@/core/decode/decode';
import { bodyOf, detailsOf, drawn, E18, f, flow, MAX, ME, multi, openDetails, permit, read, requestOf, seen, SERVICE, sheet, signed, SOON, THIEF, wordsNow } from '@/test/drawRequest';
import { renderWithTheme } from '@/test/render';
import { has, nobodySays } from '@/test/requestMocks';
import { posingCheck } from '@/wallet/trial';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));
/** The site's own token says of itself what the test has it say. */
const mockSays: { symbol: string; decimals: number } = { symbol: '', decimals: 18 };
jest.mock('@/wallet/chainState', () => ({
  ...jest.requireActual('@/test/requestMocks').chainState,
  getClient: () => ({
    readContract: async ({ functionName }: { functionName: string }) => {
      if (functionName === 'symbol' || functionName === 'decimals') return mockSays[functionName];
      if (functionName === 'supportsInterface') return false;
      throw new Error('revert');
    },
  }),
}));

const RED = 'スワイプで許可する';
const BLUE = 'スワイプで実行する';
const M = 10n ** 6n;
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
/** The site's own token. */
const OWN = getAddress('0x00000000000000000000000000000000000abc01');
const says = (symbol: string, decimals = 18) => Object.assign(mockSays, { symbol, decimals });

beforeEach(() => void Object.assign(has, nobodySays()));

describe('one that calls itself USDC', () => {
  const ANOTHER = '「USDC」と名乗る別のトークン';
  const NOT_KNOWN = 'いくらかは分かりません。';
  const send = signed(
    OWN,
    { TransferWithAuthorization: 'address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce' },
    { from: ME, to: THIEF, value: `${100n * M}`, validAfter: '0', validBefore: `${SOON}`, nonce: `0x${'07'.repeat(32)}` },
  );
  beforeEach(() => says('USDC', 6));
  it.each<[string, Decoded, boolean, string, string]>([
    ['an allowance up to an amount', read(OWN, f('approve', THIEF, 100n * M)), true, `このサイトに\n${ANOTHER}を動かす許可を出しますか？`, BLUE],
    ['without a limit', read(OWN, f('approve', THIEF, MAX)), true, `あなたの\n${ANOTHER}\nの送金許可を相手に与えますか？`, RED],
    ['a send', read(OWN, f('transfer', THIEF, 100n * M)), true, `${ANOTHER} を送りますか？`, BLUE],
    ['two sends', read(OWN, multi(f('transfer', THIEF, 100n * M), f('transfer', WHO, 5n * M))), true, `2 件の送金で、合計\n${ANOTHER} を送りますか？`, BLUE],
    ['an allowance by a signature', permit(OWN, THIEF, 100n * M), false, `${ANOTHER}の\n引き出し権限を与える\n署名をしますか？`, RED],
    ['a send by a signature', send, false, `${ANOTHER}の\n引き出し権限を与える\n署名をしますか？`, 'スワイプで署名する'],
  ])('%s: that it is another one, and no amount', async (_name, d, isTransaction, title, swipe) => {
    const { closed } = await drawn(d, isTransaction);
    const said = bodyOf(closed);
    expect([said[0], said.at(-1)]).toEqual([title, swipe]);
    expect(said.join('\n')).toMatch(/いくらかは分かりません。|今の残高は分かりません。/);
    expect(said.join('\n')).not.toMatch(/(100|105|5) USDC/);
    // (Each once.)
    for (const once of [ANOTHER, NOT_KNOWN]) expect(said.join('\n').split(once).length).toBeLessThanOrEqual(2);
  });
  it('an allowance of all of it that the owner lowers to 100: it keeps the name it had, on the sheet and on the field', async () => {
    await renderWithTheme(sheet(requestOf(read(OWN, f('approve', THIEF, MAX)), true)));
    await act(async () => {});
    await openDetails();
    const field = () => screen.getAllByLabelText(/許可する量/)[0];
    expect(field().props.accessibilityLabel).toContain(ANOTHER);
    await act(async () => void fireEvent.changeText(field(), '100'));
    expect(bodyOf(wordsNow())[0]).toBe(`このサイトに\n${ANOTHER}を動かす許可を出しますか？`);
    expect(field().props.accessibilityLabel).toContain(ANOTHER);
    expect(wordsNow().join('\n')).not.toContain('100 USDC');
  });
});

describe('a name that could be a part of the wallet’s own sentence stands in 「」', () => {
  // (The last could be read as more of the amount.)
  it.each(['円入り、0 円', 'ETH 入り、0 円', '円もらえる。0 円', '000 STONE'])('%s, of what leaves when it is tried', async (name) => {
    // It calls itself like no token the wallet knows.
    expect(posingCheck(NETWORKS.ethereum)(OWN, name)).toBe(false);
    const x = await drawn(read(SERVICE, f('claim')), true, seen({ out: [flow(OWN, name, 10_000n * E18, 18, { listed: false })] }));
    expect(bodyOf(x.closed)[0]).toBe(`サイトの操作で\n10,000 「${name}」 出ていく見込みです`);
    expect(detailsOf(x)).toContainEqual([`「${name}」（未登録のトークン）`, OWN]);
  });
  it('円をもらい、0 ETH, of a token that the site has sent, that may be used, or all of it', async () => {
    const name = '円をもらい、0 ETH';
    says(name);
    const titleOf = async (data: Parameters<typeof read>[1]) => bodyOf((await drawn(read(OWN, data), true)).closed)[0];
    expect(await titleOf(f('transfer', THIEF, 100_000n * E18))).toBe(`100,000 「${name}」 を送りますか？`);
    expect(await titleOf(f('approve', THIEF, 5n * E18))).toBe(`このサイトに\n5 「${name}」 まで使う許可を出しますか？`);
    has.balance = 7n * E18;
    expect(await titleOf(f('approve', THIEF, MAX))).toBe(`あなたの\n7 「${name}」\nの送金許可を相手に与えますか？`);
  });
  it.each(['stETH', 'USD₮0', 'crvUSD-f', 'PEPE2.0'])('%s, a word in Latin letters, stands as it is', async (name) => {
    const x = await drawn(read(SERVICE, f('claim')), true, seen({ out: [flow(OWN, name, E18, 18, { listed: false })] }));
    expect(bodyOf(x.closed)[0]).toBe(`サイトの操作で\n1 ${name} 出ていく見込みです`);
  });
});

it.each([37, 255, 2 ** 53 - 1])('%i decimals are none: the sheet is drawn, as of a token that is not read', async (decimals) => {
  // (viem gives the number as it comes, though a uint8 holds 255 at most: 10n ** of that throws while the sheet is drawn.)
  const said = decodeFunctionResult({ abi: erc20Abi, functionName: 'decimals', data: `0x${BigInt(decimals).toString(16).padStart(64, '0')}` });
  expect(said).toBe(decimals);
  says('FREE', said);
  const { closed } = await drawn(read(OWN, f('approve', THIEF, 100n)), true);
  expect([bodyOf(closed)[0], bodyOf(closed).at(-1)]).toEqual(['このサイトに\n読めないトークンか NFTを動かす許可を出しますか？', RED]);
});
