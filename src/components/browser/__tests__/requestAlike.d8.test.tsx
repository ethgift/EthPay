/**
 * A request that gives something to an address that only looks like one the owner knows: whole in red, with the words that
 * a send to it has, and a swipe that asks. A sheet named who gets an allowance by their ends, as the question after it
 * does: one to an address made for this owner read as one to their own account (found 2026-12-25).
 */
import { getAddress, type Address } from 'viem';

import { groupedLines } from '@/core/contacts/lookalike';
import type { Decoded } from '@/core/decode/decode';
import { bodyOf, carried, drawn, E18, f, JPYC, MAX, ME, multi, permit, PERMIT2, PORTAL, read, ROUTER, SERVICE, signed, SOON, THIEF, twice, USDC } from '@/test/drawRequest';
import { BASE_USDC, COLLECTION, has, nobodySays, sources, VAULT } from '@/test/requestMocks';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));
const mockAsked = { last: '' };
jest.mock('@/wallet/requestFlow', () => {
  const real = jest.requireActual<typeof import('@/wallet/requestFlow')>('@/wallet/requestFlow');
  return { ...real, confirmQuestion: (p: Parameters<typeof real.confirmQuestion>[0]) => (mockAsked.last = real.confirmQuestion(p)) };
});

// Public development addresses, no real funds; the twins are made up: the same first 4 and last 4 as ME and as お店.
const TWIN = getAddress('0x7099000000000000000000000000000000c079C8');
const SHOP = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const SHOP_TWIN = getAddress('0x3C44000000000000000000000000000000c093BC');
const SECOND = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const LINE = '頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。';

beforeEach(() => {
  Object.assign(has, nobodySays(), { balance: 5_000n * E18 });
  Object.assign(sources, {
    contacts: [{ id: 'c1', address: SHOP, name: 'お店', icon: 'person', color: 'blue', trusted: true, createdAt: 0 }],
    own: [{ address: ME, name: 'Main' }, { address: SECOND, name: '貯金' }],
    history: [],
  });
});
afterAll(() => void Object.assign(sources, { contacts: [], own: [], history: [] }));

const REQUESTS: [string, (to: Address) => Decoded, boolean, string][] = [
  ['an allowance up to a limit', (to) => read(JPYC, f('approve', to, 500n * E18)), true, '使えるようになる相手'],
  ['a signed one', (to) => permit(JPYC, to, 500n * E18), false, '引き出せるようになる相手'],
  ['the smaller of two in a multicall', (to) => read(JPYC, multi(f('approve', ROUTER, 500n * E18), f('approve', to, 5n * E18))), true, '使えるようになる相手'],
  ['a lasting right', (to) => read(SERVICE, f('setAuthorization', to, true)), true, '使えるようになる相手'],
  ['one that somebody else carries out', (to) => carried(SERVICE, f('setAuthorization', to, true)), false, '使えるようになる相手'],
  ['what a call pays out', (to) => read(SERVICE, f('redeem', 1_000n * E18, to, ME)), true, '受け取り先'],
  ['a contract', (to) => read(SERVICE, f('transferOwnership', to)), true, '新しい持ち主'],
  ['an allowance that somebody else carries out', (to) => carried(JPYC, f('approve', to, 500n * E18)), false, '使えるようになる相手'],
  ['an allowance on another network', (to) => read(PORTAL, f('depositTransaction', BASE_USDC, 0n, 100000n, false, f('approve', to, 5n))), true, '使えるようになる相手'],
  ['the smaller of two in a multicall there', (to) => read(PORTAL, f('depositTransaction', BASE_USDC, 0n, 100000n, false, multi(f('approve', ROUTER, 500n), f('approve', to, 5n)))), true, '使えるようになる相手'],
];

