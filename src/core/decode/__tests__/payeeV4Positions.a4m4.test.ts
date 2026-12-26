/**
 * A4-M4 (the security review of 2026-12-23): adding to a Uniswap V4 position. The positions contract asks only that the
 * caller be the position's owner or approved by them, and an attacker approves anyone for their own position alone: so a
 * site could have the owner's tokens (or what is taken out of the owner's own position) added to the attacker's, on the
 * yellow sheet of adding to one's own. Whose the position is, is asked of the chain now, as for V3 (audit A3-M1).
 */
import { concatHex, encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, parseAbiParameters, type Hex } from 'viem';

import { decodeTransaction, riskOf } from '../decode';
import { positionsToCheck, uniswapPayee, withPayee, withPositionOwners } from '../payee';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
/** V4's PositionManager on Ethereum, Polygon, Sepolia and Base. */
const MANAGERS = ['0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e', '0x1ec2ebf4f37e7363fdfe3551602425af0b3ceef9', '0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4', '0x7c5f5a4bbd8fd63184577525326123b519429bdc'].map((a) => getAddress(a.toLowerCase()));
const PM4 = MANAGERS[0];
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const THEIRS = 4242n;
const MINE = 7n;
const MAX128 = 2n ** 128n - 1n;

const abi = parseAbi(['function modifyLiquidities(bytes unlockData, uint256 deadline)', 'function multicall(bytes[] data)']);
/** V4's actions, one after another, each with its own arguments. */
const run = (list: [Hex, Hex][]) =>
  encodeFunctionData({ abi, functionName: 'modifyLiquidities', args: [encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), [concatHex(list.map(([a]) => a)), list.map(([, p]) => p)]), 9999999999n] });
const increase = (tokenId: bigint): [Hex, Hex] => ['0x00', encodeAbiParameters(parseAbiParameters('uint256, uint256, uint128, uint128, bytes'), [tokenId, 10n ** 18n, MAX128, MAX128, '0x'])];
const increaseFromDeltas = (tokenId: bigint): [Hex, Hex] => ['0x04', encodeAbiParameters(parseAbiParameters('uint256, uint128, uint128, bytes'), [tokenId, MAX128, MAX128, '0x'])];
const decrease = (tokenId: bigint): [Hex, Hex] => ['0x01', encodeAbiParameters(parseAbiParameters('uint256, uint256, uint128, uint128, bytes'), [tokenId, 10n ** 18n, 0n, 0n, '0x'])];
const settlePair: [Hex, Hex] = ['0x0d', encodeAbiParameters(parseAbiParameters('address, address'), [JPYC, USDC])];
const takePairToMe: [Hex, Hex] = ['0x11', encodeAbiParameters(parseAbiParameters('address, address, address'), [JPYC, USDC, '0x0000000000000000000000000000000000000001'])];
const multicall = (calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });

const read = (to: Hex, data: Hex, value = 0n) => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);
const asked = (data: Hex, to: Hex = PM4) => positionsToCheck(read(to, data), { to, data }, ME);

describe('A4-M4: a Uniswap V4 position added to', () => {
  it.each<[string, Hex]>([
    ["tokens the contract may take from the owner (an allowance left on Permit2)", run([increase(THEIRS), settlePair])],
    ["what comes out of the owner's own position, with no allowance at all", run([decrease(MINE), increaseFromDeltas(THEIRS)])],
  ])('%s: whose it is, is asked, at every positions contract', (name, data) => {
    for (const to of MANAGERS) {
      // (And, of what is taken out, whether it stays in its pool: otherPool.a4m20.test.ts.)
      const list = [{ tokenId: THEIRS, via: to, router: false }, ...(name.startsWith('what comes out') ? [{ tokenId: MINE, via: to, router: false, pool: { ids: [MINE, THEIRS] } }] : [])];
      expect(uniswapPayee(to, data, ME)).toEqual({ kind: 'ok', positions: list });
      expect(asked(data, to)).toEqual(list);
      expect(asked(multicall([data]), to)).toEqual(list);
    }
  });

  it("every position added to is asked about, nested in multicalls too; past four, the call is not read (red)", () => {
    const two = multicall([run([increase(MINE), settlePair]), multicall([run([decrease(MINE), increaseFromDeltas(THEIRS)])])]);
    expect(asked(two)?.filter((x) => !x.pool).map((x) => x.tokenId)).toEqual([MINE, THEIRS]);
    expect(asked(run([1n, 2n, 3n, 4n].map(increase)))).toHaveLength(4);
    expect(uniswapPayee(PM4, run([1n, 2n, 3n, 4n, 5n].map(increase)), ME)).toEqual({ kind: 'unread' });
    expect(riskOf(read(PM4, run([1n, 2n, 3n, 4n, 5n].map(increase))))).toBe('danger');
  });

  it("the owner's own: the sheet of today; anyone else's: red, its owner named; no answer: red as not read", () => {
    const d = read(PM4, run([increase(THEIRS), settlePair]));
    expect(riskOf(d)).toBe('caution');
    expect(withPositionOwners(d, { kind: 'mine' })).toBe(d);
    expect(withPositionOwners(d, { kind: 'other', owner: THIEF })).toMatchObject({ to: PM4, redFlag: 'payee', payee: THIEF });
    expect(withPositionOwners(d, { kind: 'unknown' })).toMatchObject({ to: PM4, redFlag: 'router' });
  });

  it('taking out and closing ask nothing: where it goes is read from the payout', () => {
    const out = run([decrease(MINE), takePairToMe]);
    expect(uniswapPayee(PM4, out, ME)).toEqual({ kind: 'ok' });
    expect(asked(out)).toBeNull();
    const burn: [Hex, Hex] = ['0x03', encodeAbiParameters(parseAbiParameters('uint256, uint128, uint128, bytes'), [MINE, 0n, 0n, '0x'])];
    expect(asked(run([burn, takePairToMe]))).toBeNull();
  });
});
