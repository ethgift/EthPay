/**
 * The words that say how much a request puts at stake (the owner's decisions D7 and D8 of 2026-12-24), each as the plan
 * has it. `<…>` is what the title draws strong.
 */
import { getAddress, type Address } from 'viem';

import type { Flow, NftFlow, Trial } from '@/core/chain/trial';
import type { Right } from '@/core/decode/rights';
import type { Amount, Deposits } from '@/wallet/holdings';
import { amountText, nameText, tokenText } from '@/wallet/requestWords';

import {
  allInList,
  allOfThese,
  allowanceBox,
  allowanceTitle,
  collectionBox,
  collectionTitle,
  countText,
  exactLines,
  knownFirst,
  letText,
  nftText,
  partyLabel,
  rightAmounts,
  rightBeside,
  rightInLine,
  rightRows,
  rightTitle,
  rightWords,
  trialBox,
  trialLines,
  trialWords,
  type Held,
  type RightRead,
  type Says,
} from '../amountWords';

const b = (text: string) => `<${text}>`;
const plain = (title: unknown[]) => title.join('');
const USDC = { symbol: 'USDC', decimals: 6 };
const WETH = { symbol: 'WETH', decimals: 18 };
const DAI = { symbol: 'DAI', decimals: 18 };
const E18 = 10n ** 18n;
const usdc = (n: bigint): Amount => ({ ...USDC, amount: n * 10n ** 6n });
const weth = (tenths: bigint): Amount => ({ ...WETH, amount: (tenths * E18) / 10n });

// Made-up addresses.
const TO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const TOKEN = (n: number) => getAddress(`0x${n.toString(16).padStart(40, '1')}`);

describe('an amount', () => {
  test('in the units of its token, never more than there is', () => {
    expect(amountText(usdc(1250n))).toBe('1,250 USDC');
    expect(amountText({ ...USDC, amount: 1_999_999n })).toBe('1.999999 USDC');
    expect(amountText({ ...WETH, amount: 1_999_999_999_999_999_999n })).toBe('1.999999 WETH');
    expect(amountText({ ...WETH, amount: 1n })).toBe('< 0.000001 WETH');
  });
  test('one that no title can hold is said to be very large, and has its digits in the details', () => {
    const most = { symbol: 'LOL', decimals: 0, amount: 2n ** 255n };
    expect(amountText({ symbol: 'PEPE', decimals: 18, amount: 999_999_999_999_999n * E18 })).toBe('999,999,999,999,999 PEPE');
    expect(amountText({ symbol: 'PEPE', decimals: 18, amount: 10n ** 15n * E18 })).toBe('とても大きな数の PEPE');
    expect(amountText(most)).toBe('とても大きな数の LOL');
    expect(exactLines([usdc(5n), most])).toEqual([['正確な量（LOL）', '57,896,044,618,658,097,711,785,492,504,343,953,926,634,992,332,820,282,019,728,792,003,956,564,819,968']]);
  });
  test('NFTs by their number', () => {
    expect(nftText(3n)).toBe('NFT 3 個');
    expect(nftText(12_345n)).toBe('NFT 12,345 個');
    expect(nftText(2n ** 200n)).toBe('とても大きな数の NFT');
    expect(nftText(null)).toBe('NFT … 個');
  });
});

describe('an allowance without a limit (D2)', () => {
  test('the title: what the owner has now; all of it where that is 0 or not known; … while it is read', () => {
    expect(plain(allowanceTitle(USDC, 1_250_000_000n, false, b))).toBe('あなたの\n<1,250 USDC>\nの送金許可を相手に与えますか？');
    expect(plain(allowanceTitle(USDC, 0n, false, b))).toBe('あなたの\n<USDC 全部>\nの送金許可を相手に与えますか？');
    expect(plain(allowanceTitle(USDC, null, false, b))).toBe('あなたの\n<USDC 全部>\nの送金許可を相手に与えますか？');
    expect(plain(allowanceTitle(USDC, undefined, false, b))).toBe('あなたの\n<… USDC>\nの送金許可を相手に与えますか？');
    // The token's own name still being read: one "…", not two.
    expect(plain(allowanceTitle(null, undefined, false, b))).toBe('あなたの\n<…>\nの送金許可を相手に与えますか？');
    expect(plain(allowanceTitle(USDC, 1_250_000_000n, true, b))).toBe('あなたの\n<1,250 USDC>\nの引き出し権限を与える\n署名をしますか？');
  });

  // Whoever gets it, when, and what comes in later: each case by itself.
  const LATER = 'これから入る USDC も同じです。';
  const REFUSE = 'よく知らないサイトなら、ことわってください。';
  test.each<[string, Parameters<typeof allowanceBox>[0], string]>([
    ['above 0', { token: USDC, held: 5n }, `この相手が、いつでも全部を動かせるようになります。${LATER}`],
    ['0', { token: USDC, held: 0n }, '今の残高は 0 USDC ですが、これから入る USDC は、この相手がいつでも全部動かせるようになります。'],
    ['not known', { token: USDC, held: null }, `今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。${LATER}`],
    ['being read', { token: USDC, held: undefined }, `この相手が、いつでも全部を動かせるようになります。${LATER}`],
    ['the name being read', { token: null, held: undefined }, 'この相手が、いつでも全部を動かせるようになります。これから入る分も同じです。'],
    ['through Permit2', { token: USDC, held: 5n, by: 'permit2' }, `Permit2 に前に出した許可を使って、この相手が、いつでも全部を動かせるようになります。${LATER}`],
    ['through Permit2, for a time', { token: USDC, held: 5n, by: 'permit2', ends: true }, `Permit2 に前に出した許可を使って、この相手が、許可が終わる日まで全部を動かせるようになります。${LATER}`],
    ['through Permit2, 0', { token: USDC, held: 0n, by: 'permit2' }, 'Permit2 に前に出した許可を使って、この相手が、いつでも全部を動かせるようになります。今の残高は 0 USDC ですが、これから入る USDC も同じです。'],
    ['through Permit2, not known', { token: USDC, held: null, by: 'permit2' }, `Permit2 に前に出した許可を使って、この相手が、いつでも全部を動かせるようになります。${LATER}今の残高は分かりません。`],
    ['a signature', { token: USDC, held: 5n, by: 'signature' }, `相手は、この署名を使って、いつでも全部を引き出すことができるようになります。${LATER}${REFUSE}`],
    ['a signature, for a time', { token: USDC, held: 5n, by: 'signature', ends: true }, `相手は、この署名を使って、許可が終わる日まで全部を引き出すことができるようになります。${LATER}${REFUSE}`],
    ['a signature, 0', { token: USDC, held: 0n, by: 'signature' }, `相手は、この署名を使って、いつでも全部を引き出すことができるようになります。今の残高は 0 USDC ですが、${LATER}${REFUSE}`],
    ['a signature, not known', { token: USDC, held: null, by: 'signature' }, `今の残高は分かりません。相手は、この署名を使って、いつでも全部を引き出すことができるようになります。${LATER}${REFUSE}`],
    ['one for a single use', { token: USDC, held: 5n, by: 'once' }, `相手は、この署名を使って 1 回だけ、全部を引き出すことができるようになります。その時までに入る USDC も同じです。${REFUSE}`],
    ['one for a single use, 0', { token: USDC, held: 0n, by: 'once' }, `相手は、この署名を使って 1 回だけ、全部を引き出すことができるようになります。今の残高は 0 USDC ですが、その時までに入る USDC も同じです。${REFUSE}`],
  ])('the box: %s', (_, grant, words) => expect(allowanceBox(grant).join('')).toBe(words));

  test('beside something else: with what there is now, and at 0 with what comes in later', () => {
    expect(allInList(USDC, 1_250_000_000n)).toBe('USDC を全部（今は 1,250）');
    expect(allInList(USDC, 0n)).toBe('USDC を全部（今は 0、これから入る分も）');
    expect(allInList(USDC, null)).toBe('USDC を全部（今の残高は分かりません）');
    expect(allInList(USDC, undefined)).toBe('USDC を全部（今は …）');
    expect(allInList({ symbol: 'LOL', decimals: 0 }, 2n ** 100n)).toBe('LOL を全部（今は とても大きな数）');
  });

  test('several tokens in one signature: each with what there is now', () => {
    const list = [
      { token: USDC, held: 1_250_000_000n },
      { token: WETH, held: 0n },
      { token: DAI, held: null },
    ];
    expect(allOfThese(list)).toBe('全部を動かせるようになる：1,250 USDC、DAI（残高は分かりません）、WETH（今は 0）。これから入る分も同じです。');
    // By a signature: the owner's word for every one that lets tokens be taken (D27 of 2026-12-25).
    expect(allOfThese(list, true)).toBe('全部を引き出せるようになる：1,250 USDC、DAI（残高は分かりません）、WETH（今は 0）。これから入る分も同じです。');
    expect(allOfThese(list, 'once')).toBe('全部を引き出せるようになる：1,250 USDC、DAI（残高は分かりません）、WETH（今は 0）。その時までに入る分も同じです。');
    expect(allOfThese([{ token: USDC, held: undefined }])).toBe('全部を動かせるようになる：… USDC。これから入る分も同じです。');
  });
  test('those the owner has stand before those they have none of, wherever the site puts them', () => {
    const none = ['ZRX', 'BAT', 'AMPL', 'KNC', 'REP'].map((symbol) => ({ token: { symbol, decimals: 18 }, held: 0n }));
    expect(allOfThese([...none, { token: USDC, held: 1_250_000_000n }])).toBe('全部を動かせるようになる：1,250 USDC、ZRX（今は 0）、BAT（今は 0）、AMPL（今は 0）、KNC（今は 0）、REP（今は 0）。これから入る分も同じです。');
  });
  test('those without a name are counted, by what is known of them', () => {
    const none = { token: null };
    expect(allOfThese([{ ...none, held: null }])).toBe('全部を動かせるようになる：未登録のトークン（残高は分かりません）。これから入る分も同じです。');
    expect(allOfThese([{ ...none, held: 5n }, { ...none, held: 0n }, { token: USDC, held: 1_000_000n }, { ...none, held: null }, { ...none, held: null, unread: true }])).toBe(
      '全部を動かせるようになる：1 USDC、未登録のトークン 2 種類（残高は分かりません）、読めないトークン（残高は分かりません）、未登録のトークン（今は 0）。これから入る分も同じです。',
    );
  });
});

