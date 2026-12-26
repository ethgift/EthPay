/**
 * The question after the swipe (src/wallet/requestFlow.ts) says the same as the sheet it comes after, of a lasting right
 * (the owner's decisions D7 and D8 of 2026-12-24): that what is deposited is thrown away, and who can take it, apart from
 * who gets something else by the same transaction.
 */
import { act } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi, zeroAddress, type Hex } from 'viem';

import type { Decoded } from '@/core/decode/decode';
import type { StepView } from '@/core/extensions/describe';
import { drawn, E18, f, JPYC, MAX, ME, multi, PORTAL, read, requestOf, SERVICE, sheet, USDC, WETH, wordsNow } from '@/test/drawRequest';
import { renderWithTheme } from '@/test/render';
import { COMET, has, nobodySays } from '@/test/requestMocks';
import { swipeToConfirm } from '@/test/swipe';
import type { Deposits } from '@/wallet/holdings';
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
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const OTHER = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const TAKE = f('setAuthorization', WHO, true);

const words = async (d: Decoded) => (await drawn(d, true, { kind: 'unknown' })).closed.join('\n');
const question = (d: Decoded) => confirmation({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME }).question;

it.each<[string, Hex]>([
  ['a lock (UNCX)', encodeFunctionData({ abi: parseAbi(['function transferLockOwnership(address token, uint256 index, uint256 lock, address to)']), args: [JPYC, 0n, 5n, zeroAddress] })],
  ['a wallet of the oldest kind', encodeFunctionData({ abi: parseAbi(['function changeOwner(address owner, address to)']), args: [ME, zeroAddress] })],
])('%s given to nobody: both say that it is thrown away', async (_name, data) => {
  const d = read(SERVICE, data);
  expect(await words(d)).toContain('を捨てますか？');
  expect(question(d)).toBe('預けてある分を捨てます。');
});

it('one can take what is deposited, and somebody else is paid the rewards: told apart in both', async () => {
  const d = read(SERVICE, multi(f('setClaimerFor', OTHER), TAKE));
  // (The site put who is paid the rewards first; who can take it all is first on the sheet.)
  expect(await words(d)).toMatch(/使えるようになる相手\n0x3C44[^]*新しい受け取り先\n0x90F7/);
  expect(question(d)).toBe('預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。ほかの操作もいっしょに実行します。');
});

it('one can move tokens that the call names, up to a limit of each (1inch): both say how much', async () => {
  const d = read(SERVICE, f('ship', WHO, '0x', [USDC, WETH], [100_000_000n, E18]));
  expect(await words(d)).toContain('あなたの\n100 USDC と 1 WETH\nの送金許可を相手に与えますか？');
  expect(question(d)).toBe('100 USDC と 1 WETH まで、0x3C44…93BC が使える許可を出します。');
});

it('one can take what is deposited on Base: named in both', async () => {
  const d = read(PORTAL, f('depositTransaction', SERVICE, E18, 100_000n, false, TAKE));
  expect(await words(d)).toMatch(/使えるようになる相手\n0x3C44/);
  expect(question(d)).toBe('Base にあるあなたのお金やトークンを動かす操作をします。相手は 0x3C44…93BC です。');
});

/**
 * An allowance of everything at a market of Compound III is the right to take out what lies there (D7). Only the servers
 * tell that it is a market, not the request's own data: the sheet hands the browser the request as it spoke of it.
 */
