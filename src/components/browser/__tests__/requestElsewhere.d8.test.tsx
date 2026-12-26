/**
 * What a call does on another network through its gateway (audit A4-M14), as the sheet opens: the coin that it takes of
 * what the owner has there, whatever else it does; who gets back what is left over of the coin; and an allowance's own
 * end (the review of the owner's decision D8 of 2026-12-24). The router refuses an allowance that carries coin (D42);
 * it does not see one that a gateway carries.
 */
import { encodeFunctionData, getAddress, parseAbi, zeroAddress, type Address, type Hex } from 'viem';

import { allowanceWithCoin } from '@/core/decode/decode';
import { bodyOf, detailsOf, drawn, E18, f, MAX, ME, multi, permit2Abi, PERMIT2, PORTAL, read, ROUTER, SERVICE, SOON, THIEF, twice } from '@/test/drawRequest';
import { BASE_USDC, COLLECTION, COMET, has, nobodySays, VAULT } from '@/test/requestMocks';
import { confirmQuestion } from '@/wallet/requestFlow';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

const M = 10n ** 6n;
/** Run `data` at `to` on Base as the owner, with `coin` of what they have there. */
const gate = (to: Address, data: Hex, coin: bigint) => f('depositTransaction', to, coin, 200_000n, false, data);
const END = 'そこでは、もう確認は出ません。心当たりがなければ、ことわってください。';
const FIVE = 'Base にあるあなたの 5 ETH も出ていきます。';

beforeEach(() => void Object.assign(has, nobodySays()));

describe('coin of the owner’s on Base goes with a call there', () => {
  const grants = encodeFunctionData({ abi: parseAbi(['function grantPermissions(address,address)']), args: [BASE_USDC, THIEF] });
  it.each<[string, Address, Hex, string]>([
    ['a whole collection', COLLECTION, f('setApprovalForAll', THIEF, true), `Base にあるあなたの NFT 3 個 を、いつでも全部動かせる許可が出ます。これから入る分も同じです。${FIVE}${END}`],
    ['all of a token', BASE_USDC, f('approve', THIEF, MAX), `Base にあるあなたの 1,250 USDC を、いつでも全部動かせる許可が出ます。これから入る分も同じです。${FIVE}${END}`],
    ['a right over what lies at a service', SERVICE, f('setAuthorization', THIEF, true), `Base で、あなたの名前の許可が出ます。いくら預けてあるかは分かりません。この相手が、いつでも全部を引き出せるようになります。これから預ける分も同じです。${FIVE}${END}`],
    ['one over what lies at Compound III, and more', COMET, f('allow', THIEF, true), `Base で、あなたの名前の許可が出ます。いくら預けてあるかは分かりません。この相手が、いつでも全部を引き出せるようになります。これから預ける分も同じです。このサービスに送金を許可してあるトークンは、ウォレットの中の分も、この相手が動かせるようになります。${FIVE}${END}`],
    ['a right over all of a token', SERVICE, grants, `Base で、あなたの名前の許可が出ます。この相手が、いつでも動かせるようになります。${FIVE}${END}`],
    ['a call that is not read', SERVICE, f('claim'), `Base で、中身をすべては読み解けない操作が、あなたの名前で実行されます。そこにあるお金やトークンが動くことがあります。${FIVE}ほかに何がいくら出ていくかは分かりません。${END}`],
  ])('beside %s: said once, in the box', async (_name, to, data, box) => {
    Object.assign(has, { balance: 1250n * M, nfts: 3n });
    const tx = { to: PORTAL, data: gate(to, data, 5n * E18), value: '0x0' };
    // It comes to a sheet: only a call with coin of its own is refused before.
    expect(allowanceWithCoin(tx)).toBe(false);
    const x = await drawn(read(tx.to, tx.data), true);
    expect(bodyOf(x.closed)).toContain(box);
    for (const all of [x.closed, x.open]) expect(twice(all)).toEqual([]);
  });
  it('and some is brought along: how much of each', async () => {
    const lines = bodyOf((await drawn(read(PORTAL, gate(SERVICE, f('setAuthorization', THIEF, true), 2n * E18), E18 / 2n), true)).closed);
    expect(lines.join('\n')).toMatch(/0\.5 ETH も出ていきます。[^]*Base にあるあなたの 1\.5 ETH も出ていきます。/);
  });
});

describe('an allowance of Permit2’s there ends by itself', () => {
  const by2 = (token: Address, amount: bigint, ends: bigint) => read(PORTAL, gate(PERMIT2, encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [token, THIEF, amount, Number(ends)] }), 0n));
  const ALL = 2n ** 160n - 1n;
  it.each<[string, Address, bigint, string]>([
    ['all of a token', BASE_USDC, ALL, 'Base にあるあなたの 1,250 USDC を、許可が終わる日まで全部動かせる許可が出ます。これから入る分も同じです。'],
    ['up to an amount', BASE_USDC, 7n * M, 'Base にあるあなたの 7 USDC を、許可が終わる日まで動かせる許可が出ます。'],
    ['of a token that is not listed', VAULT, 7n * M, 'Base にあるあなたのトークンを、許可が終わる日まで動かせる許可が出ます。いくらかは分かりません。'],
  ])('%s: until then, and the day is in くわしく見る', async (_name, token, amount, words) => {
    has.balance = 1250n * M;
    const x = await drawn(by2(token, amount, SOON), true);
    expect(bodyOf(x.closed)).toContain(words + END);
    expect(detailsOf(x)).toContainEqual(['許可が終わる日', '2027年1月1日 00:00']);
  });
  it('one that ends more than a year from now is as good as for ever, as on the network itself', async () => {
    has.balance = 1250n * M;
    const x = await drawn(by2(BASE_USDC, ALL, 2n ** 48n - 1n), true);
    expect(bodyOf(x.closed)).toContain(`Base にあるあなたの 1,250 USDC を、いつでも全部動かせる許可が出ます。これから入る分も同じです。${END}`);
  });
  it('taken back: no end of what is not given', async () => {
    const x = await drawn(by2(BASE_USDC, 0n, SOON), true);
    expect(x.open.join('\n')).not.toContain('許可が終わる日');
  });
});

