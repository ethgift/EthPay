/**
 * What stands first on the sheet (the owner's decisions D7 and D8 of 2026-12-24). A site chooses the order of the calls in
 * a multicall, and how many there are: the one that takes the most is told at the top all the same, not behind thirty
 * harmless ones, and what cannot be read is said there too. On another network the one who gets the most is whole on the
 * sheet as it opens, the same one that the question after the swipe names. Nobody's address is nobody's, wherever it
 * stands in a call.
 */
import { encodeFunctionData, getAddress, parseAbi, zeroAddress, type Address, type Hex } from 'viem';

import type { Trial } from '@/core/chain/trial';
import type { Decoded } from '@/core/decode/decode';
import { bodyOf, carried, detailsOf, drawn, E18, f, JPYC, MAX, ME, multi, PORTAL, read, seen, SERVICE, THIEF, twice, USDC, WETH } from '@/test/drawRequest';
import { BASE_USDC, has, nobodySays, sources, VAULT } from '@/test/requestMocks';
import { confirmation } from '@/wallet/requestFlow';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses and made-up ones, no real funds.
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const OTHER = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const M = 10n ** 6n;

const TAKE = f('setAuthorization', WHO, true);
const change = (from: Address, to: Address): Hex => encodeFunctionData({ abi: parseAbi(['function changeOwner(address from, address to)']), args: [from, to] });
const onBase = (to: Address, data: Hex) => read(PORTAL, f('depositTransaction', to, 0n, 100000n, false, data));
/** `n` calls, each naming somebody else: 0xA000 …, 0xA001 … */
const crowd = (n: number, of: (a: Address, i: number) => Hex): Hex[] =>
  Array.from({ length: n }, (_, i) => {
    const ends = (0xa000 + i).toString(16);
    return of(getAddress(`0x${ends}${'7'.repeat(32)}${ends}`), i);
  });

const body = async (d: Decoded, isTransaction = true) => bodyOf((await drawn(d, isTransaction, isTransaction ? seen() : undefined)).closed);
/** Those who stand whole on it, by fours in two lines, in order. */
const wholeIn = (lines: readonly string[]): string[] =>
  lines.flatMap((l, i) => (/^0x[0-9a-fA-F]{4}( [0-9a-fA-F]{4}){4}$/.test(l) && /^[0-9a-fA-F]{4}( [0-9a-fA-F]{4}){4}$/.test(lines[i + 1] ?? '') ? [`${l} ${lines[i + 1]}`.replaceAll(' ', '')] : []));

beforeEach(() => {
  Object.assign(has, nobodySays());
  sources.contacts = [];
});

describe('given to somebody or to nobody, which the call does not tell', () => {
  it('nobody has no address on the sheet: said in words, and the one who is somebody is whole', async () => {
    const x = await drawn(read(SERVICE, change(WHO, zeroAddress)), true, seen());
    expect(bodyOf(x.closed).slice(1, 6)).toEqual(['渡す相手', '0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC', '渡す相手', 'だれのものでもないアドレス']);
    expect(x.open.join('\n')).not.toMatch(/0x0000 ?0000/);
    expect(twice(x.closed)).toEqual([]);
  });
  it('told in one line, it names only the one who is somebody', async () => {
    const lines = await body(carried(SERVICE, change(WHO, zeroAddress)), false);
    expect(lines[1]).toContain('を、0x3C44 ・・ 93BC に渡す');
    expect(lines.join('\n')).not.toMatch(/0x0000/);
  });
});

