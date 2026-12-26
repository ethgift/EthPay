/**
 * The question after the swipe says what the title of its sheet says, and names the one whom the owner does not know (the
 * owner's decision D8 of 2026-12-24). Each request is drawn as a site asks for it and swiped through: a reader found these
 * sixteen, where the question was of another call or another person than the sheet, or said nothing at all of a red one.
 */
import { act, cleanup } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi, stringToHex, zeroAddress, type Address, type Hex } from 'viem';

import type { Trial } from '@/core/chain/trial';
import { knownAddresses, unknownFirst } from '@/core/contacts/lookalike';
import { decodeMessage, type Decoded } from '@/core/decode/decode';
import { bodyOf, BROKEN, DAI, drawn, E18, f, flow, hash, JPYC, MAX, ME, multi, permit, permit2Abi, PERMIT2, permitBatch, permitSingle, POOL, PORTAL, read, requestOf, seen, SERVICE, sheet, signed, SOON, THIEF, twice, USDC, WETH, wordsNow } from '@/test/drawRequest';
import { renderWithTheme } from '@/test/render';
import { BASE_USDC, COLLECTION, FAKE_USDC, has, nobodySays, sources, VAULT } from '@/test/requestMocks';
import { swipeToConfirm } from '@/test/swipe';
import { withCode } from '@/wallet/codeRead';
import { confirmation, type SheetSaid, type SheetSaw } from '@/wallet/requestFlow';

import { ARM_MS } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));
/** What the sheet drawn last would ask itself, for a screen reader's double tap. */
const mockAsked: { last: string | null } = { last: null };
jest.mock('@/wallet/requestFlow', () => {
  const real = jest.requireActual<typeof import('@/wallet/requestFlow')>('@/wallet/requestFlow');
  return { ...real, confirmQuestion: (p: Parameters<typeof real.confirmQuestion>[0]) => (mockAsked.last = real.confirmQuestion(p)) };
});

// Public development addresses, no real funds.
const FRIEND = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const SHOP = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
/** Its ends are the friend's. */
const TWIN = getAddress('0x90f700000000000000000000000000000000b906');
/** And these are Permit2's own, whom nobody lists and most sites are allowed by. */
const PERMIT2_TWIN = getAddress('0x0000A1B2c3d4E5F6777777777777777777748BA3');
const M = 10n ** 6n;
const PLAIN = 'サイトの依頼を確認します。';
const MORE = 'ほかの操作もいっしょに実行します。';
const WHO = '0xBAd0…0Bad';

beforeEach(() => {
  Object.assign(has, nobodySays(), { balance: 1250n * E18, nfts: 3n });
  Object.assign(sources, { contacts: [{ id: 'c', address: FRIEND, name: 'Friend', icon: 'user', color: 'blue', trusted: true, createdAt: 0 }], own: [{ address: ME, name: 'Main' }] });
});
afterAll(() => void Object.assign(sources, { contacts: [], own: [] }));

/** The sheet's words, and what the browser asks after the swipe with what the sheet hands over (as web.tsx does). */
async function swiped(d: Decoded, isTransaction = true, trial?: Trial): Promise<{ body: string[]; question: string }> {
  const onApprove = jest.fn();
  await renderWithTheme(sheet(requestOf(d, isTransaction, trial), 1, { onApprove }));
  await act(async () => {});
  const lines = wordsNow();
  await swipeToConfirm(lines.find((l) => l.startsWith('スワイプで'))!, { armMs: ARM_MS });
  const opts = onApprove.mock.calls[0][0] as { said?: SheetSaid; saw?: SheetSaw };
  const known = knownAddresses(sources);
  // A screen reader's double tap was asked the same before the swipe (audit R2-H1).
  const before = mockAsked.last;
  const { question } = confirmation({ decoded: unknownFirst(d, known), ...opts, isTransaction, networkId: 'ethereum', plain: PLAIN, self: ME, known });
  expect(before).toBe(question);
  await cleanup();
  // (Where its title breaks into lines is no matter here.)
  return { body: bodyOf(lines).map((l) => l.replace(/\n/g, ' ')), question };
}
type Row = [name: string, request: () => Decoded, title: string | RegExp, question: string];
const each = (rows: Row[], isTransaction = true) =>
  it.each(rows)('%s', async (_name, request, title, question) => {
    const x = await swiped(request(), isTransaction);
    if (typeof title === 'string') expect(x.body[0]).toBe(title);
    else expect(x.body[0]).toMatch(title);
    expect(x.question).toBe(question);
  });
const at = (to: Address, data: Hex, value = 0n) => () => read(to, data, value);
const by2 = (token: Address, amount: bigint, who: Address = THIEF): Hex => encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [token, who, amount, Number(SOON)] });