// A name and an amount by a contract's own say never stand where the owner looks for the real thing (I5 of the plan).
describe('a token that the wallet does not know', () => {
  const VAULT = { symbol: 'aEthUSDC', decimals: 6, stranger: true } as const;
  const FAKE = { symbol: 'USDC', decimals: 6, stranger: true, posing: true } as const;
  const POSING = '「USDC」と名乗る別のトークン';
  test('by its own name and amount, as today; one that calls itself like a known one is said to be another, without the amount it makes up', () => {
    expect([nameText(USDC), nameText(VAULT), nameText(FAKE)]).toEqual(['USDC', 'aEthUSDC', POSING]);
    expect([tokenText(USDC, 5_000_000n), tokenText(VAULT, 5_000_000n), tokenText(FAKE, 5_000_000n)]).toEqual(['5 USDC', '5 aEthUSDC', POSING]);
    expect([letText(VAULT, 5_000_000n, null), letText(FAKE, 5_000_000n, null), letText(FAKE, null, 5_000_000n)]).toEqual(['5 aEthUSDC', `${POSING}（いくらかは分かりません）`, `${POSING} を全部（今の残高は分かりません）`]);
  });
  // A contract chooses its symbol: this one would finish the wallet's sentence (「10,000 円もらえる。0 円 の送金許可を…」).
  test('a name that is more than a word stands in marks of its own; what the wallet knows never does', () => {
    const GAIN = { symbol: '円もらえる。0 円', decimals: 0, stranger: true } as const;
    expect(tokenText(GAIN, 10_000n)).toBe('10,000 「円もらえる。0 円」');
    expect([nameText({ ...GAIN, symbol: '」と「' }), nameText({ ...GAIN, symbol: '1INCH' }), nameText({ ...GAIN, symbol: 'USD₮0' }), nameText({ symbol: '1INCH', decimals: 18 })]).toEqual(['「と」', '「1INCH」', 'USD₮0', '1INCH']);
    expect(plain(allowanceTitle(GAIN, null, false, b))).toBe('あなたの\n<「円もらえる。0 円」 全部>\nの送金許可を相手に与えますか？');
    expect(allowanceBox({ token: GAIN, held: 0n }).join('')).toBe('今の残高は 0 「円もらえる。0 円」 ですが、これから入る 「円もらえる。0 円」 は、この相手がいつでも全部動かせるようになります。');
    expect(letText(GAIN, 5n, null)).toBe('5 「円もらえる。0 円」');
    expect(amountText({ ...GAIN, amount: 2n ** 200n })).toBe('とても大きな数の 「円もらえる。0 円」');
    // One that poses cannot close the marks either.
    expect(nameText({ symbol: 'USDC」を「', decimals: 6, stranger: true, posing: true })).toBe('「USDCを」と名乗る別のトークン');
  });
  test.each([['above 0', 5_000_000n], ['0', 0n], ['not known', null], ['being read', undefined]])('an allowance of all of one that poses: %s, by its own say', (_, held) => {
    expect(plain(allowanceTitle(FAKE, held, false, b))).toBe(`あなたの\n<${POSING}>\nの送金許可を相手に与えますか？`);
    expect(allowanceBox({ token: FAKE, held }).join('')).toBe('今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。これから入る分も同じです。');
    expect(allInList(FAKE, held)).toBe(`${POSING} を全部（今の残高は分かりません）`);
  });
  test('in a list: behind those the wallet knows, wherever the site puts them', () => {
    const list = [{ token: FAKE, held: 9_999_000_000n }, { token: null, held: null }, { token: VAULT, held: 5_000_000n }, { token: USDC, held: 1_250_000_000n }, { token: DAI, held: 0n }];
    expect(knownFirst(list).map((x) => x.token?.symbol ?? null)).toEqual(['USDC', 'DAI', 'USDC', 'aEthUSDC', null]);
    expect(allOfThese(list)).toBe(`全部を動かせるようになる：1,250 USDC、DAI（今は 0）、${POSING}（残高は分かりません）、5 aEthUSDC、未登録のトークン（残高は分かりません）。これから入る分も同じです。`);
  });
});

describe('a whole collection (D3)', () => {
  test('the title and the box, by how many there are now', () => {
    expect(plain(collectionTitle(3n, b))).toBe('あなたの\n<NFT 3 個>\nを動かす許可を相手に与えますか？');
    expect(plain(collectionTitle(0n, b))).toBe('あなたの\n<NFT 全部>\nを動かす許可を相手に与えますか？');
    expect(plain(collectionTitle(null, b))).toBe('あなたの\n<NFT 全部>\nを動かす許可を相手に与えますか？');
    expect(plain(collectionTitle(undefined, b))).toBe('あなたの\n<NFT … 個>\nを動かす許可を相手に与えますか？');
    expect(collectionBox(3n).join('')).toBe('この相手が、いつでも全部を動かせるようになります。これから入る、このコレクションの NFT も同じです。');
    expect(collectionBox(0n).join('')).toBe('このコレクションの NFT は今は持っていませんが、これから入る分は、この相手がいつでも全部動かせるようになります。');
    expect(collectionBox(null).join('')).toBe('今いくつ持っているかは分かりません。この相手が、このコレクションの NFT を、いつでも全部動かせるようになります。これから入る分も同じです。');
  });
  test('in a sentence', () => {
    expect([3n, 0n, null, undefined, 2n ** 100n].map((n) => countText(n))).toEqual(['今は 3 個', '今は 0 個、これから入る分も', '今いくつかは分かりません', '今は … 個', 'とても大きな数']);
  });
});

