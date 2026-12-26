/**
 * What a request's sheet has read of what the owner has (wallet/atStake.ts; the owner's decision D8 of 2026-12-24:
 * every request sheet says the amount it touches): what is asked for which request, and that it is asked once for each,
 * however often its object comes anew. The reading itself is holdings.d8.test.ts'.
 */
import { act, renderHook } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from 'viem';

import { NETWORKS, type Network } from '@/core/chain/networks';
import { decodeTransaction, decodeTypedData, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { forgetMajorTokens, majorTokens } from '@/core/tokens/majorList';
import { customToken } from '@/core/tokens/registry';

import { asItSays, asksOf, isTried, knownToken, MOST_READ, namesOn, NOTHING_READ, stakeFrom, useAtStake, withMarkets, type AtStake } from '../atStake';
import type { Amount, Deposits } from '../holdings';
import { allTokens, getTokenStore, NO_TOKEN_PREFS } from '../tokenState';
import { knownTokens } from '../trial';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

/** Every read that was asked for, and who waits for it. */
type Answer = bigint | Deposits | Omit<Amount, 'amount'> | null;
const mockReads: { what: string; answer: (a: Answer) => void; fail: () => void }[] = [];
jest.mock('@/wallet/holdings', () => {
  const read = (what: string) => new Promise((resolve, reject) => mockReads.push({ what, answer: resolve as never, fail: () => reject(new Error('no answer')) }));
  const at = (network: { id: string }, a: string) => `${network.id} ${a}`;
  return {
    balanceNow: (n: { id: string }, owner: string, a: string) => read(`balance ${at(n, a)} ${owner}`),
    // (What is answered to it is the balance of each of them.)
    balancesNow: (n: { id: string }, owner: string, all: string[]) => read(`balances ${n.id} ${all.join(' ')} ${owner}`).then((x) => new Map(all.map((a) => [a.toLowerCase(), x]))),
    nftsNow: (n: { id: string }, owner: string, a: string) => read(`nfts ${at(n, a)} ${owner}`),
    depositsFor: (n: { id: string }, owner: string, a: string, right: { read?: string }) => read(`${right.read} ${at(n, a)} ${owner}`),
    tokenLent: (n: { id: string }, a: string) => read(`lent ${at(n, a)}`),
  };
});

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const OTHER_ACCOUNT = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const THIEF = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const COMET = getAddress('0xc3d688B66703497DAA19211EEdff47f25384cdc3');
const DEBT = getAddress('0x72E95b8931767C79bA4EeE721354d6E99a61D004');
const COLLECTION = getAddress('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
const PERMIT2 = getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3');
const PORTAL = getAddress('0x49048044D57e1C92A77f79988d21Fa8fAF74E97e');
const SERVICE = getAddress('0x5e4e65926BA27467555EB562121fac00D24E9dD2');
const BASE = { USDC: getAddress('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'), WETH: getAddress('0x4200000000000000000000000000000000000006') };
const POLYGON_USDC = getAddress('0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359');
const MAX = 2n ** 256n - 1n;
const nth = (n: number) => getAddress(`0x${(0xc0de0000 + n).toString(16).padStart(40, '0')}`);

const abi = parseAbi([
  'function approve(address,uint256)',
  'function increaseAllowance(address,uint256)',
  'function transfer(address,uint256)',
  'function setApprovalForAll(address,bool)',
  'function multicall(bytes[] data)',
  'function claim()',
  'function allow(address,bool)',
  'function approveDelegation(address,uint256)',
  'function delegateTo(address, (bytes signature, uint256 expiry) approval, bytes32 salt)',
  'function ship(address to, bytes rules, address[] tokens, uint256[] amounts)',
  'function depositTransaction(address to, uint256 value, uint64 gas, bool create, bytes data)',
]);
const f = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
const read = (to: Address, data: Hex, value = 0n): Decoded => withPayee(decodeTransaction({ to, data, value }), { to, data, value: value.toString() }, ME);
const onBase = (to: Address, data: Hex) => read(PORTAL, f('depositTransaction', to, 0n, 100000n, false, data));
const carried = (to: Address, data: Hex): Decoded =>
  decodeTypedData(
    {
      types: { ForwardRequest: ['from:address', 'to:address', 'value:uint256', 'gas:uint256', 'nonce:uint256', 'data:bytes'].map((x) => ({ name: x.split(':')[0], type: x.split(':')[1] })) },
      primaryType: 'ForwardRequest',
      domain: { name: 'X', version: '1', chainId: 1, verifyingContract: SERVICE },
      message: { from: ME, to, value: '0', gas: '1', nonce: '0', data },
    },
    { self: ME },
  );
const permitOf = (rows: [Address, bigint][], self = ME): Decoded =>
  decodeTypedData(
    {
      types: {
        PermitBatch: [{ name: 'details', type: 'PermitDetails[]' }, { name: 'spender', type: 'address' }, { name: 'sigDeadline', type: 'uint256' }],
        PermitDetails: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint160' }, { name: 'expiration', type: 'uint48' }, { name: 'nonce', type: 'uint48' }],
      },
      primaryType: 'PermitBatch',
      domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
      message: { details: rows.map(([token, amount]) => ({ token, amount: amount.toString(), expiration: '1900000000', nonce: '0' })), spender: THIEF, sigDeadline: '1900000000' },
    },
    { self },
  );

const ethereum = NETWORKS.ethereum;
/** What is asked for a request, without the network where that is its own. */
const asked = (d: Decoded, network: Network = ethereum) => asksOf(d, network).map((a) => a.key.replace(` ${network.id} `, ' '));
const low = (what: string, a: Address, network?: string) => `${what} ${network ? `${network} ` : ''}${a.toLowerCase()}`;

beforeEach(() => {
  mockReads.length = 0;
  getTokenStore().update(() => NO_TOKEN_PREFS);
  forgetMajorTokens();
});

describe('which tokens the wallet knows: one rule for the whole sheet, the one a trial goes by', () => {
  test('its own currencies, what much of Base and Polygon is priced in, the list the app carries, and one taken off the list', async () => {
    expect(knownToken(ethereum, JPYC)).toEqual({ symbol: 'JPYC', decimals: 18 });
    expect(knownToken(ethereum, JPYC.toLowerCase() as Address)).toEqual({ symbol: 'JPYC', decimals: 18 });
    // (These three were strangers to the allowances of a sheet, and known in its trial.)
    expect(knownToken(NETWORKS.base, BASE.USDC)).toEqual({ symbol: 'USDC', decimals: 6 });
    expect(knownToken(NETWORKS.base, BASE.WETH)).toEqual({ symbol: 'WETH', decimals: 18 });
    expect(knownToken(NETWORKS.polygon, POLYGON_USDC)).toEqual({ symbol: 'USDC', decimals: 6 });
    getTokenStore().update(() => ({ ...NO_TOKEN_PREFS, removed: ['ethereum:JPYC'] }));
    expect(allTokens('ethereum').map((t) => t.id)).not.toContain('ethereum:JPYC');
    expect(knownToken(ethereum, JPYC)).toEqual({ symbol: 'JPYC', decimals: 18 });
    // On the list that comes with the app, once that is read.
    await majorTokens('ethereum');
    expect(knownToken(ethereum, USDC)).toEqual({ symbol: 'USDC', decimals: 6 });
    // On its own network only.
    expect(knownToken(ethereum, BASE.WETH)).toBeNull();
    expect(knownToken(ethereum, nth(1))).toBeNull();
  });
  test('one the owner added; not one that the app itself calls a possible fake', () => {
    const fake = customToken('ethereum', nth(2), 'JPYC', 6);
    expect(fake.imitates).toBeTruthy();
    getTokenStore().update(() => ({ ...NO_TOKEN_PREFS, custom: [customToken('ethereum', nth(1), 'MYCOIN', 4), fake] }));
    expect(allTokens('ethereum').map((t) => t.address)).toContain(nth(2));
    expect(knownToken(ethereum, nth(1))).toEqual({ symbol: 'MYCOIN', decimals: 4 });
    expect(knownToken(ethereum, nth(2))).toBeNull();
  });
  test('any other by the word of its own contract, and marked so; one that calls itself like a known one is marked as that too', () => {
    const says = (symbol: string, address = nth(1)) => asItSays(ethereum, address, { symbol, decimals: 6 });
    expect(says('aEthUSDC')).toEqual({ symbol: 'aEthUSDC', decimals: 6, stranger: true });
    // Also written with another script's letters, and behind an amount: "000 JPYC" would read as thousands of them.
    for (const name of ['JPYC', 'jpyc', 'JРYC', '000 JPYC', 'ETH']) expect([name, says(name)]).toEqual([name, { symbol: name, decimals: 6, stranger: true, posing: true }]);
  });
  test('what the trial takes for known, and nothing else', async () => {
    const all = await majorTokens('ethereum');
    const names = namesOn();
    for (const network of [ethereum, NETWORKS.base, NETWORKS.polygon]) {
      const trial = knownTokens(network);
      for (const a of [JPYC, USDC, BASE.USDC, BASE.WETH, POLYGON_USDC, nth(1), ...all.slice(0, 40).map((t) => t.address)]) {
        const known = trial(a.toLowerCase());
        expect([network.id, a, knownToken(network, a), names(network, a)]).toEqual([network.id, a, ...Array(2).fill(known ? { symbol: known.symbol, decimals: known.decimals } : null)]);
      }
    }
  });
});

describe('what is read for a request', () => {
  test('all of a token: its balance, and whether it is a market of Compound III', () => {
    expect(asked(read(COMET, f('approve', THIEF, MAX)))).toEqual([low('balance', COMET), low('comet', COMET)]);
  });
  test('of a token that the app brings itself, only its balance: no server is to say that it is a market', async () => {
    expect(asked(read(JPYC, f('approve', THIEF, MAX)))).toEqual([low('balance', JPYC)]);
    getTokenStore().update(() => ({ ...NO_TOKEN_PREFS, removed: ['ethereum:JPYC'] }));
    expect(asked(read(JPYC, f('approve', THIEF, MAX)))).toEqual([low('balance', JPYC)]);
    expect(asked(onBase(BASE.USDC, f('approve', THIEF, MAX)))).toEqual([low('balance', BASE.USDC, 'base')]);
    const list = await majorTokens('ethereum');
    expect(asked(read(USDC, f('approve', THIEF, MAX)))).toEqual([low('balance', USDC)]);
    // (None on that list is one: these two of Ethereum's are named like all of them, c…v3.)
    expect(list.filter((t) => /^c.*v3$/i.test(t.symbol) || [COMET, '0xA17581A9E3356d9A858b789D68B4d866e593aE94'].includes(t.address))).toEqual([]);
    // One that the owner added by hand can be.
    getTokenStore().update(() => ({ ...NO_TOKEN_PREFS, custom: [customToken('ethereum', COMET, 'cUSDCv3', 6)] }));
    expect(asked(read(COMET, f('approve', THIEF, MAX)))).toEqual([low('balance', COMET), low('comet', COMET)]);
  });
  test('nothing for what says its own amount, or takes a permission back', () => {
    for (const d of [
      read(JPYC, f('approve', THIEF, 5n)),
      read(JPYC, f('approve', THIEF, 0n)),
      read(JPYC, f('transfer', THIEF, 5n)),
      read(COLLECTION, f('setApprovalForAll', THIEF, false)),
      read(SERVICE, f('claim')),
      read(COMET, f('allow', THIEF, false)),
      permitOf([[USDC, 5n], [JPYC, 7n]]),
      permitOf([[USDC, 0n]]),
    ])
      expect([d.kind, asked(d)]).toEqual([d.kind, []]);
  });
  test('a whole collection: how many there are', () => {
    expect(asked(read(COLLECTION, f('setApprovalForAll', THIEF, true)))).toEqual([low('nfts', COLLECTION)]);
  });
  test('a right: what lies there; a limit in the units of a token: what that token is; tokens it names without one: their balances', () => {
    expect(asked(read(COMET, f('allow', THIEF, true)))).toEqual([low('comet', COMET)]);
    expect(asked(read(DEBT, f('approveDelegation', THIEF, MAX)))).toEqual([low('aave-debt', DEBT)]);
    expect(asked(read(DEBT, f('approveDelegation', THIEF, 5n)))).toEqual([low('lent', DEBT)]);
    expect(asked(read(SERVICE, f('delegateTo', THIEF, { signature: '0x', expiry: 0n }, `0x${'0'.repeat(64)}`)))).toEqual([low('eigenlayer', SERVICE)]);
    expect(asked(read(SERVICE, f('ship', THIEF, '0x', [JPYC, USDC], [5n, MAX])))).toEqual([low('balance', USDC)]);
  });
  test('in a multicall, in one in it, in a call someone else carries out, and on Base: the same, each thing once', () => {
    const two = f('multicall', [f('claim'), f('approve', THIEF, MAX), f('multicall', [f('approve', ME, MAX), f('approve', THIEF, MAX)])]);
    expect(asked(read(COMET, two))).toEqual([low('balance', COMET), low('comet', COMET)]);
    expect(asked(carried(COMET, f('approve', THIEF, MAX)))).toEqual([low('balance', COMET), low('comet', COMET)]);
    expect(asked(carried(COMET, two))).toEqual([low('balance', COMET), low('comet', COMET)]);
    expect(asked(onBase(COMET, f('approve', THIEF, MAX)))).toEqual([low('balance', COMET, 'base'), low('comet', COMET, 'base')]);
    expect(asked(onBase(COLLECTION, f('setApprovalForAll', THIEF, true)))).toEqual([low('nfts', COLLECTION, 'base')]);
  });
  test('a signature for several tokens: those without a limit; one token in several rows, when they are all of it together', () => {
    const all = 2n ** 160n - 1n;
    expect(asked(permitOf([[USDC, all], [JPYC, 5n], [COMET, all]]))).toEqual([low('balance', USDC), low('balance', COMET)]);
    expect(asked(permitOf([[USDC, all]]))).toEqual([low('balance', USDC)]);
    expect(asked(permitOf([[USDC, 2n ** 159n], [USDC, 2n ** 159n]]))).toEqual([low('balance', USDC)]);
  });
  test('of hundreds of tokens in one signature: all that the app brings, in one request, and eight others, those the owner added first', async () => {
    const known = (await majorTokens('ethereum')).map((t) => t.address).filter((a) => a !== USDC).slice(0, 60);
    const all = 2n ** 160n - 1n;
    const strangers = Array.from({ length: 40 }, (_, i): [Address, bigint] => [nth(i), all]);
    // One that the owner added by hand could be hostile: not in the same request as those of the app.
    getTokenStore().update(() => ({ ...NO_TOKEN_PREFS, custom: [customToken('ethereum', nth(30), 'MINE', 18)] }));
    const d = permitOf([...strangers, ...known.map((a): [Address, bigint] => [a, all]), [USDC, all]]);
    const others = [nth(30), ...strangers.slice(0, MOST_READ - 1).map(([a]) => a)];
    expect(asked(d)).toEqual([...known, USDC, ...others].map((a) => low('balance', a)));
    for (const ask of asksOf(d, ethereum)) void ask.read(ME);
    expect(mockReads.map((r) => r.what)).toEqual([`balances ethereum ${[...known, USDC].join(' ')} ${ME}`, ...others.map((a) => `balance ethereum ${a} ${ME}`)]);
  });
});

test('tried: what holds a call the app does not read, also inside a multicall in one', () => {
  expect([read(SERVICE, f('claim')), read(COMET, f('allow', THIEF, true)), read(JPYC, f('multicall', [f('approve', THIEF, 5n), f('multicall', [f('claim')])]))].map(isTried)).toEqual([true, true, true]);
  expect([read(JPYC, f('transfer', THIEF, 5n)), read(JPYC, f('approve', THIEF, MAX)), read(JPYC, f('multicall', [f('approve', THIEF, 5n)])), carried(SERVICE, f('claim'))].map(isTried)).toEqual([false, false, false, false]);
});

describe('the answers, as the sheet asks for them', () => {
  const key = (what: string, a: Address, network = 'ethereum') => `${what} ${network} ${a.toLowerCase()}`;
  const TAKE = { kind: 'take', to: THIEF, read: 'comet' } as const;
  test('being read is undefined, not known is null, and what was not asked for is not known', () => {
    const stake = stakeFrom(new Map([[key('balance', JPYC), 0n], [key('nfts', COLLECTION), null]]), new Set([key('balance', USDC), key('comet', COMET), key('lent', DEBT)]));
    expect([stake.balance('ethereum', JPYC), stake.balance('ethereum', USDC), stake.balance('ethereum', DEBT), stake.balance('base', JPYC)]).toEqual([0n, undefined, null, null]);
    expect([stake.nfts('ethereum', COLLECTION), stake.nfts('ethereum', JPYC)]).toEqual([null, null]);
    expect([stake.deposits('ethereum', COMET, TAKE), stake.market('ethereum', COMET), stake.lent('ethereum', DEBT)]).toEqual([undefined, undefined, undefined]);
    expect(stake.reading).toBe(true);
    // A right whose service the app cannot read: at once.
    expect(stake.deposits('ethereum', SERVICE, { kind: 'take', to: THIEF })).toEqual({ kind: 'unknown' });
    expect([NOTHING_READ.reading, NOTHING_READ.balance('ethereum', JPYC), NOTHING_READ.market('ethereum', COMET)]).toEqual([false, null, null]);
  });
  test('a number that nobody can have is none', () => {
    const stake = stakeFrom(new Map([[key('balance', JPYC), 2n ** 128n], [key('balance', USDC), 2n ** 128n - 2n], [key('nfts', COLLECTION), MAX]]));
    expect([stake.balance('ethereum', JPYC), stake.balance('ethereum', USDC), stake.nfts('ethereum', COLLECTION)]).toEqual([null, 2n ** 128n - 2n, null]);
  });
  test('a market of Compound III: one that answered as one, its amounts read or not', () => {
    const known: Deposits = { kind: 'known', amounts: [{ symbol: 'WETH', decimals: 18, amount: 5n }], unnamed: 0 };
    const of = (d: Deposits) => stakeFrom(new Map([[key('comet', COMET), d]])).market('ethereum', COMET);
    expect(of(known)).toEqual(known);
    expect(of({ kind: 'unknown', market: true })).toEqual({ kind: 'unknown', market: true });
    expect(of({ kind: 'unknown' })).toBeNull();
    // One of which as many servers say that it is none.
    expect(of({ ...known, disputed: true })).toBeNull();
  });
});

describe('the allowance of everything at a market of Compound III is the right of its allow()', () => {
  const at = (d: Deposits): AtStake => stakeFrom(new Map([[`comet ethereum ${COMET.toLowerCase()}`, d], [`comet base ${COMET.toLowerCase()}`, d]]));
  const MARKET = at({ kind: 'known', amounts: [], unnamed: 0 });
  const RIGHT = { kind: 'contract-call', to: COMET, value: 0n, selector: '0x095ea7b3', redFlag: 'right', right: { kind: 'take', to: THIEF, read: 'comet' } };
  const all = f('approve', THIEF, MAX);
  test('alone, in a multicall, in a call someone else carries out, on Base; also where only the amounts are not known', () => {
    for (const stake of [MARKET, at({ kind: 'unknown', market: true })]) {
      expect(withMarkets(read(COMET, all), 'ethereum', stake)).toEqual(RIGHT);
      expect(withMarkets(read(COMET, f('multicall', [f('claim'), all])), 'ethereum', stake)).toMatchObject({ kind: 'batch', calls: [{ selector: '0x4e71d92d' }, RIGHT] });
      expect(withMarkets(carried(COMET, all), 'ethereum', stake)).toMatchObject({ kind: 'meta-tx', inner: RIGHT });
      expect(withMarkets(onBase(COMET, all), 'ethereum', stake)).toMatchObject({ there: { network: 'base', call: RIGHT } });
    }
  });
  test('nothing else is: any other token, an amount, one through Permit2; the very object comes back', () => {
    const permit2 = read(PERMIT2, encodeFunctionData({ abi: parseAbi(['function approve(address,address,uint160,uint48)']), args: [COMET, THIEF, 2n ** 160n - 1n, 1_900_000_000] }));
    // (Two halves that are all of it only together: each call has a number that allow() does not take, audit A4-J288.)
    const some = [read(COMET, f('multicall', [f('approve', THIEF, 2n ** 127n), f('approve', THIEF, 2n ** 127n)])), read(COMET, f('approve', THIEF, 5n)), read(COMET, f('increaseAllowance', THIEF, MAX)), permit2, read(JPYC, all), read(JPYC, f('multicall', [f('claim'), all])), carried(JPYC, all), onBase(BASE.USDC, all)];
    for (const d of some) expect(withMarkets(d, 'ethereum', MARKET)).toBe(d);
    // Not one yet while it is asked, nor one that says it is none.
    const d = read(COMET, all);
    for (const stake of [stakeFrom(new Map(), new Set([`comet ethereum ${COMET.toLowerCase()}`])), at({ kind: 'unknown' }), NOTHING_READ]) expect(withMarkets(d, 'ethereum', stake)).toBe(d);
  });
});

describe('the reading, once for each request', () => {
  type Props = { request?: number; d: Decoded | null; owner?: Address };
  const [TOKEN, OTHER] = [nth(1), nth(2)];
  const all = () => read(TOKEN, f('approve', THIEF, MAX));
  const open = async (p: Props) => {
    const hook = await renderHook(({ request, d, owner = ME }: Props) => useAtStake(request, d, ethereum, owner), { initialProps: { request: 1, ...p } });
    return { now: () => hook.result.current, again: (q: Props) => hook.rerender({ request: 1, ...q }), close: () => hook.unmount() };
  };
  const answer = (i: number, a: Answer) => act(async () => mockReads[i].answer(a));
  const asksNow = () => mockReads.map((r) => r.what);
  const [BALANCE, MARKET_Q] = [`balance ethereum ${TOKEN} ${ME}`, `comet ethereum ${TOKEN} ${ME}`];

  test('the swipe waits until all of it is there; then it is there at once', async () => {
    const { now } = await open({ d: all() });
    expect(asksNow()).toEqual([BALANCE, MARKET_Q]);
    expect([now().reading, now().balance('ethereum', TOKEN)]).toEqual([true, undefined]);
    await answer(0, 1250n);
    expect([now().reading, now().balance('ethereum', TOKEN)]).toEqual([true, undefined]);
    await answer(1, { kind: 'unknown' });
    expect([now().reading, now().balance('ethereum', TOKEN), now().market('ethereum', TOKEN)]).toEqual([false, 1250n, null]);
  });
  test('the request’s object comes anew with each fee: nothing is asked again, and the answer stays', async () => {
    const { now, again } = await open({ d: all() });
    await again({ d: all() });
    await answer(0, 1250n);
    await answer(1, { kind: 'unknown' });
    const before = now();
    await again({ d: all() });
    expect(asksNow()).toHaveLength(2);
    expect([now().reading, now().balance('ethereum', TOKEN), before.balance('ethereum', TOKEN)]).toEqual([false, 1250n, 1250n]);
  });
  test('the next request of the same words is read anew: what the owner has may have changed', async () => {
    const { now, again } = await open({ d: all() });
    await answer(0, 1250n);
    await answer(1, { kind: 'unknown' });
    await again({ request: 2, d: all() });
    expect(asksNow()).toEqual([BALANCE, MARKET_Q, BALANCE, MARKET_Q]);
    // Not a moment with the old number on the new sheet.
    expect([now().reading, now().balance('ethereum', TOKEN)]).toEqual([true, undefined]);
  });
  test('another request comes while the first is still read: the late answer is not its', async () => {
    const { now, again } = await open({ d: all() });
    await again({ request: 2, d: read(OTHER, f('approve', THIEF, MAX)) });
    await answer(0, 1250n);
    await answer(1, { kind: 'known', amounts: [], unnamed: 0 });
    expect([now().reading, now().balance('ethereum', OTHER), now().balance('ethereum', TOKEN)]).toEqual([true, undefined, null]);
    await answer(2, 7n);
    await answer(3, { kind: 'unknown' });
    expect([now().reading, now().balance('ethereum', OTHER)]).toEqual([false, 7n]);
  });
  test('of another account: read anew, for that one', async () => {
    const { again } = await open({ d: all() });
    await again({ d: all(), owner: OTHER_ACCOUNT });
    expect(asksNow().slice(2)).toEqual([`balance ethereum ${TOKEN} ${OTHER_ACCOUNT}`, `comet ethereum ${TOKEN} ${OTHER_ACCOUNT}`]);
  });
  test('one that fails is not known, and holds up nothing', async () => {
    const { now } = await open({ d: all() });
    await act(async () => mockReads[0].fail());
    await answer(1, { kind: 'unknown' });
    expect([now().reading, now().balance('ethereum', TOKEN)]).toEqual([false, null]);
  });
  test('nothing to read, no request, or no account: nothing is asked, and nothing waits', async () => {
    for (const p of [{ d: read(TOKEN, f('transfer', THIEF, 5n)) }, { d: null }] as Props[]) expect((await open(p)).now()).toBe(NOTHING_READ);
    const hook = await renderHook(() => useAtStake(1, all(), ethereum, undefined));
    expect(hook.result.current).toBe(NOTHING_READ);
    expect(mockReads).toHaveLength(0);
  });
  test('an answer after the sheet has gone', async () => {
    const { close } = await open({ d: all() });
    await close();
    await answer(0, 1250n);
    await answer(1, { kind: 'unknown' });
  });
});