describe('a multicall on another network: the one who gets the most is whole on the sheet as it opens', () => {
  const question = (d: Decoded) => confirmation({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME }).question;
  it.each<[string, Hex, Hex]>([
    ['who may take out what is deposited, and who is paid the rewards', TAKE, f('setClaimerFor', OTHER)],
    ['and who receives', TAKE, f('withdraw', BASE_USDC, 5n * M, OTHER)],
    ['who may use all of a token, and who receives', f('approve', WHO, MAX), f('withdraw', BASE_USDC, 5n * M, OTHER)],
    ['and one who may use some of it', f('approve', WHO, MAX), f('approve', OTHER, 5n * M)],
    ['who may move a whole collection, and the owner’s place for good', f('setApprovalForAll', WHO, true), f('setWithdrawalAddress', ME, OTHER, true)],
    ['who is sent something, and who is paid the rewards', f('transfer', WHO, 5n * M), f('setClaimerFor', OTHER)],
    ['who is handed the contract, and who is paid the rewards', f('transferOwnership', WHO), f('setClaimerFor', OTHER)],
    ['who may take out what is deposited, and where its money goes from now on', TAKE, f('setPayout', OTHER)],
    ['who is sent more', f('transfer', WHO, 5n * M), f('transfer', OTHER, 1n)],
  ])('%s: as the question after the swipe names them, whichever a site puts first', async (_name, most, other) => {
    for (const calls of [
      [most, other],
      [other, most],
    ]) {
      const d = onBase(BASE_USDC, multi(...calls));
      const x = await drawn(d, true, seen());
      expect(wholeIn(x.closed)[0]).toBe(WHO);
      expect(question(d)).toContain('相手は 0x3C44…93BC など 2 人 です。');
      // The other is on it too, whole or by the ends; and in くわしく見る whole.
      expect(x.closed.join('\n')).toMatch(new RegExp(`${OTHER}|0x90F7 (9bf6|・・ b906)`));
      expect(x.open.join('\n')).toMatch(new RegExp(`${OTHER}|0x90F7 9bf6`));
      expect(twice(x.closed)).toEqual([]);
    }
  });
  it('the contract that is called is in くわしく見る then', async () => {
    const x = await drawn(onBase(SERVICE, multi(TAKE, f('claim'))), true, seen());
    expect(bodyOf(x.closed)[1]).toBe('使えるようになる相手');
    expect(detailsOf(x)).toContainEqual(['コントラクト', SERVICE]);
  });
});

describe('thirty-one harmless calls before the one that takes the most', () => {
  const dust = crowd(31, (a) => f('transfer', a, 1n));
  const backs = crowd(31, (a) => f('approve', a, 0n));
  const LARGE = f('transfer', WHO, 1_000_000n * M);
  const NOT_READ = '中身を読めない操作も 1 件あります。その操作で何がいくら出ていくかは分かりません。';
  const SIGNED = '署名すると、ほかの人があなたの名前で、次の操作を実行できます：';

  it.each<[string, Hex[], Hex, RegExp]>([
    ['a right to what is deposited, behind dust', dust, TAKE, /預けてある分（いくらかは分かりません）を、.+ がいつでも引き出せるようにする/],
    ['all of a token, behind dust', dust, f('approve', WHO, MAX), /USDC を全部（今は 1,250）、.+ が使えるようにする/],
    ['a large send, behind dust', dust, LARGE, /1,000,000 USDC を .+ に送る/],
    ['a large send, behind what is taken back', backs, LARGE, /1,000,000 USDC を .+ に送る/],
  ])('told call by call: %s: in the first sentence of the box', async (_name, before, most, line) => {
    has.balance = 1250n * M;
    const all = multi(...before, most);
    // (Above the box: whom it pays, where that is one alone.)
    const signed = (await body(carried(USDC, all), false)).find((l) => l.startsWith(SIGNED));
    expect(signed).toMatch(new RegExp(`^${SIGNED}${line.source}$`));
    const there = await body(onBase(BASE_USDC, all));
    expect(there.slice(0, 4)).toEqual(['Base での操作を実行しますか？', expect.stringMatching(/^(使えるようになる相手|受け取り先)$/), '0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC']);
    expect(there[4]).toMatch(new RegExp(`^Base で、次の操作が、あなたの名前で実行されます：${line.source}。そこでは`));
  });

  it('one that is not read, behind sixty in two multicalls: said right after the first sentence', async () => {
    const sends = crowd(60, (a, i) => f('transfer', a, BigInt(i + 1) * M));
    const all = multi(multi(...sends.slice(0, 30)), multi(...sends.slice(30), f('claim')));
    const signed = await body(carried(USDC, all), false);
    expect(signed.slice(1, 4)).toEqual([expect.stringContaining('：60 USDC を '), NOT_READ, expect.stringMatching(/^59 USDC を /)]);
    // Every one of them has its line.
    expect(signed.filter((l) => /\d USDC を .+ に送る$/.test(l))).toHaveLength(60);
    const there = await body(onBase(BASE_USDC, all));
    expect(there.slice(4, 7)).toEqual([expect.stringContaining('：60 USDC を '), NOT_READ, expect.stringMatching(/^59 USDC を /)]);
  });

  it('what takes something back stands last', async () => {
    const signed = await body(carried(USDC, multi(f('approve', OTHER, 0n), f('setApprovalForAll', OTHER, false), f('transfer', WHO, 5n * M), TAKE)), false);
    expect(signed.slice(signed.findIndex((l) => l.startsWith(SIGNED)), -1)).toEqual([
      `${SIGNED}預けてある分（いくらかは分かりません）を、上の送り先 がいつでも引き出せるようにする`,
      '5 USDC を 上の送り先 に送る',
      expect.stringMatching(/^(USDC の許可|NFT（.+）のあずけ)を取り消す$/),
      expect.stringMatching(/^(USDC の許可|NFT（.+）のあずけ)を取り消す$/),
    ]);
  });
});

