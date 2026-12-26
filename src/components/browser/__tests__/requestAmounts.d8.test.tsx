/**
 * Every request sheet says the amount it touches, or that it is not known (the owner's decision D8 of 2026-12-24): what
 * an allowance of everything, a whole collection, and the other red requests say of how much, word for word as decided.
 * A sheet is held to all of its words, so that nothing is said twice either (D3). The rest of D8: requestTrial.d8 (what a
 * trial showed), requestAmountsLate.d8 (what comes while the sheet is up); lasting rights: requestRights.d7.
 */
import { encodeFunctionData, getAddress, type Address, type Hex } from 'viem';

import type { Trial } from '@/core/chain/trial';
import { decodeTypedData, type Decoded } from '@/core/decode/decode';
import { majorTokens } from '@/core/tokens/majorList';
import { bodyOf, BROKEN, carried, DAI, detailsOf, drawn, E18, f, flow, hash, JPYC, MAX, ME, multi, permit as permitOf, PERMIT2, permit2Abi, PORTAL, read, seen, SERVICE, SOON, STAKES, USDC, WETH } from '@/test/drawRequest';
import { BASE_USDC, COLLECTION, COMET, FAKE_USDC, has, nobodySays, VAULT } from '@/test/requestMocks';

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
const ALL_160 = 2n ** 160n - 1n;
const M = 10n ** 6n;
const RED = 'スワイプで許可する';
const BLUE = 'スワイプで実行する';
const TO = ['使えるようになる相手', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'];
/** By a signature (the owner's words, D27 of 2026-12-25). */
const TAKER = ['引き出せるようになる相手', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'];
const WHOLE = ['0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC'];
const TO_WHOLE = ['使えるようになる相手', ...WHOLE];

beforeEach(() => void Object.assign(has, nobodySays()));

/** A sheet's own words as it opens, with what the owner has. */
const said = async (d: Decoded, what: Partial<typeof has> = {}, trial?: Trial | null, isTransaction = true) => {
  Object.assign(has, what);
  return bodyOf((await drawn(d, isTransaction, trial)).closed);
};
const signed = (d: Decoded, what: Partial<typeof has> = {}) => said(d, what, undefined, false);
const all = f('approve', WHO, MAX);
/** An address as the sheet writes it whole, by fours in two lines. */
const bodyWhole = (a: Address): string[] => {
  const fours = [a.slice(0, 6), ...(a.slice(6).match(/.{4}/g) ?? [])];
  return [fours.slice(0, 5).join(' '), fours.slice(5).join(' ')];
};
const everyNft = f('setApprovalForAll', WHO, true);
const onBase = (to: Address, data: Hex, value = 0n) => read(PORTAL, f('depositTransaction', to, 0n, 100000n, false, data), value);

describe('the owner’s three samples, word for word', () => {
  it('blue: an exchange on a site', async () => {
    const x = await drawn(read(SERVICE, f('claim')), true, seen({ out: [flow(USDC, 'USDC', 100n * M, 6)], in: [flow(WETH, 'WETH', (3n * E18) / 100n)] }));
    expect(bodyOf(x.closed)).toEqual(['サイトの操作で\n100 USDC 出ていく見込みです', '入ってくる見込み', '0.03 WETH', '送る前に試した結果です。よく知っているサイトのときだけ実行してください。', BLUE]);
    expect(x.large).toEqual(['100 USDC']);
  });
  it('red: an allowance without a limit', async () => {
    has.balance = 1250n * M;
    const x = await drawn(read(USDC, all), true);
    expect(bodyOf(x.closed)).toEqual(['あなたの\n1,250 USDC\nの送金許可を相手に与えますか？', ...TO, 'この相手が、いつでも全部を動かせるようになります。これから入る USDC も同じです。', RED]);
    expect(x.large).toEqual(['1,250 USDC']);
  });
  it('red: a lasting right on a deposit', async () => {
    Object.assign(has, { deposits: { kind: 'known', amounts: [{ symbol: 'WETH', decimals: 18, amount: (32n * E18) / 10n }], unnamed: 0 }, markets: new Set([COMET.toLowerCase()]) });
    const x = await drawn(read(COMET, f('allow', WHO, true)), true, seen());
    expect(bodyOf(x.closed)).toEqual(['預けてある\n3.2 WETH\nの引き出し許可を相手に与えますか？', ...TO_WHOLE, 'この相手が、いつでも全部を引き出せるようになります。これから預ける分も同じです。', RED]);
    expect(x.large).toEqual(['3.2 WETH']);
  });
});

describe('an allowance without a limit', () => {
  const NONE = 'あなたの\nUSDC 全部\nの送金許可を相手に与えますか？';
  it('0 now: said, and what comes in later with it', async () => {
    expect(await said(read(USDC, all), { balance: 0n })).toEqual([NONE, ...TO, '今の残高は 0 USDC ですが、これから入る USDC は、この相手がいつでも全部動かせるようになります。', RED]);
  });
  it.each([['nobody answered', null], ['a number no one can have', MAX]])('not known (%s): said, and never as 0', async (_name, balance) => {
    expect(await said(read(USDC, all), { balance })).toEqual([NONE, ...TO, '今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。これから入る USDC も同じです。', RED]);
  });
  it('while it is read: 「…」 in the title', async () => {
    expect((await said(read(USDC, all), { balance: undefined }))[0]).toBe('あなたの\n… USDC\nの送金許可を相手に与えますか？');
  });
  it('of a token the wallet does not know: by its own name, as a send of it is; of one that calls itself USDC: that it is another, and no amount', async () => {
    expect((await said(read(VAULT, all), { balance: 5n * E18 })).slice(0, 4)).toEqual(['あなたの\n5 steakUSDC\nの送金許可を相手に与えますか？', ...TO, 'この相手が、いつでも全部を動かせるようになります。これから入る steakUSDC も同じです。']);
    expect(await said(read(FAKE_USDC, all), { balance: 5000n * M })).toEqual([
      'あなたの\n「USDC」と名乗る別のトークン\nの送金許可を相手に与えますか？',
      ...TO,
      '今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。これから入る分も同じです。',
      RED,
    ]);
  });
  it('くわしく見る: who and which token, whole, and how much nowhere again', async () => {
    has.balance = 1250n * M;
    const x = await drawn(read(USDC, all), true);
    expect(x.open).toContain(WHO);
    expect(detailsOf(x)).toEqual([['トークン', USDC]]);
  });

  describe('through Permit2', () => {
    const through = (ends: bigint, balance: bigint | null) => said(read(PERMIT2, encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [USDC, WHO, ALL_160, Number(ends)] })), { balance });
    const FOREVER = 2n ** 48n - 1n;
    it.each([
      ['for good', FOREVER, 1250n * M, 'あなたの\n1,250 USDC\nの送金許可を相手に与えますか？', 'Permit2 に前に出した許可を使って、この相手が、いつでも全部を動かせるようになります。これから入る USDC も同じです。'],
      ['until a day', SOON, 1250n * M, 'あなたの\n1,250 USDC\nの送金許可を相手に与えますか？', 'Permit2 に前に出した許可を使って、この相手が、許可が終わる日まで全部を動かせるようになります。これから入る USDC も同じです。'],
      ['0 now', FOREVER, 0n, NONE, 'Permit2 に前に出した許可を使って、この相手が、いつでも全部を動かせるようになります。今の残高は 0 USDC ですが、これから入る USDC も同じです。'],
      ['not known', SOON, null, NONE, 'Permit2 に前に出した許可を使って、この相手が、許可が終わる日まで全部を動かせるようになります。これから入る USDC も同じです。今の残高は分かりません。'],
    ])('%s', async (_name, ends, balance, title, box) => {
      expect(await through(ends, balance)).toEqual([title, ...TO, box, RED]);
    });
  });

  describe('by a signature', () => {
    const word = (name: string, type: string) => ({ name, type });
    const permit = decodeTypedData(
      { types: { Permit: [word('owner', 'address'), word('spender', 'address'), word('value', 'uint256'), word('nonce', 'uint256'), word('deadline', 'uint256')] }, primaryType: 'Permit', domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: USDC }, message: { owner: ME, spender: WHO, value: MAX.toString(), nonce: '0', deadline: SOON.toString() } },
      { self: ME },
    );
    const once = decodeTypedData(
      { types: { PermitTransferFrom: [word('permitted', 'TokenPermissions'), word('spender', 'address'), word('nonce', 'uint256'), word('deadline', 'uint256')], TokenPermissions: [word('token', 'address'), word('amount', 'uint256')] }, primaryType: 'PermitTransferFrom', domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 }, message: { permitted: { token: USDC, amount: MAX.toString() }, spender: WHO, nonce: '0', deadline: SOON.toString() } },
      { self: ME },
    );
    const ALL = 'あなたの\nUSDC 全部\nの引き出し権限を与える\n署名をしますか？';
    const NO = 'よく知らないサイトなら、ことわってください。';
    it.each([
      ['a Permit', permit, 1250n * M, 'あなたの\n1,250 USDC\nの引き出し権限を与える\n署名をしますか？', `相手は、この署名を使って、いつでも全部を引き出すことができるようになります。これから入る USDC も同じです。${NO}`],
      ['a Permit, 0 now', permit, 0n, ALL, `相手は、この署名を使って、いつでも全部を引き出すことができるようになります。今の残高は 0 USDC ですが、これから入る USDC も同じです。${NO}`],
      ['a Permit, not known', permit, null, ALL, `今の残高は分かりません。相手は、この署名を使って、いつでも全部を引き出すことができるようになります。これから入る USDC も同じです。${NO}`],
      ['once', once, 1250n * M, 'あなたの\n1,250 USDC\nの引き出し権限を与える\n署名をしますか？', `相手は、この署名を使って 1 回だけ、全部を引き出すことができるようになります。その時までに入る USDC も同じです。${NO}`],
      ['once, 0 now', once, 0n, ALL, `相手は、この署名を使って 1 回だけ、全部を引き出すことができるようになります。今の残高は 0 USDC ですが、その時までに入る USDC も同じです。${NO}`],
    ])('%s', async (_name, d, balance, title, box) => {
      expect(await signed(d, { balance })).toEqual([title, ...TAKER, box, RED]);
    });

    const several = (...rows: [Address, bigint][]) =>
      decodeTypedData(
        {
          types: { PermitBatch: [word('details', 'PermitDetails[]'), word('spender', 'address'), word('sigDeadline', 'uint256')], PermitDetails: [word('token', 'address'), word('amount', 'uint160'), word('expiration', 'uint48'), word('nonce', 'uint48')] },
          primaryType: 'PermitBatch',
          domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
          message: { details: rows.map(([token, amount]) => ({ token, amount: amount.toString(), expiration: SOON.toString(), nonce: '0' })), spender: WHO, sigDeadline: SOON.toString() },
        },
        { self: ME },
      );
    it('for several tokens: each without a limit by its balance now, those with one by it', async () => {
      const x = await signed(several([USDC, ALL_160], [JPYC, 5n * E18], [WETH, ALL_160], [DAI, ALL_160]), { balances: { [USDC.toLowerCase()]: 1250n * M, [WETH.toLowerCase()]: 0n } });
      expect(x).toEqual([
        '4 種類のトークンの\n引き出し権限を与える\n署名をしますか？',
        ...TAKER,
        `相手は、この署名を使ってそれぞれを引き出すことができるようになります（「くわしく見る」に全部あります）。${NO}`,
        '全部を引き出せるようになる：1,250 USDC、DAI（残高は分かりません）、WETH（今は 0）。これから入る分も同じです。',
        '引き出せるようになる量：5 JPYC',
        RED,
      ]);
    });
    it('up to an amount: a sentence with it in it', async () => {
      expect(await signed(permitOf(USDC, WHO, 120_500_000n))).toEqual([
        '120.5 USDC の\n引き出し権限を与える\n署名をしますか？',
        ...TAKER,
        `相手は、この署名を使ってあなたの 120.5 USDC を引き出すことができるようになります。${NO}`,
        '設定した額より多い許可です。取り消すまで、後から入れたお金も含めて、この量まで動かせます。',
        RED,
      ]);
    });
    it.each([8, 20])('%i that the wallet knows and the owner has none of, and then USDC: what they have of it is said, and first', async (n) => {
      const others = (await majorTokens('ethereum')).map((t) => t.address).filter((a) => a.toLowerCase() !== USDC.toLowerCase());
      const lines = await signed(several(...[...others.slice(0, n), USDC].map((a): [Address, bigint] => [a, ALL_160])), { balance: 0n, balances: { [USDC.toLowerCase()]: 1250n * M } });
      expect(lines.at(-2)).toMatch(/^全部を引き出せるようになる：1,250 USDC、[^]*（今は 0）。これから入る分も同じです。$/);
      expect(lines.at(-2)).not.toContain('分かりません');
    });
    it('those the wallet knows first, whatever order the site gives them in; one that calls itself USDC is said to be another', async () => {
      const balances = { [USDC.toLowerCase()]: 1250n * M, [VAULT.toLowerCase()]: 5n * E18, [FAKE_USDC.toLowerCase()]: 7n * M };
      expect(await signed(several([VAULT, ALL_160], [USDC, ALL_160]), { balances })).toContain('全部を引き出せるようになる：1,250 USDC、5 steakUSDC。これから入る分も同じです。');
      const lines = await signed(several([FAKE_USDC, ALL_160], [USDC, ALL_160]), { balances });
      expect(lines).toContain('全部を引き出せるようになる：1,250 USDC、「USDC」と名乗る別のトークン（残高は分かりません）。これから入る分も同じです。');
      expect(lines.join()).not.toContain('7 USDC');
    });
  });

  describe('beside another call that leads a multicall', () => {
    it.each([
      ['a balance', 1250n * E18, '使えるようになる量：JPYC を全部（今は 1,250）'],
      ['0 now', 0n, '使えるようになる量：JPYC を全部（今は 0、これから入る分も）'],
      ['not known', null, '使えるようになる量：JPYC を全部（今の残高は分かりません）'],
    ])('%s', async (_name, balance, line) => {
      expect(await said(read(JPYC, multi(f('setAuthorization', WHO, true), all)), { balance })).toEqual([
        '預けてある\nお金やトークン\nの引き出し許可を相手に与えますか？',
        ...TO_WHOLE,
        'いくら預けてあるかは分かりません。この相手が、いつでも全部を引き出せるようになります。これから預ける分も同じです。ほかに 1 件の操作もいっしょに実行します。',
        line,
        RED,
      ]);
    });
  });

  describe('carried out on Base', () => {
    const REST = 'そこでは、もう確認は出ません。心当たりがなければ、ことわってください。';
    it.each([
      ['a balance there', 1250n * M, `Base にあるあなたの 1,250 USDC を、いつでも全部動かせる許可が出ます。これから入る分も同じです。${REST}`],
      ['0 there now', 0n, `Base にあるあなたの USDC を、いつでも全部動かせる許可が出ます。これから入る分も同じです。今の残高は 0 です。${REST}`],
      ['not known', null, `Base にあるあなたの USDC を、いつでも全部動かせる許可が出ます。これから入る分も同じです。今の残高は分かりません。${REST}`],
    ])('%s', async (_name, balance, box) => {
      expect(await said(onBase(BASE_USDC, all), { balance })).toEqual(['Base での操作を実行しますか？', ...TO_WHOLE, box, RED]);
      // (Read there, not here. Nobody is asked whether a token of the app's own is a market.)
      expect(has.asked).toEqual([`balance base ${BASE_USDC.toLowerCase()}`]);
    });
    // Its decimals are not known: that it is all of it is said, and not the number.
    it.each([
      ['a balance there', 5n, '今の残高は分かりません。'],
      ['0 there now', 0n, '今の残高は 0 です。'],
      ['not known', null, '今の残高は分かりません。'],
    ])('of a token the wallet does not know there: %s', async (_name, balance, now) => {
      Object.assign(has, { balance });
      const x = await drawn(onBase(FAKE_USDC, all), true, seen());
      expect(bodyOf(x.closed)).toEqual(['Base での操作を実行しますか？', ...TO_WHOLE, `Base にあるあなたの未登録のトークンを、いつでも全部動かせる許可が出ます。これから入る分も同じです。${now}${REST}`, RED]);
      expect(detailsOf(x)).toContainEqual(['トークン', FAKE_USDC]);
      expect(x.open.join()).not.toContain('無制限');
    });
  });

  describe('in a call that someone else carries out', () => {
    const LEAD = '署名すると、ほかの人があなたの名前で、次の操作を実行できます：';
    it.each([
      ['a balance', 1250n * M, 'USDC を全部（今は 1,250）、0x3C44 ・・ 93BC が使えるようにする'],
      ['0 now', 0n, 'USDC を全部（今は 0、これから入る分も）、0x3C44 ・・ 93BC が使えるようにする'],
      ['not known', null, 'USDC を全部（今の残高は分かりません）、0x3C44 ・・ 93BC が使えるようにする'],
    ])('%s', async (_name, balance, call) => {
      expect(await signed(carried(USDC, all), { balance })).toEqual(['このサイトに\nあなたの代わりの操作を任せますか？', LEAD + call, RED]);
    });
    it('beside others in a multicall: that how much of those is not read', async () => {
      expect(await signed(carried(USDC, multi(f('claim'), all)), { balance: 1250n * M })).toEqual([
        'このサイトに\nあなたの代わりの操作を任せますか？',
        `${LEAD}USDC を全部（今は 1,250）、0x3C44 ・・ 93BC が使えるようにする`,
        '中身を読めない操作も 1 件あります。その操作で何がいくら出ていくかは分かりません。',
        RED,
      ]);
    });
  });

  it('one with a limit stays as it was; one of 0 takes back the one before it, and nothing is read for either', async () => {
    expect(await said(read(JPYC, f('approve', WHO, 20n * E18)))).toEqual([
      'このサイトに\n20 JPYC まで使う許可を出しますか？',
      ...TO,
      '許可した量までは、このサイトがあなたの許可なく動かせます。',
      '設定した額より多い許可です。取り消すまで、後から入れたお金も含めて、この量まで動かせます。',
      BLUE,
    ]);
    expect(await said(read(JPYC, f('approve', WHO, 0n)))).toEqual(['JPYC の許可を取り消しますか？', BLUE]);
    expect(has.asked).toEqual([]);
  });
  it('of a contract that is not read as a token: that how much is not known, and why, in one sentence', async () => {
    expect(await said(read(BROKEN, all))).toEqual([
      'このサイトに\n読めないトークンか NFTを動かす許可を出しますか？',
      ...TO,
      'このコントラクトからは、トークンの名前や桁が読めないので、いくらかは分かりません。NFT そのものかもしれません。よく知らないサイトなら、ことわってください。',
      RED,
    ]);
  });
});

