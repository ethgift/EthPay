/**
 * Read-only, against the real JPYC on Ethereum and Polygon
 * (`npm run test:live`): that it takes signed allowances, and for which
 * domain. A key made for the question signs a permit of nothing; nothing
 * is sent and nothing is paid.
 */
import { createChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';
import { tokensFor } from '@/core/tokens/registry';

import { permitDomain } from '../permit';

jest.setTimeout(60_000);

describe.each(['ethereum', 'polygon'] as const)('JPYC on %s', (id) => {
  it('confirms the domain its permits are signed for', async () => {
    const network = NETWORKS[id];
    const jpyc = tokensFor(id).find((t) => t.symbol === 'JPYC')!.address!;
    expect(await permitDomain(createChainClient(network), jpyc, network.chain.id)).toEqual({ name: 'JPY Coin', version: '1', chainId: network.chain.id, verifyingContract: jpyc });
  });
});