describe('the stranger is named, whoever a site puts in front', () => {
  const LETS = 'あなたの 1,250 JPYC の送金許可を相手に与えますか？';
  const [first, second] = [f('approve', THIEF, MAX), (who: Address) => f('approve', who, MAX)];
  each([
    ['the account that signs', at(JPYC, multi(second(ME), first)), LETS, `JPYC を全部、${WHO} が使える許可を出します。${MORE}`],
    ['nobody', at(JPYC, multi(second(zeroAddress), first)), LETS, `JPYC を全部、${WHO} が使える許可を出します。${MORE}`],
    ['a friend', at(JPYC, multi(second(FRIEND), first)), LETS, `JPYC を全部、${WHO} など 2 人 が使える許可を出します。`],
    ['Permit2, which most sites are allowed by', at(JPYC, multi(second(PERMIT2), first)), LETS, `JPYC を全部、${WHO} など 2 人 が使える許可を出します。`],
    ['a whole collection, for the account that signs', at(JPYC, multi(f('setApprovalForAll', ME, true), first)), LETS, `JPYC を全部、${WHO} が使える許可を出します。${MORE}`],
    ['a larger amount, for the account that signs', at(JPYC, multi(f('approve', ME, 900n * E18), f('approve', THIEF, 899n * E18))), 'このサイトに 899 JPYC まで使う許可を出しますか？', `899 JPYC まで、${WHO} が使える許可を出します。${MORE}`],
    ['a larger amount, for a friend', at(JPYC, multi(f('approve', FRIEND, 900n * E18), f('approve', THIEF, 100n * E18))), 'このサイトの 2 件の操作をまとめて実行しますか？', `1,000 JPYC まで、${WHO} など 2 人 が使える許可を出します。`],
    ['a friend who may take what is deposited', at(SERVICE, multi(f('setAuthorization', FRIEND, true), f('setAuthorization', THIEF, true))), /引き出し許可を相手に与えますか？/, `預けてある分を、${WHO} など 2 人 がいつでも引き出せる許可を出します。`],
    ['a friend who may borrow', at(SERVICE, multi(f('approveDelegation', FRIEND, MAX), f('approveDelegation', THIEF, MAX))), /を借りる許可を相手に与えますか？/, `あなたの担保で、${WHO} など 2 人 が借りられる許可を出します。`],
    ['a friend who may move what was let', at(SERVICE, multi(f('registerAllowedOrderSigner', FRIEND, true), f('registerAllowedOrderSigner', THIEF, true))), /トークンや NFT/, `あなたのトークンや NFT を、${WHO} など 2 人 がいつでも動かせる許可を出します。`],
    ['a friend who is handed the contract', at(SERVICE, multi(f('grantRole', `0x${'00'.repeat(32)}`, FRIEND), f('grantRole', `0x${'00'.repeat(32)}`, THIEF))), /管理者/, `コントラクトの管理者に、${WHO} など 2 人 を加えます。`],
  ]);

  it('a friend gets the most and leads: what the stranger gets is said as well, not only that there is more', async () => {
    const x = await swiped(read(SERVICE, multi(f('setAuthorization', FRIEND, true), f('setClaimerFor', THIEF))));
    expect(x.question).toBe(`預けてある分を、0x90F7…b906 がいつでも引き出せる許可を出します。報酬の受け取り先を、${WHO} に変えます。`);
    const y = await swiped(read(JPYC, multi(f('setApprovalForAll', FRIEND, true), f('approve', THIEF, MAX))));
    expect(y.question).toBe(`このコレクションの NFT を全部、0x90F7…b906 がいつでも動かせる許可を出します。JPYC を全部、${WHO} が使える許可を出します。`);
  });

  it('one who only looks like a friend before all others, and whole', async () => {
    const d = read(JPYC, multi(f('approve', SHOP, 5n * E18), f('approve', FRIEND, 50n * E18), f('approve', TWIN, 5n * E18)));
    expect((await swiped(d)).question).toBe(`60 JPYC まで、${TWIN} など 3 人 が使える許可を出します。`);
  });

  it('on the sheet the stranger stands first as well', async () => {
    for (const other of [ME, FRIEND, zeroAddress]) {
      const { closed } = await drawn(read(JPYC, multi(f('approve', other, MAX), f('approve', THIEF, MAX))), true, seen());
      expect(closed[closed.indexOf('使えるようになる相手') + 1]).toBe(THIEF);
    }
  });
});