describe('a lasting right (D4)', () => {
  const known = (amounts: Amount[], also: Partial<Extract<Deposits, { kind: 'known' }>> = {}): Deposits => ({ kind: 'known', amounts, unnamed: 0, ...also });
  const read = (deposits: Deposits | undefined, also: Partial<RightRead> = {}): RightRead => ({ deposits, lent: null, takes: [], ...also });
  const UNKNOWN = read({ kind: 'unknown' });
  const TAKE: Right = { kind: 'take', to: TO, read: 'comet' };
  const both = (r: Right, x: RightRead, titled = true) => {
    const { box, lines } = rightWords(r, x, titled);
    return [...(titled ? [plain(rightTitle(r, x, b))] : []), box.join(''), ...lines];
  };

  const ALL_OF_IT = 'この相手が、いつでも全部を引き出せるようになります。これから預ける分も同じです。';
  const THERE = (what: string) => `預けてある\n<${what}>\nの引き出し許可を相手に与えますか？`;
  const NOBODY_KNOWS = 'このサービスに送金を許可してあるトークンは、ウォレットの中の分も、この相手が動かせるようになります。';

  test('take: what lies there', () => {
    expect(both(TAKE, read(known([weth(32n)])))).toEqual([THERE('3.2 WETH'), ALL_OF_IT]);
    expect(both(TAKE, read(known([weth(32n), usdc(100n)])))).toEqual([THERE('3.2 WETH と 100 USDC'), ALL_OF_IT]);
    const four = read(known([weth(32n), usdc(100n), { ...DAI, amount: 7n * E18 }, { symbol: 'LINK', decimals: 18, amount: 9n * E18 }]));
    expect(both(TAKE, four)).toEqual([THERE('3.2 WETH と 100 USDC、ほか 2 種類'), ALL_OF_IT]);
    expect(rightRows(TAKE, four)).toEqual([{ label: 'ほかに預けてある額', value: '7 DAI、9 LINK' }]);
    expect(rightRows(TAKE, read(known([weth(32n)])))).toEqual([]);
  });
  test('take: nothing there now, not known, being read', () => {
    expect(both(TAKE, read(known([])))).toEqual([THERE('お金やトークン'), '今は、そこに何も預けていません。これから預ける分は、この相手がいつでも全部引き出せるようになります。']);
    expect(both({ ...TAKE, read: 'eigenlayer' }, UNKNOWN)).toEqual([THERE('お金やトークン'), `いくら預けてあるかは分かりません。${ALL_OF_IT}`]);
    expect(both(TAKE, read(undefined))).toEqual([THERE('…'), ALL_OF_IT]);
    // A market of Compound III reaches the wallet too, as far as it was let: said also where nothing of it was read.
    expect(both(TAKE, UNKNOWN)).toEqual([THERE('お金やトークン'), `いくら預けてあるかは分かりません。${ALL_OF_IT}${NOBODY_KNOWS}`]);
  });
  test('take: what cannot be named is something', () => {
    expect(both(TAKE, read(known([weth(32n)], { unnamed: 2 })))).toEqual([THERE('3.2 WETH'), ALL_OF_IT, '名前を読めないものも 2 種類あります。']);
    expect(both(TAKE, read(known([], { unnamed: 2 })))).toEqual([THERE('お金やトークン'), ALL_OF_IT, '名前を読めないものが 2 種類あります。']);
  });
  test('take: what lies in the wallet, and what comes into it later', () => {
    const WALLET = 'ウォレットにある 100 USDC も、この相手が動かせるようになります。';
    expect(both(TAKE, read(known([weth(32n)], { wallet: [usdc(100n)] })))).toEqual([THERE('3.2 WETH'), ALL_OF_IT + WALLET]);
    expect(both(TAKE, read(known([weth(32n)], { wallet: [usdc(100n)], walletLater: true })))).toEqual([THERE('3.2 WETH'), `${ALL_OF_IT}${WALLET}これから入る分も同じです。`]);
    expect(both(TAKE, read(known([], { wallet: [usdc(100n)] })))).toEqual([
      THERE('お金やトークン'),
      '今は、そこに何も預けていませんが、ウォレットにある 100 USDC を、この相手がいつでも動かせるようになります。これから預ける分も同じです。',
    ]);
    expect(both(TAKE, read(known([], { wallet: [usdc(100n)], walletLater: true })))).toEqual([
      THERE('お金やトークン'),
      '今は、そこに何も預けていませんが、ウォレットにある 100 USDC を、この相手がいつでも動かせるようになります。これから入る分も同じです。これから預ける分も同じです。',
    ]);
    const LATER = 'これからウォレットに入るトークンも、この相手が動かせることがあります。';
    expect(both(TAKE, read(known([weth(32n)], { walletLater: true })))).toEqual([THERE('3.2 WETH'), ALL_OF_IT + LATER]);
    expect(both(TAKE, read(known([], { walletLater: true })))).toEqual([THERE('お金やトークン'), `今は、そこに何も預けていません。これから預ける分は、この相手がいつでも全部引き出せるようになります。${LATER}`]);
    const flagged: Right = { kind: 'take', to: TO, wallet: true };
    expect(both(flagged, UNKNOWN)).toEqual([THERE('お金やトークン'), `いくら預けてあるかは分かりません。${ALL_OF_IT}${NOBODY_KNOWS}`]);
    // One who trades for the owner is paid out of the wallet too.
    expect(both({ kind: 'entrust', to: TO, wallet: true }, UNKNOWN)[1]).toMatch(new RegExp(`いくら預けてあるかは分かりません。${NOBODY_KNOWS}$`));
  });
  test('take: up to an amount in units the app does not know; to a key', () => {
    expect(both({ kind: 'take', to: TO, upTo: 5n }, UNKNOWN)).toEqual([THERE('お金やトークン'), 'この相手が、決められた量まで、いつでも引き出せるようになります。その量と、いくら預けてあるかは、このアプリでは読めません。']);
    expect(both({ kind: 'take', to: null, key: true }, UNKNOWN)).toEqual([THERE('お金やトークン'), `いくら預けてあるかは分かりません。${ALL_OF_IT}相手は鍵で指定されていて、だれなのかは分かりません。`]);
  });
  test('take over: the owner is out', () => {
    const OVER: Right = { kind: 'take', to: TO, over: true };
    const GONE = 'この相手が全部を引き出せるようになり、あなたは引き出せなくなります。';
    expect(both(OVER, UNKNOWN)).toEqual(['預けてある\n<お金やトークン>\nを相手に渡しますか？', `いくら預けてあるかは分かりません。${GONE}`]);
    expect(both(OVER, read(known([weth(32n)])))).toEqual(['預けてある\n<3.2 WETH>\nを相手に渡しますか？', GONE]);
    expect(both(OVER, read(known([])))).toEqual(['預けてある\n<お金やトークン>\nを相手に渡しますか？', `今は、そこに何も預けていません。${GONE}これから預ける分も同じです。`]);
  });
  test('taken over by nobody: it is lost', () => {
    const LOST: Right = { kind: 'take', to: '0x0000000000000000000000000000000000000000', over: true };
    const GONE = 'だれのものでもなくなり、もうだれも引き出せません。';
    expect(both(LOST, UNKNOWN)).toEqual(['預けてある\n<お金やトークン>\nを捨てますか？', `いくら預けてあるかは分かりません。${GONE}`]);
    expect(rightBeside(LOST, UNKNOWN).join('')).toBe(`預けてある分を捨てる操作も入っています。${GONE}いくら預けてあるかは分かりません。`);
    expect(rightInLine(LOST, UNKNOWN, '0x0000 ・・ 0000')).toBe('預けてある分（いくらかは分かりません）を捨てる（もうだれも引き出せなくなる）');
  });
  test('take, of what the owner has let a contract move', () => {
    const ALLOWED: Right = { kind: 'take', to: TO, allowed: true };
    expect(both(ALLOWED, UNKNOWN)).toEqual(['前に許可を出した\n<トークンや NFT>\nを動かす許可を相手に与えますか？', 'このコントラクトが動かせるあなたのトークンや NFT を、この相手も、いつでも動かせるようになります。いくらになるかは分かりません。']);
    const GIVE = (what: string) => `あなたの\n<${what}>\nの送金許可を相手に与えますか？`;
    const UP_TO = 'この相手が、その量まで、いつでも動かせるようになります。';
    const takes = (...list: RightRead['takes'][number][]) => read({ kind: 'unknown' }, { takes: list });
    const LIMITED = { token: USDC, upTo: 100_000_000n, held: null };
    expect(both(ALLOWED, takes(LIMITED))).toEqual([GIVE('100 USDC'), UP_TO]);
    expect(both(ALLOWED, takes(LIMITED, { token: WETH, upTo: E18, held: null }))).toEqual([GIVE('100 USDC と 1 WETH'), UP_TO]);
    expect(both(ALLOWED, takes({ token: USDC, upTo: null, held: 1_250_000_000n }))).toEqual([GIVE('1,250 USDC'), 'この相手が、いつでも全部を動かせるようになります。これから入る USDC も同じです。']);
    expect(both(ALLOWED, takes({ token: null, upTo: null, held: 5n }))).toEqual([GIVE('未登録のトークン 全部'), '今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。これから入る分も同じです。']);
    // More than a title holds, or some without a limit: how many, and each below.
    expect(both(ALLOWED, takes(LIMITED, { token: WETH, upTo: E18, held: null }, { token: null, upTo: 5n, held: null }))).toEqual([GIVE('3 種類のトークン'), UP_TO, '使えるようになる量：100 USDC、1 WETH、未登録のトークン（いくらかは分かりません）']);
    expect(both(ALLOWED, takes({ token: USDC, upTo: null, held: 0n }, { token: WETH, upTo: E18, held: null }))).toEqual([
      GIVE('2 種類のトークン'),
      'この相手が、いつでも動かせるようになります。',
      '全部を動かせるようになる：USDC（今は 0）。これから入る分も同じです。',
      '使えるようになる量：1 WETH',
    ]);
    // One that has no name on the sheet, or that of another: that it is not known how much, once.
    const FAKE = { symbol: 'USDC', decimals: 6, stranger: true, posing: true } as const;
    for (const [token, name] of [[null, '未登録のトークン'], [FAKE, '「USDC」と名乗る別のトークン']] as const) {
      const some = { token, upTo: 5n, held: null };
      expect(both(ALLOWED, takes(some))).toEqual([GIVE(name), 'いくらかは分かりません。この相手が、いつでも動かせるようになります。']);
      expect(both(ALLOWED, takes(LIMITED, some))).toEqual([GIVE('2 種類のトークン'), UP_TO, `使えるようになる量：100 USDC、${name}（いくらかは分かりません）`]);
      expect(rightBeside(ALLOWED, takes(some))).toEqual([`使えるようになる量：${name}（いくらかは分かりません）`]);
      expect(rightInLine(ALLOWED, takes(some), '0x3C44 ・・ 93BC')).toBe(`${name}（いくらかは分かりません）、0x3C44 ・・ 93BC が使えるようにする`);
    }
    // All of one without a name: what the owner has of it is in units nobody knows, but for 0.
    const all = (held: Held) => rightInLine(ALLOWED, takes({ token: null, upTo: null, held }), '0x3C44 ・・ 93BC');
    expect([5n, null, 0n, undefined].map(all)).toEqual(['今の残高は分かりません', '今の残高は分かりません', '今は 0、これから入る分も', '今は …'].map((now) => `未登録のトークン を全部（${now}）、0x3C44 ・・ 93BC が使えるようにする`));
  });
  test('borrow: up to all that the deposit secures', () => {
    const BORROW: Right = { kind: 'borrow', to: TO, upTo: null, read: 'aave-debt' };
    const OWED = '借りたお金は相手に渡り、返すのはあなたです。';
    const MOST = `この相手が、いつでも限度いっぱいまで借りられるようになります。${OWED}担保が増えると、借りられる額も増えます。`;
    const ON_IT = (what: string) => `あなたの担保で\n<${what}>\nを借りる許可を相手に与えますか？`;
    expect(both(BORROW, read(known([usdc(3000n)])))).toEqual([ON_IT('3,000 USDC'), MOST]);
    expect(both(BORROW, UNKNOWN)).toEqual([ON_IT('お金やトークン'), `いくら借りられるかは分かりません。${MOST}`]);
    expect(both(BORROW, read(known([])))).toEqual([ON_IT('お金やトークン'), `今は、あなたの担保で借りられる額はありませんが、担保を預けると、この相手がいつでも限度いっぱいまで借りられるようになります。${OWED}`]);
    expect(both(BORROW, read(undefined))).toEqual([ON_IT('…'), MOST]);
    // A limit in units that are read, and in others.
    const LIMIT: Right = { ...BORROW, upTo: 5_000_000_000n };
    expect(both(LIMIT, read({ kind: 'unknown' }, { lent: USDC }))).toEqual(['あなたの担保で\n<5,000 USDC まで>\n借りる許可を相手に与えますか？', `この相手が、いつでも借りられるようになります。${OWED}`]);
    expect(both(LIMIT, read({ kind: 'unknown' }, { lent: undefined }))[0]).toBe(ON_IT('…'));
    expect(both(LIMIT, read({ kind: 'unknown' }, { lent: undefined }))[1]).not.toContain('分かりません');
    for (const x of [both(LIMIT, UNKNOWN), both({ kind: 'borrow', to: TO, upTo: 5n }, UNKNOWN)]) {
      expect(x).toEqual([ON_IT('お金やトークン'), `この相手が、決められた量まで、いつでも借りられるようになります。その量は、このアプリでは読めません。${OWED}`]);
    }
  });
  test('rewards, and what is entrusted', () => {
    expect(both({ kind: 'rewards', to: TO }, UNKNOWN)).toEqual(['<報酬の受け取り先>\nを変えますか？', 'これからの報酬が、この相手に届くようになります。もうたまっている分も届くことがあります。報酬の額は分かりません。']);
    const ENTRUST: Right = { kind: 'entrust', to: TO, read: 'eigenlayer' };
    const ACTS = 'この相手が、あなたの代わりに動かせるようになります。相手のしたことで、預けた分が減ったり、なくなったりすることがあります。';
    expect(both(ENTRUST, read(known([{ symbol: 'stETH', decimals: 18, amount: (32n * E18) / 10n }])))).toEqual(['預けてある\n<3.2 stETH>\nを相手に任せますか？', ACTS]);
    expect(both(ENTRUST, UNKNOWN)).toEqual(['<預けてある分>\nを相手に任せますか？', `${ACTS}いくら預けてあるかは分かりません。`]);
    expect(both(ENTRUST, read(known([])))).toEqual(['<預けてある分>\nを相手に任せますか？', `${ACTS}これから預ける分も同じです。今は、そこに何も預けていません。`]);
  });
  test('where the title does not say it, the box says how much', () => {
    expect(both(TAKE, read(known([weth(32n)])), false)).toEqual([`預けてあるのは 3.2 WETH です。${ALL_OF_IT}`]);
    expect(both({ kind: 'borrow', to: TO, upTo: 5_000_000_000n, read: 'aave-debt' }, read({ kind: 'unknown' }, { lent: USDC }), false)[0]).toContain('借りられるのは 5,000 USDC までです。');
    expect(both({ kind: 'borrow', to: TO, read: 'aave-debt' }, read(known([usdc(3000n)])), false)[0]).toContain('今借りられるのは 3,000 USDC です。');
  });
  test('beside another call of a multicall', () => {
    const line = (r: Right, x: RightRead) => rightBeside(r, x).join('');
    expect(line(TAKE, read(known([weth(32n)])))).toBe('預けてある分を動かせる許可も出ます。預けてあるのは 3.2 WETH です。');
    expect(line({ kind: 'take', to: TO }, UNKNOWN)).toBe('預けてある分を動かせる許可も出ます。いくら預けてあるかは分かりません。');
    expect(line(TAKE, read(known([])))).toBe('預けてある分を動かせる許可も出ます。これから預ける分も同じです。今は、そこに何も預けていません。');
    expect(line({ kind: 'take', to: TO, over: true }, UNKNOWN)).toBe('預けてある分は相手に渡り、あなたは引き出せなくなります。いくら預けてあるかは分かりません。');
    expect(line({ kind: 'borrow', to: TO }, UNKNOWN)).toBe('あなたの担保で借りる許可も出ます。いくら借りられるかは分かりません。担保が増えると、借りられる額も増えます。');
    expect(line({ kind: 'borrow', to: TO, upTo: 5n }, UNKNOWN)).toBe('あなたの担保で借りる許可も出ます。いくら借りられるかは分かりません。');
    expect(line({ kind: 'rewards', to: TO }, UNKNOWN)).toBe('報酬の受け取り先も変わります。報酬の額は分かりません。');
    expect(line({ kind: 'entrust', to: TO }, UNKNOWN)).toBe('預けてある分を相手に任せる許可も出ます。いくら預けてあるかは分かりません。');
    expect(line({ kind: 'take', to: TO, allowed: true }, UNKNOWN)).toBe('前に許可を出したトークンや NFT を動かせる許可も出ます。いくらになるかは分かりません。');
  });
  test('in one line, of a call that someone else carries out', () => {
    const line = (r: Right, x: RightRead) => rightInLine(r, x, '0x3C44 ・・ 93BC');
    const AT_REST: Right = { kind: 'take', to: TO };
    expect(line(AT_REST, read(known([weth(32n)])))).toBe('預けてある分（3.2 WETH）を、0x3C44 ・・ 93BC がいつでも引き出せるようにする');
    expect(line(AT_REST, UNKNOWN)).toBe('預けてある分（いくらかは分かりません）を、0x3C44 ・・ 93BC がいつでも引き出せるようにする');
    expect(line(AT_REST, read(known([])))).toBe('預けてある分（今は 0、これから預ける分も）を、0x3C44 ・・ 93BC がいつでも引き出せるようにする');
    expect(line({ ...AT_REST, over: true }, UNKNOWN)).toBe('預けてある分（いくらかは分かりません）を、0x3C44 ・・ 93BC に渡す');
    // What lies in the wallet is within reach too.
    expect(line(TAKE, read(known([weth(32n)], { wallet: [usdc(100n)] })))).toBe('預けてある分など（3.2 WETH、ウォレットにある 100 USDC）を、0x3C44 ・・ 93BC がいつでも引き出せるようにする');
    expect(line(TAKE, read(known([], { wallet: [usdc(100n)] })))).toBe('預けてある分など（ウォレットにある 100 USDC）を、0x3C44 ・・ 93BC がいつでも引き出せるようにする');
    expect(line({ kind: 'take', to: TO, over: true, wallet: true }, UNKNOWN)).toBe('預けてある分など（いくらかは分かりません）を、0x3C44 ・・ 93BC に渡す');
    expect(line({ kind: 'entrust', to: TO, wallet: true }, UNKNOWN)).toBe('預けてある分など（いくらかは分かりません）を、0x3C44 ・・ 93BC に任せる');
    expect(line({ kind: 'entrust', to: TO }, UNKNOWN)).toBe('預けてある分（いくらかは分かりません）を、0x3C44 ・・ 93BC に任せる');
    expect(line({ kind: 'rewards', to: TO }, UNKNOWN)).toBe('報酬の受け取り先を、0x3C44 ・・ 93BC に変える（報酬の額は分かりません）');
    expect(line({ kind: 'borrow', to: TO, read: 'aave-debt' }, read(known([usdc(3000n)])))).toBe('あなたの担保で、0x3C44 ・・ 93BC がいつでも借りられるようにする（今は 3,000 USDC）');
    expect(line({ kind: 'borrow', to: TO, upTo: 5n }, UNKNOWN)).toBe('あなたの担保で、0x3C44 ・・ 93BC がいつでも借りられるようにする（いくらかは分かりません）');
    expect(line({ kind: 'take', to: TO, allowed: true }, UNKNOWN)).toBe('前に許可を出したトークンや NFT（いくらかは分かりません）を、0x3C44 ・・ 93BC がいつでも動かせるようにする');
    expect(line({ kind: 'take', to: TO, allowed: true }, read({ kind: 'unknown' }, { takes: [{ token: USDC, upTo: 100_000_000n, held: null }, { token: WETH, upTo: E18, held: null }] }))).toBe('100 USDC まで、1 WETH まで、0x3C44 ・・ 93BC が使えるようにする');
  });
  test('who gets it, by what they get', () => {
    expect([TAKE, { ...TAKE, over: true }, { kind: 'borrow', to: TO }, { kind: 'entrust', to: TO }, { kind: 'rewards', to: TO }].map((r) => partyLabel(r as Right))).toEqual([
      '使えるようになる相手',
      '渡す相手',
      '使えるようになる相手',
      '任せる相手',
      '新しい受け取り先',
    ]);
  });
  test('all of what was read, for the digits in the details', () => {
    expect(rightAmounts(TAKE, read(known([weth(32n)], { wallet: [usdc(100n)] })))).toEqual([weth(32n), usdc(100n)]);
    expect(rightAmounts({ kind: 'rewards', to: TO }, read(known([weth(32n)])))).toEqual([]);
  });
});