describe('a whole collection', () => {
  const ALL = 'あなたの\nNFT 全部\nを動かす許可を相手に与えますか？';
  it.each([
    ['3 of them', 3n, 'あなたの\nNFT 3 個\nを動かす許可を相手に与えますか？', 'この相手が、いつでも全部を動かせるようになります。これから入る、このコレクションの NFT も同じです。'],
    ['none now', 0n, ALL, 'このコレクションの NFT は今は持っていませんが、これから入る分は、この相手がいつでも全部動かせるようになります。'],
    ['not known', null, ALL, '今いくつ持っているかは分かりません。この相手が、このコレクションの NFT を、いつでも全部動かせるようになります。これから入る分も同じです。'],
  ])('%s', async (_name, nfts, title, box) => {
    expect(await said(read(COLLECTION, everyNft), { nfts })).toEqual([title, ...TO, box, RED]);
  });
  it.each([
    ['3 of them', 3n, '（今は 3 個）'],
    ['none now', 0n, '（今は 0 個、これから入る分も）'],
    ['not known', null, '（今いくつかは分かりません）'],
  ])('in a call that someone else carries out: %s', async (_name, nfts, now) => {
    expect((await signed(carried(COLLECTION, everyNft), { nfts }))[1]).toBe(`署名すると、ほかの人があなたの名前で、次の操作を実行できます：NFT（0xC364 ・・ FE88）を全部${now}、0x3C44 ・・ 93BC が動かせるようにする`);
  });
  it.each([
    ['3 of them', 3n, 'Base にあるあなたの NFT 3 個 を、いつでも全部動かせる許可が出ます。これから入る分も同じです。'],
    ['none now', 0n, 'Base にあるあなたの NFT を、いつでも全部動かせる許可が出ます。これから入る分も同じです。今は 1 個も持っていません。'],
    ['not known', null, 'Base にあるあなたの NFT を、いつでも全部動かせる許可が出ます。これから入る分も同じです。今いくつ持っているかは分かりません。'],
  ])('on Base: %s', async (_name, nfts, box) => {
    expect(await said(onBase(COLLECTION, everyNft), { nfts })).toEqual(['Base での操作を実行しますか？', ...TO_WHOLE, `${box}そこでは、もう確認は出ません。心当たりがなければ、ことわってください。`, RED]);
  });
  it('taken back: as it was, and nothing is read', async () => {
    expect(await said(read(COLLECTION, f('setApprovalForAll', WHO, false)), { nfts: 3n })).toEqual(['NFT のあずけを取り消しますか？', BLUE]);
    expect(has.asked).toEqual([]);
  });
});