// Three more readers drew some two thousand requests on 2026-12-25; in these the question, or both, were of less than is done.
describe('nobody is hidden by what goes to oneself or to nobody, by a number 0, or by what seems to be taken back again', () => {
  const ZK = getAddress('0x32400084C286CF3E17e7B677ea9583e60a000324');
  const over = (to: Address) => encodeFunctionData({ abi: parseAbi(['function requestL2Transaction(address to, uint256 value, bytes data, uint256 gas, uint256 perByte, bytes[] code, address refund)']), args: [BASE_USDC, 0n, f('approve', FRIEND, 5n), 100n, 800n, [], to] });
  const ZERO: [string, string] = ['このサイトに NFT（0 番）を動かす許可を出しますか？', `NFT（0 番） を、${WHO} が動かせる許可を出します。${MORE}`];
  const PAID = '受け取り先があなたではない操作をします。';
  const LOST = 'だれのものでもないアドレスに届く操作をします。';
  each([
    ['the NFT number 0 beside another for the account that signs', at(COLLECTION, multi(f('approve', ME, 5n), f('approve', THIEF, 0n))), ...ZERO],
    ['beside another for a friend', at(COLLECTION, multi(f('approve', FRIEND, 5n), f('approve', THIEF, 0n))), ...ZERO],
    ['beside all of them for the account that signs', at(COLLECTION, multi(f('setApprovalForAll', ME, true), f('approve', THIEF, 0n))), ...ZERO],
    ['of a token, 0 still takes an allowance back, and is nothing that they get', at(JPYC, multi(f('approve', ME, 5n * E18), f('approve', THIEF, 0n))), 'このサイトの 2 件の操作をまとめて実行しますか？', '5 JPYC まで、0x7099…79C8 が使える許可を出します。'],
    ['more goes to oneself than to a stranger', at(JPYC, multi(f('transferFrom', ME, ME, 1000n * E18), f('transferFrom', ME, THIEF, 900n * E18))), '900 JPYC を送りますか？', `900 JPYC を送金します。${MORE}`],
    ['the same by sends', at(JPYC, multi(f('transfer', ME, 1000n * E18), f('transfer', THIEF, 900n * E18))), '900 JPYC を送りますか？', `900 JPYC を送金します。${MORE}`],
    ['what goes to nobody is lost, and is said', at(JPYC, multi(f('transfer', zeroAddress, 1000n * E18), f('transfer', ME, 900n * E18))), '1,000 JPYC を送りますか？', `1,000 JPYC を送金します。${MORE}`],
    ['a payout to a friend, and a send to a stranger', at(VAULT, multi(f('redeem', 1n, FRIEND, ME), f('transfer', THIEF, 900n * E18))), 'このサイトの 2 件の操作をまとめて実行しますか？', `${PAID}${WHO} など 2 人が受け取ります。900 steakUSDC（未登録のトークン） も出ていきます。`],
    ['a payout to Permit2, and one to a stranger', at(VAULT, multi(f('redeem', 1n, PERMIT2, ME), f('redeem', 900n * E18, THIEF, ME))), 'このサイトの 2 件の操作をまとめて実行しますか？', `${PAID}${WHO} など 2 人が受け取ります。`],
    ['one to nobody, and one to a stranger', at(VAULT, multi(f('redeem', 1n, zeroAddress, ME), f('redeem', 900n * E18, THIEF, ME))), 'このサイトの 2 件の操作をまとめて実行しますか？', `${PAID}${WHO} が受け取ります。${LOST}`],
    ['one to nobody, and a send to a friend', at(VAULT, multi(f('redeem', 1000n * E18, zeroAddress, ME), f('transfer', FRIEND, 5n * E18))), 'このサイトの 2 件の操作をまとめて実行しますか？', `${LOST}${PAID}0x90F7…b906 が受け取ります。5 steakUSDC（未登録のトークン） も出ていきます。`],
    ['one to nobody alone', at(VAULT, f('redeem', 1000n * E18, zeroAddress, ME)), 'このサイトの操作を実行しますか？', LOST],
    ['a call on another network that names nobody', at(PORTAL, f('depositTransaction', BASE_USDC, 0n, 100000n, false, f('transfer', zeroAddress, 5n * M))), 'Base での操作を実行しますか？', 'Base にあるあなたのお金やトークンを動かす操作をします。相手は、だれのものでもないアドレスです。'],
    ['on another network an allowance for a friend, and what is over for a stranger', at(ZK, over(THIEF), 2n * E18), '別のネットワークでの操作を実行しますか？', `別のネットワークにあるあなたのお金やトークンを動かす操作をします。相手は ${WHO} など 2 人 です。2 ETH も出ていきます。`],
    ['what is over for one who only looks like a friend', at(ZK, over(TWIN), 2n * E18), '別のネットワークでの操作を実行しますか？', `別のネットワークにあるあなたのお金やトークンを動かす操作をします。相手は ${TWIN} など 2 人 です。2 ETH も出ていきます。`],
    ['on another network an allowance for nobody', at(PORTAL, f('depositTransaction', BASE_USDC, 0n, 100000n, false, multi(f('approve', zeroAddress, MAX), f('approve', THIEF, MAX)))), 'Base での操作を実行しますか？', `Base にあるあなたのお金やトークンを動かす操作をします。相手は ${WHO} です。`],
    ['an allowance that a later call seems to take back', at(JPYC, multi(f('approve', SHOP, 580n * E18), f('approve', FRIEND, 0n), f('approve', SHOP, 0n))), 'このサイトの 3 件の操作をまとめて実行しますか？', '580 JPYC まで、0x3C44…93BC が使える許可を出します。'],
    ['the same beside a right', at(JPYC, multi(f('setAuthorization', SHOP, true), f('approve', SHOP, 900n * E18), f('approve', SHOP, 0n), by2(USDC, 100n * M, THIEF))), /引き出し許可を相手に与えますか？/, `預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。900 JPYC まで、0x3C44…93BC が使える許可を出します。${MORE}`],
    ['and with a call between the two', at(JPYC, multi(f('approve', SHOP, 580n * E18), f('claim'), f('approve', SHOP, 0n))), 'このサイトの 3 件の操作をまとめて実行しますか？', `580 JPYC まで、0x3C44…93BC が使える許可を出します。${MORE}`],
    ['a whole collection, no longer', at(COLLECTION, f('setApprovalForAll', THIEF, false)), 'NFT のあずけを取り消しますか？', 'NFT のあずけを取り消します。'],
    ['the same as the only call of a multicall', at(COLLECTION, multi(f('setApprovalForAll', THIEF, false))), 'NFT のあずけを取り消しますか？', 'NFT のあずけを取り消します。'],
    ['of two new owners the last, who keeps it', at(SERVICE, multi(f('transferOwnership', SHOP), f('transferOwnership', THIEF))), 'コントラクトの持ち主を変えますか？', `コントラクトの持ち主を、${WHO} に変えます。`],
    ['the same the other way round', at(SERVICE, multi(f('transferOwnership', THIEF), f('transferOwnership', SHOP))), 'コントラクトの持ち主を変えますか？', 'コントラクトの持ち主を、0x3C44…93BC に変えます。'],
    ['the last, also where the one before only looks like a friend', at(SERVICE, multi(f('transferOwnership', TWIN), f('transferOwnership', THIEF))), 'コントラクトの持ち主を変えますか？', `コントラクトの持ち主を、${WHO} に変えます。`],
  ]);
  it('of two limits for borrowing the larger is in the title', async () => {
    Object.assign(has, { lent: { symbol: 'JPYC', decimals: 18 } });
    const limits = (...of: bigint[]) => read(SERVICE, multi(...of.map((n) => f('approveDelegation', THIEF, n))));
    for (const d of [limits(5n * E18, 5000n * E18), limits(5000n * E18, 5n * E18)]) {
      const x = await swiped(d);
      expect(x.body[0]).toBe('あなたの担保で 5,000 JPYC まで 借りる許可を相手に与えますか？');
      expect(x.question).toBe(`あなたの担保で、${WHO} が借りられる許可を出します。`);
    }
    // One without a limit before any.
    expect((await swiped(limits(5n * E18, MAX))).body[0]).not.toContain('5 JPYC');
    // And whoever has it is named, as they stand first on the sheet: not another one, however strange.
    for (const [less, most] of [[5n * E18, 5000n * E18], [100n * E18, MAX]]) {
      const two = [f('approveDelegation', less === 5n * E18 ? THIEF : TWIN, less), f('approveDelegation', SHOP, most)];
      for (const calls of [two, [...two].reverse()]) expect((await swiped(read(SERVICE, multi(...calls)))).question).toBe('あなたの担保で、0x3C44…93BC など 2 人 が借りられる許可を出します。');
    }
  });
  it('coin that goes with a call to the own address', async () => {
    const x = await swiped(withCode(read(ME, f('claim'), E18 / 2n), ME, 'code'));
    expect(x.body.join('')).toContain('0.5 ETH も出ていきます。');
    expect(x.question).toBe('このアドレスは委任されています。自分のアドレスへの呼び出しで、お金とトークンを全部動かせます。0.5 ETH も出ていきます。');
  });
});