describe('in a multicall of the owner’s own', () => {
  const BOX = 'この相手が、いつでも全部を引き出せるようになります。これから預ける分も同じです。';
  it('who may take it all stands before thirty-one who are paid the rewards, and what they may do right below them', async () => {
    const lines = await body(read(SERVICE, multi(...crowd(31, (a) => f('setClaimerFor', a)), TAKE)));
    expect(lines[0]).toContain('の引き出し許可を相手に与えますか？');
    expect(lines.slice(1, 4)).toEqual(['使えるようになる相手', '0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC']);
    expect(lines[4]).toContain(BOX);
    expect(lines[4]).toContain('ほかに 31 件の操作もいっしょに実行します。');
    expect(lines[5]).toBe('報酬の受け取り先も変わります。報酬の額は分かりません。');
    expect(wholeIn(lines)).toHaveLength(32);
  });
  it('who may use all of a token stands before those, too', async () => {
    const lines = await body(read(JPYC, multi(f('setClaimerFor', OTHER), f('approve', WHO, MAX))));
    expect(lines.slice(1, 5)).toEqual(['使えるようになる相手', WHO, '新しい受け取り先', '0x90F7 9bf6 EB2c 4f87 0365']);
    // (One who may use only some of it stands after who may take what is deposited.)
    const limited = await body(read(JPYC, multi(f('approve', WHO, 5n * E18), f('setAuthorization', OTHER, true))));
    expect(limited.slice(1, 6)).toEqual(['使えるようになる相手', '0x90F7 9bf6 EB2c 4f87 0365', 'E785 982E 1f10 1E93 b906', '使えるようになる相手', WHO]);
  });
  it('and still does with くわしく見る open: what they may do is not to be read as said of somebody else', async () => {
    const x = await drawn(read(JPYC, multi(f('setClaimerFor', OTHER), f('approve', WHO, MAX))), true, seen());
    for (const lines of [x.closed, x.open]) expect(bodyOf(lines).slice(1, 4)).toEqual(['使えるようになる相手', WHO, '新しい受け取り先']);
    expect([...twice(x.closed), ...twice(x.open)]).toEqual([]);
  });
  it('sends to many: that one call is not read stands above their addresses, and the one who is sent the most is the first of them', async () => {
    const lines = await body(read(JPYC, multi(...crowd(31, (a, i) => f('transfer', a, BigInt(i + 1) * E18)), f('claim'))));
    expect(lines[0]).toBe('31 件の送金で、合計\n496 JPYC を送りますか？');
    expect(lines[1]).toBe('それぞれの額は「くわしく見る」にあります。ほかに 1 件の操作もいっしょに実行します。中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。');
    expect(lines[2]).toBe('送り先');
    expect(wholeIn(lines)).toHaveLength(31);
    expect(wholeIn(lines)[0]).toMatch(/a01e$/i);
  });
  it('four people stand above what it does, as the owner saw it; with more, that stands right under the first', async () => {
    const [four, five] = [await body(read(SERVICE, multi(...crowd(4, (a) => f('setAuthorization', a, true))))), await body(read(SERVICE, multi(...crowd(5, (a) => f('setAuthorization', a, true)))))];
    const before = (lines: string[]) => wholeIn(lines.slice(0, lines.findIndex((l) => l.includes(BOX)))).length;
    expect([before(four), wholeIn(four).length]).toEqual([4, 4]);
    expect([before(five), wholeIn(five).length]).toEqual([1, 5]);
  });
  it('one who is below then is not said to be above', async () => {
    const send = f('transfer', WHO, 5n * M);
    const handed = (n: number) => body(carried(USDC, multi(...crowd(n, (a) => f('transferOwnership', a)), send)), false);
    const [three, four] = [await handed(3), await handed(4)];
    expect(three.join('\n')).toMatch(/送り先\n0x3C44 CdDd[^]*5 USDC を 上の送り先 に送る/);
    expect(four.join('\n')).toMatch(/5 USDC を 0x3C44 ・・ 93BC に送る[^]*送り先\n0x3C44 CdDd/);
  });
});

