/**
 * A4-M20 (the security review of 2026-12-23): a plan at Uniswap's V4, or at an exchange made as V4 is, that takes the
 * owner's tokens out of their position and puts them into a pool an attacker made with the same two tokens, at a price or
 * with rules of their own. The new position is the owner's, so nobody else was named, and the sheet stayed blue: with no
 * allowance before it, all of it was then the attacker's to take. Whether the pool is the one the tokens were in is asked
 * of the chain now, and any other is red. A position made anew in its own pool is as it was. Run against the real
 * contracts on a copy of mainnet (chk8-pool and chk9-market among that review's trials, which are kept with its report).
 */
import { concatHex, encodeAbiParameters, encodeFunctionData, getAddress, numberToHex, parseAbi, parseAbiParameters, zeroAddress, zeroHash, type Address, type Hex } from 'viem';

import { decodeTransaction, riskOf } from '../decode';
import { poolKey, positionsToCheck, withPayee, withPositionOwners } from '../payee';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const HOOK = getAddress('0xbad0000000000000000000000000000000000bad');
const POOLS = getAddress('0xa0ffb9c1ce1fe56963b0321b32e7a0302114058b');
const V4 = getAddress('0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e');
/** V4 on a network the app does not know its contracts of (Avalanche). */
const V4_ELSEWHERE = getAddress('0xb74b1f14d2754acfcbbe1a221023a5cf50ab8acd');
const INFINITY = getAddress('0x55f4c8abA71A1e923edC303eb4fEfF14608cC226');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const MAX = 2n ** 128n - 1n;

const abi = parseAbi(['function modifyLiquidities(bytes unlockData, uint256 deadline)', 'function multicall(bytes[] data)', 'function initializePool((address, address, uint24, int24, address) key, uint160 price)']);
type Step = [number, Hex];
const step = (id: number, types: string, args: unknown[]): Step => [id, encodeAbiParameters(parseAbiParameters(types) as never, args as never)];
const plan = (list: Step[]) =>
  encodeFunctionData({ abi, functionName: 'modifyLiquidities', args: [encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), [concatHex(list.map(([id]) => numberToHex(id, { size: 1 }))), list.map(([, p]) => p)]), 9999999999n] });

const read = (to: Address, data: Hex) => {
  const tx = { to, value: 0n, data };
  const d = withPayee(decodeTransaction(tx), tx, ME);
  return { d, risk: riskOf(d), checks: positionsToCheck(d, tx, ME) };
};