// What one call gives a later one can take back, but not for certain: a multicall may go on past a call that fails, and a
// site has only to make it fail. Whatever is said to be nothing has to be nothing for certain. And what is somebody
// else's, and moves by the owner's hand, is said wherever it goes (three readers, 2026-12-25).
describe('nothing that a site can use is told of as nothing', () => {
  const g = (signature: string, ...args: unknown[]): Hex => encodeFunctionData({ abi: parseAbi([`function ${signature}`] as never), args } as never);
  const past = (...calls: Hex[]) => g('batch(bytes[],bool)', calls, false);
  /** An approve of 0 that is cut short: the token refuses it, and the app reads the missing amount as 0. */
  const short = f('approve', THIEF, 0n).slice(0, 74) as Hex;
  const LETS = (n: string, who = WHO) => `${n} JPYC まで、${who} が使える許可を出します。`;
  const TWO = 'このサイトの 2 件の操作をまとめて実行しますか？';
  const OTHERS = (what: string) => `ほかのアドレスの ${what} も動かします。`;
  each([
    ['it goes on past a call that fails', at(JPYC, past(f('approve', THIEF, 500n * E18), short)), TWO, LETS('500')],
    ['by its other name', at(JPYC, g('tryAggregate(bool,bytes[])', false, [f('approve', THIEF, 9000n * E18), short])), TWO, LETS('9,000')],
    ['inside one that does not', at(JPYC, multi(f('approve', THIEF, 500n * E18), past(short))), TWO, LETS('500')],
    ['beside a friend', at(JPYC, past(f('approve', THIEF, 500n * E18), short, f('approve', FRIEND, 5n * E18))), 'このサイトの 3 件の操作をまとめて実行しますか？', LETS('505', `${WHO} など 2 人`)],
    ['beside a send', at(JPYC, past(f('approve', THIEF, 500n * E18), short, f('transfer', FRIEND, 5n * E18))), '5 JPYC を送りますか？', `5 JPYC を送金します。${LETS('500')}`],
    ['with a call for the account that signs between the two', at(JPYC, multi(f('approve', THIEF, 9000n * E18), f('transferFrom', THIEF, ME, 5n * E18), f('approve', THIEF, E18))), 'このサイトの 3 件の操作をまとめて実行しますか？', `${LETS('9,001')}${OTHERS('5 JPYC')}`],
    ["somebody else's tokens for the owner", at(JPYC, multi(f('transferFrom', SHOP, ME, 4000n * E18), f('claim'))), TWO, `${PLAIN}${OTHERS('4,000 JPYC')}${MORE}`],
    ['and a send', at(JPYC, multi(f('transferFrom', SHOP, ME, 900n * E18), f('transfer', THIEF, 800n * E18))), '800 JPYC を送りますか？', `800 JPYC を送金します。${OTHERS('900 JPYC')}`],
    ["somebody else's for a third one, beside an allowance", at(JPYC, multi(f('approve', THIEF, MAX), f('transferFrom', SHOP, THIEF, 4000n * E18))), 'あなたの 1,250 JPYC の送金許可を相手に与えますか？', `JPYC を全部、${WHO} が使える許可を出します。${OTHERS('4,000 JPYC')}`],
    ["the owner's NFT, and somebody else's", at(COLLECTION, multi(f('safeTransferFrom', ME, FRIEND, 1n), f('safeTransferFrom', SHOP, THIEF, 7n))), 'NFT（1 番） を送りますか？', `NFT（1 番） を送ります。${OTHERS('NFT（7 番）')}`],
    ['after all that is the owner’s, the coin too', at(JPYC, multi(f('transferFrom', SHOP, ME, 900n * E18), f('transfer', THIEF, 800n * E18), f('transferFrom', ME, SHOP, 5n * E18), f('approve', THIEF, 9n * E18)), E18 / 2n), '5 JPYC を送りますか？', `5 JPYC を送金します。800 JPYC も出ていきます。0.5 ETH も出ていきます。${OTHERS('900 JPYC')}9 JPYC まで、${WHO} が使える許可を出します。`],
    ["two of somebody else's", at(JPYC, multi(f('transferFrom', SHOP, THIEF, 4000n * E18), f('transferFrom', FRIEND, THIEF, 5n * E18))), '0x3C44 ・・ 93BC の 4,000 JPYC を動かしますか？', `ほかのアドレスの 4,000 JPYC を動かします。${OTHERS('5 JPYC')}`],
  ]);
  const WARNS = (what: string) => `ほかのアドレスの ${what} も、あなたに出された許可で動かします。心当たりがなければ、ことわってください。`;
  it.each<[string, Decoded, string]>([
    ['beside a call that is not read', read(JPYC, multi(f('transferFrom', SHOP, ME, 4000n * E18), f('claim'))), WARNS('4,000 JPYC')],
    ['beside a send', read(JPYC, multi(f('transferFrom', SHOP, ME, 900n * E18), f('transfer', THIEF, 800n * E18))), WARNS('900 JPYC')],
    ['beside several sends', read(JPYC, multi(f('transferFrom', SHOP, ME, 900n * E18), f('transfer', THIEF, 800n * E18), f('transfer', FRIEND, E18))), WARNS('900 JPYC')],
    ['beside an allowance of everything', read(JPYC, multi(f('approve', THIEF, MAX), f('transferFrom', SHOP, THIEF, 4000n * E18))), WARNS('4,000 JPYC')],
    ['beside one of the same, which the title is of', read(JPYC, multi(f('transferFrom', SHOP, THIEF, 4000n * E18), f('transferFrom', FRIEND, THIEF, 5n * E18))), OTHERS('5 JPYC')],
    ['NFTs', read(COLLECTION, multi(f('safeTransferFrom', ME, FRIEND, 1n), f('safeTransferFrom', SHOP, THIEF, 7n))), WARNS('NFT（7 番）')],
    ['of a token that nothing is read of', read(BROKEN, multi(f('approve', THIEF, MAX), f('transferFrom', SHOP, THIEF, 7n))), WARNS('読めないトークンか NFT')],
    ['last, after the coin', read(JPYC, multi(f('transferFrom', SHOP, ME, 900n * E18), f('transferOwnership', THIEF), f('transfer', THIEF, 800n * E18)), E18 / 2n), `800 JPYC も出ていきます。0.5 ETH も出ていきます。${WARNS('900 JPYC')}`],
  ])("on the sheet, and why it is red: %s", async (_name, d, words) => {
    const { closed, open } = await drawn(d, true, seen());
    expect(closed.join('\n')).toContain(words);
    expect(closed).toContain('スワイプで許可する');
    for (const all of [closed, open]) expect(all.join('\n').split('心当たりがなければ、ことわってください。')).toHaveLength(2);
    // (The box told the title's own sum of several sends once more, as if as much again went out.)
    expect(twice(closed)).toEqual([]);
  });
  it('an extension’s step keeps the words of its recipe', async () => {
    const d = read(JPYC, multi(f('transferFrom', SHOP, ME, 4000n * E18), f('claim')));
    expect(confirmation({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'レシピ「両替」を実行します。' }).question).toBe('レシピ「両替」を実行します。');
  });
});