describe('a contract or its money, handed over beside what the title speaks of', () => {
  const NEW_OWNER = 'コントラクトの持ち主も変わります。そこにいくら入っているかは分かりません。';
  const also = (lines: readonly string[]) => lines.filter((l) => /も(変わり|増え)ます。/.test(l));

  it('behind thirty-one who are paid the rewards: said at the top of the box, and the new owner stands right below it', async () => {
    const x = await drawn(read(SERVICE, multi(...crowd(31, (a) => f('setClaimerFor', a)), f('transferOwnership', WHO))), true, seen());
    const lines = bodyOf(x.closed);
    expect(lines[0]).toContain('報酬');
    expect(lines[4]).toContain('ほかに 31 件の操作もいっしょに実行します。');
    expect(lines.slice(5, 9)).toEqual([NEW_OWNER, '新しい持ち主', '0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC']);
    expect(wholeIn(lines)).toHaveLength(32);
    expect(twice(x.closed)).toEqual([]);
  });

  it('each kind once; and once, that nobody knows how much is in it', async () => {
    const hands = [f('transferOwnership', WHO), f('transferOwnership', OTHER), f('grantRole', `0x${'00'.repeat(32)}`, OTHER), f('setPayout', THIEF)];
    const beside = await drawn(read(SERVICE, multi(...hands, TAKE)), true, seen());
    expect(also(bodyOf(beside.closed))).toEqual([NEW_OWNER, 'コントラクトの管理者も増えます。', 'お金の届け先も変わります。その額は分かりません。']);
    // What the title speaks of is in its own sentence.
    const led = await drawn(read(SERVICE, multi(...hands)), true, seen());
    expect(bodyOf(led.closed)[0]).toBe('コントラクトの持ち主を変えますか？');
    expect(also(bodyOf(led.closed))).toEqual(['コントラクトの管理者も増えます。', 'お金の届け先も変わります。その額は分かりません。']);
    const paid = await drawn(read(SERVICE, multi(...[...hands].reverse())), true, seen());
    expect(bodyOf(paid.closed)[0]).toBe('お金の届け先\nを変えますか？');
    expect(also(bodyOf(paid.closed))).toEqual([NEW_OWNER, 'コントラクトの管理者も増えます。']);
    for (const x of [beside, led, paid]) expect([...twice(x.closed), ...twice(x.open)]).toEqual([]);
  });

  it('of several, the last one keeps it: first, before thirty others that a site puts there', async () => {
    const lines = await body(read(SERVICE, multi(...crowd(31, (a) => f('transferOwnership', a)), f('transferOwnership', WHO))));
    expect(lines.slice(0, 4)).toEqual(['コントラクトの持ち主を変えますか？', '新しい持ち主', '0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC']);
    expect(lines[4]).toContain('中のお金も、新しい持ち主が動かせるようになります。');
    // Behind what the title speaks of, too: right after it.
    const beside = await body(read(SERVICE, multi(...crowd(30, (a) => f('transferOwnership', a)), f('transferOwnership', WHO), f('setAuthorization', OTHER, true))));
    expect(wholeIn(beside).slice(0, 2)).toEqual([OTHER, WHO]);
    // On Base, as the question after the swipe names them.
    const d = onBase(SERVICE, multi(...crowd(31, (a) => f('transferOwnership', a)), f('transferOwnership', WHO)));
    expect(wholeIn(await body(d))[0]).toBe(WHO);
    expect(confirmation({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME }).question).toContain('相手は 0x3C44…93BC など 32 人 です。');
  });

  it('that nobody knows what else leaves is said of a call that is not read, not of these', async () => {
    const UNKNOWN = 'ほかに何がいくら出ていくかは分かりません。';
    const untried = async (...calls: Hex[]) => bodyOf((await drawn(read(SERVICE, multi(TAKE, ...calls)), true, { kind: 'unknown' })).closed);
    expect(await untried(f('transferOwnership', WHO))).not.toContain(UNKNOWN);
    expect(await untried(f('transferOwnership', WHO), f('claim'))).toContain(UNKNOWN);
  });
});