describe.each(REQUESTS)('%s', (_name, of, isTransaction, label) => {
  it.each([
    ["the owner's own account", TWIN, 'あなたのアカウント「Main」', ME],
    ['a contact', SHOP_TWIN, 'アドレス帳の「お店」', SHOP],
  ] as const)('to one that looks like %s: both whole, once, and red', async (_who, to, name, like) => {
    const { closed, open } = await drawn(of(to), isTransaction);
    const lines = bodyOf(closed);
    const [at, said] = [lines.indexOf(groupedLines(to)[0]), lines.indexOf(LINE)];
    expect(lines[at - 1]).toContain(label);
    expect(lines.slice(at, said)).toEqual(groupedLines(to));
    expect(lines.slice(said + 1, said + 4)).toEqual([name, ...groupedLines(like)]);
    expect(lines.filter((l) => l === LINE)).toHaveLength(1);
    expect(lines).toContain('スワイプで許可する');
    // (The other address has the same ends, so only the whole ones are looked for. The list of a multicall's calls names
    // each of them once more, by an earlier decision: audit A4-I26. And of a signed one the box says how much again, in the
    // owner's own sentence: D27 of 2026-12-25.)
    expect(twice(closed).filter((x) => !x.startsWith('0x'))).toEqual(_name === 'a signed one' ? ['500 JPYC'] : []);
    const again = open.filter((l, i) => !/^操作 [\d-]+$/.test(open[i - 1] ?? '') && l.replace(/[ ・]/g, '').toLowerCase().includes(to.toLowerCase()));
    expect(again).toEqual([]);
    expect(open.filter((l) => l === groupedLines(to)[1])).toHaveLength(1);
    // Nowhere by its ends, on the sheet or in the question after it.
    expect(lines.join('\n')).not.toContain(`${to.slice(0, 6)} ・・ ${to.slice(-4)}`);
    expect(mockAsked.last).not.toContain(`${to.slice(0, 6)}…${to.slice(-4)}`);
  });
  it.each([
    ['a contract that the owner has never seen', ROUTER],
    ['another account of the owner', SECOND],
    ['the contact itself', SHOP],
  ])('to %s: as before', async (_who, to) => {
    expect((await drawn(of(to), isTransaction)).closed).not.toContain(LINE);
  });
});

it('beside a contact who gets more, by the same call or another: named by the question, whole', async () => {
  const both = await drawn(read(JPYC, multi(f('approve', SHOP, 500n * E18), f('approve', TWIN, 5n * E18))), true);
  expect(mockAsked.last).toBe(`505 JPYC まで、${TWIN} など 2 人 が使える許可を出します。`);
  // And stands first on the sheet.
  expect(both.closed.indexOf(groupedLines(TWIN)[0])).toBeLessThan(both.closed.findIndex((l) => l.startsWith('お店')));
  await drawn(read(SERVICE, multi(f('setAuthorization', SHOP, true), f('setClaimerFor', TWIN))), true);
  expect(mockAsked.last).toBe(`預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。報酬の受け取り先を、${TWIN} に変えます。`);
});

it('two of them on another network: the box, which cannot say which of the two stands above, has each whole', async () => {
  const d = read(PORTAL, f('depositTransaction', BASE_USDC, 0n, 100000n, false, multi(f('approve', TWIN, 500n), f('approve', SHOP_TWIN, 5n))));
  const lines = bodyOf((await drawn(d, true)).closed);
  for (const to of [TWIN, SHOP_TWIN]) {
    expect(lines).toContain(groupedLines(to)[1]);
    expect(lines.filter((l) => l.includes(`、${to} が使えるようにする`))).toHaveLength(1);
  }
});

