/**
 * An allowance of 0 takes back the one before it, and the sheet says so: it had told it as giving one (「0 USDC まで使う
 * 許可を出しますか？」, 「使えるようになる相手」), with a field to give more, and in red by Permit2 (a review of D8, 2026-12-24;
 * 311 of the 510 approve calls in 94 blocks were of 0). Blue, as the owner decided of a signature on 2026-12-09 (D38).
 * What is not sure to be one is told as before: 0 is the number of an NFT too.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, type Address } from 'viem';

import type { Decoded } from '@/core/decode/decode';
import type { StepView } from '@/core/extensions/describe';
import { setLanguage } from '@/i18n';
import { bodyOf, BROKEN, carried, detailsOf, drawn, f, MAX, multi, openDetails, permit, permit2Abi, PERMIT2, permitBatch, permitSingle, PORTAL, read, requestOf, SERVICE, sheet, SOON, THIEF, USDC, WETH, wordsNow } from '@/test/drawRequest';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { BASE_USDC, COLLECTION, FAKE_USDC, has, nobodySays, VAULT } from '@/test/requestMocks';
import { confirmQuestion, type SheetSaid } from '@/wallet/requestFlow';

import { ARM_MS } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

const RED = 'スワイプで許可する';
const BLUE = 'スワイプで実行する';
const SIGN = 'スワイプで署名する';
const WHO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const TO = ['使えるようになる相手', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'];
const UNTIL = '2027年1月1日 00:00';
const M = 10n ** 6n;
const back = f('approve', WHO, 0n);
const by2 = (token: Address, amount: bigint) => encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [token, WHO, amount, Number(SOON)] });

beforeEach(() => void Object.assign(has, nobodySays()));
afterEach(() => act(async () => setLanguage('ja')));

describe('asked as what it is, blue, and with nothing else on the sheet', () => {
  it.each<[string, Decoded, boolean, string, string, [string, string][]]>([
    ['the token’s own', read(USDC, back), true, 'USDC の許可を取り消しますか？', BLUE, [['相手', WHO], ['トークン', USDC]]],
    ['of a token the wallet does not list', read(VAULT, back), true, 'steakUSDC の許可を取り消しますか？', BLUE, [['相手', WHO], ['トークン', VAULT]]],
    ['of one that calls itself like a known one', read(FAKE_USDC, back), true, '「USDC」と名乗る別のトークン の許可を取り消しますか？', BLUE, [['相手', WHO], ['トークン', FAKE_USDC]]],
    ['Permit2’s: when it would end is no matter', read(PERMIT2, by2(USDC, 0n)), true, 'USDC の許可を取り消しますか？', BLUE, [['相手', WHO], ['トークン', USDC], ['しくみ', 'Permit2']]],
    ['the only call of a multicall', read(USDC, multi(back)), true, 'USDC の許可を取り消しますか？', BLUE, [['相手', USDC], ['操作 1', `approve ${WHO} 0 USDC`]]],
    ['a signature', permit(USDC, WHO, 0n), false, 'このサイトへの\nUSDC の許可を取り消す\n署名をしますか？', SIGN, [['相手', WHO], ['トークン', USDC], ['署名を使える期限', UNTIL]]],
    ['a signature for Permit2', permitSingle(WHO, [USDC, 0n]), false, 'このサイトへの\nUSDC の許可を取り消す\n署名をしますか？', SIGN, [['相手', WHO], ['トークン', USDC], ['署名を使える期限', UNTIL]]],
    ['one for several tokens', permitBatch(WHO, [[USDC, 0n], [WETH, 0n]]), false, 'このサイトへの\n2 種類のトークン の許可を取り消す\n署名をしますか？', SIGN, [['相手', WHO], ['トークン 1', USDC], ['トークン 2', WETH], ['署名を使える期限', UNTIL]]],
  ])('%s', async (_name, d, isTransaction, title, swipe, rows) => {
    const x = await drawn(d, isTransaction);
    expect(bodyOf(x.closed)).toEqual([title, swipe]);
    expect(detailsOf(x).slice(0, rows.length)).toEqual(rows);
    // No field to give more, and no end of what is not given.
    expect(x.closed).toContain('くわしく見る');
    expect(x.open.join('\n')).not.toMatch(/許可する量|許可が終わる日|使えるようになる/);
    expect(has.asked).toEqual([]);
  });
  it('where the owner makes it one: 0 typed for an allowance', async () => {
    await renderWithTheme(sheet(requestOf(read(USDC, f('approve', WHO, 100n * M)), true)));
    await act(async () => {});
    await openDetails();
    const type = (amount: string) => act(async () => void fireEvent.changeText(screen.getAllByLabelText(/許可する量/)[0], amount));
    await type('0');
    expect(bodyOf(wordsNow())[0]).toBe('USDC の許可を取り消しますか？');
    // The field stays: it was a mistake, perhaps.
    await type('50');
    expect(bodyOf(wordsNow())[0]).toBe('このサイトに\n50 USDC まで使う許可を出しますか？');
  });
});

describe('beside other calls: a line of its own, and nobody who may use a token by it', () => {
  it('in a multicall: only who gets something is there', async () => {
    Object.assign(has, { balance: 1250n * M });
    const x = await drawn(read(USDC, multi(f('approve', THIEF, 0n), f('approve', WHO, MAX))), true);
    expect(bodyOf(x.closed).slice(0, 3)).toEqual(['あなたの\n1,250 USDC\nの送金許可を相手に与えますか？', ...TO]);
    expect(x.closed.join('\n')).not.toMatch(/0xBAd0/i);
  });
  it('carried out by someone else, and run on Base', async () => {
    const LEAD = '署名すると、ほかの人があなたの名前で、次の操作を実行できます：';
    expect(bodyOf((await drawn(carried(USDC, back), false)).closed)).toEqual(['このサイトに\nあなたの代わりの操作を任せますか？', `${LEAD}USDC の許可を取り消す`, RED]);
    const there = read(PORTAL, f('depositTransaction', BASE_USDC, 0n, 100000n, false, multi(back, f('transfer', THIEF, 5n * M))));
    expect(bodyOf((await drawn(there, true)).closed)).toContain('USDC の許可を取り消す');
  });
});

describe('not sure to be one: not told as one', () => {
  const NFT_OR_NOT = 'このコントラクトからは、トークンの名前や桁が読めないので、いくらかは分かりません。NFT そのものかもしれません。よく知らないサイトなら、ことわってください。';
  it.each<[string, Decoded, string[]]>([
    ['of an NFT: its number 0', read(COLLECTION, back), ['このサイトに\nNFT（0 番）を動かす許可を出しますか？', ...TO, 'この NFT を、このサイトがあなたの許可なく動かせるようになります。よく知らないサイトなら、ことわってください。', RED]],
    ['of a contract that is not read', read(BROKEN, back), ['このサイトに\n読めないトークンか NFTを動かす許可を出しますか？', ...TO, NFT_OR_NOT, RED]],
    // (A call like any other there that is not read: a check of 2026-12-25.)
    ['at a contract that only has Permit2’s function', read(SERVICE, by2(USDC, 0n)), ['このサイトの操作を実行しますか？', '中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。', 'いくら出ていくかは分かりません。', 'スワイプで実行する']],
  ])('%s', async (_name, d, lines) => {
    expect(bodyOf((await drawn(d, true)).closed)).toEqual(lines);
  });
  it('a signature: one token is not read, or only one of several is', async () => {
    const x = await drawn(permit(BROKEN, WHO, 0n), false);
    expect(bodyOf(x.closed)).toEqual(['このサイトへの\n読めないトークン の許可を取り消す\n署名をしますか？', 'このコントラクトからは、トークンの名前や桁が読めません。NFT そのものかもしれません。よく知らないサイトなら、ことわってください。', RED]);
    expect(detailsOf(x)).toContainEqual(['量', '0']);
    for (const rows of [[USDC, BROKEN], [BROKEN, USDC]] as const) {
      const several = await drawn(permitBatch(WHO, rows.map((t) => [t, 0n] as const)), false);
      expect(bodyOf(several.closed)).toEqual(['このサイトへの\n2 種類のトークン の許可を取り消す\n署名をしますか？', '中に、名前や桁を読めないものがあります。よく知らないサイトなら、ことわってください。', RED]);
      expect(detailsOf(several)).toContainEqual([`トークン ${rows.indexOf(BROKEN) + 1}`, `${BROKEN}\n量：0`]);
    }
  });
  it('in English its two sentences are set apart by a space (audit A4-L47)', async () => {
    await act(async () => setLanguage('en'));
    const { closed } = await drawn(permitBatch(WHO, [[BROKEN, 0n], [USDC, 0n]]), false);
    expect(closed).toContain('The name and decimals of one or more of the tokens can’t be read. If you don’t know this site well, decline.');
  });
  it('a signature that gives something in another row', async () => {
    const lines = bodyOf((await drawn(permitBatch(WHO, [[USDC, 0n], [WETH, 5n]]), false)).closed);
    expect([lines[0], ...lines.slice(1, 3), lines.at(-1)]).toEqual(['2 種類のトークンの\n引き出し権限を与える\n署名をしますか？', '引き出せるようになる相手', TO[1], RED]);
  });
});

describe('the question after the swipe says the same', () => {
  const asked = (d: Decoded, said?: SheetSaid) => confirmQuestion({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: '', said });
  const READ: SheetSaid = { read: [{ address: VAULT, name: { symbol: 'steakUSDC', decimals: 18, stranger: true } }] };
  it('of a token the wallet lists, and of one that the sheet has read', () => {
    for (const d of [read(USDC, back), read(PERMIT2, by2(USDC, 0n))]) expect(asked(d)).toBe('USDC の許可を取り消します。');
    expect(asked(read(VAULT, back), READ)).toBe('steakUSDC（未登録のトークン） の許可を取り消します。');
  });
  it('not of what is an NFT’s number, or may be one', () => {
    expect(asked(read(COLLECTION, back), { read: [{ address: COLLECTION, unread: 'nft' }] })).toBe('NFT（0 番） を、0x3C44…93BC が動かせる許可を出します。');
    expect(asked(read(BROKEN, back), { read: [{ address: BROKEN, unread: 'unknown' }] })).toBe('読めないトークンか NFT を、0x3C44…93BC が動かせる許可を出します。');
    expect(asked(read(COLLECTION, back))).toBe('未登録のトークン を、0x3C44…93BC が動かせる許可を出します。');
  });
  it('a signature too: of one token, and of several', () => {
    const signed = (d: Decoded, said?: SheetSaid) => confirmQuestion({ decoded: d, isTransaction: false, networkId: 'ethereum', plain: '', said });
    for (const d of [permit(USDC, WHO, 0n), permitSingle(WHO, [USDC, 0n])]) expect(signed(d)).toBe('USDC の許可を取り消す署名をします。');
    expect(signed(permit(VAULT, WHO, 0n), READ)).toBe('steakUSDC（未登録のトークン） の許可を取り消す署名をします。');
    expect(signed(permit(BROKEN, WHO, 0n), { read: [{ address: BROKEN, unread: 'unknown' }] })).toBe('読めないトークン の許可を取り消す署名をします。');
    expect(signed(permitBatch(WHO, [[USDC, 0n], [WETH, 0n]]))).toBe('2 種類のトークン の許可を取り消す署名をします。');
  });
  it('the sheet hands over to the browser what it has read of the token', async () => {
    const onApprove = jest.fn();
    await renderWithTheme(sheet(requestOf(read(VAULT, back), true), 1, { onApprove }));
    await act(async () => {});
    await swipeToConfirm(BLUE, { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ said: READ, saw: { told: true, alike: false, red: false } }));
  });
});

it('a step of an extension says it in its box, as before; blue by Permit2 too', async () => {
  for (const d of [read(USDC, back), read(PERMIT2, by2(USDC, 0n))]) {
    const view = { step: [1, 1], label: null, contract: { address: USDC, name: null, standing: 'exact' }, functionName: 'approve', signature: 'approve(address,uint256)', args: [], raw: [], fixed: [], allowanceTo: null, value: null, values: [] } as unknown as StepView;
    const { closed } = await drawn(d, true, undefined, { host: '', signer: undefined, extension: { name: '整理', view, simulation: { kind: 'moves', out: [], in: [] } } });
    expect(closed).toContain('前に出した許可を取り消します。');
    expect(closed).toContain(BLUE);
  }
});