describe('nothing is left out', () => {
  each([
    ['a multicall in a multicall that cannot be read', at(JPYC, multi(f('transfer', SHOP, 5n * E18), multi(multi()))), /^このサイトの操作を実行しますか？/, '中身を読み解けない操作をします。5 JPYC も出ていきます。'],
    ['the NFT in the title, and the other one', at(COLLECTION, multi(f('transferFrom', ME, THIEF, 1n), f('safeTransferFrom', ME, THIEF, 777n))), 'NFT（1 番） を送りますか？', 'NFT（1 番） を送ります。NFT（777 番） も出ていきます。'],
    ['at a contract of which nothing is read', at(BROKEN, multi(f('transferFrom', ME, THIEF, 1n), f('approve', SHOP, 5n))), /読めないトークンか NFT を送りますか？/, '読めないトークンか NFT を送ります。読めないトークンか NFT を、0x3C44…93BC が動かせる許可を出します。'],
    ['a move that is not all', at(VAULT, multi(f('transferFrom', ME, THIEF, 7n * E18), f('claim'))), '7 steakUSDC を送りますか？', `7 steakUSDC（未登録のトークン） を送金します。${MORE}`],
  ]);
});

describe('a contract that the wallet does not list: what the sheet has read of it', () => {
  const STEAK = (n: string) => `${n} steakUSDC（未登録のトークン）`;
  const POSER = '「USDC」と名乗る別のトークン';
  const BLIND = '読めないトークンか NFT';
  each([
    ['a token is moved', at(VAULT, f('transferFrom', ME, THIEF, 777n * E18)), '777 steakUSDC を送りますか？', `${STEAK('777')} を送金します。`],
    ["somebody else's", at(VAULT, f('transferFrom', SHOP, ME, 6n * E18)), '0x3C44 ・・ 93BC の 6 steakUSDC を動かしますか？', `ほかのアドレスの ${STEAK('6')} を動かします。`],
    ['one that poses', at(FAKE_USDC, f('transferFrom', ME, THIEF, 777n * M)), `${POSER} を送りますか？`, `${POSER} を送ります。`],
    ['nothing is read', at(BROKEN, f('transferFrom', ME, THIEF, 777n)), `${BLIND} を送りますか？`, `${BLIND} を送ります。`],
    ['an NFT', at(COLLECTION, f('transferFrom', ME, THIEF, 1n)), 'NFT（1 番） を送りますか？', 'NFT（1 番） を送ります。'],
    ['an NFT, the only call of a multicall', at(COLLECTION, multi(f('transferFrom', ME, THIEF, 1n))), 'NFT（1 番） を送りますか？', 'NFT（1 番） を送ります。'],
    ['some may be used', at(VAULT, f('approve', PERMIT2, 5n * E18)), 'このサイトに 5 steakUSDC まで使う許可を出しますか？', `${STEAK('5')} まで、0x0000…8BA3 が使える許可を出します。`],
    ['more than before', at(VAULT, f('increaseAllowance', THIEF, 5n * E18)), 'このサイトが使える量を 5 steakUSDC ぶん増やしますか？', `${STEAK('5')} ぶん、${WHO} が使える量を増やす許可を出します。`],
    ['one NFT may be moved', at(COLLECTION, f('approve', SHOP, 5n)), /NFT（5 番）/, 'NFT（5 番） を、0x3C44…93BC が動かせる許可を出します。'],
    ['the NFT number 0', at(COLLECTION, f('approve', THIEF, 0n)), /NFT（0 番）/, `NFT（0 番） を、${WHO} が動かせる許可を出します。`],
    ['an NFT with a long number, as those of names have', at(COLLECTION, f('approve', SHOP, MAX - 5n)), /番）/, `NFT（${MAX - 5n} 番） を、0x3C44…93BC が動かせる許可を出します。`],
    ['a transfer at a collection', at(COLLECTION, f('transfer', SHOP, 9n)), 'NFT（9 番） を送りますか？', 'NFT（9 番） を送ります。'],
    ['two NFTs may be moved', at(COLLECTION, multi(f('approve', SHOP, 5n), f('approve', FRIEND, 6n))), /NFT（5 番）/, `NFT（5 番） を、0x3C44…93BC が動かせる許可を出します。${MORE}`],
    ['an order that sells it', at(SERVICE, f('updateAtomicRequest', VAULT, USDC, { until: SOON, price: 1n, amount: 100n * E18, solving: false })), '100 steakUSDC を売る注文を出しますか？', `${STEAK('100')} を売る注文を出します。`],
    ['an order that sells one that poses', at(SERVICE, f('updateAtomicRequest', FAKE_USDC, USDC, { until: SOON, price: 1n, amount: 100n * M, solving: false })), `${POSER} を売る注文を出しますか？`, `${POSER} を売る注文を出します。`],
  ]);
  it('no question in the middle of what is said, however much follows', async () => {
    for (const d of [
      read(VAULT, multi(f('transfer', SHOP, 1000n * E18), f('approve', SHOP, 500n * E18))),
      read(VAULT, multi(f('approve', THIEF, MAX), f('safeTransferFrom', ME, THIEF, 777n))),
      read(FAKE_USDC, multi(f('transfer', SHOP, 5n * E18)), E18),
    ]) expect((await swiped(d)).question).not.toMatch(/[？?]/);
  });
});

