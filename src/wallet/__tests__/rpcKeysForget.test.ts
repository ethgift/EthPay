import { secureStorage } from '@/core/vault/secureStorage';

import { getClient } from '../chainState';
import { forgetRpcKeys, loadRpcKeys, rpcUrlFor } from '../rpcKeys';

// A read that has taken its value waits here while a test holds it, so that an erasure lands in the middle.
let mockHold: Promise<void> | null = null;
let release: () => void = () => {};
afterEach(() => {
  mockHold = null;
  release();
});
jest.mock('@/core/vault/secureStorage', () => {
  const mem = jest.requireActual('@/core/vault/storage').memoryStorage();
  return {
    secureStorage: {
      ...mem,
      async get(k: string) {
        const v = await mem.get(k);
        // The added networks' list of chain ids (D134) is read by the erasure itself: not held.
        if (mockHold && k !== 'rpc.custom.ids') await mockHold;
        return v;
      },
    },
  };
});
const mockMade: { network: string; extra: string[] }[] = [];
jest.mock('@/core/chain/client', () => {
  const real = jest.requireActual('@/core/chain/client');
  return {
    ...real,
    createChainClient: (network: { id: string }, extra: string[] = [], transport?: unknown) => {
      mockMade.push({ network: network.id, extra: [...extra] });
      return real.createChainClient(network, extra, transport);
    },
  };
});

// Placeholders of a known provider's form (D80), not keys.
const ETH = 'https://eth-mainnet.g.alchemy.com/v2/placeholder';
const BASE = 'https://base-mainnet.g.alchemy.com/v2/placeholder';
const POLYGON = 'https://polygon-mainnet.g.alchemy.com/v2/placeholder';

// Audit A2-L50: a new install erases the owner's endpoints from the Keychain and from memory; what was being read
// at that moment is not taken into memory after it.
it('an erasure while the endpoints are being read leaves them erased', async () => {
  await secureStorage.set('rpc.ethereum', ETH);
  await secureStorage.set('rpc.base', BASE);
  mockHold = new Promise<void>((r) => (release = () => r()));
  const loading = loadRpcKeys(); // has read rpc.ethereum, and waits
  await forgetRpcKeys();
  mockHold = null;
  release();
  await loading;
  expect(rpcUrlFor('ethereum')).toBeUndefined();
  expect(rpcUrlFor('base')).toBeUndefined();
  expect(await secureStorage.get('rpc.ethereum')).toBeNull();
  expect(await secureStorage.get('rpc.base')).toBeNull();
});

it('an erasure drops a client made with the endpoint', async () => {
  await secureStorage.set('rpc.ethereum', ETH);
  await loadRpcKeys();
  getClient('ethereum');
  expect(mockMade.at(-1)).toEqual({ network: 'ethereum', extra: [ETH] });
  await forgetRpcKeys();
  getClient('ethereum');
  expect(mockMade.at(-1)).toEqual({ network: 'ethereum', extra: [] });
});

it('after an erasure, what is set again is read again', async () => {
  await forgetRpcKeys();
  await secureStorage.set('rpc.polygon', POLYGON);
  await loadRpcKeys();
  expect(rpcUrlFor('polygon')).toBe(POLYGON);
});
