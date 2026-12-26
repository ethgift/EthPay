/**
 * D22 (the owner's decision of 2026-12-25): how much a site takes as its fee is on the sheet of its transaction. The share
 * stands in the call (decode/payee.ts, siteFeeOf); what it comes to is what those have more of who take it, when the
 * request is tried. Played nodes (fakeNode.ts), made-up contracts; nothing is sent.
 */
import { getAddress, toHex, zeroAddress, type Address } from 'viem';

import { batchLog, fakeNode, moveCoin, moveToken, nftLog, numberedLog, singleLog, transferLog, type Chain, type Does, type Log, type Token } from '../__fixtures__/fakeNode';
import { readTrial, worseThan, worstOf, type Flow, type Known, type Trial, type TrialOptions } from '../trial';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const at = (n: number): Address => getAddress(toHex(0xc0de0000 + n, { size: 20 }));
const [SITE, USDC, WETH, ODD, SERVICE, OTHER] = [1, 2, 3, 4, 5, 6].map(at);
const low = (a: string) => a.toLowerCase();
const ETHER = 10n ** 18n;
const KNOWN: Record<string, Known> = { [low(USDC)]: { symbol: 'USDC', decimals: 6 }, [low(WETH)]: { symbol: 'WETH', decimals: 18 } };
const call = { from: ME, to: SITE, value: 0n, data: '0x12345678' } as const;
const chain = (): Chain => ({
  coin: { [low(ME)]: 10n * ETHER, [low(SITE)]: 1_000n * ETHER, [low(SERVICE)]: 7n * ETHER },
  tokens: Object.fromEntries([USDC, WETH, ODD].map((a, i): [string, Token] => [low(a), { held: { [low(ME)]: 10n ** 20n, [low(SITE)]: 10n ** 30n, [low(SERVICE)]: 60_000n }, symbol: ['USDC', 'WETH', 'ODD'][i], decimals: [6, 18, 18][i] }])),
});
const eth = (amount: bigint): Flow => ({ token: null, amount, symbol: 'ETH', decimals: 18, listed: true });
const usdc = (amount: bigint): Flow => ({ token: USDC, amount, symbol: 'USDC', decimals: 6, listed: true });
const weth = (amount: bigint): Flow => ({ token: WETH, amount, symbol: 'WETH', decimals: 18, listed: true });

const wraps = (token: string) => token === low(WETH);
const tried = (does: Does, fees?: TrialOptions['fees'], takesFee = true, start = chain()): Promise<Trial> =>
  readTrial(fakeNode(start, does, { takesFee }).client, call, { coin: { symbol: 'ETH', decimals: 18 }, knows: (token) => KNOWN[token], wraps, gas: 1n << 24n, fees });
/** Hundredths of a percent of the trade, in all, for these, of these. */
const takes = (bips: bigint, to: Address[], of: Address[]): TrialOptions['fees'] => ({ share: bips * 10n ** 14n, to, of });
const feeOf = async (does: Does, fees?: TrialOptions['fees'], takesFee?: boolean): Promise<Flow[] | undefined> => {
  const t = await tried(does, fees, takesFee);
  if (t.kind !== 'seen') throw new Error(t.kind);
  return t.fee;
};

/** 100 USDC paid, of which the site keeps a part. */
const pay = (now: Parameters<Does>[0]) => moveToken(now, USDC, ME, SITE, 100_000000n);