describe('an allowance of everything, at a market of Compound III', () => {
  const ALL = f('approve', WHO, MAX);
  const LIES: Deposits = { kind: 'known', amounts: [{ symbol: 'WETH', decimals: 18, amount: 32n * 10n ** 17n }], unnamed: 0 };
  /** The sheet's words, and what the browser asks after the swipe with what the sheet handed it. */
  async function swiped(d: Decoded, deposits: Deposits) {
    Object.assign(has, nobodySays(), { markets: new Set([COMET.toLowerCase()]), deposits });
    const onApprove = jest.fn();
    await renderWithTheme(sheet(requestOf(d, true, { kind: 'unknown' }), 1, { onApprove }));
    await act(async () => {});
    const said = wordsNow().join('\n');
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    const opts = onApprove.mock.calls[0]?.[0] as { said?: SheetSaid; saw?: SheetSaw };
    return { said, opts, asked: confirmation({ decoded: d, ...opts, isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME }) };
  }
  it.each<[string, Decoded, Deposits, string?]>([
    ['alone', read(COMET, ALL), LIES],
    ['it is one, and no more could be read', read(COMET, ALL), { kind: 'unknown', market: true }],
    ['in a multicall', read(COMET, multi(f('claim'), ALL)), LIES, 'ほかの操作もいっしょに実行します。'],
  ])('both speak of what is deposited: %s', async (_name, d, deposits, more = '') => {
    const { said, opts, asked } = await swiped(d, deposits);
    expect(said).toMatch(/の引き出し許可を相手に与えますか？[^]*0x3C44/);
    expect(asked).toEqual({ ask: true, question: `預けてある分などを、0x3C44…93BC がいつでも引き出せる許可を出します。${more}` });
    // The colour (it took 「スワイプで許可する」), and what is signed, go by the request as it is.
    expect(JSON.stringify(opts.said?.asRead, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v))).toContain('"redFlag":"right"');
  });
  it.each<[string, Decoded, string]>([
    ['no market', read(JPYC, ALL), 'JPYC を全部、0x3C44…93BC が使える許可を出します。'],
    ['one of which nobody said it', read(COMET, ALL), 'cUSDCv3（未登録のトークン） を全部、0x3C44…93BC が使える許可を出します。'],
  ])('%s: the allowance of a token, in both', async (_name, d, question) => {
    const { said, opts, asked } = await swiped(d, { kind: 'unknown' });
    expect(said).toContain('の送金許可を相手に与えますか？');
    expect(opts.said ?? {}).not.toHaveProperty('asRead');
    expect(asked.question).toBe(question);
  });
});

/**
 * An extension's step: its sheet hands a screen reader the very question that its run asks after the swipe
 * (extensionRun.ts), which knows neither the account nor what the sheet read.
 */
describe("an extension's step", () => {
  const view = { step: [1, 1], label: null, contract: { address: SERVICE, name: null, standing: 'exact' }, functionName: 'run', signature: 'run()', args: [], raw: [], fixed: [], allowanceTo: null, value: null, values: [] } as unknown as StepView;
  const TWIN = getAddress('0x70990000000000000000000000000000000079c8');
  it.each<[string, Decoded]>([
    ['a send', read(JPYC, f('transfer', WHO, 5n * E18))],
    ['a send of a token that is not listed', read(SERVICE, f('transfer', WHO, 5n))],
    ['a send and more in one', read(JPYC, multi(f('transfer', WHO, 5n * E18), f('claim')))],
    ['an allowance of a token that is not listed', read(SERVICE, multi(f('approve', WHO, 5n), f('claim')))],
    ['an allowance to one who only looks like the owner', read(JPYC, f('approve', TWIN, 5n * E18))],
    ['a payout', read(SERVICE, f('withdraw', USDC, 5n, WHO))],
    ['a contract handed over', read(SERVICE, multi(f('claim'), f('transferOwnership', WHO)))],
    ['an ordinary call', read(SERVICE, f('claim'))],
  ])('%s: asked as its run asks', async (_name, d) => {
    mockAsked.last = null;
    await drawn(d, true, undefined, { host: '', signer: undefined, extension: { name: '整理', view, simulation: { kind: 'moves', out: [], in: [] } } });
    const own = confirmation({ decoded: d, step: 'caution', isTransaction: true, networkId: 'ethereum', plain: 'レシピ「整理」を実行します。' }).question;
    expect(mockAsked.last).toBe(own);
  });
});
