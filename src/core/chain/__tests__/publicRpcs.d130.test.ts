/**
 * D130 (audit A2-L25, docs/security/DECISIONS_2026-12-13.md): three public RPCs of the built-in networks no longer
 * answered when checked read-only on 2026-12-12 and 2026-12-13 (cloudflare-eth.com: no receipt for any hash;
 * polygon-rpc.com: a key needed; sepolia.drpc.org: not on the free plan), so the checks of the usual RPC's answers
 * (a cancel's vote, the next number, 送れず) had drpc alone on Ethereum and Polygon, and none but rpcs[0] on Sepolia.
 * They are Tenderly's public gateway now, in the same places. Nothing is called here.
 */
import { NETWORKS } from '../networks';

const DEAD = ['cloudflare-eth.com', 'polygon-rpc.com', 'sepolia.drpc.org'];

describe('D130: the public RPCs that did not answer are replaced with Tenderly\'s public gateway', () => {
  it('Ethereum: publicnode, drpc, then Tenderly (rpcs[2])', () => {
    expect(NETWORKS.ethereum.rpcs).toEqual(['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co']);
  });

  it('Polygon: publicnode, drpc, then Tenderly (rpcs[2])', () => {
    expect(NETWORKS.polygon.rpcs).toEqual(['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org', 'https://polygon.gateway.tenderly.co']);
  });

  it('Sepolia: publicnode, then Tenderly (rpcs[1])', () => {
    expect(NETWORKS.sepolia.rpcs).toEqual(['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.gateway.tenderly.co']);
  });

  it('Base is unchanged (its three answered)', () => {
    expect(NETWORKS.base.rpcs).toEqual(['https://base-rpc.publicnode.com', 'https://mainnet.base.org', 'https://base.drpc.org']);
  });

  it('no built-in network keeps a host that did not answer', () => {
    for (const n of Object.values(NETWORKS)) for (const url of n.rpcs) expect(DEAD.some((d) => new URL(url).host === d)).toBe(false);
  });
});
