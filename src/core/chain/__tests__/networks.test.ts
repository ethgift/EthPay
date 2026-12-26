import { tokensFor } from '@/core/tokens/registry';

import { customNetwork, findNetwork, getNetwork, isBuiltin, isNetworkId, networkWithChainId, selectableNetworks, setCustomNetworks, txNetwork, type NetworkId } from '../networks';

describe('networks', () => {
  afterEach(() => setCustomNetworks([]));

  it('adds a network by RPC with its own currency', () => {
    const n = customNetwork({ chainId: 42161, name: ' Arbitrum ', rpc: 'https://arb1.arbitrum.io/rpc', symbol: 'eth', explorer: 'https://arbiscan.io/' });
    expect(n).toMatchObject({ id: 'custom:42161', name: 'Arbitrum', explorer: 'https://arbiscan.io', rpcs: ['https://arb1.arbitrum.io/rpc'] });
    expect(n.chain.id).toBe(42161);
    setCustomNetworks([n]);
    expect(getNetwork('custom:42161').name).toBe('Arbitrum');
    expect(selectableNetworks(false).map((x) => x.id)).toContain('custom:42161');
    expect(tokensFor('custom:42161')).toMatchObject([{ id: 'custom:42161:eth', address: null }]);
  });

  // Found 2026-12-17: a release build said 「Sepolia（テスト） はもう入っています」 of a network that is in none of its lists.
  it('a chain id the app has already: listed or not in this build, and never free to add', () => {
    // Sepolia: refused in every build; in a list only in a development build.
    expect(networkWithChainId(11155111, true)).toMatchObject({ network: { id: 'sepolia' }, listed: true });
    expect(networkWithChainId(11155111, false)).toMatchObject({ network: { id: 'sepolia' }, listed: false });
    expect(networkWithChainId(1, false)).toMatchObject({ network: { id: 'ethereum' }, listed: true });
    // One the owner added is in the list of every build.
    setCustomNetworks([customNetwork({ chainId: 42161, name: 'Arbitrum', rpc: 'https://arb1.arbitrum.io/rpc', symbol: 'ETH' })]);
    expect(networkWithChainId(42161, false)).toMatchObject({ network: { id: 'custom:42161' }, listed: true });
    expect(networkWithChainId(10, false)).toBeNull();
  });

  it('falls back to Ethereum for a removed network and checks ids', () => {
    expect(getNetwork('custom:999').id).toBe('ethereum');
    expect(isNetworkId('custom:10')).toBe(true);
    expect(isNetworkId('custom:x')).toBe(false);
    expect(isNetworkId('polygon')).toBe(true);
    expect(selectableNetworks(false).map((x) => x.id)).not.toContain('local');
  });

  it('a name every object has is no network: not built in, not an id, found nowhere', () => {
    for (const id of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(isBuiltin(id)).toBe(false);
      expect(isNetworkId(id)).toBe(false);
      expect(findNetwork(id as NetworkId)).toBeNull();
      expect(() => txNetwork(id as NetworkId)).toThrow('Unknown network.');
      expect(getNetwork(id as NetworkId).id).toBe('ethereum');
    }
    for (const id of ['ethereum', 'polygon', 'base', 'sepolia', 'local'] as const) expect(isBuiltin(id)).toBe(true);
  });
});
