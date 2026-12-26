/**
 * What the sheet says that the owner has does not hang on one server (the owner's decision D8 of 2026-12-24): two are
 * asked, and one that lies, says what nobody can have, or stands in for another that is busy, neither takes the owner's
 * money off the sheet nor makes a 0 of it. All of it is really read here (wallet/holdings.ts, atStake.ts, opinions.ts):
 * only the servers are played.
 */
import { act, cleanup } from '@testing-library/react-native';

import { NETWORKS } from '@/core/chain/networks';
import type { Decoded } from '@/core/decode/decode';
import { bodyOf, DEBT, f, MAX, ME, read, requestOf, sheet, THIEF, USDC, WETH, wordsNow } from '@/test/drawRequest';
import { cometOf, contractCalls, only, servicesAbi, type Contracts } from '@/test/fakeContracts';
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';
import { renderWithTheme } from '@/test/render';
import { COMET } from '@/test/requestMocks';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/tokenState', () => ({ ...jest.requireActual('@/wallet/tokenState'), ...jest.requireActual('@/test/requestMocks').tokenState }));
jest.mock('@/wallet/protectedStores', () => ({ ...jest.requireActual('@/wallet/protectedStores'), ...jest.requireActual('@/test/requestMocks').protectedStores }));
jest.mock('@/wallet/chainState', () => ({ ...jest.requireActual('@/wallet/chainState'), getHistoryStore: () => ({ get: () => [], subscribe: () => () => {} }) }));

const [FIRST, SECOND, THIRD] = NETWORKS.ethereum.rpcs;
let servers: Record<string, FakeRpc>;
let net: { restore(): void };
beforeEach(() => {
  net = fakeFetch((url) => servers[url.replace(/\/$/, '')]);
});
afterEach(() => net.restore());
const server = (contracts: Contracts): FakeRpc => {
  const rpc = fakeRpc();
  rpc.handlers.eth_call = contractCalls(servicesAbi, contracts);
  return rpc;
};
const busy = (): FakeRpc => {
  const rpc = fakeRpc();
  rpc.handlers.eth_call = () => ({ httpStatus: 429 });
  return rpc;
};
const HAS = 1_250_000000n;
const usdc = (held: bigint): Contracts => ({ [USDC]: { balanceOf: only(ME, held, 0n), allowance: 0n, symbol: 'USDC', decimals: 6 } });
/** So much in the wallet, and as much at Compound III. */
const owns = (held: bigint) => server({ ...usdc(held), [COMET]: cometOf(ME, USDC, held, []) });

/** The sheet's words, once nothing is being read any more. */
async function said(d: Decoded): Promise<string> {
  await renderWithTheme(sheet(requestOf(d, true)));
  for (let i = 0; i < 160 && /…/.test(wordsNow().join()); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
  const words = bodyOf(wordsNow()).join('\n');
  await cleanup();
  expect(words).not.toContain('…');
  return words;
}
const all = read(USDC, f('approve', THIEF, MAX));
const take = read(COMET, f('allow', THIEF, true));

describe('an allowance of all the USDC: what the owner has of it is in the title', () => {
  // As the liar has it, USDC's contract is a market of Compound III in which nothing lies.
  const market = () => server({ [WETH]: { balanceOf: 0n, allowance: 0n, symbol: 'WETH', decimals: 18 }, [USDC]: { ...cometOf(ME, WETH, 0n, []), symbol: 'USDC', decimals: 6 } });
  it.each<[string, () => FakeRpc, () => FakeRpc]>([
    ['both servers say so', () => owns(HAS), () => owns(HAS)],
    ['the second one says 0', () => owns(HAS), () => owns(0n)],
    ['the first one says 0', () => owns(0n), () => owns(HAS)],
    ['the second one says that USDC is a market with nothing in it', () => owns(HAS), market],
    ['the first one says that', market, () => owns(HAS)],
    ['the second one says what nobody can have', () => owns(HAS), () => owns(MAX)],
    ['the first one says that', () => owns(MAX), () => owns(HAS)],
  ])('%s', async (_name, first, second) => {
    servers = { [FIRST]: first(), [SECOND]: second() };
    const words = await said(all);
    expect(words).toContain('あなたの\n1,250 USDC\nの送金許可を相手に与えますか？');
    expect(words).not.toMatch(/何も預けていません|分かりません|とても大きな数/);
  });
});

describe('the first server is busy, and the second one, which stands in for it too, says that there is nothing', () => {
  it('the third is asked: what it knows of is said', async () => {
    servers = { [FIRST]: busy(), [SECOND]: owns(0n), [THIRD]: owns(HAS) };
    expect(await said(all)).toContain('1,250 USDC');
    expect(await said(take)).toContain('1,250 USDC');
  });
  it('nobody else answers: that it is not known, never one server’s 0', async () => {
    servers = { [FIRST]: busy(), [SECOND]: owns(0n), [THIRD]: busy(), ...Object.fromEntries(NETWORKS.ethereum.rpcs.slice(3).map((url) => [url, busy()])) };
    expect(await said(all)).toContain('今の残高は分かりません。');
    expect(await said(take)).toContain('いくら預けてあるかは分かりません。');
  });
  it('two say so: then it is so', async () => {
    servers = { [FIRST]: busy(), [SECOND]: owns(0n), [THIRD]: owns(0n) };
    expect(await said(all)).toContain('今の残高は 0 USDC');
    expect(await said(take)).toContain('今は、そこに何も預けていません。');
  });
  it('nor by one server’s word what a loan is counted in', async () => {
    // (5,000 USDC in the units of WETH would be next to nothing.)
    const lends = (token: string) => server({ [DEBT]: { UNDERLYING_ASSET_ADDRESS: token } });
    servers = { [FIRST]: busy(), [SECOND]: lends(WETH), [THIRD]: lends(USDC) };
    const words = await said(read(DEBT, f('approveDelegation', THIEF, 5_000_000000n)));
    expect(words).not.toMatch(/0\.000001|WETH/);
    expect(words).toContain('その量は、このアプリでは読めません。');
  });
});