describe('a call the app cannot read, in a multicall that a red one leads', () => {
  const OF_IT = '預けてある分を動かす操作や、あとから動かせる許可を出す操作のこともあります。';
  // One inside a multicall inside another is not read (decode.ts): there a site could hide an allowance for somebody else.
  const HIDDEN = multi(multi(f('approve', THIEF, MAX)));
  const said = async (d: Decoded, trial?: Trial | null) => bodyOf((await drawn(d, true, trial)).closed);

  it.each<[string, Decoded]>([
    ['beside all of a token for one the owner may know', read(JPYC, multi(f('approve', WHO, MAX), HIDDEN))],
    ['beside who is paid the rewards', read(SERVICE, multi(HIDDEN, f('setClaimerFor', WHO)))],
    ['beside an order', read(SERVICE, multi(f('updateAtomicRequest', JPYC, USDC, { until: 4_000_000_000n, price: 1n, amount: 1000n * E18, solving: false }), HIDDEN))],
  ])('%s: said as it opens, whatever trying it showed', async (_name, d) => {
    // (Nothing moved: an allowance moves nothing yet.)
    for (const trial of [seen(), null, { kind: 'unknown' }, { kind: 'fails' }] as (Trial | null)[]) {
      const lines = await said(d, trial);
      expect(lines.filter((l) => l.includes(`ほかに 1 件の操作もいっしょに実行します。その中身は読めません。${OF_IT}`))).toHaveLength(1);
      expect(lines.includes('ほかに何がいくら出ていくかは分かりません。')).toBe(trial !== null && trial.kind !== 'seen');
    }
  });
  it('how many of several they are, before what else leaves', async () => {
    const lines = await said(read(JPYC, multi(f('claim'), f('transfer', OTHER, 6n * E18), HIDDEN, f('approve', WHO, MAX))), seen());
    expect(lines.find((l) => l.includes('ほかに'))).toMatch(new RegExp(`ほかに 3 件の操作もいっしょに実行します。そのうち 2 件は、中身を読めません。${OF_IT}6 JPYC も出ていきます。$`));
  });
  it('beside one that pays somebody else, which is told', async () => {
    const pays = f('redeem', 1000n * E18, OTHER, ME);
    const beside = (...calls: Hex[]) => said(read(VAULT, multi(pays, TAKE, ...calls)), seen());
    expect((await beside()).join('\n')).not.toMatch(/読めません|読み解けない/);
    expect((await beside(HIDDEN)).filter((l) => /中身を読めません|中身は読めません|中身を読み解けない/.test(l))).toHaveLength(1);
  });
  it('not a second time where the title or the box says of it all that it is not read', async () => {
    const approved = read(SERVICE, multi(f('approveHash', `0x${'07'.repeat(32)}`), f('claim')));
    // (So many who are paid are not read one by one.)
    const paid = read(VAULT, multi(...crowd(30, (a, i) => f('redeem', BigInt(i + 1) * E18, a, ME)), f('transferOwnership', WHO), f('claim')));
    for (const d of [approved, paid]) expect((await said(d, seen())).join('\n').match(/中身を読めません|中身は読めません|中身を読み解けない|番号だけで承認/g)).toHaveLength(1);
  });
});