describe('D22: how much the fee comes to', () => {
  it.each([true, false])('the coin (a node that takes the fee of the trial: %s)', async (takesFee) => {
    const does: Does = (now) => {
      const log = pay(now);
      moveCoin(now, SITE, SERVICE, ETHER / 400n);
      moveCoin(now, SITE, ME, ETHER - ETHER / 400n);
      return [log];
    };
    const t = await tried(does, takes(25n, [SERVICE], [zeroAddress]), takesFee);
    // What they had before is not theirs from this.
    expect(t).toEqual({ kind: 'seen', out: [usdc(100_000000n)], in: [eth(ETHER - ETHER / 400n)], nftsOut: [], nftsIn: [], fee: [eth(ETHER / 400n)] });
  });

  it('a token the wallet knows, in its own name and decimals', async () => {
    expect(await feeOf((now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 250_000n)], takes(25n, [SERVICE], [USDC]))).toEqual([usdc(250_000n)]);
    // Named in small letters by the call, or not.
    expect(await feeOf((now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 250_000n)], takes(25n, [low(SERVICE) as Address], [low(USDC) as Address]))).toEqual([{ ...usdc(250_000n), token: low(USDC) }]);
  });

  it('several takers together', async () => {
    // A tenth of a percent and a twentieth of what is paid.
    const does: Does = (now) => {
      const logs = [pay(now), moveToken(now, USDC, SITE, SERVICE, 100_000n), moveToken(now, USDC, SITE, OTHER, 50_000n)];
      moveCoin(now, SITE, ME, ETHER);
      return logs;
    };
    expect(await feeOf(does, takes(15n, [SERVICE, OTHER], [USDC]))).toEqual([usdc(150_000n)]);
    // The call's share is of what the others have left, and so a little less than what they come to when added up; no more than that.
    const less = (off: bigint): TrialOptions['fees'] => ({ share: 15n * 10n ** 14n - off, to: [SERVICE, OTHER], of: [USDC] });
    expect(await feeOf(does, less(3n * 10n ** 9n))).toEqual([usdc(150_000n)]);
    expect(await feeOf(does, less(10n ** 14n))).toBeUndefined();
    // One that takes nothing of it is said by the others' (the call can name a share of 0 for them).
    expect(await feeOf(does, takes(15n, [SERVICE, OTHER, at(7)], [USDC]))).toEqual([usdc(150_000n)]);
  });

  // What the sheet cannot say as an amount may be what the trade is for: of an NFT for 100 USDC, 0.25 of them is no share of it (audit A4-J280).
  it('nothing beside something else that goes or comes', async () => {
    const [fees, NFTS] = [takes(25n, [SERVICE], [USDC]), at(8)];
    const with_ = async (log?: (now: Chain) => Log, says?: Token['says']) => {
      const start = chain();
      if (says) start.tokens[low(ODD)].says = says;
      const t = await tried((now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 250_000n), ...(log ? [log(now)] : [])], fees, true, start);
      if (t.kind !== 'seen') throw new Error(t.kind);
      return t;
    };
    expect((await with_()).fee).toEqual([usdc(250_000n)]);
    const logs: Log[] = [nftLog(NFTS, SITE, ME, 7n), nftLog(NFTS, ME, SITE, 7n), singleLog(NFTS, SITE, ME, 7n, 1n), batchLog(NFTS, ME, SITE, [7n, 8n], [1n, 2n]), numberedLog(NFTS, SITE, ME, 7n, 5n)];
    for (const log of logs) expect((await with_(() => log)).fee).toBeUndefined();
    // A token whose balance nobody can read; and what the owner owes from now on.
    const mute = await with_((now) => moveToken(now, ODD, SITE, ME, 5n), (data) => (data.startsWith('0x70a08231') ? 'reverts' : undefined));
    expect([mute.more, mute.fee]).toEqual([true, undefined]);
    const lent = await with_((now) => moveToken(now, ODD, SITE, ME, 5n), (data) => ({ '0xb9a7b622': toHex(3, { size: 32 }), '0x6bd76d24': toHex(0, { size: 32 }) })[data.slice(0, 10)]);
    expect([lent.owed?.length, lent.fee]).toEqual([1, undefined]);
    // An NFT that only goes from one of them to the other is nothing of the owner's.
    expect((await with_(() => nftLog(NFTS, SITE, SERVICE, 7n))).fee).toEqual([usdc(250_000n)]);
    // Nor is there a share of what a token only says about itself.
    expect((await with_(() => transferLog(ODD, SITE, OTHER, 5n))).fee).toEqual([usdc(250_000n)]);
  });

  it('of two kinds of money nothing: a speck of the one would stand for all of the other', async () => {
    // 100 USDC for 1 ETH: 1 % of what is paid goes to them and on to somebody else but for a unit; of a speck of the coin they keep a ten-thousandth.
    const speck = 10n ** 12n;
    const both = (goesOn: bigint): Does => (now) => {
      const logs = [pay(now), moveToken(now, USDC, SITE, SERVICE, 990_000n), ...(goesOn ? [moveToken(now, USDC, SERVICE, OTHER, goesOn)] : [])];
      moveCoin(now, SITE, SERVICE, speck / 10_000n);
      moveCoin(now, SITE, ME, speck - speck / 10_000n);
      return logs;
    };
    for (const goesOn of [989_999n, 0n]) expect(await feeOf(both(goesOn), takes(100n, [SERVICE], [USDC, zeroAddress]))).toBeUndefined();
    // Of each alone it is said, where that is all that is taken: here of what is paid.
    expect(await feeOf((now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 1_000_000n)], takes(100n, [SERVICE], [USDC]))).toEqual([usdc(1_000_000n)]);
  });

  it('nothing where another kind of money comes, or goes, on the side that the fee is held against', async () => {
    // 1,000 USDC buy WETH, of which 1 % is taken and passed on; a hundredth of a unit of USDC comes back, bought with a speck.
    const buys = (more: (now: Parameters<Does>[0]) => ReturnType<typeof moveToken>[]): Does => (now) => {
      const logs = [moveToken(now, USDC, ME, SITE, 1_000_000000n), moveToken(now, WETH, SITE, SERVICE, ETHER / 100n), ...more(now), moveToken(now, WETH, SITE, ME, (99n * ETHER) / 100n)];
      return logs;
    };
    const of = (token: Address) => takes(100n, [SERVICE], [token]);
    expect(await feeOf(buys(() => []), of(WETH))).toEqual([weth(ETHER / 100n)]);
    // A token that the wallet does not know comes in as well: what is a hundredth of all that is bought?
    expect(await feeOf(buys((now) => [moveToken(now, ODD, SITE, ME, 5n)]), of(WETH))).toBeUndefined();
    // Another goes out as well: the fee is of what comes in, and that is said.
    expect(await feeOf(buys((now) => [moveToken(now, ODD, ME, SITE, 5n)]), of(WETH))).toEqual([weth(ETHER / 100n)]);
    // Of what goes out, with another going besides.
    const pays = (also: bigint): Does => (now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 1_000_000n), ...(also ? [moveToken(now, ODD, ME, SITE, also)] : []), moveToken(now, WETH, SITE, ME, ETHER)];
    expect(await feeOf(pays(0n), of(USDC))).toEqual([usdc(1_000_000n)]);
    expect(await feeOf(pays(5n), of(USDC))).toBeUndefined();
  });

  it('a rest of the coin that is sent back is no other money that comes in', async () => {
    // Paid with the coin for an exact amount: 2 ETH go along, half of one comes back; 1 % of what is bought is taken.
    const does = (back: bigint): Does => (now) => {
      moveCoin(now, ME, SITE, 2n * ETHER);
      const logs = [moveToken(now, USDC, SITE, SERVICE, 10_000000n), moveToken(now, USDC, SITE, ME, 990_000000n)];
      moveCoin(now, SITE, ME, back);
      return logs;
    };
    const one = takes(100n, [SERVICE], [USDC]);
    for (const back of [0n, ETHER / 2n]) expect(await feeOf(does(back), one)).toEqual([usdc(10_000000n)]);
    // More of it comes than went.
    expect(await feeOf(does(3n * ETHER), one)).toBeUndefined();
  });

  it('the wrapped coin and the coin are the same money', async () => {
    // Sold for WETH, of which a share is taken, and the rest given as the coin.
    const does: Does = (now) => {
      const logs = [pay(now), moveToken(now, WETH, SITE, SERVICE, ETHER / 400n)];
      moveCoin(now, SITE, ME, ETHER - ETHER / 400n);
      return logs;
    };
    expect(await feeOf(does, takes(25n, [SERVICE], [WETH]))).toEqual([weth(ETHER / 400n)]);
  });

  it('is not asked for: nothing is said, and no more is read', async () => {
    const node = fakeNode(chain(), (now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 1n)]);
    const t = await readTrial(node.client, call, { coin: { symbol: 'ETH', decimals: 18 }, knows: (token) => KNOWN[token] });
    expect(t).not.toHaveProperty('fee');
    expect(JSON.stringify(node.asked)).not.toContain(low(SERVICE).slice(2));
  });

  it('nothing where the rest would look like all of it: the share alone says it then', async () => {
    const keeps = (left: bigint): Does => (now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 1_000_000n), ...(left < 1_000_000n ? [moveToken(now, USDC, SERVICE, OTHER, 1_000_000n - left)] : [])];
    const one = takes(100n, [SERVICE], [USDC]);
    expect(await feeOf(keeps(1_000_000n), one)).toEqual([usdc(1_000_000n)]);
    // Passed on at once: all of it, most of it, a tenth of it.
    for (const left of [0n, 1n, 1_000n, 900_000n]) expect(await feeOf(keeps(left), one)).toBeUndefined();
    // A unit less for the rounding is still all of it.
    expect(await feeOf(keeps(999_999n), one)).toEqual([usdc(999_999n)]);
    // Taken out of what they had: they have nothing more.
    expect(await feeOf((now) => [pay(now), moveToken(now, USDC, SERVICE, SITE, 3n)], one)).toBeUndefined();
    // They paid some in, and got it back with the fee: what they have more of is less than that.
    expect(await feeOf((now) => [pay(now), moveToken(now, USDC, SERVICE, SITE, 50_000n), moveToken(now, USDC, SITE, SERVICE, 1_000_000n)], one)).toBeUndefined();
  });

  it('nothing where they have more than their share: they are paid something besides, and that is no fee', async () => {
    const one = takes(25n, [SERVICE], [USDC]);
    const gets = (amount: bigint): Does => (now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, amount)];
    expect(await feeOf(gets(250_000n), one)).toEqual([usdc(250_000n)]);
    // Two units more for the rounding, but not a tenth of it, nor all that was paid: a pool that the rest is swapped in.
    expect(await feeOf(gets(250_002n), one)).toEqual([usdc(250_002n)]);
    for (const amount of [275_000n, 1_000_000n, 100_000000n]) expect(await feeOf(gets(amount), one)).toBeUndefined();
  });

  it('of what comes in, the whole is what comes to the owner with what was taken of it', async () => {
    // 1 % of 1,000 USDC, 990 to the owner; and the same with most of it passed on, which leaves the owner a speck.
    const buys = (back: bigint, kept: bigint): Does => (now) => [moveToken(now, WETH, ME, SITE, ETHER), moveToken(now, USDC, SITE, SERVICE, kept), moveToken(now, USDC, SITE, ME, back)];
    const one = takes(100n, [SERVICE], [USDC]);
    expect(await feeOf(buys(990_000000n, 10_000000n), one)).toEqual([usdc(10_000000n)]);
    // Swapped on but for one USDC: neither the hundredth of that nor all that was taken is a hundredth of what is seen here.
    for (const kept of [10_000n, 10_000000n]) expect(await feeOf(buys(1_000000n, kept), one)).toBeUndefined();
    // Half of it all, of which they pass on a part.
    const half = takes(5_000n, [SERVICE], [USDC]);
    expect(await feeOf(buys(500_000000n, 500_000000n), half)).toEqual([usdc(500_000000n)]);
    for (const kept of [450_000000n, 252_500000n]) expect(await feeOf(buys(500_000000n, kept), half)).toBeUndefined();
  });

  it('taken one after the other, each of what the last has left, or a trace less by the token itself: said all the same', async () => {
    // Half a percent of 100 USDC, and half a percent of the 99.5 that are left; and a token that takes a five-thousandth of every transfer itself.
    const does: Does = (now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 500_000n), moveToken(now, USDC, SITE, OTHER, 497_500n)];
    expect(await feeOf(does, takes(100n, [SERVICE, OTHER], [USDC]))).toEqual([usdc(997_500n)]);
    expect(await feeOf((now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 249_900n)], takes(25n, [SERVICE], [USDC]))).toEqual([usdc(249_900n)]);
    // Two of 2.5 %, and past that no more than two of 2.5 % fall short.
    const big: Does = (now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 2_500_000n), moveToken(now, USDC, SITE, OTHER, 2_437_500n)];
    expect(await feeOf(big, takes(500n, [SERVICE, OTHER], [USDC]))).toEqual([usdc(4_937_500n)]);
    const huge: Does = (now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 25_000_000n), moveToken(now, USDC, SITE, OTHER, 18_750_000n)];
    expect(await feeOf(huge, takes(5_000n, [SERVICE, OTHER], [USDC]))).toBeUndefined();
  });

  it('the coin passed on but for a trace of it; and of two tokens nothing', async () => {
    const does = (left: bigint): Does => (now) => {
      const logs = [pay(now), moveToken(now, USDC, SITE, SERVICE, 1_000_000n)];
      moveCoin(now, SITE, SERVICE, ETHER / 100n);
      moveCoin(now, SERVICE, OTHER, ETHER / 100n - left);
      moveCoin(now, SITE, ME, ETHER - ETHER / 100n);
      return logs;
    };
    expect(await feeOf(does(1n), takes(100n, [SERVICE], [zeroAddress]))).toBeUndefined();
    expect(await feeOf(does(ETHER / 100n), takes(100n, [SERVICE], [zeroAddress]))).toEqual([eth(ETHER / 100n)]);
    for (const left of [0n, ETHER / 100n]) expect(await feeOf(does(left), takes(200n, [SERVICE], [USDC, zeroAddress]))).toBeUndefined();
  });

  it('nothing of a token that the wallet does not know, nor of one that is only on its way through the trade', async () => {
    const both: Does = (now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 1_000_000n), moveToken(now, ODD, SITE, SERVICE, 10n ** 24n)];
    expect(await feeOf(both, takes(100n, [SERVICE], [USDC, ODD]))).toBeUndefined();
    // Nothing tells what part of the trade it is.
    const between: Does = (now) => [pay(now), moveToken(now, WETH, SITE, SERVICE, ETHER)];
    expect(await feeOf(between, takes(100n, [SERVICE], [WETH]))).toBeUndefined();
  });

  it('nothing where the call names no share', async () => {
    expect(await feeOf((now) => [pay(now), moveToken(now, USDC, SITE, SERVICE, 1n)], takes(0n, [SERVICE], [USDC]))).toBeUndefined();
  });

  it('a call that would fail says nothing of it', async () => {
    expect(await tried(() => 'reverts', takes(100n, [SERVICE], [zeroAddress]))).toEqual({ kind: 'fails' });
  });

  it('of two servers what both say, the larger; nothing where one says it alone; and a fee that has changed is no reason to ask again', () => {
    const said = (fee?: Flow[]): Trial => ({ kind: 'seen', out: [usdc(100n)], in: [], nftsOut: [], nftsIn: [], ...(fee ? { fee } : null) });
    const both = (a: Flow[] | undefined, b: Flow[] | undefined, is?: Flow[]) => {
      expect(worstOf(said(a), said(b))).toEqual(said(is));
      expect(worstOf(said(b), said(a))).toEqual(said(is));
    };
    both([usdc(100n)], [usdc(100n)], [usdc(100n)]);
    both([usdc(100n)], [usdc(99n)], [usdc(100n)]);
    both([eth(1_000n), usdc(500n)], [eth(1_001n), usdc(499n)], [eth(1_001n), usdc(500n)]);
    // Over a hundredth apart, in one of them; or of another token.
    both([usdc(100n)], [usdc(98n)]);
    both([eth(1_000n), usdc(500n)], [eth(1_000n), usdc(400n)]);
    both([weth(3n)], [eth(3n)]);
    both([eth(3n), usdc(5n)], [eth(3n)]);
    both(undefined, [weth(3n)]);
    // One that could not try it says nothing of it either way.
    for (const other of [{ kind: 'fails' }, { kind: 'unknown' }] as const) expect(worstOf(other, said([weth(3n)]))).toEqual(said([weth(3n)]));
    expect(worseThan(said([usdc(9n)]), said([usdc(1n)]))).toBe(false);
  });
});