describe('coin in the title is in the question, whoever receives', () => {
  each([
    ['a bridge to somebody else', at(PORTAL, f('depositTransaction', SHOP, E18, 100000n, false, '0x'), E18), 'サイトの操作で 1 ETH 出ていきます', '1 ETH が出ていく操作をします。受け取り先があなたではない操作をします。0x3C44…93BC が受け取ります。'],
    ['a payout to somebody else that takes coin', at(POOL, f('withdraw', JPYC, 1000n * E18, THIEF), E18), 'サイトの操作で 1 ETH 出ていきます', `1 ETH が出ていく操作をします。受け取り先があなたではない操作をします。${WHO} が受け取ります。`],
    ['a call that is not read', at(SERVICE, f('claim'), E18), 'サイトの操作で 1 ETH 出ていきます', '1 ETH が出ていく操作をします。'],
    ['a call shaped like a send, with coin', at(JPYC, f('transfer', SHOP, 5n * E18), E18), 'サイトの操作で 1 ETH 出ていきます', '1 ETH が出ていく操作をします。'],
  ]);
});

describe('what trying it showed to go out', () => {
  const USDC100 = flow(USDC, 'USDC', 100n * M, 6);
  it('is in the question where it is in the title, and a small allowance does not stand before it', async () => {
    const x = await swiped(read(JPYC, multi(f('approve', SHOP, 5n * E18), f('claim'))), true, seen({ out: [USDC100] }));
    expect(x.body[0]).toBe('サイトの操作で 100 USDC 出ていく見込みです');
    expect(x.question).toBe(`100 USDC が出ていく見込みの操作をします。5 JPYC まで、0x3C44…93BC が使える許可を出します。${MORE}`);
    expect((await swiped(read(SERVICE, f('claim')), true, seen({ out: [USDC100] }))).question).toBe('100 USDC が出ていく見込みの操作をします。');
  });
  it('and where it stands below the title, after what that says', async () => {
    const x = await swiped(read(SERVICE, f('setAuthorization', THIEF, true)), true, seen({ out: [USDC100] }));
    expect(x.body[0]).not.toContain('USDC');
    expect(x.body.join('\n')).toContain('100 USDC');
    expect(x.question).toBe(`預けてある分を、${WHO} がいつでも引き出せる許可を出します。100 USDC も出ていく見込みです。`);
  });
  it('nothing is said of it where nothing goes out, or nobody could try it', async () => {
    for (const trial of [seen(), { kind: 'unknown' } as const, { kind: 'fails' } as const]) expect((await swiped(read(SERVICE, f('claim')), true, trial)).question).toBe(PLAIN);
  });
});