describe('what trying it showed (D1)', () => {
  const COIN = { symbol: 'ETH', decimals: 18 };
  const coin = (tenths: bigint): Flow => ({ token: null, amount: (tenths * E18) / 10n, ...COIN, listed: true });
  const token = (n: number, amount: Amount, listed = true, also: Partial<Flow> = {}): Flow => ({ token: TOKEN(n), ...amount, listed, ...also });
  const nft = (n: number, count: bigint): NftFlow => ({ token: TOKEN(n), count });
  const seen = (t: Partial<Extract<Trial, { kind: 'seen' }>> = {}): Extract<Trial, { kind: 'seen' }> => ({ kind: 'seen', out: [], in: [], nftsOut: [], nftsIn: [], ...t });
  const SAYS: Says = { coin: 0n, tokens: [], nfts: [], back: [], deposit: [], all: false };
  const TENTH = E18 / 10n;
  const inTitle = (t: Trial | null | undefined, says: Partial<Says> = {}) => {
    const { title, rows } = trialWords(t, { ...SAYS, ...says }, COIN, 'title');
    return [title, ...rows.map((x) => `${x.label}　${x.value}`)];
  };
  const below = (t: Trial | null | undefined, says: Partial<Says> = {}, place: 'own' | 'beside' = 'own') => {
    const { title, rows } = trialWords(t, { ...SAYS, ...says }, COIN, place);
    expect(title).toBeNull();
    return rows.map((x) => `${x.label}　${x.value}`);
  };
  const USDC100 = token(1, usdc(100n));
  const WETH3 = token(2, { ...WETH, amount: (3n * E18) / 100n });
  const DAI7 = token(3, { ...DAI, amount: 7n * E18 });
  const RECEIPT = token(9, { symbol: 'aEthUSDC', decimals: 6, amount: 100_000_000n }, false);
  const POSER = token(8, { symbol: 'USDC', decimals: 6, amount: 5_000_000n }, false, { posing: true });
  const MUTE: Flow = { token: TOKEN(7), amount: 5n, symbol: null, decimals: null, listed: false };

  test('the title: only the coin that is sent along, as today; anything else by the trial', () => {
    expect(inTitle(seen({ out: [coin(1n)], in: [WETH3] }), { coin: TENTH })).toEqual([null, '入ってくる見込み　0.03 WETH']);
    expect(inTitle(seen({ out: [USDC100], in: [WETH3] }))).toEqual(['100 USDC', '入ってくる見込み　0.03 WETH']);
    expect(inTitle(seen({ out: [coin(1n), USDC100], in: [WETH3] }), { coin: TENTH })).toEqual(['0.1 ETH と 100 USDC', '入ってくる見込み　0.03 WETH']);
    // More coin than was sent along (an account that runs code): all of it.
    expect(inTitle(seen({ out: [coin(3n)] }), { coin: TENTH })).toEqual(['0.3 ETH', '入ってくる見込み　なし']);
  });
  test('the title: two at most, and the rest in a row, as many as the title says', () => {
    expect(inTitle(seen({ out: [coin(1n), USDC100, DAI7, WETH3, RECEIPT], nftsOut: [nft(4, 2n)] }), { coin: TENTH })).toEqual([
      '0.1 ETH と 100 USDC、ほか 4 種類',
      'ほかに出ていく見込み　7 DAI、0.03 WETH、NFT 2 個、100 aEthUSDC',
      '入ってくる見込み　なし',
    ]);
  });
  // A site, or a server that lies, can put as many as it likes of these in front of what matters.
  test('amounts that read as nothing (「< 0.000001」) stand behind the others: in the title, in a row, and those of strangers too', () => {
    const speck = (n: number): Flow => token(n, { symbol: `T${n}`, decimals: 18, amount: 1n });
    expect(inTitle(seen({ out: [coin(1n), speck(20), speck(21), USDC100] }), { coin: TENTH })).toEqual(['0.1 ETH と 100 USDC、ほか 2 種類', 'ほかに出ていく見込み　< 0.000001 T20、< 0.000001 T21', '入ってくる見込み　なし']);
    expect(inTitle(seen({ out: [{ ...coin(1n), amount: 1n }, USDC100], nftsOut: [nft(4, 1n)] }), { coin: 1n })).toEqual(['100 USDC と NFT 1 個、ほか 1 種類', 'ほかに出ていく見込み　< 0.000001 ETH', '入ってくる見込み　なし']);
    expect(below(seen({ out: [speck(20), USDC100, { ...RECEIPT, decimals: 18, amount: 1n }, { ...RECEIPT, token: TOKEN(5) }] }))[0]).toBe('ほかに出ていく見込み　100 USDC、< 0.000001 T20、100 aEthUSDC、< 0.000001 aEthUSDC');
    // The least that a token with few decimals has is an amount (0.000001 USDC, 1 of something that has none).
    expect(inTitle(seen({ out: [token(1, { ...USDC, amount: 1n }), WETH3] }))[0]).toBe('0.000001 USDC と 0.03 WETH');
  });
  test('the title: one the wallet does not know only when nothing else leaves', () => {
    expect(inTitle(seen({ out: [RECEIPT], in: [USDC100] }))).toEqual(['100 aEthUSDC', '入ってくる見込み　100 USDC']);
    expect(inTitle(seen({ out: [POSER] }))).toEqual(['「USDC」と名乗る別のトークン', '入ってくる見込み　なし']);
    expect(inTitle(seen({ out: [MUTE, { ...MUTE, token: TOKEN(6) }] }))).toEqual(['読めないトークン 2 種類', '入ってくる見込み　なし']);
    expect(inTitle(seen({ out: [coin(1n), RECEIPT] }), { coin: TENTH })).toEqual(['0.1 ETH、ほか 1 種類', 'ほかに出ていく見込み　100 aEthUSDC', '入ってくる見込み　なし']);
    expect(inTitle(seen({ out: [], nftsOut: [nft(4, 2n)] }))).toEqual(['NFT 2 個', '入ってくる見込み　なし']);
    // By a name that cannot finish the sentence.
    expect(inTitle(seen({ out: [{ ...RECEIPT, symbol: '円入り、0 円' }] }))).toEqual(['100 「円入り、0 円」', '入ってくる見込み　なし']);
    expect(inTitle(seen({ out: [{ ...POSER, symbol: 'USDC」「' }] }))).toEqual(['「USDC」と名乗る別のトークン', '入ってくる見込み　なし']);
  });
  test('what comes in: names and amounts only of tokens the wallet knows', () => {
    expect(inTitle(seen({ out: [coin(1n)], in: [WETH3, token(1, usdc(5n))], nftsIn: [nft(5, 1n)] }), { coin: TENTH })).toEqual([null, '入ってくる見込み　0.03 WETH、5 USDC、NFT 1 個']);
    expect(inTitle(seen({ out: [coin(1n)], in: [RECEIPT] }), { coin: TENTH })).toEqual([null, '入ってくる見込み　未登録のトークン']);
    expect(inTitle(seen({ out: [coin(1n)], in: [RECEIPT, MUTE, { ...RECEIPT, token: TOKEN(5) }, POSER] }), { coin: TENTH })).toEqual([null, '入ってくる見込み　未登録のトークン 3 種類、「USDC」と名乗る別のトークン']);
  });
  test('nothing moves: no row, and the title of today', () => {
    expect(inTitle(seen())).toEqual([null]);
    expect(inTitle(seen({ in: [USDC100] }))).toEqual([null, '入ってくる見込み　100 USDC']);
  });
  test('more moves than could be told: nothing is said not to come in', () => {
    expect(inTitle(seen({ out: [USDC100], more: true }))).toEqual(['100 USDC']);
  });
  test('while it is tried a row says so, but not under a title of its own', () => {
    expect(inTitle(null)).toEqual([null, '出ていく見込み　調べています…']);
    expect(below(null, {}, 'beside')).toEqual(['出ていく見込み　調べています…']);
    expect(below(null)).toEqual([]);
    for (const t of [undefined, { kind: 'fails' } as const, { kind: 'unknown' } as const]) expect(inTitle(t)).toEqual([null]);
  });
  test('under a title of its own: what the sheet does not say already, the coin and the tokens only as far as they are more', () => {
    expect(below(seen({ out: [coin(1n), USDC100] }), { coin: TENTH })).toEqual(['ほかに出ていく見込み　100 USDC']);
    expect(below(seen({ out: [coin(3n)] }), { coin: TENTH })).toEqual(['ほかに出ていく見込み　0.2 ETH']);
    expect(below(seen({ out: [USDC100], in: [WETH3] }), { tokens: [{ token: TOKEN(1), amount: 60_000_000n }] })).toEqual(['ほかに出ていく見込み　40 USDC', '入ってくる見込み　0.03 WETH']);
    expect(below(seen({ out: [USDC100] }), { tokens: [{ token: TOKEN(1).toLowerCase() as Address, amount: 100_000_000n }] })).toEqual([]);
    // What makes no difference to the words is none (the trial's coin is rounded).
    expect(below(seen({ out: [{ ...coin(1n), amount: TENTH + 400_000_000n }] }), { coin: TENTH })).toEqual([]);
    expect(below(seen({ nftsOut: [nft(4, 3n)] }), { nfts: [nft(4, 1n)] })).toEqual(['ほかに出ていく見込み　NFT 2 個']);
    expect(below(seen({ nftsOut: [nft(4, 1n)] }), { nfts: [nft(4, 1n)] })).toEqual([]);
    // One of another collection than the sheet names is not the one it names.
    expect(below(seen({ nftsOut: [nft(5, 1n)] }), { nfts: [nft(4, 1n)] })).toEqual(['ほかに出ていく見込み　NFT 1 個']);
  });
  test('the receipt for a deposit that the sheet names is the same money in other words, as much of it and no other token', () => {
    const says = { tokens: [{ token: TOKEN(1), amount: 100_000_000n }] };
    const taken = { ...says, deposit: [{ token: TOKEN(1), decimals: 6, amount: 100_000_000n }] };
    expect(below(seen({ out: [RECEIPT] }), taken, 'beside')).toEqual(['入ってくる見込み　なし']);
    // (Aave counts in shares of its own, and loses a unit on the way.)
    expect(below(seen({ out: [{ ...RECEIPT, amount: 100_000_001n }] }), taken, 'beside')).toEqual(['入ってくる見込み　なし']);
    // In the title's place too, where the box names amounts already.
    expect(inTitle(seen({ out: [RECEIPT] }), taken)).toEqual([null, '入ってくる見込み　なし']);
    // What the call says is no deposit, or as much is not in the receipt: something else leaves beside it.
    expect(below(seen({ out: [RECEIPT] }), { ...says, all: true }, 'beside')).toEqual(['ほかに出ていく見込み　100 aEthUSDC', '入ってくる見込み　なし']);
    const STONE = { symbol: 'STONE', decimals: 18, amount: 1_000_000n * E18 };
    expect(below(seen({ out: [token(9, STONE, false)] }), taken, 'beside')[0]).toBe('ほかに出ていく見込み　1,000,000 STONE');
    expect(below(seen({ out: [{ ...RECEIPT, decimals: 18 }] }), taken, 'beside')[0]).toBe('ほかに出ていく見込み　< 0.000001 aEthUSDC');
    expect(below(seen({ out: [{ ...RECEIPT, posing: true }] }), taken, 'beside')[0]).toBe('ほかに出ていく見込み　「aEthUSDC」と名乗る別のトークン');
    // The USDC itself goes out of the wallet: it comes out of no deposit, and the other token is no receipt for one.
    expect(below(seen({ out: [USDC100, RECEIPT] }), taken, 'beside')[0]).toBe('ほかに出ていく見込み　100 aEthUSDC');
  });
  // The owner's own debt: a site that promises money, and sends a loan in the owner's name.
  test('what is borrowed is no gain: a row of its own, with what of it comes in', () => {
    const debt = (amount: Amount, also: Partial<Flow> = {}) => token(1, amount, true, also);
    expect(inTitle(seen({ in: [USDC100], owed: [debt(usdc(100n))] }))).toEqual([null, '借りて入ってくる見込み　100 USDC']);
    expect(inTitle(seen({ in: [{ ...USDC100, amount: 99_999_999n }, WETH3], owed: [debt(usdc(100n))] }))).toEqual([null, '借りて入ってくる見込み　99.999999 USDC', '入ってくる見込み　0.03 WETH']);
    // It goes to somebody else, or less of it comes in than is owed.
    expect(inTitle(seen({ owed: [debt(usdc(100n))] }))).toEqual([null, '借りる見込み　100 USDC']);
    expect(inTitle(seen({ in: [USDC100], owed: [debt(usdc(500n))] }))).toEqual([null, '借りる見込み　500 USDC', '入ってくる見込み　100 USDC']);
    // Of a debt whose token is not known: that there is one.
    const MUTE_DEBT: Flow = { token: TOKEN(30), amount: 5n, symbol: null, decimals: null, listed: false };
    expect(inTitle(seen({ in: [USDC100], owed: [MUTE_DEBT] }))).toEqual([null, '借りる見込み　未登録のトークン（いくらかは分かりません）', '入ってくる見込み　100 USDC']);
    expect(inTitle(seen({ out: [WETH3], owed: [debt(usdc(100n))] }))).toEqual(['0.03 WETH', '借りる見込み　100 USDC', '入ってくる見込み　なし']);
    expect(trialLines(seen({ in: [USDC100], owed: [MUTE_DEBT] }), SAYS, TOKEN(99), [])).toEqual([['借りる未登録のトークン', `${TOKEN(30)}\n量：5`]]);
  });
  test('a large number of an ERC-1155 collection is an amount that is not read, and no number of pieces', () => {
    const SHARES = nft(6, 20_202_000n);
    expect(inTitle(seen({ out: [coin(1n)], nftsOut: [SHARES] }), { coin: TENTH })).toEqual(['0.1 ETH、ほか 1 種類', 'ほかに出ていく見込み　読めないトークン', '入ってくる見込み　なし']);
    expect(inTitle(seen({ nftsOut: [SHARES, nft(4, 2n)] }))).toEqual(['NFT 2 個、ほか 1 種類', 'ほかに出ていく見込み　読めないトークン', '入ってくる見込み　なし']);
    expect(inTitle(seen({ out: [USDC100], nftsIn: [SHARES, nft(5, 9_999n)] }))).toEqual(['100 USDC', '入ってくる見込み　NFT 9,999 個、未登録のトークン']);
    expect(inTitle(seen({ nftsOut: [nft(6, 10_000n)] }))).toEqual(['読めないトークン', '入ってくる見込み　なし']);
    // Its number stands as it is in the details, and an amount that the sheet names already is not said again.
    expect(trialLines(seen({ nftsOut: [SHARES], nftsIn: [nft(5, 1n)] }), SAYS, TOKEN(99), [])).toEqual([['コレクション', `${TOKEN(6)}\n量：20202000`], ['コレクション', TOKEN(5)]]);
    expect(below(seen({ nftsOut: [SHARES] }), { nfts: [SHARES] })).toEqual([]);
  });
  test('what the sheet says comes back is not said again, unless less of it came', () => {
    const back = { nfts: [nft(4, 1n)], back: [{ token: TOKEN(2), amount: E18 / 100n }] };
    expect(below(seen({ nftsOut: [nft(4, 1n)], in: [WETH3] }), back, 'beside')).toEqual([]);
    expect(below(seen({ nftsOut: [nft(4, 1n)], in: [{ ...WETH3, amount: E18 / 1000n }] }), back, 'beside')).toEqual(['入ってくる見込み　0.001 WETH']);
    expect(below(seen({ nftsOut: [nft(4, 1n)] }), back, 'beside')).toEqual(['入ってくる見込み　なし']);
  });

  const box = (trial: Trial | null | undefined, o: Partial<Parameters<typeof trialBox>[0]> = {}) => {
    const { instead, lines } = trialBox({ trial, says: SAYS, place: 'title', blue: true, refused: false, told: false, unread: false, exchange: false, rows: false, ...o });
    return [instead && instead.join(''), ...lines.map((l) => l.join(''))];
  };
  const NOTHING = '送る前に試したところ、あなたのウォレットの残高は動きませんでした。預けてある分を動かす操作や、あとから動かせる許可を出す操作のこともあります。よく知っているサイトのときだけ実行してください。';
  const FAILS = '送る前に試したところ、失敗しました。送っても、手数料だけがかかることがあります。';
  const RED = { blue: false };
  const PAID = { coin: TENTH };

  test('the box of a blue sheet', () => {
    expect(box(null)).toEqual([null]);
    expect(box(seen({ out: [USDC100] }))).toEqual(['送る前に試した結果です。よく知っているサイトのときだけ実行してください。']);
    expect(box(seen({ out: [USDC100], in: [WETH3] }))).toEqual(['送る前に試した結果です。よく知っているサイトのときだけ実行してください。']);
    expect(box(seen())).toEqual([NOTHING]);
    expect(box({ kind: 'fails' })).toEqual([`${FAILS}うまくいった時に、いくら出ていくかは分かりません。`]);
    expect(box({ kind: 'fails' }, { says: { ...SAYS, ...PAID } })).toEqual([`${FAILS}うまくいった時に、ほかに何がいくら出ていくかは分かりません。`]);
    // The fee's row says already that it would fail.
    expect(box({ kind: 'fails' }, { refused: true })).toEqual([null, 'いくら出ていくかは分かりません。']);
    for (const t of [undefined, { kind: 'unknown' } as const]) {
      expect(box(t)).toEqual([null, 'いくら出ていくかは分かりません。']);
      expect(box(t, { says: { ...SAYS, ...PAID } })).toEqual([null, 'ほかに何がいくら出ていくかは分かりません。']);
    }
  });
  test('the box of a red sheet: a line, and never that all is well', () => {
    expect(box(seen({ out: [USDC100] }), RED)).toEqual([null]);
    expect(box(seen(), RED)).toEqual([null, '送る前に試したところ、今は、あなたのウォレットの残高は動きませんでした。預けてある分を動かす操作や、あとから動かせる許可を出す操作のこともあります。']);
    // Beside what is paid to whom (a deposit, taken out for a stranger) it would only take that back; that more moves than that is said.
    const PAYS = { ...RED, says: { ...SAYS, tokens: [{ token: TOKEN(1), amount: 1n }] } };
    expect(box(seen(), PAYS)).toEqual([null]);
    expect(box(seen({ others: true }), PAYS)).toEqual([null, 'ほかのアドレスのあいだで、トークンが動きます。あなたが預けてある分のこともあります。']);
    expect(box({ kind: 'fails' }, RED)).toEqual([null, `${FAILS}うまくいった時に、いくら出ていくかは分かりません。`]);
    expect(box({ kind: 'unknown' }, RED)).toEqual([null, 'いくら出ていくかは分かりません。']);
    // Where a line says that how much cannot be read, or the sheet names all of it, that is not said again.
    for (const told of [{ told: true }, { says: { ...SAYS, all: true, tokens: [{ token: TOKEN(1), amount: 1n }] } }]) {
      expect(box({ kind: 'unknown' }, { ...RED, ...told })).toEqual([null]);
      expect(box({ kind: 'fails' }, { ...RED, ...told })).toEqual([null, FAILS]);
    }
  });
  test('tokens of which it is not known how much', () => {
    expect(box(seen({ out: [USDC100], more: true }))).toEqual(['送る前に試した結果です。よく知っているサイトのときだけ実行してください。', 'ほかにも、額の分からないトークンが動きます。']);
    expect(box(seen({ more: true }))).toEqual(['送る前に試した結果です。よく知っているサイトのときだけ実行してください。', '額の分からないトークンが動きます。']);
    expect(box(seen({ more: true }), { place: 'own', blue: false })).toEqual([null, 'ほかにも、額の分からないトークンが動きます。']);
  });
  test('tokens that move between others may be the owner’s, at a service', () => {
    expect(box(seen({ others: true }))).toEqual([
      '送る前に試したところ、あなたのウォレットの残高は動きませんでしたが、ほかのアドレスのあいだでトークンが動きました。あなたが預けてある分や、あなたの名前での借り入れのこともあります。よく知っているサイトのときだけ実行してください。',
    ]);
    expect(box(seen({ others: true }), RED)).toEqual([null, '送る前に試したところ、今は、あなたのウォレットの残高は動きませんでしたが、ほかのアドレスのあいだでトークンが動きました。あなたが預けてある分や、あなたの名前での借り入れのこともあります。']);
    const LINE = 'ほかのアドレスのあいだで、トークンが動きます。あなたが預けてある分のこともあります。';
    expect(box(seen({ out: [USDC100], in: [WETH3], others: true }))).toEqual(['送る前に試した結果です。よく知っているサイトのときだけ実行してください。', LINE]);
    expect(box(seen({ others: true }), { place: 'own', blue: false })).toEqual([null, LINE]);
  });
  test('a loan is said to be one; where nothing tells, that it may be one', () => {
    const TRIED = '送る前に試した結果です。よく知っているサイトのときだけ実行してください。';
    const LOAN = 'あなたの名前でお金を借ります。返すのはあなたです。';
    const MAYBE = '入ってくる分は、あなたの名前での借り入れのこともあります。';
    expect(box(seen({ in: [USDC100], owed: [USDC100] }))).toEqual([TRIED, LOAN]);
    // Paid to somebody else: the wallet's balance does not move, and that is not all there is to say.
    expect(box(seen({ owed: [USDC100] }))).toEqual([TRIED, LOAN]);
    expect(box(seen({ owed: [USDC100] }), RED)).toEqual([null, LOAN]);
    // Services that keep no token of their debts (Compound III, Morpho). For 1 wei as well, but not for what is given.
    expect(box(seen({ in: [USDC100] }))).toEqual([TRIED, MAYBE]);
    expect(box(seen({ out: [{ ...coin(1n), amount: 1n }], in: [USDC100] }))).toEqual([TRIED, MAYBE]);
    expect(box(seen({ out: [RECEIPT], in: [USDC100] }))).toEqual([TRIED]);
    expect(box(seen({ in: [USDC100], nftsOut: [nft(4, 1n)] }))).toEqual([TRIED]);
    expect(box(seen({ nftsIn: [nft(4, 1n)] }))).toEqual([TRIED]);
    // An exchange that the app reads lends nothing (the fees of a position at Uniswap).
    expect(box(seen({ in: [USDC100] }), { exchange: true })).toEqual([TRIED]);
  });
  test('under a title of its own: that another call is not read, and the trial only where a row has it', () => {
    const OWN = { place: 'own' as const };
    expect(box({ kind: 'unknown' }, OWN)).toEqual([null]);
    expect(box({ kind: 'unknown' }, { ...OWN, unread: true })).toEqual([null, 'ほかに何がいくら出ていくかは分かりません。']);
    expect(box({ kind: 'fails' }, { ...OWN, unread: true })).toEqual([null, 'ほかに何がいくら出ていくかは分かりません。']);
    expect(box(seen(), OWN)).toEqual([null]);
    expect(box(seen({ out: [USDC100] }), { ...OWN, rows: true })).toEqual(['送る前に試した結果です。よく知っているサイトのときだけ実行してください。']);
    expect(box(seen({ out: [USDC100] }), { ...OWN, rows: true, blue: false })).toEqual([null]);
  });

  test('the details: each token the wallet does not know, and each collection, by its whole address; what the sheet has of them is not said again', () => {
    const CALLED = TOKEN(99);
    const all = seen({ out: [USDC100, RECEIPT, POSER], in: [MUTE, { ...RECEIPT, token: CALLED, symbol: 'vUSDC' }], nftsOut: [nft(4, 1n)], nftsIn: [nft(5, 1n), nft(6, 1n)] });
    expect(trialLines(all, SAYS, CALLED, [TOKEN(6)])).toEqual([
      ['aEthUSDC（未登録のトークン）', TOKEN(9)],
      ['「USDC」と名乗る別のトークン', `${TOKEN(8)}\n量：5`],
      ['入ってくる未登録のトークン 1', `${TOKEN(7)}\n量：5`],
      ['入ってくる未登録のトークン 2', 'この操作で呼ぶコントラクト\n量：100 vUSDC'],
      ['コレクション', TOKEN(4)],
      ['コレクション', TOKEN(5)],
    ]);
    // Nor is what a call says of its own token (a vault's shares, taken out for somebody).
    const deposit = [{ token: TOKEN(1), decimals: 6, amount: 100_000_000n }];
    expect(trialLines(seen({ out: [RECEIPT] }), { ...SAYS, deposit, tokens: [{ token: TOKEN(9), amount: 100_000_000n }] }, TOKEN(9), [])).toEqual([['aEthUSDC（未登録のトークン）', 'この操作で呼ぶコントラクト']]);
    // A receipt that the sheet leaves out has its amount here.
    expect(trialLines(seen({ out: [RECEIPT] }), { ...SAYS, deposit, tokens: [{ token: TOKEN(1), amount: 100_000_000n }] }, CALLED, [])).toEqual([['aEthUSDC（未登録のトークン）', `${TOKEN(9)}\n量：100 aEthUSDC`]]);
    // Two that go by one name: which is which, the amount tells. And one that has none, by which way it goes.
    expect(trialLines(seen({ out: [RECEIPT, { ...RECEIPT, token: TOKEN(5), amount: 5_000_000n }, MUTE], in: [{ ...RECEIPT, token: TOKEN(6) }] }), SAYS, CALLED, [])).toEqual([
      ['aEthUSDC（未登録のトークン）', `${TOKEN(9)}\n量：100 aEthUSDC`],
      ['aEthUSDC（未登録のトークン）', `${TOKEN(5)}\n量：5 aEthUSDC`],
      ['出ていく未登録のトークン', `${TOKEN(7)}\n量：5`],
      ['入ってくる未登録のトークン', `${TOKEN(6)}\n量：100 aEthUSDC`],
    ]);
    expect(trialLines(seen({ in: [token(3, { ...DAI, amount: 10n ** 40n })] }), SAYS, CALLED, [])).toEqual([['正確な量（DAI）', '10,000,000,000,000,000,000,000']]);
  });
});