describe('a multicall that is run on Base: told call by call, as one that someone else carries out', () => {
  const HEAD = 'Base で、次の操作が、あなたの名前で実行されます：';
  const REST = 'そこでは、もう確認は出ません。心当たりがなければ、ことわってください。';
  const run = (to: Address, label = '実行される相手') => ['Base での操作を実行しますか？', label, ...bodyWhole(to)];
  const WETH_THERE = { kind: 'known' as const, amounts: [{ symbol: 'WETH', decimals: 18, amount: (32n * E18) / 10n }], unnamed: 0 };
  it.each([
    ['an allowance', BASE_USDC, all, { balance: 1250n * M }, '使えるようになる相手', 'USDC を全部（今は 1,250）、上の相手 が使えるようにする'],
    ['a send', BASE_USDC, f('transfer', WHO, 5n * M), {}, '受け取り先', '5 USDC を 上の受け取り先 に送る'],
    ['a collection', COLLECTION, everyNft, { nfts: 3n }, '使えるようになる相手', 'NFT（0xC364 ・・ FE88）を全部（今は 3 個）、上の相手 が動かせるようにする'],
    ['a lasting right', COMET, f('allow', WHO, true), { deposits: WETH_THERE, markets: new Set([COMET.toLowerCase()]) }, '使えるようになる相手', '預けてある分など（3.2 WETH）を、上の相手 がいつでも引き出せるようにする'],
  ])('%s: who gets it is whole above', async (_name, to, data, what, label, line) => {
    expect(await said(onBase(to, multi(data)), what as Partial<typeof has>)).toEqual([...run(WHO, label), `${HEAD}${line}。${REST}`, RED]);
  });
  it('nobody gets anything by what is read of it: the contract is above', async () => {
    expect(await said(onBase(COLLECTION, multi(f('setApprovalForAll', WHO, false))))).toEqual([...run(COLLECTION), `${HEAD}NFT（上のコントラクト）のあずけを取り消す。${REST}`, RED]);
  });
  it('beside a call that is not read; and with coin of the owner’s there', async () => {
    const line = 'USDC を全部（今は 1,250）、上の相手 が使えるようにする';
    const data = f('depositTransaction', BASE_USDC, 2n * E18, 100000n, false, multi(f('claim'), all));
    expect(await said(read(PORTAL, data), { balance: 1250n * M })).toEqual([
      ...run(WHO, '使えるようになる相手'),
      `${HEAD}${line}。Base にあるあなたの 2 ETH も出ていきます。${REST}`,
      '中身を読めない操作も 1 件あります。その操作で何がいくら出ていくかは分かりません。',
      RED,
    ]);
  });
  it('くわしく見る: each address whole, in the list of the calls', async () => {
    has.balance = 1250n * M;
    const { open } = await drawn(onBase(BASE_USDC, multi(f('transfer', OTHER, 5n * M), all)), true, seen());
    expect(open.filter((l) => l.includes(WHO) || l.includes(OTHER))).toEqual([`transfer ${OTHER} 5 USDC`, `approve ${WHO} 無制限`]);
    expect(open).toContain('5 USDC を 0x90F7 ・・ b906 に送る');
  });
  it('one that pays somebody else: they are whole above, and the contract is in くわしく見る', async () => {
    const x = await drawn(onBase(VAULT, multi(f('redeem', 1000n * E18, WHO, ME), f('claim'))), true, seen());
    expect(bodyOf(x.closed).slice(0, 4)).toEqual(['Base での操作を実行しますか？', '受け取り先', ...bodyWhole(WHO)]);
    expect(bodyOf(x.closed)).toContainEqual(expect.stringContaining('いくら動くかは分かりません。'));
    expect(detailsOf(x)).toContainEqual(['コントラクト', VAULT]);
  });
  it('nothing of it is read: as before', async () => {
    expect(await said(onBase(SERVICE, multi(f('claim'))))).toEqual([...run(SERVICE), `Base で、中身をすべては読み解けない操作が、あなたの名前で実行されます。そこにあるお金やトークンが動くことがあります。いくら動くかは分かりません。${REST}`, RED]);
  });
});