describe('red sheets that had the question of any ordinary request', () => {
  const signIn = (domain: string) => stringToHex(`${domain} wants you to sign in with your Ethereum account:\n${ME}\n\n\nURI: https://${domain}\nVersion: 1\nChain ID: 1\nNonce: 12345678\nIssued At: 2026-12-24T00:00:00Z`);
  each(
    [
      ['raw bytes', () => decodeMessage('0xdeadbeef', 'https://app.example', ME), /中身の分からない/, '中身の分からない署名をします。'],
      ['a sign-in to another site', () => decodeMessage(signIn('other.example'), 'https://app.example', ME), /別のサイト（other\.example）/, '別のサイト（other.example） へのログインに署名します。'],
      ['a sign-in to this one is an ordinary request', () => decodeMessage(signIn('app.example'), 'https://app.example', ME), 'このサイトに署名しますか？', PLAIN],
      ['an allowance taken back, of a token that is not read', () => permit(BROKEN, THIEF, 0n), /読めないトークン の許可を取り消す 署名をしますか？/, '読めないトークン の許可を取り消す署名をします。'],
      ['a batch of nothing', () => permitBatch(THIEF, []), /中身の分からない/, '中身の分からない署名をします。'],
      ['a send of a token that is not listed', () => signedSend(VAULT, 5n * E18), '5 steakUSDC の 引き出し権限を与える 署名をしますか？', `5 steakUSDC（未登録のトークン） の引き出し権限を、${WHO} に与える署名をします。`],
      ['a send of one that poses', () => signedSend(FAKE_USDC, 5n * M), '「USDC」と名乗る別のトークンの 引き出し権限を与える 署名をしますか？', `「USDC」と名乗る別のトークン の引き出し権限を、${WHO} に与える署名をします。`],
      ['a send of a token that is not read', () => signedSend(BROKEN, 5n), /読めないトークン/, `読めないトークン の引き出し権限を、${WHO} に与える署名をします。`],
      ['a send to one who only looks like Permit2: whole, as on the sheet', () => signedSend(USDC, 5n * M, PERMIT2_TWIN), '5 USDC の 引き出し権限を与える 署名をしますか？', `5 USDC の引き出し権限を、${PERMIT2_TWIN} に与える署名をします。`],
      ['an allowance by Permit2 of a token that is not listed', () => permitSingle(THIEF, [VAULT, 5n * E18]), /5 steakUSDC/, `5 steakUSDC（未登録のトークン） の引き出し権限を、${WHO} に与える署名をします。`],
    ],
    false,
  );
  const signedSend = (token: Address, value: bigint, to: Address = THIEF) =>
    signed(token, { TransferWithAuthorization: 'address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce' }, { from: ME, to, value: value.toString(), validAfter: '0', validBefore: SOON.toString(), nonce: hash });

  each([
    ['a multicall at Permit2', at(PERMIT2, multi(by2(USDC, 5n * M, SHOP), by2(DAI, 7n * E18, SHOP))), 'このサイトの操作を実行しますか？', '中身を読み解けない操作をします。'],
    ['a multicall of nothing', at(JPYC, multi()), 'このサイトの操作を実行しますか？', '中身を読み解けない操作をします。'],
    ['two rights to so much of a token', at(JPYC, multi(f('ship', THIEF, '0x', [JPYC], [900n * E18]), f('ship', THIEF, '0x', [JPYC], [100n * E18]))), 'あなたの 900 JPYC の送金許可を相手に与えますか？', `900 JPYC まで、${WHO} が使える許可を出します。${MORE}`],
    ['the smaller of them first', at(JPYC, multi(f('ship', THIEF, '0x', [JPYC], [100n * E18]), f('ship', THIEF, '0x', [JPYC], [900n * E18]))), 'あなたの 900 JPYC の送金許可を相手に与えますか？', `900 JPYC まで、${WHO} が使える許可を出します。${MORE}`],
    ['a right for whoever has a key', at(SERVICE, encodeFunctionData({ abi: [{ type: 'function', name: 'addOwnerPublicKey', stateMutability: 'nonpayable', inputs: [{ name: 'x', type: 'bytes32' }, { name: 'y', type: 'bytes32' }], outputs: [] }], args: [hash, hash] })), /引き出し許可を相手に与えますか？/, '預けてある分を、鍵を持つだれか がいつでも引き出せる許可を出します。'],
    ['one that is not read', at(SERVICE, f('ship', THIEF, '0x', [BROKEN], [5n])), 'あなたの 未登録のトークン の送金許可を相手に与えますか？', `未登録のトークン を、${WHO} が動かせる許可を出します。`],
    ['the same beside a token that is', at(JPYC, multi(f('ship', THIEF, '0x', [BROKEN], [5n]), f('approve', FRIEND, 5n * E18))), 'あなたの 未登録のトークン の送金許可を相手に与えますか？', `未登録のトークン を、${WHO} が動かせる許可を出します。5 JPYC まで、0x90F7…b906 が使える許可を出します。`],
    ['all of one that is not read', at(SERVICE, f('ship', THIEF, '0x', [BROKEN], [MAX])), 'あなたの 未登録のトークン 全部 の送金許可を相手に与えますか？', `未登録のトークン 全部 を、${WHO} が動かせる許可を出します。`],
    ['at a contract that is not read, nothing more for nobody, and an NFT for somebody', at(BROKEN, multi(f('increaseAllowance', zeroAddress, 0n), f('transferOwnership', zeroAddress), f('approve', THIEF, 5n))), 'コントラクトの持ち主を変えますか？', `コントラクトの持ち主を変えます。読めないトークンか NFT を、${WHO} が動かせる許可を出します。${MORE}`],
    ['two tokens, one of them not read', at(SERVICE, f('ship', THIEF, '0x', [JPYC, BROKEN], [E18, 5n])), 'あなたの 2 種類のトークン の送金許可を相手に与えますか？', `2 種類のトークン を、${WHO} が動かせる許可を出します。`],
    ['two tokens, one of them without a limit', at(SERVICE, f('ship', THIEF, '0x', [JPYC, WETH], [E18, MAX])), 'あなたの 2 種類のトークン の送金許可を相手に与えますか？', `2 種類のトークン を、${WHO} が動かせる許可を出します。`],
  ]);
});

