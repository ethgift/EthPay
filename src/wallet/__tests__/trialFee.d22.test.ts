/**
 * D22 (the owner's decision of 2026-12-25): the site's fee, by the call's own words, is looked for when the request is tried
 * (wallet/trial.ts): of the coin, of a token, and at another exchange's router. Real code, played servers; nothing is sent.
 */
import { concatHex, encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, parseAbi, parseAbiParameters, toFunctionSelector, toHex, zeroAddress, type Address, type Hex } from 'viem';

import { moveCoin, moveToken, simulate, type Chain, type Does, type Params } from '@/core/chain/__fixtures__/fakeNode';
import { NETWORKS } from '@/core/chain/networks';
import type { Flow } from '@/core/chain/trial';
import { majorTokens } from '@/core/tokens/majorList';
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';

import { getTokenStore, NO_TOKEN_PREFS } from '../tokenState';
import { tryCall } from '../trial';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const UR = getAddress('0x66a9893cc07d91d95644aedd05d03f95e1dba8af');
/** Another exchange's router: its functions are read, its code is nobody's word. */
const FORK = getAddress(toHex(0xf08c, { size: 20 }));
const SERVICE = getAddress('0x000000000000000000000000000000000000fee5');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const ETHER = 10n ** 18n;
const low = (a: string) => a.toLowerCase();
const enc = (types: string, values: unknown[]) => encodeAbiParameters(parseAbiParameters(types as never) as never, values as never) as Hex;

let servers: Record<string, FakeRpc> = {};
let net: { restore(): void };
beforeAll(() => {
  majorTokens('ethereum');
});
beforeEach(() => {
  net = fakeFetch((url) => servers[url.replace(/\/$/, '')]);
  getTokenStore().update(() => NO_TOKEN_PREFS);
});
afterEach(() => net.restore());

const chain = (at: Address): Chain => ({
  coin: { [low(ME)]: 10n * ETHER, [low(at)]: 1_000n * ETHER },
  tokens: Object.fromEntries([USDC, WETH].map((a) => [low(a), { held: { [low(ME)]: 10n ** 20n, [low(at)]: 10n ** 30n }, symbol: 'SAYS', decimals: 3 }])),
});
/** Two servers on which it does `does`, asked about a call to `to`. */
async function told(to: Address, data: Hex, ...does: [Does, Does?]): Promise<Flow[] | undefined | string> {
  const server = (d: Does) => {
    const rpc = fakeRpc();
    rpc.handlers.eth_simulateV1 = (params) => ({ result: simulate(chain(to), d, params as Params) });
    return rpc;
  };
  servers = { [NETWORKS.ethereum.rpcs[0]]: server(does[0]), [NETWORKS.ethereum.rpcs[1]]: server(does[1] ?? does[0]) };
  const t = await tryCall(NETWORKS.ethereum, { from: ME, to, value: 0n, data });
  return t.kind === 'seen' ? t.fee : t.kind;
}
const eth = (amount: bigint): Flow => ({ token: null, amount, symbol: 'ETH', decimals: 18, listed: true });
const usdc = (amount: bigint): Flow => ({ token: USDC, amount, symbol: 'USDC', decimals: 6, listed: true });

const execute = (commands: Hex, ...inputs: Hex[]) => encodeFunctionData({ abi: parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)']), args: [commands, inputs, 9999999999n] });
const HERE = '0x0000000000000000000000000000000000000002';
const SENDER = '0x0000000000000000000000000000000000000001';
const v3 = (from: Hex, into: Hex, to: Hex = HERE) => enc('address, uint256, uint256, bytes, bool', [to, 100_000000n, 1n, encodePacked(['address', 'uint24', 'address'], [from, 500, into]), true]);
const three = (a: Hex, b: Hex, c: bigint) => enc('address, address, uint256', [a, b, c]);

describe('D22: what the fee comes to', () => {
  it('at Uniswap, of the coin that is bought', async () => {
    const data = execute('0x000c0604', v3(USDC, WETH), enc('address, uint256', [HERE, 1n]), three(zeroAddress, SERVICE, 25n), three(zeroAddress, SENDER, 1n));
    const does = (part: bigint): Does => (now) => {
      moveCoin(now, UR, SERVICE, part);
      moveCoin(now, UR, ME, ETHER - part);
      return [moveToken(now, USDC, ME, UR, 100_000000n)];
    };
    expect(await told(UR, data, does(ETHER / 400n))).toEqual([eth(ETHER / 400n)]);
    // Two servers have to say the same, but for a hair: one alone could put any amount there.
    expect(await told(UR, data, does(ETHER / 400n - 10n ** 12n), does(ETHER / 400n))).toEqual([eth(ETHER / 400n)]);
    expect(await told(UR, data, does(1n), does(ETHER / 400n))).toBeUndefined();
  });

  it('at Uniswap, of a token; a blue sheet’s as well as a red one’s', async () => {
    for (const bips of [25n, 300n]) {
      const data = execute('0x000604', v3(WETH, USDC), three(USDC, SERVICE, bips), three(USDC, SENDER, 1n));
      expect(await told(UR, data, (now) => [moveToken(now, WETH, ME, UR, ETHER), moveToken(now, USDC, UR, SERVICE, 10n * bips), moveToken(now, USDC, UR, ME, 100_000n - 10n * bips)])).toEqual([usdc(10n * bips)]);
    }
  });

  it('at another exchange, by the share that its function names', async () => {
    const sweep = concatHex([toFunctionSelector('function sweepTokenWithFee(address,uint256,uint256,address)'), enc('address, uint256, uint256, address', [USDC, 0n, 30n, SERVICE])]);
    const swap = concatHex([
      toFunctionSelector('function exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))'),
      enc('(address,address,uint24,address,uint256,uint256,uint160)', [[WETH, USDC, 500, HERE, ETHER, 0n, 0n]]),
    ]);
    const data = encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), args: [[swap, sweep]] });
    expect(await told(FORK, data, (now) => [moveToken(now, WETH, ME, FORK, ETHER), moveToken(now, USDC, FORK, SERVICE, 270n), moveToken(now, USDC, FORK, ME, 89_730n)])).toEqual([usdc(270n)]);
  });

  it('nothing is looked for where nobody takes one, and where the call does not say', async () => {
    const moves: Does = (now) => [moveToken(now, WETH, ME, UR, ETHER), moveToken(now, USDC, UR, SERVICE, 5n)];
    expect(await told(UR, execute('0x00', v3(WETH, USDC, SENDER)), moves)).toBeUndefined();
    expect(await told(UR, '0x12345678', moves)).toBeUndefined();
  });
});
