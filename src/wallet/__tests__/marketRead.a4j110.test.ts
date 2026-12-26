/**
 * A4-J110 (the security review of 2026-12-23): which of the contracts that an order at an NFT market calls tokens are
 * collections, asked of every RPC of the network side by side before the swipe.
 */
import { encodeFunctionData, getAddress, parseAbi, zeroAddress, zeroHash, type Address, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { majorTokens } from '@/core/tokens/majorList';

import { marketCheck, tokenKinds, withTokenKinds } from '../marketRead';

const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const SEAPORT = getAddress('0x0000000000000068f116a894984e2db1123eb395');
const APES = getAddress('0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d');
const WETH = getAddress('0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2');
const JUNK = getAddress('0x1111111111111111111111111111111111111111');

type Read = { address: Address; functionName: string };
const mockRpcs: { answers: ((r: Read) => Promise<unknown>)[] } = { answers: [] };
jest.mock('../opinions', () => ({ opinions: () => mockRpcs.answers.map((readContract) => ({ readContract })) }));
let mockTokens: { address: string }[] = [];
jest.mock('../tokenState', () => ({ allTokens: () => mockTokens }));

const net = NETWORKS.ethereum;
/** An RPC that tells the truth. */
const honest = async ({ address, functionName }: Read) => {
  if (functionName === 'supportsInterface' && address === APES) return true;
  if (functionName === 'decimals' && address === JUNK) return 18;
  throw new Error('execution reverted');
};
/** One that calls everything a token. */
const lying = async ({ functionName }: Read) => (functionName === 'decimals' ? 18 : false);
const down = () => Promise.reject(new Error('fetch failed'));
const silent = () => new Promise<never>(() => {});

const abi = parseAbi([
  'struct O { uint8 k; address t; uint256 i; uint256 a; uint256 b; }',
  'struct C { uint8 k; address t; uint256 i; uint256 a; uint256 b; address to; }',
  'struct P { address offerer; address zone; O[] offer; C[] ask; uint8 form; uint256 f; uint256 u; bytes32 z; uint256 s; bytes32 c; uint256 n; }',
  'struct S { P p; bytes signature; }',
  'function fulfillOrder(S order, bytes32 conduit)',
]);
type Row = [number, Address, bigint, bigint];
const order = (offers: Row[], asks: Row[]): Hex =>
  encodeFunctionData({
    abi,
    args: [
      {
        p: { offerer: THIEF, zone: zeroAddress, offer: offers.map(([k, t, i, a]) => ({ k, t, i, a, b: a })), ask: asks.map(([k, t, i, a]) => ({ k, t, i, a, b: a, to: THIEF })), form: 0, f: 0n, u: 2n ** 40n, z: zeroHash, s: 1n, c: zeroHash, n: BigInt(asks.length) },
        signature: '0x',
      },
      zeroHash,
    ],
  });
const tx = (data: Hex) => ({ to: SEAPORT, value: 0n, data });
const read = (data: Hex) => withPayee(decodeTransaction(tx(data)), tx(data), ME);

beforeAll(() => void majorTokens('ethereum'));
beforeEach(() => {
  mockTokens = [];
  mockRpcs.answers = [honest, honest];
});

it('one RPC that calls it a collection is enough, whatever another says', async () => {
  mockRpcs.answers = [lying, honest];
  await expect(tokenKinds(net, [APES, JUNK])).resolves.toEqual({ nfts: new Set([APES.toLowerCase()]), sure: true });
});

it('not sure when nobody says that it is a token', async () => {
  mockRpcs.answers = [down, down];
  await expect(tokenKinds(net, [JUNK])).resolves.toEqual({ nfts: new Set(), sure: false });
  // (Only because nobody answered: the sheet says so, A4-J179.)
  mockRpcs.answers = [];
  await expect(tokenKinds(net, [JUNK])).resolves.toEqual({ nfts: new Set(), sure: false, silent: true });
  mockRpcs.answers = [silent];
  await expect(tokenKinds(net, [JUNK], 20)).resolves.toEqual({ nfts: new Set(), sure: false, silent: true });
  // One counted in whole pieces: collections older than the standard say so too.
  mockRpcs.answers = [async ({ functionName }) => (functionName === 'decimals' ? 0 : false)];
  await expect(tokenKinds(net, [JUNK])).resolves.toEqual({ nfts: new Set(), sure: false });
});

it('waits for a slower RPC, by the time it has at most', async () => {
  mockRpcs.answers = [lying, (r) => new Promise((resolve, reject) => setTimeout(() => void honest(r).then(resolve, reject), 30))];
  await expect(tokenKinds(net, [APES], 500)).resolves.toMatchObject({ nfts: new Set([APES.toLowerCase()]) });
  mockRpcs.answers = [lying, silent];
  await expect(tokenKinds(net, [JUNK], 20)).resolves.toEqual({ nfts: new Set(), sure: true });
});

it('asks about the contracts that the app does not know as tokens, and about nothing else', () => {
  const takes = order([[1, JUNK, 0n, 5n]], [[1, APES, 0n, 3743n]]);
  expect(marketCheck(net, read(takes), tx(takes))).toEqual({ decoded: read(takes), ask: [JUNK, APES] });
  // One that the owner added is asked about too: a site can ask to have it added.
  mockTokens = [{ address: APES }];
  expect(marketCheck(net, read(takes), tx(takes)).ask).toEqual([JUNK, APES]);
  mockTokens = [];
  // Paid in WETH, which is on the app's list: nothing to ask, and nothing to wait for.
  const buy = order([[2, APES, 8n, 1n]], [[1, WETH, 0n, 10n ** 18n]]);
  expect(marketCheck(net, read(buy), tx(buy))).toEqual({ decoded: read(buy), ask: [] });
  const other = { to: SEAPORT, value: 0n, data: '0x12345678' as Hex };
  expect(marketCheck(net, read(other.data), other)).toEqual({ decoded: read(other.data), ask: [] });
});

it('a token of the app’s list called a collection (A4-J111), and too many to ask about: not read', () => {
  const taken = order([], [[2, WETH, 10n ** 19n, 1n]]);
  expect(read(taken)).toMatchObject({ redFlag: 'payee' });
  expect(marketCheck(net, read(taken), tx(taken))).toMatchObject({ decoded: { redFlag: 'unreadable' }, ask: [] });
  mockTokens = [{ address: JUNK }];
  const added = order([], [[2, JUNK, 10n ** 19n, 1n]]);
  expect(marketCheck(net, read(added), tx(added))).toMatchObject({ decoded: { redFlag: 'unreadable' }, ask: [] });
  const many = order([1, 2, 3, 4, 5].map((n): Row => [1, getAddress(`0x${String(n).repeat(40)}`), 0n, 1n]), [[1, WETH, 0n, 1n]]);
  expect(marketCheck(net, read(many), tx(many))).toMatchObject({ decoded: { redFlag: 'unreadable' }, ask: [] });
});

it('the wrapped coins, and USDC where no list has it, are known too (A4-J133)', () => {
  const base = NETWORKS.base;
  const [weth, usdc] = [getAddress('0x4200000000000000000000000000000000000006'), getAddress('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913')];
  for (const [network, token] of [[base, weth], [base, usdc], [NETWORKS.polygon, getAddress('0x3c499c542cef5e3811e1192ce70d8cc03d5c3359')], [NETWORKS.polygon, getAddress('0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270')]] as const) {
    const buy = order([[2, APES, 8n, 1n]], [[1, token, 0n, 10n ** 6n]]);
    expect(marketCheck(network, read(buy), tx(buy))).toEqual({ decoded: read(buy), ask: [] });
    // Called an NFT, its number would be an amount of it.
    const taken = order([], [[2, token, 10n ** 19n, 1n]]);
    expect(marketCheck(network, read(taken), tx(taken))).toMatchObject({ decoded: { redFlag: 'unreadable' }, ask: [] });
  }
  expect(marketCheck(base, read(order([], [[1, JUNK, 0n, 1n]])), tx(order([], [[1, JUNK, 0n, 1n]]))).ask).toEqual([JUNK]);
});

it('the sheet then: not read, for a collection called a token and when it is not sure; else as it was', () => {
  const takes = order([[1, JUNK, 0n, 5n]], [[1, APES, 0n, 3743n]]);
  const d = read(takes);
  const told = withTokenKinds(d, tx(takes), ME, { nfts: new Set([APES.toLowerCase()]), sure: true });
  expect(told).toMatchObject({ redFlag: 'unreadable' });
  expect(withTokenKinds(d, tx(takes), ME, { nfts: new Set(), sure: false })).toMatchObject({ redFlag: 'unreadable' });
  expect(withTokenKinds(d, tx(takes), ME, { nfts: new Set(), sure: true })).toBe(d);
});