it('nothing more, for somebody, where that is all there is: whoever is asked about stands on the sheet', async () => {
  const x = await swiped(read(BROKEN, multi(f('increaseAllowance', THIEF, 0n), f('claim'))));
  expect(x.body.slice(0, 3)).toEqual(['このサイトに 読めないトークンか NFTを動かす許可を出しますか？', '使えるようになる相手', THIEF]);
  expect(x.question).toBe(`読めないトークンか NFT を、${WHO} が動かせる許可を出します。${MORE}`);
});

describe('an operator for all that somebody has, by the function of ERC-6909', () => {
  const all = encodeFunctionData({ abi: parseAbi(['function setOperator(address,bool)']), args: [THIEF, true] });
  const COLLECTIONS = `このコレクションの NFT を全部、${WHO} がいつでも動かせる許可を出します。`;
  // (The largest number there is stood there as that of one NFT: seventy-eight digits.)
  each([
    ['of a collection', at(COLLECTION, all), 'あなたの NFT 全部 を動かす許可を相手に与えますか？', COLLECTIONS],
    ['of a collection, beside one of its NFTs for a friend', at(COLLECTION, multi(f('approve', FRIEND, 5n), all)), 'あなたの NFT 全部 を動かす許可を相手に与えますか？', `${COLLECTIONS}Uniswap への、読み解けない形の操作をします。${MORE}`],
    ['of a token', at(JPYC, all), 'あなたの 1,250 JPYC の送金許可を相手に与えますか？', `JPYC を全部、${WHO} が使える許可を出します。`],
    ['of what is not read', at(BROKEN, all), 'このサイトに 読めないトークンか NFTを動かす許可を出しますか？', `読めないトークンか NFT を、${WHO} が動かせる許可を出します。`],
  ]);
  it('its own four bytes are in くわしく見る, and no number', async () => {
    const x = await drawn(read(COLLECTION, all), true);
    expect(x.open.join('\n')).toMatch(/コレクション\n0xC36442b4a4522E871399CD717aBDD847Ab11FE88\n関数\n0x558a7297/);
    expect(x.open.join('\n')).not.toContain(String(MAX).slice(0, 12));
  });
});

describe('a contract handed to the account that signs, and to somebody else or nobody', () => {
  const hand = (to: Address) => f('transferOwnership', to);
  const TITLE = 'コントラクトの持ち主を変えますか？';
  each([
    ['to nobody: neither is named, as nobody stands first on the sheet', at(JPYC, multi(hand(ME), hand(zeroAddress))), TITLE, 'コントラクトの持ち主を変えます。'],
    ['to nobody first', at(JPYC, multi(hand(zeroAddress), hand(ME))), TITLE, 'コントラクトの持ち主を変えます。'],
    ['to a friend, whichever is the last', at(JPYC, multi(hand(FRIEND), hand(ME))), TITLE, 'コントラクトの持ち主を、0x90F7…b906 に変えます。'],
    ['to them alone', at(JPYC, hand(ME)), TITLE, 'コントラクトの持ち主を、0x7099…79C8 に変えます。'],
    ['one more admin beside them', at(JPYC, multi(f('grantRole', `0x${'00'.repeat(32)}`, ME), f('grantRole', `0x${'00'.repeat(32)}`, THIEF))), 'コントラクトの管理者を増やしますか？', `コントラクトの管理者に、${WHO} など 2 人 を加えます。`],
  ]);
});
