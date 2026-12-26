import { encodeFunctionData, getAddress, parseAbi } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction } from '@/core/decode/decode';
import { SHOP_FACTORIES } from '@/core/shop/contract/chain';

import { callsUnlistedOwnShop } from '../unlistedShop';

/**
 * Audit L17 (what was left): a site's call to a shop the signing account owns, though this phone's list does not name
 * it, is found by asking the chain (the factory made it, and owner() is the signer) before the sheet is shown. Only
 * where contract shops exist; a slow or failed answer leaves the request as it was.
 */
const mockFeatures = { shopContract: true };
jest.mock('@/wallet/features', () => ({
  get SHOP_CONTRACT() {
    return mockFeatures.shopContract;
  },
}));
type Read = { address: string; functionName: string };
const mockChain: { reads: Read[]; answer: (r: Read) => Promise<unknown> } = { reads: [], answer: async () => null };
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({
    readContract: (r: Read) => {
      mockChain.reads.push(r);
      return mockChain.answer(r);
    },
  }),
}));

const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const SOMEONE = getAddress('0xbad0000000000000000000000000000000000bad');
const SHOP = getAddress('0x1111111111111111111111111111111111111111');
const abi = parseAbi(['function setTill(uint32,address)', 'function setPayout(address)']);
const setTill = decodeTransaction({ to: SHOP, data: encodeFunctionData({ abi, functionName: 'setTill', args: [2, SOMEONE] }) });
const local = NETWORKS.local;
const chainSays = (made: boolean, owner: unknown) => {
  mockChain.answer = async (r) => {
    if (r.functionName === 'isShop') return made;
    if (r.functionName === 'owner') return owner;
    throw new Error('revert');
  };
};

beforeEach(() => {
  mockFeatures.shopContract = true;
  mockChain.reads = [];
  chainSays(true, ME);
});

it('a plain call to a shop the factory made and the signer owns is one', async () => {
  expect(await callsUnlistedOwnShop(local, setTill, ME)).toBe(true);
  expect(mockChain.reads.map((r) => [r.functionName, getAddress(r.address)])).toEqual([
    ['isShop', SHOP_FACTORIES[31337]],
    ['owner', SHOP],
  ]);
});

it('is not, when someone else owns it, or the factory did not make it', async () => {
  chainSays(true, SOMEONE);
  expect(await callsUnlistedOwnShop(local, setTill, ME)).toBe(false);
  chainSays(false, ME);
  expect(await callsUnlistedOwnShop(local, setTill, ME)).toBe(false);
});

it('a read that fails or does not come back in time leaves the request as it was', async () => {
  mockChain.answer = async () => {
    throw new Error('offline');
  };
  expect(await callsUnlistedOwnShop(local, setTill, ME)).toBe(false);
  mockChain.answer = () => new Promise(() => {});
  const started = Date.now();
  expect(await callsUnlistedOwnShop(local, setTill, ME, 30)).toBe(false);
  expect(Date.now() - started).toBeLessThan(1000);
});

it('asks nothing in a build without contract shops, on a chain without a factory, or for a call that is red or not a call', async () => {
  mockFeatures.shopContract = false;
  expect(await callsUnlistedOwnShop(local, setTill, ME)).toBe(false);
  mockFeatures.shopContract = true;
  expect(await callsUnlistedOwnShop(NETWORKS.ethereum, setTill, ME)).toBe(false);
  const payout = decodeTransaction({ to: SHOP, data: encodeFunctionData({ abi, functionName: 'setPayout', args: [SOMEONE] }) });
  expect(await callsUnlistedOwnShop(local, payout, ME)).toBe(false);
  expect(await callsUnlistedOwnShop(local, decodeTransaction({ to: SHOP, value: 1n }), ME)).toBe(false);
  expect(mockChain.reads).toEqual([]);
});
