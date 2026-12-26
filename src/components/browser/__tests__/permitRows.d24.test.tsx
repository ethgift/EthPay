/**
 * くわしく見る of a signature that allows tokens (the owner's decision D24 of 2026-12-25): how much is there only where
 * neither the title nor the warning says it. Until then every one had it, as the bare number: 「120500000」 beside
 * 「120.5 USDC」 (audit A4-J217). Nothing of how much may be left out by that: each amount stands somewhere.
 */
import type { Address } from 'viem';

import { noLimit, type Decoded } from '@/core/decode/decode';
import { formatAmount } from '@/core/tokens/amount';
import { bodyOf, BROKEN, DAI, detailsOf, drawn, E18, JPYC, MAX, permit, permitBatch, PERMIT2, permitSingle, signed, SOON, THIEF, USDC, WETH } from '@/test/drawRequest';
import { COLLECTION, FAKE_USDC, has, nobodySays, VAULT } from '@/test/requestMocks';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

const M = 10n ** 6n;
type Row = readonly [Address, bigint];
/** Permit2's form that is used once: every row counts. */
const once = (...rows: Row[]): Decoded =>
  signed(
    PERMIT2,
    { PermitBatchTransferFrom: 'TokenPermissions[] permitted, address spender, uint256 nonce, uint256 deadline', TokenPermissions: 'address token, uint256 amount' },
    { permitted: rows.map(([token, amount]) => ({ token, amount: `${amount}` })), spender: THIEF, nonce: '0', deadline: `${SOON}` },
  );
const lasting = (...rows: Row[]): Decoded => permitBatch(THIEF, rows);
/** Its title, and what the details have of tokens and amounts. */
async function said(d: Decoded): Promise<{ closed: string[]; rows: [string, string][] }> {
  const x = await drawn(d, false);
  return { closed: bodyOf(x.closed), rows: detailsOf(x).filter(([k]) => /^(トークン|量)/.test(k)) };
}

beforeEach(() => void Object.assign(has, nobodySays(), { balance: 1250n * E18 }));

describe('one token', () => {
  it.each<[string, Decoded, string]>([
    ['up to an amount', permit(USDC, THIEF, 120_500_000n), '120.5 USDC'],
    ['all of it', permit(WETH, THIEF, MAX), '1,250 WETH'],
    ['by Permit2', permitSingle(THIEF, [USDC, 120_500_000n]), '120.5 USDC'],
    ['by Permit2, in a list', lasting([USDC, 120_500_000n]), '120.5 USDC'],
    ['one that the wallet does not list, read', permit(VAULT, THIEF, 5n * E18), '5 steakUSDC'],
    ['nothing: one is taken back', permit(USDC, THIEF, 0n), 'USDC の許可を取り消す'],
  ])('%s: the title says how much, the details which token', async (_name, d, title) => {
    const { closed, rows } = await said(d);
    expect(closed[0]).toContain(title);
    expect(rows).toEqual([['トークン', d.kind === 'permit' ? d.token : '']]);
  });
  it.each<[string, Address, bigint, string]>([
    ['not read', BROKEN, 9_000_000n, '9000000'],
    ['not read, all of it', BROKEN, MAX, '無制限'],
    ['an NFT’s contract', COLLECTION, 77n, '77'],
    ['one that calls itself like another', FAKE_USDC, 100n * M, '100000000'],
  ])('%s: no amount above, so the number is there', async (_name, token, amount, row) => {
    for (const d of [permit(token, THIEF, amount), permitSingle(THIEF, [token, amount > 2n ** 160n ? 2n ** 160n - 1n : amount])]) expect((await said(d)).rows).toEqual([['トークン', token], ['量', row]]);
  });
});

