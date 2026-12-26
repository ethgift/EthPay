import * as chains from 'viem/chains';

import { realNetworkName } from '../networkAdd';
import { networkWithChainId } from '../networks';

/** Audit A4-L65: the table of well-known networks, held against viem's own list. */
const all = Object.values(chains as unknown as Record<string, { id: number; name: string; testnet?: boolean }>).filter((c) => typeof c?.id === 'number');

it('every number in the table is that network in viem, and one with real money', () => {
  const named = [...new Set(all.map((c) => c.id))].filter((id) => realNetworkName(id));
  expect(named.length).toBe(26);
  for (const id of named) {
    const same = all.filter((c) => c.id === id && !c.testnet);
    expect(same.map((c) => c.name).join()).toContain(realNetworkName(id));
    // The app's own networks are refused before this.
    expect(networkWithChainId(id, true)).toBeNull();
  }
});

it('a number not in it, and a test network, say nothing', () => {
  expect(realNetworkName(7_777_777)).toBeNull();
  expect(realNetworkName(11155111)).toBeNull();
  expect(realNetworkName(97)).toBeNull();
});