describe('the one the title speaks of stands first', () => {
  it('also where another gets as much: the site chooses which of the two leads', async () => {
    const [all, borrow] = [f('approve', WHO, MAX), f('approveDelegation', OTHER, MAX)];
    const [first, second] = [await body(read(VAULT, multi(all, borrow))), await body(read(VAULT, multi(borrow, all)))];
    expect([first[0], second[0]]).toEqual([expect.stringContaining('の送金許可を'), expect.stringContaining('借りる')]);
    expect(first.slice(1, 5)).toEqual(['使えるようになる相手', WHO, '使えるようになる相手', '0x90F7 9bf6 EB2c 4f87 0365']);
    expect(second.slice(1, 6)).toEqual(['使えるようになる相手', '0x90F7 9bf6 EB2c 4f87 0365', 'E785 982E 1f10 1E93 b906', '使えるようになる相手', WHO]);
  });
  it('and then who gets the most, not all the others who get what the title speaks of', async () => {
    const lines = await body(read(JPYC, multi(...crowd(5, (a) => f('setClaimerFor', a)), f('approve', WHO, 5n * E18))));
    expect(lines[0]).toContain('報酬');
    const at = lines.findIndex((l) => l.includes('5 JPYC まで動かせます。'));
    expect(lines.slice(1, 4)).toEqual(['新しい受け取り先', '0xA000 7777 7777 7777 7777', '7777 7777 7777 7777 A000']);
    expect(lines.slice(at + 1, at + 4)).toEqual(['使えるようになる相手', WHO, '新しい受け取り先']);
  });
  it('a new owner before who may use some of a token, whichever a site puts first', async () => {
    const [some, hands] = [f('approve', OTHER, 5n * E18), f('transferOwnership', WHO)];
    for (const calls of [
      [some, hands],
      [hands, some],
    ]) {
      const lines = await body(read(JPYC, multi(...calls)));
      expect(lines.slice(0, 6)).toEqual(['コントラクトの持ち主を変えますか？', '新しい持ち主', '0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC', '使えるようになる相手', OTHER]);
    }
  });
  it.each<[string, Hex]>([
    ['a new owner', f('transferOwnership', OTHER)],
    ['an order that sells', f('updateAtomicRequest', JPYC, USDC, { until: 4_000_000_000n, price: 1n, amount: 1000n * E18, solving: false })],
    ['what is approved by its number', f('approveHash', `0x${'07'.repeat(32)}`)],
  ])('a lasting right leads, as an allowance without a limit does, beside %s: also the least of them', async (_name, other) => {
    for (const calls of [
      [other, f('setClaimerFor', WHO)],
      [f('setClaimerFor', WHO), other],
    ]) {
      const lines = await body(read(SERVICE, multi(...calls)));
      expect(lines[0]).toContain('報酬');
      expect(lines.slice(1, 4)).toEqual(['新しい受け取り先', '0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC']);
    }
  });
});

describe('a contract handed over on another network, or by a call that someone else carries out', () => {
  const NEW_OWNER = 'コントラクトの持ち主も変わります。そこにいくら入っているかは分かりません。';
  it('alone on Base: the new owner is whole on the sheet and named by the question, the contract in くわしく見る', async () => {
    const d = onBase(SERVICE, f('transferOwnership', WHO));
    const x = await drawn(d, true, seen());
    expect(bodyOf(x.closed).slice(1, 4)).toEqual(['新しい持ち主', '0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC']);
    expect(detailsOf(x)).toContainEqual(['コントラクト', SERVICE]);
    expect(confirmation({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME }).question).toContain('相手は 0x3C44…93BC です。');
    expect([...twice(x.closed), ...twice(x.open)]).toEqual([]);
  });
  it('in a multicall: said right after its first call, and not as one that is not read', async () => {
    const all = multi(...crowd(31, (a, i) => f('transfer', a, BigInt(i + 1) * M)), f('transferOwnership', WHO));
    for (const lines of [await body(carried(USDC, all), false), await body(onBase(BASE_USDC, all))]) {
      const at = lines.findIndex((l) => l.includes('：31 USDC を '));
      expect(lines.slice(at + 1, at + 3)).toEqual([NEW_OWNER, expect.stringMatching(/^30 USDC を /)]);
      expect(lines.join('\n')).not.toContain('中身を読めない');
      // Whole above it.
      expect(lines.slice(0, at)).toContain('新しい持ち主');
      expect(wholeIn(lines.slice(0, at))).toContain(WHO);
    }
    const unread = await body(carried(USDC, multi(f('transfer', OTHER, M), f('transferOwnership', WHO), f('claim'))), false);
    expect(unread.filter((l) => /持ち主も|読めない/.test(l))).toEqual([NEW_OWNER, '中身を読めない操作も 1 件あります。その操作で何がいくら出ていくかは分かりません。']);
  });
});

