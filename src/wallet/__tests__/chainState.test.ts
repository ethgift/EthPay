/**
 * L13 (docs/security/AUDIT_2026-12-09.md): the cached read client of a network
 * must not outlive a change of its RPC URLs. Nothing here talks to a network:
 * the tests only read which URLs the client's fallback transport was made with.
 */
import { grant } from '../authGate';
import { getClient } from '../chainState';
import { addCustomNetwork, getNetworkStore, removeCustomNetwork } from '../networkState';
import { setRpcUrl as setRpcUrlGuarded } from '../rpcKeys';

// The owner confirmed each change (authGate): these tests are about the client, not the PIN.
const setRpcUrl: typeof setRpcUrlGuarded = (n, url) => {
  grant(url ? 'rpc.set' : 'rpc.remove');
  return setRpcUrlGuarded(n, url);
};
const clear = () => {
  for (const n of getNetworkStore().get()) {
    grant('network.remove');
    removeCustomNetwork(n.chainId);
  }
};

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

type Fallback = { transports: { value?: { url?: string } }[] };

/** The RPC URLs a client asks, in order. */
function urlsOf(id: Parameters<typeof getClient>[0]): string[] {
  const t = getClient(id).transport as unknown as Fallback;
  return t.transports.map((x) => x.value?.url ?? '');
}

const RPC_A = 'https://rpc-a.example.org/v1/key-a';
const RPC_B = 'https://rpc-b.example.org/v1/key-b';
const add = (rpc: string) => {
  grant('network.add');
  addCustomNetwork({ chainId: 42161, name: 'Arb', rpc, symbol: 'ETH', explorer: null });
};

afterEach(clear);

describe('getClient: RPC URLs and the cached client (L13)', () => {
  it('an added network removed and added again with the same chainId uses the new RPC, not the old one', () => {
    add(RPC_A);
    expect(urlsOf('custom:42161')).toEqual([RPC_A]);
    clear();
    add(RPC_B);
    expect(urlsOf('custom:42161')).toEqual([RPC_B]);
  });

  it('the same client is reused while nothing changed', () => {
    add(RPC_A);
    expect(getClient('custom:42161')).toBe(getClient('custom:42161'));
  });

  it('an own RPC set or removed builds a new client (without relying on resetClient)', async () => {
    const before = urlsOf('ethereum');
    expect(before).not.toContain(RPC_A);
    await setRpcUrl('ethereum', RPC_A);
    expect(urlsOf('ethereum')).toEqual([RPC_A, ...before]);
    await setRpcUrl('ethereum', RPC_B);
    expect(urlsOf('ethereum')).toEqual([RPC_B, ...before]);
    await setRpcUrl('ethereum', null);
    expect(urlsOf('ethereum')).toEqual(before);
  });
});