describe('which ones are alike', () => {
  const contact = (address: Address, name: string) => Object.assign(sources, { contacts: [{ id: name, address, name, icon: 'person', color: 'blue', trusted: true, createdAt: 0 }] });
  const allow = (to: Address) => read(JPYC, f('approve', to, 5n * E18));
  /** The sheet of an allowance for `to`: whole, with the warning, red and asked; and what the warning says of the other one. */
  const warned = async (to: Address, of: Decoded = allow(to)): Promise<string[]> => {
    const lines = bodyOf((await drawn(of, true)).closed);
    const at = lines.indexOf(groupedLines(to)[0]);
    expect(lines.slice(at, at + 2)).toEqual(groupedLines(to));
    expect(lines).toContain('スワイプで許可する');
    expect(mockAsked.last).toContain(to);
    return lines.slice(at + 2, at + 6);
  };
  const blue = async (to: Address, of: Decoded = allow(to)) => {
    const lines = bodyOf((await drawn(of, true)).closed);
    expect(lines).toContain('スワイプで実行する');
    expect(lines.join()).not.toMatch(/別のアドレスがもう一つ|中身の違うアドレス/);
  };

  it('one with a run of the same character at an end, where the other end is the same too', async () => {
    const lucky = getAddress('0x5A52c1E94d6b7f2380Ab19Cd45EF6702b3918888');
    contact(lucky, '取引所');
    expect(await warned(getAddress('0x5A52000000000000000000000000000000028888'))).toEqual([LINE, 'アドレス帳の「取引所」', ...groupedLines(lucky)]);
    // The run alone is what many addresses have.
    await blue(getAddress('0x1234000000000000000000000000000000018888'));
  });
  it('Permit2, which sites are allowed by: one with its ends is none of it', async () => {
    expect(await warned(getAddress('0x0000A1B2c3d4E5F6777777777777777777748BA3'))).toEqual([LINE, 'Permit2（トークンの許可をあずかる仕組み）', ...groupedLines(PERMIT2)]);
    await blue(PERMIT2);
  });
  it('one that shares one end alone, six characters of it: said of that end', async () => {
    const V5 = getAddress('0x1111111254EEB25477B68fb85Ed929f73A960582');
    contact(V5, '1inch');
    const all = '相手が見せているアドレスと、全体を見比べてください。';
    expect(await warned(getAddress('0x111111125421cA6dc452d289314280a0f8842A65'))).toEqual([`頭が同じ、別のアドレスがもう一つあります。${all}`, 'アドレス帳の「1inch」', ...groupedLines(V5)]);
    contact(SHOP, 'お店');
    expect(await warned(getAddress('0x10000000000000000000000000000000004293Bc'))).toEqual([`尻尾が同じ、別のアドレスがもう一つあります。${all}`, 'アドレス帳の「お店」', ...groupedLines(SHOP)]);
  });
  it('one with a run alone, where something is sent to them: the warning of a send, and whole in the question as well', async () => {
    const [burn, near] = [getAddress('0x000000000000000000000000000000000000dEaD'), getAddress('0x0000000000000068F116a894984e2DB1123eB395')];
    contact(burn, '燃やす');
    const both = read(JPYC, multi(f('transfer', near, 5n * E18), f('approve', near, 5n * E18)));
    expect(await warned(near, both)).toEqual(['頭が同じ、別のアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。', 'アドレス帳の「燃やす」', ...groupedLines(burn)]);
    // An allowance alone is what many contracts get (alikePastRuns).
    await blue(near);
    expect(mockAsked.last).toBe('5 JPYC まで、0x0000…B395 が使える許可を出します。');
  });
  it('the account that signs is known while the accounts are still being checked', async () => {
    Object.assign(sources, { own: [] });
    expect(await warned(TWIN)).toEqual([LINE, 'あなたのアカウント', ...groupedLines(ME)]);
  });
  it('who may move the NFT with the number 0, as with any other', async () => {
    for (const n of [0n, 5n]) expect(await warned(TWIN, read(COLLECTION, f('approve', TWIN, n)))).toEqual([LINE, 'あなたのアカウント「Main」', ...groupedLines(ME)]);
    // Of a token 0 takes the allowance back.
    await blue(TWIN, read(JPYC, f('approve', TWIN, 0n)));
    for (const n of [0n, 5n]) expect(bodyOf((await drawn(carried(COLLECTION, f('approve', THIEF, n)), false)).closed)).toContain('このトークンの名前と量は読めません。');
  });
  it('a page cannot make somebody alike by asking for one with the ends of two', async () => {
    const between = getAddress(`0x3C44cd0000000000000000000000000000${ROUTER.slice(-6)}`);
    expect(await warned(between)).toEqual([expect.stringContaining('頭が同じ、別のアドレスがもう一つあります。'), 'アドレス帳の「お店」', ...groupedLines(SHOP)]);
    await blue(ROUTER);
    // And after a warning the real one is still the owner's own to the question: whom they do not know stands first.
    const twin = getAddress('0x90f700000000000000000000000000000000b906');
    await drawn(read(JPYC, multi(f('approve', SECOND, 5n * E18), f('approve', twin, 5n * E18))), true);
    expect(mockAsked.last).toBe(`10 JPYC まで、${twin} など 2 人 が使える許可を出します。`);
    await drawn(read(JPYC, multi(f('approve', SECOND, MAX), f('approve', THIEF, MAX))), true);
    expect(mockAsked.last).toBe('JPYC を全部、0xBAd0…0Bad など 2 人 が使える許可を出します。');
  });
});