it('sends to thirty people the owner knows and to one who is only like one of them: that one first, right below the box', async () => {
  const known = crowd(30, (a) => a);
  sources.contacts = known.map((address, i) => ({ id: `${i}`, address, name: `友だち ${i}`, icon: 'user', color: 'blue', trusted: false, createdAt: 0 }));
  const like = getAddress(`${known[7].slice(0, 12)}${'9'.repeat(20)}${known[7].slice(32)}`);
  const lines = await body(read(JPYC, multi(...known.map((a) => f('transfer', a, 5n * E18)), f('transfer', like, E18))));
  expect(lines.slice(0, 3)).toEqual(['31 件の送金で、合計\n151 JPYC を送りますか？', 'それぞれの額は「くわしく見る」にあります。', '送り先']);
  // (With the one it is like, to be compared.)
  expect(wholeIn(lines)).toEqual([like, known[7]]);
  expect(lines[3].replaceAll(' ', '')).toBe(like.slice(0, 22));
  const friends = lines.flatMap((l, i) => (/^友だち \d+$/.test(l) ? [i] : []));
  expect(friends[0]).toBeGreaterThan(5);
  // Each whole below their name (D29), but for the one whom the warning has whole.
  expect(friends.map((i) => [lines[i], lines[i + 1]])).toEqual(known.map((a, i) => [`友だち ${i}`, i === 7 ? `${a.slice(0, 6)} ・・ ${a.slice(-4)}` : a]));
});

describe('an order beside the call that leads: what it sells', () => {
  const sells = (token: Address, wanted: Address, amount: bigint) => f('updateAtomicRequest', token, wanted, { until: 1n, price: 1n, amount, solving: false });
  const ALL = f('approve', WHO, MAX);
  const MORE = 'ほかに 1 件の操作もいっしょに実行します。';
  it('said, and not as one that cannot be read', async () => {
    has.balance = 1250n * E18;
    const lines = await body(read(JPYC, multi(sells(JPYC, USDC, 60n * E18), ALL)));
    expect(lines[0]).toBe('あなたの\n1,250 JPYC\nの送金許可を相手に与えますか？');
    expect(lines).toContain(`この相手が、いつでも全部を動かせるようになります。これから入る JPYC も同じです。${MORE}60 JPYC を売る注文も出します。`);
  });
  it('several of one token in all, and beside them one that is not read', async () => {
    const all = (await body(read(JPYC, multi(ALL, sells(JPYC, USDC, 60n * E18), sells(JPYC, WETH, 40n * E18), sells(USDC, WETH, 5n * M), f('claim'))))).join('\n');
    expect(all).toContain('そのうち 1 件は、中身を読めません。');
    expect(all).toContain('100 JPYC を売る注文も出します。5 USDC を売る注文も出します。');
  });
  it('one that leads is in the title, and the other below it', async () => {
    const lines = await body(read(SERVICE, multi(f('claim'), sells(JPYC, USDC, 60n * E18), sells(USDC, WETH, 5n * M))));
    expect(lines[0]).toBe('60 JPYC\nを売る注文を出しますか？');
    expect(lines.join('\n')).toContain('5 USDC を売る注文も出します。');
    expect(twice(lines)).toEqual([]);
  });
});