/** Each exchange with its own words for a pool, and the same pool with another hook or price step. */
describe.each([
  ['Uniswap V4', V4, '(address,address,uint24,int24,address)', [USDC, WETH, 500, 10, zeroAddress], [USDC, WETH, 500, 10, HOOK]],
  ['a V4 the app does not know', V4_ELSEWHERE, '(address,address,uint24,int24,address)', [USDC, WETH, 500, 10, zeroAddress], [USDC, WETH, 501, 1, zeroAddress]],
  ['PancakeSwap Infinity', INFINITY, '(address,address,address,address,uint24,bytes32)', [USDC, WETH, zeroAddress, POOLS, 500, zeroHash], [USDC, WETH, HOOK, POOLS, 500, zeroHash]],
])('A4-M20, %s: out of one pool and into another', (_name, to, K, own, theirs) => {
  const BURN = (id = 7n) => step(0x03, 'uint256,uint128,uint128,bytes', [id, 0n, 0n, '0x']);
  const LESS = (id = 7n) => step(0x01, 'uint256,uint256,uint128,uint128,bytes', [id, 5n, 0n, 0n, '0x']);
  const MINT = (key: unknown[]) => step(0x02, `${K},int24,int24,uint256,uint128,uint128,address,bytes`, [key, -100, 100, 5n, MAX, MAX, ME, '0x']);
  const MADE = (key: unknown[]) => step(0x05, `${K},int24,int24,uint128,uint128,address,bytes`, [key, -100, 100, MAX, MAX, ME, '0x']);
  const MORE = (id: bigint) => step(0x04, 'uint256,uint128,uint128,bytes', [id, MAX, MAX, '0x']);
  const CLOSE = [step(0x12, 'address', [USDC]), step(0x12, 'address', [WETH])];
  const PAIR = step(0x11, 'address, address, address', [USDC, WETH, ME]);
  const words = (key: unknown[]) => encodeAbiParameters(parseAbiParameters(K) as never, [key] as never) as Hex;
  const question = (ids: bigint[], key?: unknown[]) => ({ tokenId: ids[0], via: to, router: false, pool: { ids, ...(key ? { key: words(key) } : null) } });

  it('a new position of what is taken out: the pool is asked of the chain, with its own words', () => {
    for (const out of [BURN(), LESS()]) {
      for (const make of [MINT, MADE]) {
        for (const key of [own, theirs]) {
          const { d, risk, checks } = read(to, plan([out, make(key), ...CLOSE]));
          expect(risk).toBe('caution');
          expect(checks).toEqual([question([7n], key)]);
          // The chain says that it is another one, or does not say: red as a call not read. The same one: as it was.
          expect(riskOf(withPositionOwners(d, { kind: 'unknown' }))).toBe('danger');
          expect(withPositionOwners(d, { kind: 'mine' })).toBe(d);
        }
      }
    }
    // As the exchange's own page makes a position anew, in another range of prices.
    expect(read(to, plan([BURN(), MADE(own), PAIR])).checks).toEqual([question([7n], own)]);
  });

  it('into another position, be it the owner’s (one can be given to them): the same, beside whose it is', () => {
    expect(read(to, plan([BURN(), MORE(99n), ...CLOSE])).checks).toEqual([{ tokenId: 99n, via: to, router: false }, question([7n, 99n])]);
    // Naming the attacker's as one that is taken from as well does not make it the pool of the owner's.
    expect(read(to, plan([BURN(), LESS(99n), MORE(99n), ...CLOSE])).checks).toEqual([{ tokenId: 99n, via: to, router: false }, question([7n, 99n])]);
  });

  it('what a position has earned, put back into it: no question but whose it is', () => {
    expect(read(to, plan([LESS(), MORE(7n), ...CLOSE])).checks).toEqual([{ tokenId: 7n, via: to, router: false }]);
  });

  it('only taken out, or only put in: no question about the pool', () => {
    expect(read(to, plan([BURN(), PAIR])).checks).toBeNull();
    expect(read(to, plan([MINT(theirs), ...CLOSE])).checks).toBeNull();
  });

  it('into two pools, or out of more than four positions: red at once', () => {
    expect(read(to, plan([BURN(), MINT(own), MINT(theirs), ...CLOSE])).risk).toBe('danger');
    expect(read(to, plan([BURN(), MINT(own), MADE(own), ...CLOSE])).checks).toEqual([question([7n], own)]);
    expect(read(to, plan([...[1n, 2n, 3n, 4n].map(BURN), MADE(own), ...CLOSE])).checks).toEqual([question([1n, 2n, 3n, 4n], own)]);
    expect(read(to, plan([...[1n, 2n, 3n, 4n, 5n].map(BURN), MADE(own), ...CLOSE])).risk).toBe('danger');
  });

  it('the plans of a multicall are read together: what one leaves on the contract, the next one uses (A4-J130)', () => {
    const calls = (...plans: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [plans] });
    // Taken out by one plan and left there, put into the pool by the next, with no allowance: as when one plan does both.
    const HERE = '0x0000000000000000000000000000000000000002';
    const KEPT = step(0x11, 'address, address, address', [USDC, WETH, HERE]);
    const PAY = [USDC, WETH].map((token) => step(0x0b, 'address, uint256, bool', [token, 1n << 255n, false]));
    for (const [makes, asked] of [[MADE(theirs), [question([7n], theirs)]], [MADE(own), [question([7n], own)]], [MORE(99n), [{ tokenId: 99n, via: to, router: false }, question([7n, 99n])]]] as [Step, unknown[]][]) {
      const split = read(to, calls(plan([BURN(), KEPT]), plan([...PAY, makes, ...CLOSE])));
      expect(split.checks).toEqual(asked);
      expect(riskOf(withPositionOwners(split.d, { kind: 'unknown' }))).toBe('danger');
      // Uniswap's own is read token by token; of the others, what a plan leaves on the contract is anyone's.
      expect(split.risk).toBe(to === V4 ? 'caution' : 'danger');
    }
    // Two plans, each in the pool of its position: more pools than one question has.
    expect(read(to, calls(plan([BURN(7n), MADE(own), ...CLOSE]), plan([BURN(8n), MADE(theirs), ...CLOSE]))).risk).toBe('danger');
    expect(read(to, calls(plan([BURN(7n), MADE(own), ...CLOSE]), plan([BURN(8n), MADE(own), ...CLOSE]))).checks).toEqual([question([7n, 8n], own)]);
    expect(read(to, calls(plan([BURN(7n), PAIR]), plan([BURN(8n), PAIR])))).toMatchObject({ risk: 'caution', checks: null });
  });

  it('a pool’s own words are read out of a step and out of the chain’s answer alike', () => {
    expect(poolKey(`0x00000000${words(own).slice(2)}${'ab'.repeat(32)}`)).toBe(words(own));
  });
});

