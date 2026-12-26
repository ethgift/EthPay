import { secureStorage } from '@/core/vault/secureStorage';

import { grant } from '../authGate';
import { forgetRpcKeys, loadRpcKeys, ownRpcAllowed, rpcUrlFor, setRpcUrl } from '../rpcKeys';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

// Placeholders of a known provider's form (D80), not keys.
const SEPOLIA = 'https://eth-sepolia.g.alchemy.com/v2/placeholder';
const ARBITRUM = 'https://arb-mainnet.g.alchemy.com/v2/placeholder';

// Found 2026-12-17: an endpoint registered for Sepolia was saved, and not read back at the next start (only
// Ethereum's, Polygon's and Base's were); nor was it erased at a new install's first start.
describe("the owner's endpoint is kept for every network that takes one", () => {
  it('one set for Sepolia is read back at the next start', async () => {
    grant('rpc.set');
    await setRpcUrl('sepolia', SEPOLIA);
    expect(await secureStorage.get('rpc.sepolia')).toBe(SEPOLIA);
    // The next start: memory is empty, the Keychain is read.
    await forgetMemory();
    await loadRpcKeys();
    expect(rpcUrlFor('sepolia')).toBe(SEPOLIA);
  });

  it("a new install's first start erases Sepolia's too", async () => {
    await secureStorage.set('rpc.sepolia', SEPOLIA);
    await forgetRpcKeys();
    expect(await secureStorage.get('rpc.sepolia')).toBeNull();
    await loadRpcKeys();
    expect(rpcUrlFor('sepolia')).toBeUndefined();
  });

  it('an added network takes none: nothing is written, the leave is not used up, and nothing is in memory', async () => {
    expect(ownRpcAllowed('custom:42161')).toBe(false);
    expect(ownRpcAllowed('local')).toBe(false);
    grant('rpc.set');
    await expect(setRpcUrl('custom:42161', ARBITRUM)).rejects.toThrow();
    expect(rpcUrlFor('custom:42161')).toBeUndefined();
    expect(await secureStorage.get('rpc.custom:42161')).toBeNull();
    // The leave given for it is still there: a set for a network that takes one goes through without another.
    await setRpcUrl('sepolia', SEPOLIA);
    expect(rpcUrlFor('sepolia')).toBe(SEPOLIA);
  });

  it('every network the paste screen can register for is one that is read back', () => {
    for (const n of ['ethereum', 'polygon', 'base', 'sepolia'] as const) expect(ownRpcAllowed(n)).toBe(true);
  });
});

/** Empties what is in memory as a new start would, leaving the Keychain: an erasure, then the entries put back. */
async function forgetMemory() {
  const kept = await secureStorage.get('rpc.sepolia');
  await forgetRpcKeys();
  if (kept) await secureStorage.set('rpc.sepolia', kept);
}