describe('the other red requests say how much, or that it is not known', () => {
  const PUNKS = getAddress('0xb47e3cd837dDF8e4c57F05d70Ab865de6e193BBB');
  const REST = 'サイトに頼まれてすることはありません。ことわってください。';
  it('an order approved by a call: of tokens, and of an NFT', async () => {
    expect(await said(read(SERVICE, f('setPreSignature', hash, true)))).toEqual(['トークンの交換の注文に署名しますか？', '署名すると、トークンを交換する注文が出されます。額は、このアプリでは読めません。サイトの表示だけを信じないでください。', RED]);
    // CryptoPunks: offerPunkForSale(uint256,uint256).
    expect(await said(read(PUNKS, `0xc44193c3${'0'.repeat(127)}1`))).toEqual(['売り買いの注文に署名しますか？', expect.stringContaining('このアプリでは読めません。'), RED]);
  });
  it('an order that says what it sells', async () => {
    const d = read(SERVICE, f('updateAtomicRequest', USDC, WETH, { until: SOON, price: 1n, amount: 100n * M, solving: false }));
    const x = await drawn(d, true, seen());
    expect(bodyOf(x.closed)).toEqual(['100 USDC\nを売る注文を出しますか？', 'だれかが注文を受けると、その分が出ていきます。代わりに何がいくら入ってくるのかは、このアプリでは読めません。サイトの表示だけを信じないでください。', RED]);
    expect(x.large).toEqual(['100 USDC']);
  });
  it('an order that sells one that calls itself USDC, all of a token, or more than a title can hold', async () => {
    const sells = (token: Address, amount: bigint) => drawn(read(SERVICE, f('updateAtomicRequest', token, WETH, { until: SOON, price: 1n, amount, solving: false })), true, seen());
    const NOT_KNOWN = 'いくらになるかは分かりません。';
    const poser = await sells(FAKE_USDC, 100n * M);
    expect(bodyOf(poser.closed)).toEqual(['「USDC」と名乗る別のトークン\nを売る注文を出しますか？', expect.stringMatching(new RegExp(`${NOT_KNOWN}$`)), RED]);
    expect(poser.open.join()).not.toMatch(/100 USDC/);
    const much = await sells(USDC, 2n ** 95n);
    expect(bodyOf(much.closed)).toEqual(['とても大きな数の USDC\nを売る注文を出しますか？', expect.not.stringContaining(NOT_KNOWN), RED]);
    expect(detailsOf(much)).toContainEqual(['正確な量（USDC）', '39,614,081,257,132,168,796,771.975168']);
  });
  it('an approval by its number alone', async () => {
    const x = await drawn(read(SERVICE, f('approveHash', hash)), true, seen());
    expect(bodyOf(x.closed)).toEqual(['中身の分からない承認\nをしますか？', '注文や取引を、番号だけで承認します。何がいくらで動くのかは、このアプリでは読めません。よく知らないサイトなら、ことわってください。', RED]);
    expect(x.large).toEqual(['中身の分からない承認']);
  });
  it('where a contract’s money goes', async () => {
    expect(await said(read(SERVICE, f('setPayout', WHO)))).toEqual(['お金の届け先\nを変えますか？', '新しい届け先', ...WHOLE, `これから入るお金が、ほかのアドレスに行くようになります。その額は分かりません。${REST}`, RED]);
  });
  it('a new owner, and one more admin', async () => {
    expect(await said(read(SERVICE, f('transferOwnership', WHO)))).toEqual(['コントラクトの持ち主を変えますか？', '新しい持ち主', ...WHOLE, `中のお金も、新しい持ち主が動かせるようになります。${REST}そこにいくら入っているかは分かりません。`, RED]);
    const x = await drawn(read(SERVICE, f('grantRole', `0x${'00'.repeat(32)}`, WHO)), true);
    expect(bodyOf(x.closed)).toEqual(['コントラクトの管理者を増やしますか？', '新しい管理者', ...WHOLE, `新しい管理者は、持ち主と同じことができます。${REST}そこにいくら入っているかは分かりません。`, RED]);
    expect(x.large).toEqual(['管理者']);
  });
  it('a call to a shop of the owner’s own', async () => {
    const lines = await said({ kind: 'contract-call', to: SERVICE, value: 0n, selector: '0x4e71d92d', redFlag: 'own-shop' });
    expect(lines.join()).toContain('いくら動くかは分かりません。');
  });
  it('a stake that is moved', async () => {
    const lines = await said(read(STAKES, `0x${'a1'.repeat(48)}${'b2c3'.repeat(24)}`));
    expect(lines.at(-2)).toBe('ステークした ETH を、別のバリデーターへ移します。移す先があなたのものでなければ、取り戻せません。いくらかは分かりません。');
  });
  it('a call on Base that is not read, with coin and without', async () => {
    const BOX = 'Base で、中身をすべては読み解けない操作が、あなたの名前で実行されます。そこにあるお金やトークンが動くことがあります。いくら動くかは分かりません。そこでは、もう確認は出ません。心当たりがなければ、ことわってください。';
    const whole = ['実行される相手', '0x5E4e 6592 6BA2 7467 555E', 'B562 121f ac00 D24E 9dD2'];
    expect(await said(onBase(SERVICE, f('claim')))).toEqual(['Base での操作を実行しますか？', ...whole, BOX, RED]);
    expect(await said(onBase(SERVICE, f('claim'), E18))).toEqual(['Base での操作を実行しますか？', ...whole, `1 ETH も出ていきます。${BOX}`, RED]);
  });
  it('a call that someone else carries out and that is not read, with coin and without', async () => {
    const CALL = '署名すると、ほかの人があなたの名前で、次の操作を実行できます：コントラクト 0x5E4e ・・ 9dD2 を呼ぶ（0x4e71d92d）';
    const TITLE = 'このサイトに\nあなたの代わりの操作を任せますか？';
    expect(await signed(carried(SERVICE, f('claim')))).toEqual([TITLE, CALL, 'だれが何を受け取るのかは読めません。', 'いくら動くかは分かりません。', RED]);
    expect(await signed(carried(SERVICE, f('claim'), E18))).toEqual([TITLE, `${CALL}。1 ETH が出ていく`, 'だれが何を受け取るのかは読めません。', 'ほかに何がいくら出ていくかは分かりません。', RED]);
  });
  it('a signature whose contents cannot be read', async () => {
    expect((await signed({ kind: 'raw-message', bytes: '0x01' })).at(-2)).toBe('何に使われるか、いくら動くかは分かりません。お金を抜き取られることがあります。');
    const odd = decodeTypedData({ types: { Odd: [{ name: 'x', type: 'uint256' }] }, primaryType: 'Odd', domain: { name: 'X', chainId: 1, verifyingContract: SERVICE }, message: { x: '1' } }, { self: ME });
    expect((await signed(odd)).at(-2)).toBe('お金を動かす署名かもしれません。何に使われるか、いくら動くかは分かりません。よく知らないサイトなら、ことわってください。');
  });
  it('a new contract that coin is sent to', async () => {
    expect(await said({ kind: 'deploy', value: E18 })).toEqual(['コントラクトを作る操作です', '1 ETH も出ていきます。', BLUE]);
    expect(await said({ kind: 'deploy', value: 0n })).toEqual(['コントラクトを作る操作です', BLUE]);
  });
});