describe('A4-M20: pools in steps of a price (Infinity), whose steps say themselves which pool it is', () => {
  const KEY = '(address,address,address,address,uint24,bytes32)';
  const pool = (hook: Address) => [USDC, WETH, hook, POOLS, 500, zeroHash];
  const REMOVE = (key: unknown[]) => step(0x1a, `(${KEY},uint128,uint128,uint256[],uint256[],address,bytes)`, [[key, 0n, 0n, [8388608n], [5n], ME, '0x']]);
  const ADD = (id: number, key: unknown[]) =>
    id === 0x19
      ? step(id, `(${KEY},uint128,uint128,uint128,uint128,uint256,uint256,int256[],uint256[],uint256[],address,bytes)`, [[key, 1n, 1n, MAX, MAX, 8388608n, 1n, [0n], [5n], [5n], ME, '0x']])
      : step(id, `(${KEY},uint128,uint128,uint256,uint256,int256[],uint256[],uint256[],address,bytes)`, [[key, MAX, MAX, 8388608n, 1n, [0n], [5n], [5n], ME, '0x']]);
  const CLOSE = [step(0x12, 'address', [USDC]), step(0x12, 'address', [WETH])];

  it.each([0x19, 0x1b])('step %i: another pool is red, the same one as it was', (id) => {
    expect(read(INFINITY, plan([REMOVE(pool(zeroAddress)), ADD(id, pool(zeroAddress)), ...CLOSE]))).toMatchObject({ risk: 'caution', checks: null });
    expect(read(INFINITY, plan([REMOVE(pool(zeroAddress)), ADD(id, pool(HOOK)), ...CLOSE])).risk).toBe('danger');
    expect(read(INFINITY, plan([ADD(id, pool(HOOK)), ...CLOSE])).risk).toBe('caution');
    // The struct said to be at another place than the usual one.
    const [n, p] = REMOVE(pool(HOOK));
    const moved: Step = [n, `0x${'40'.padStart(64, '0')}${words5(pool(zeroAddress)).slice(2, 66)}${p.slice(66)}`];
    expect(read(INFINITY, plan([moved, ADD(id, pool(HOOK)), ...CLOSE])).risk).toBe('danger');
    // The same by two plans of a multicall (A4-J130).
    const two = (hook: Address) => encodeFunctionData({ abi, functionName: 'multicall', args: [[plan([REMOVE(pool(zeroAddress)), ...CLOSE]), plan([ADD(id, pool(hook)), ...CLOSE])]] });
    expect([read(INFINITY, two(HOOK)).risk, read(INFINITY, two(zeroAddress)).risk]).toEqual(['danger', 'caution']);
  });
  const words5 = (key: unknown[]) => encodeAbiParameters(parseAbiParameters(KEY) as never, [key] as never) as Hex;
});

describe('A4-J107: a wrapped coin the app does not know, unwrapped on the contract', () => {
  const WCOIN = getAddress('0x00000000000000000000000000000000000c0117');
  const WAVAX = getAddress('0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7');
  const HERE = getAddress('0x0000000000000000000000000000000000000002');
  const ALL = 1n << 255n;
  const TAKE = (token: Address) => step(0x0e, 'address, address, uint256', [token, HERE, 0n]);
  const SWEEP = (token: Address) => step(0x14, 'address, address', [token, ME]);
  const [UNWRAP, WRAP] = [step(0x16, 'uint256', [ALL]), step(0x15, 'uint256', [ALL])];
  const BURN = step(0x03, 'uint256,uint128,uint128,bytes', [7n, 0n, 0n, '0x']);
  const risk = (...list: Step[]) => read(V4_ELSEWHERE, plan([BURN, step(0x12, 'address', [USDC]), ...list])).risk;

  it('the coin left there is not taken for sent on, when it is the token that is', () => {
    for (const w of [WCOIN, WAVAX]) {
      expect(risk(TAKE(w), UNWRAP, SWEEP(w))).toBe('danger');
      expect(risk(TAKE(w), SWEEP(w))).toBe('caution');
    }
  });
  it('Avalanche’s own is known: unwrapped, or wrapped, and sent on is as at any other network', () => {
    expect(risk(TAKE(WAVAX), UNWRAP, SWEEP(zeroAddress))).toBe('caution');
    expect(risk(TAKE(zeroAddress), WRAP, SWEEP(WAVAX))).toBe('caution');
  });
});