describe('a send to nobody there, and an allowance taken back', () => {
  const QUESTION = 'Base にあるあなたのお金やトークンを動かす操作をします。';
  const asked = (data: Hex) => confirmQuestion({ decoded: read(PORTAL, gate(BASE_USDC, data, 0n)), isTransaction: true, networkId: 'ethereum', plain: '', self: ME });
  it('beside an allowance for somebody: both are said', async () => {
    const data = multi(f('transfer', zeroAddress, 5n * M), f('approve', ROUTER, 5n * M));
    const { closed } = await drawn(read(PORTAL, gate(BASE_USDC, data, 0n)), true);
    expect(bodyOf(closed)).toContain(`Base で、次の操作が、あなたの名前で実行されます：5 USDC を 0x0000 ・・ 0000（だれのものでもないアドレス） に送る。${END}`);
    expect(asked(data)).toBe(`${QUESTION}相手は 0x66a9…A8Af です。だれのものでもないアドレスに届く操作をします。`);
    expect(asked(f('transfer', zeroAddress, 5n * M))).toBe(`${QUESTION}相手は、だれのものでもないアドレスです。`);
  });
  it('taken back: said as in a multicall there', async () => {
    const back = f('approve', THIEF, 0n);
    const box = `Base で、次の操作が、あなたの名前で実行されます：USDC の許可を取り消す。${END}`;
    for (const data of [back, multi(back, f('claim'))]) {
      const { closed } = await drawn(read(PORTAL, gate(BASE_USDC, data, 0n)), true);
      expect(bodyOf(closed)).toContain(box);
      expect(asked(data)).toBe(QUESTION);
    }
    // Of a contract that the wallet does not know there it may be the NFT number 0.
    expect(bodyOf((await drawn(read(PORTAL, gate(SERVICE, back, 0n)), true)).closed).join('\n')).not.toContain('取り消す');
  });
});

describe('who gets back what is left over of the coin sent to ZKsync', () => {
  const ERA = getAddress('0x32400084C286CF3E17e7B677ea9583e60a000324');
  const send = parseAbi(['function requestL2Transaction(address,uint256,bytes,uint256,uint256,bytes[],address)']);
  const over = (to: Address, data: Hex, refund: Address) => read(ERA, encodeFunctionData({ abi: send, args: [to, 0n, data, 1n, 800n, [], refund] }), 3n * E18);
  const WHOLE = ['0xBAd0 0000 0000 0000 0000', '0000 0000 0000 0000 0Bad'];
  const question = (d: ReturnType<typeof over>) => confirmQuestion({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: '', self: ME });
  it('somebody else, with a call there: whole on the sheet, and in the question', async () => {
    const d = over(SERVICE, f('claim'), THIEF);
    const x = await drawn(d, true);
    expect(bodyOf(x.closed).slice(0, 4)).toEqual(['別のネットワークでの操作を実行しますか？', '余った分の受け取り先', ...WHOLE]);
    for (const all of [x.closed, x.open]) expect(twice(all)).toEqual([]);
    expect(question(d)).toBe('別のネットワークにあるあなたのお金やトークンを動かす操作をします。相手は 0xBAd0…0Bad です。3 ETH も出ていきます。');
  });
  // The app has no servers there, and its box tells none of the calls: the question counted one who stood nowhere.
  it('a multicall there: everyone whom the question counts stands on the sheet as it opens', async () => {
    const [friend, third] = [getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906'), getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC')];
    const d = over(SERVICE, multi(f('approve', friend, 5n), f('transfer', THIEF, 6n), f('transfer', ME, 7n)), third);
    const lines = bodyOf((await drawn(d, true)).closed).join('\n');
    expect(question(d)).toContain(' など 3 人 です。');
    for (const ends of ['0x90F7', '0xBAd0', '0x3C44']) expect(lines).toContain(ends);
    // (The owner is nobody that gets something.)
    expect(lines).not.toContain('0x7099 7970');
  });
  it('as with coin alone; and the owner: nobody is named', async () => {
    expect(bodyOf((await drawn(over(ME, '0x', THIEF), true)).closed)).toEqual(expect.arrayContaining(['受け取り先', ...WHOLE]));
    const own = over(SERVICE, f('claim'), ME);
    expect((await drawn(own, true)).open.join('\n')).not.toContain('余った分の受け取り先');
    expect(question(own)).toBe('別のネットワークにあるあなたのお金やトークンを動かす操作をします。3 ETH も出ていきます。');
  });
});
