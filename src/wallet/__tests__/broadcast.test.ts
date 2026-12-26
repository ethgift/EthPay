/**
 * What came of putting signed bytes out (docs/security/fixes/clock-send.md §4, audit M10): only "every RPC turned
 * them away for what they are" is 'refused'; an answer that never came back is 'unknown', never "not sent". The real
 * broadcast / opinions / chainState; fetch is a fake chain with three RPCs sharing one pool (nothing leaves the test).
 * A public test key only.
 */
import { keccak256, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { fakeChain, type FakeChain, type SendMode } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { broadcast } from '../broadcast';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const A = 'https://ethereum-rpc.publicnode.com';
const B = 'https://eth.drpc.org';
const C = 'https://mainnet.gateway.tenderly.co';
const FUNDS = 'insufficient funds for gas * price + value';

let chain: FakeChain;
let net: { restore(): void };
let raw: Hex;
let hash: Hex;

beforeAll(async () => {
  raw = await privateKeyToAccount(KEY).signTransaction({
    type: 'eip1559',
    chainId: 1,
    nonce: 7,
    to: '0x00000000000000000000000000000000000000aa',
    value: 1n,
    gas: 21_000n,
    maxFeePerGas: 30n * 10n ** 9n,
    maxPriorityFeePerGas: 10n ** 9n,
  });
  hash = keccak256(raw);
});
afterEach(() => net.restore());

/** The three RPCs of the network, in the order they are asked, each answering as it is told. */
function rpcs(a: SendMode, b: SendMode, c: SendMode) {
  chain = fakeChain({ from: ME, nonce: 7 });
  chain.rpc(A, a);
  chain.rpc(B, b);
  chain.rpc(C, c);
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
}

it('A takes it and the answer is lost, B says "already known": accepted', async () => {
  rpcs('lost', 'ok', 'down');
  expect((await broadcast('ethereum', raw, hash)).outcome).toBe('accepted');
  expect(chain.taken).toEqual([raw]);
});

it('A takes it and the answer is lost, B says "nonce too low", no receipt anywhere: unknown, not refused', async () => {
  rpcs('lost', 'nonce too low: next nonce 8, tx nonce 7', 'down');
  const said = await broadcast('ethereum', raw, hash);
  expect(said.outcome).toBe('unknown');
  expect(said.errors).toHaveLength(3);
  expect(chain.taken).toEqual([raw]);
});

it('"nonce too low" with its receipt already there: accepted', async () => {
  rpcs('ok', 'down', 'down');
  await broadcast('ethereum', raw, hash);
  chain.mine();
  expect((await broadcast('ethereum', raw, hash)).outcome).toBe('accepted');
});

it('every RPC says "insufficient funds": refused', async () => {
  rpcs(FUNDS, FUNDS, FUNDS);
  const said = await broadcast('ethereum', raw, hash);
  expect(said.outcome).toBe('refused');
  expect(chain.taken).toEqual([]);
});

it('A says "insufficient funds", B does not answer: unknown (B may have it), never refused', async () => {
  rpcs(FUNDS, 'lost', FUNDS);
  expect((await broadcast('ethereum', raw, hash)).outcome).toBe('unknown');
  rpcs(FUNDS, 'down', FUNDS);
  expect((await broadcast('ethereum', raw, hash)).outcome).toBe('unknown');
});

it('one RPC that takes it is enough, whatever the others say', async () => {
  rpcs(FUNDS, 'down', 'ok');
  expect((await broadcast('ethereum', raw, hash)).outcome).toBe('accepted');
});

it('another number in the pool outbidding it is not "refused": something else may be in its place', async () => {
  rpcs('replacement transaction underpriced', 'replacement transaction underpriced', 'replacement transaction underpriced');
  expect((await broadcast('ethereum', raw, hash)).outcome).toBe('unknown');
});