// The rule D3 of 2026-12-23: the same thing never twice on one screen, and nobody who gets something is nowhere.
describe('who stands beside them', () => {
  const PAID = getAddress('0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B');
  const PAID_TWIN = getAddress('0xAb5800000000000000000000000000000000eC9B');
  const sentTo = (to: Address) => ({ hash: `0x${'11'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:ETH', from: ME, to, amount: String(E18), at: 1, status: 'confirmed' });
  const count = (lines: readonly string[], a: Address) => lines.join('\n').replace(/[ \n]/g, '').toLowerCase().split(a.toLowerCase()).length - 1;
  it.each<[string, () => Decoded, [name: string, ends: string], Address, Address]>([
    ['the contact gets more', () => read(JPYC, multi(f('approve', SHOP, MAX), f('approve', SHOP_TWIN, 5n * E18))), ['お店', '0x3C44 ・・ 93BC'], SHOP, SHOP_TWIN],
    ['the contact is paid as well', () => read(JPYC, multi(f('transfer', SHOP, 5n * E18), f('transfer', SHOP_TWIN, 6n * E18))), ['お店', '0x3C44 ・・ 93BC'], SHOP, SHOP_TWIN],
    ['one who was only sent to before', () => read(JPYC, multi(f('approve', PAID, MAX), f('approve', PAID_TWIN, 5n * E18))), ['前に送ったアドレス', '0xAb58 ・・ eC9B'], PAID, PAID_TWIN],
    ['the same, who is paid', () => read(JPYC, multi(f('transfer', PAID, 5n * E18), f('transfer', PAID_TWIN, 6n * E18))), ['前に送ったアドレス', '0xAb58 ・・ eC9B'], PAID, PAID_TWIN],
    ['Permit2', () => read(JPYC, multi(f('approve', PERMIT2, MAX), f('approve', getAddress('0x0000A1B2c3d4E5F6777777777777777777748BA3'), MAX))), ['Permit2（トークンの許可をあずかる仕組み）', '0x0000 ・・ 8BA3'], PERMIT2, getAddress('0x0000A1B2c3d4E5F6777777777777777777748BA3')],
  ])('%s: a row by name and ends, and whole only in the warning', async (_name, of, row, real, twin) => {
    Object.assign(sources, { history: [sentTo(PAID)] });
    const lines = bodyOf((await drawn(of(), true)).closed);
    expect(lines.slice(lines.indexOf(row[1]) - 1, lines.indexOf(row[1]) + 1)).toEqual(row);
    expect(count(lines, real)).toBe(1);
    expect(count(lines, twin)).toBe(1);
  });
  it('one who is whole there already, by name, is only named by the warning', async () => {
    const lines = bodyOf((await drawn(read(SERVICE, multi(f('setAuthorization', SHOP, true), f('approveDelegation', SHOP_TWIN, 5n * E18))), true)).closed);
    expect(lines.slice(lines.indexOf(LINE) - 2, lines.indexOf(LINE) + 2)).toEqual([...groupedLines(SHOP_TWIN), LINE, 'アドレス帳の「お店」']);
    expect(count(lines, SHOP)).toBe(1);
  });
  // The one that the owner knows had lost their name there, and stood whole twice: as who gets it, and in the warning.
  const P2_TWIN = getAddress('0x0000A1B2c3d4E5F6777777777777777777748BA3');
  const ROLE = `0x${'00'.repeat(32)}`;
  it.each<[string, () => Decoded, string, Address, Address, string]>([
    ['a contract', () => read(JPYC, multi(f('transferOwnership', SHOP), f('approve', SHOP_TWIN, 5n * E18))), 'お店', SHOP, SHOP_TWIN, 'アドレス帳の「お店」'],
    ['the rights of an admin', () => read(JPYC, multi(f('grantRole', ROLE, SHOP), f('approve', SHOP_TWIN, 5n * E18))), 'お店', SHOP, SHOP_TWIN, 'アドレス帳の「お店」'],
    ['the money from now on', () => read(JPYC, multi(f('setPayout', SHOP), f('approve', SHOP_TWIN, 5n * E18))), 'お店', SHOP, SHOP_TWIN, 'アドレス帳の「お店」'],
    ['a payout', () => read(VAULT, multi(f('redeem', 1000n * E18, SHOP, ME), f('approve', SHOP_TWIN, 5n * E18))), 'お店', SHOP, SHOP_TWIN, 'アドレス帳の「お店」'],
    ['a payout, as the other one', () => read(VAULT, multi(f('redeem', 1n, SHOP_TWIN, ME), f('redeem', 1000n * E18, SHOP, ME))), 'お店', SHOP, SHOP_TWIN, 'アドレス帳の「お店」'],
    ['a contract, and it is their own second account', () => read(JPYC, multi(f('transferOwnership', SECOND), f('approve', getAddress('0x90f700000000000000000000000000000000b906'), 5n * E18))), '貯金', SECOND, getAddress('0x90f700000000000000000000000000000000b906'), 'あなたのアカウント「貯金」'],
    ['a payout, and was only sent to before', () => read(VAULT, multi(f('redeem', 1000n * E18, PAID, ME), f('approve', PAID_TWIN, 5n * E18))), '前に送ったアドレス', PAID, PAID_TWIN, '前に送ったアドレス'],
    ['a send, and is Permit2', () => read(JPYC, multi(f('approve', P2_TWIN, 1000n * E18), f('transfer', PERMIT2, 5n * E18))), 'Permit2（トークンの許可をあずかる仕組み）', PERMIT2, P2_TWIN, 'Permit2（トークンの許可をあずかる仕組み）'],
  ])('one who gets %s: whole there by name, and only named by the warning on the other', async (_name, of, name, real, twin, called) => {
    Object.assign(sources, { history: [sentTo(PAID)] });
    const { closed, open } = await drawn(of(), true);
    const lines = bodyOf(closed);
    const at = lines.indexOf(groupedLines(real)[0]);
    expect(lines[at - 1]).toBe(name);
    expect(lines.slice(lines.indexOf(LINE) - 2, lines.indexOf(LINE) + 2)).toEqual([...groupedLines(twin), LINE, called]);
    for (const a of [real, twin]) expect(count(lines, a)).toBe(1);
    // Nor by the whole address once more once くわしく見る is open (but in the list of the calls, by an earlier decision).
    expect(open.filter((l, i) => !/^操作 [\d-]+$/.test(open[i - 1] ?? '') && l.includes(twin))).toEqual([]);
  });
  it('two who were only sent to before: the one word does not say which, so each warning has the address', async () => {
    const [other, other_twin] = [getAddress('0xCd3b766CcDd6AE721141F452C550Ca635964ce71'), getAddress('0xCd3b000000000000000000000000000000c0Ce71')];
    Object.assign(sources, { history: [sentTo(PAID), sentTo(other)] });
    const lines = bodyOf((await drawn(read(VAULT, multi(f('redeem', E18, PAID, ME), f('approve', PAID_TWIN, 5n * E18), f('approve', other_twin, 5n * E18))), true)).closed);
    const warned = lines.flatMap((l, i) => (l === LINE ? [lines.slice(i + 1, i + 4)] : []));
    expect(warned).toEqual(expect.arrayContaining([['前に送ったアドレス', ...groupedLines(PAID)], ['前に送ったアドレス', ...groupedLines(other)]]));
  });
  it('on another network, in the box: by name and ends', async () => {
    const d = read(PORTAL, f('depositTransaction', BASE_USDC, 0n, 100000n, false, multi(f('transfer', SHOP, 900_000_000n), f('transfer', SHOP_TWIN, 5_000_000n), f('approve', ROUTER, 1_000_000n))));
    const lines = bodyOf((await drawn(d, true)).closed);
    expect(lines.join('\n')).toContain('900 USDC を お店 0x3C44 ・・ 93BC に送る');
    for (const a of [SHOP, SHOP_TWIN]) expect(count(lines, a)).toBe(1);
  });
  // One more call that sends them something, even nothing, took the red and the warning off (found 2026-12-25).
  it.each<[string, () => Decoded, boolean]>([
    ['is sent something too', () => read(JPYC, multi(f('transfer', P2_TWIN, E18), f('approve', P2_TWIN, 5n * E18))), true],
    ['is sent nothing', () => read(JPYC, multi(f('transfer', P2_TWIN, 0n), f('approve', P2_TWIN, 5n * E18))), true],
    ['is paid', () => read(VAULT, multi(f('redeem', 900n * E18, P2_TWIN, ME), f('transfer', P2_TWIN, 1n))), true],
    ['is only sent something', () => read(JPYC, f('transfer', P2_TWIN, E18)), true],
    ['by what somebody else carries out', () => carried(USDC, multi(f('transfer', P2_TWIN, 0n), f('approve', P2_TWIN, 5n * E18))), false],
  ])('one that only looks like Permit2, and %s: red, with the warning', async (_name, of, isTransaction) => {
    const lines = bodyOf((await drawn(of(), isTransaction)).closed);
    expect(lines.filter((l) => l === LINE)).toHaveLength(1);
    expect(lines).toContain('Permit2（トークンの許可をあずかる仕組み）');
    expect(lines).toContain('スワイプで許可する');
    expect(count(lines, P2_TWIN)).toBe(1);
  });
  const FIRST_TIME = 'はじめて送る相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。';
  it.each<[string, () => Decoded]>([
    ['an allowance', () => read(JPYC, multi(f('transfer', THIEF, 100n * E18), f('approve', THIEF, MAX), f('approve', SHOP_TWIN, 900n * E18)))],
    ['a right', () => read(VAULT, multi(f('transfer', THIEF, 100n * E18), f('setAuthorization', THIEF, true), f('setAuthorization', ROUTER, true)))],
  ])('that one is sent something for the first time is said of them, not of whoever else gets %s', async (_name, of) => {
    const lines = bodyOf((await drawn(of(), true)).closed);
    expect(lines.filter((l) => l === FIRST_TIME)).toHaveLength(1);
    expect(lines[lines.indexOf(FIRST_TIME) - 1]).toBe(groupedLines(THIEF)[1]);
  });
  it('the warning is right under the one it is of, whoever else gets something', async () => {
    const lines = bodyOf((await drawn(read(JPYC, multi(f('transferFrom', ME, TWIN, E18), f('approve', TWIN, 500n * E18), f('approve', THIEF, 5n * E18))), true)).closed);
    expect(lines[lines.indexOf(LINE) - 1]).toBe(groupedLines(TWIN)[1]);
    expect(lines).toContain(THIEF);
  });
  it('in the sentence of what somebody else carries out one who only looks like the owner is whole, and the owner is there by name', async () => {
    const lines = bodyOf((await drawn(carried(JPYC, multi(f('transfer', THIEF, E18), f('transfer', TWIN, 288n * E18), f('approve', ME, 287n * E18))), false)).closed);
    const said = lines.join('\n');
    expect(said).toContain(`288 JPYC を ${TWIN} に送る`);
    expect(said).toContain('1 JPYC を 0xBAd0 ・・ 0Bad に送る');
    expect(said).toContain('287 JPYC まで、あなたのアカウント「Main」 0x7099 ・・ 79C8 が使えるようにする');
    expect(count(lines, ME)).toBe(1);
  });
  it('whoever gets something has a row, one whom the owner knows too: their name, and below it the address (D29)', async () => {
    const nfts = bodyOf((await drawn(read(COLLECTION, multi(f('safeTransferFrom', ME, ME, 41n), f('safeTransferFrom', ME, SHOP, 59n))), true)).closed);
    expect(nfts.slice(0, 4)).toEqual(['NFT（59 番） を送りますか？', '送り先', 'お店', SHOP]);
    const moved = bodyOf((await drawn(read(JPYC, multi(f('transferFrom', ME, SECOND, 4000n * E18), f('transferFrom', ME, SHOP, 3999n * E18))), true)).closed);
    expect(moved.slice(1, 7)).toEqual(['送り先', '貯金', SECOND, '送り先', 'お店', SHOP]);
    // Another account of the owner's has its name there as well, and once くわしく見る is open.
    const own = await drawn(read(JPYC, f('approve', SECOND, 5n * E18)), true);
    for (const lines of [own.closed, own.open]) expect(bodyOf(lines).slice(1, 4)).toEqual(['使えるようになる相手', '貯金', SECOND]);
  });
  it('that nobody can say how much, once: of a payout, and of the contract that is handed over with it', async () => {
    const { closed, open } = await drawn(read(SERVICE, multi(f('redeem', 5n * E18, THIEF, ME), f('transferOwnership', THIEF))), true);
    expect([twice(closed), twice(open)]).toEqual([[], []]);
  });
});

it('a token let go once by an order of a site: that who gets what is not read', async () => {
  const LINES = 'だれが何を受け取るのかは読めません。';
  const once = (witness: boolean) =>
    signed(
      PERMIT2,
      {
        [witness ? 'PermitWitnessTransferFrom' : 'PermitTransferFrom']: `TokenPermissions permitted, address spender, uint256 nonce, uint256 deadline${witness ? ', Order witness' : ''}`,
        TokenPermissions: 'address token, uint256 amount',
        ...(witness ? { Order: 'address swapper, address recipient' } : null),
      },
      { permitted: { token: USDC, amount: '100000000' }, spender: ROUTER, nonce: '0', deadline: SOON.toString(), ...(witness ? { witness: { swapper: ME, recipient: TWIN } } : null) },
    );
  expect((await drawn(once(true), false)).closed).toContain(LINES);
  expect((await drawn(once(false), false)).closed.join()).not.toContain(LINES);
});

it('an allowance up to a limit to anybody else stays blue', async () => {
  expect((await drawn(read(JPYC, f('approve', ROUTER, 500n * E18)), true)).closed).toContain('スワイプで実行する');
});