describe('several', () => {
  it('each once: the warning says how much of each, the details which they are', async () => {
    const { closed, rows } = await said(lasting([USDC, 5n * M], [WETH, 7n * E18], [JPYC, 2n ** 160n - 1n]));
    expect(closed[0]).toContain('3 種類のトークン');
    expect(closed).toContain('引き出せるようになる量：5 USDC、7 WETH');
    expect(closed).toContain('全部を引き出せるようになる：1,250 JPYC。これから入る分も同じです。');
    expect(rows).toEqual([['トークン 1', USDC], ['トークン 2', WETH], ['トークン 3', JPYC]]);
  });
  it('one of them with two rows: the largest is above, and each is there in its units', async () => {
    const { closed, rows } = await said(lasting([USDC, 5n * M], [WETH, 7n * E18], [USDC, 6_500_000n]));
    expect(closed.join('\n')).toMatch(/6\.5 USDC、7 WETH まで動かせます。/);
    expect(rows).toEqual([['トークン 1', `${USDC}\n量：5 USDC`], ['トークン 2', WETH], ['トークン 3', `${USDC}\n量：6.5 USDC`]]);
  });
  it('all of one token: the sum is the title', async () => {
    const { closed, rows } = await said(once([USDC, 5n * M], [USDC, 7n * M]));
    expect(closed[0]).toContain('12 USDC');
    expect(rows).toEqual([['トークン 1', `${USDC}\n量：5 USDC`], ['トークン 2', `${USDC}\n量：7 USDC`]]);
    expect((await said(lasting([USDC, 2n ** 160n - 1n], [USDC, 7n * M]))).rows).toEqual([['トークン 1', `${USDC}\n量：無制限`], ['トークン 2', `${USDC}\n量：7 USDC`]]);
  });
  it('nothing of one, and one that is not read: said there', async () => {
    const { closed, rows } = await said(lasting([USDC, 0n], [WETH, 7n * E18], [BROKEN, 9n], [FAKE_USDC, 5n]));
    expect(closed.join('\n')).toMatch(/、7 WETH まで動かせます。/);
    expect(closed).toContain('中に、名前や量を読めないトークンがあります。');
    expect(rows).toEqual([['トークン 1', `${USDC}\n量：0 USDC`], ['トークン 2', WETH], ['トークン 3', `${BROKEN}\n量：9`], ['トークン 4', `${FAKE_USDC}\n量：5`]]);
  });
});

/** Of any such signature: what every row lets go of is on the sheet, in words or as the number, and which token it is. */
it('leaves no amount out, whatever the rows are', async () => {
  let seed = 20261225;
  const next = (n: number): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
  // (Of the one that is not listed the sheet reads the name where it stands first.)
  const UNITS: Record<string, readonly [string, number]> = { [USDC]: ['USDC', 6], [WETH]: ['WETH', 18], [JPYC]: ['JPYC', 18], [DAI]: ['DAI', 18], [VAULT]: ['steakUSDC', 18] };
  const tokens = [USDC, USDC, WETH, JPYC, DAI, VAULT, FAKE_USDC, BROKEN, COLLECTION];
  const amounts = [0n, 1n, 1_234_567n, 120_500_000n, 7n * E18, 5000n * E18, 2n ** 160n - 1n];
  for (let i = 0; i < 50; i++) {
    const rows = Array.from({ length: 1 + next(5) }, (): Row => [tokens[next(tokens.length)], amounts[next(amounts.length)]]);
    const d = (next(2) ? once : lasting)(...rows);
    const drew = await drawn(d, false);
    const [above, details] = [bodyOf(drew.closed).join('\n'), detailsOf(drew)];
    const back = d.kind === 'permit' && !!d.revoke;
    for (const [n, [token, amount]] of rows.entries()) {
      const row = details.find(([k]) => k === (rows.length > 1 ? `トークン ${n + 1}` : 'トークン'))?.[1] ?? '';
      const there = rows.length > 1 ? row.split('\n量：')[1] : details.find(([k]) => k === '量')?.[1];
      const [symbol, decimals] = UNITS[token] ?? [];
      const all = noLimit(amount);
      const inRow = there !== undefined && (all ? ['無制限'] : [`${amount}`, ...(symbol ? [`${formatAmount(amount, decimals!, decimals!)} ${symbol}`] : [])]).includes(there);
      const saysIt = !!symbol && above.includes(all ? symbol : `${formatAmount(amount, decimals!, 6)} ${symbol}`);
      const isAbove = there === undefined && (back ? above.includes('許可を取り消す') : saysIt && rows.filter(([t]) => t === token).length === 1);
      expect([i, n, token, amount, row.startsWith(token), inRow || isAbove]).toEqual([i, n, token, amount, true, true]);
    }
  }
});
