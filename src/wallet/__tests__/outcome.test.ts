/**
 * Audit H3 (auth-gates-rpc.md §3): one endpoint saying "turned back" was enough to show 「送れませんでした」, and an
 * owner who then sent again paid twice. Now a "turned back" is asked again of the public endpoints. The real
 * opinions / rpcKeys / outcome modules; fetch is a fake per URL (nothing leaves the test).
 */
import { numberToHex, type Hex } from 'viem';

import { getNetwork, setCustomNetworks, type Network } from '@/core/chain/networks';
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { settleOutcome, setOutcomePause, waitAndSettle } from '../outcome';
import { setRpcUrl } from '../rpcKeys';
import { clearRpcDisagreement, rpcDisagreed } from '../rpcTrust';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

const RELAY = 'https://relay.example.org/v1/key';
const HASH = `0x${'ab'.repeat(32)}` as Hex;
const ZERO32 = `0x${'00'.repeat(32)}`;

/** An endpoint that answers the receipt of HASH with `status` (null: no receipt; 'down': no answer at all). */
function endpoint(status: '0x0' | '0x1' | null | 'down'): FakeRpc {
  const rpc = fakeRpc();
  rpc.handlers = {
    eth_chainId: () => ({ result: '0x1' }),
    eth_blockNumber: () => ({ result: numberToHex(200n) }),
    eth_getTransactionReceipt: () =>
      status === 'down'
        ? { httpStatus: 503 }
        : status === null
          ? { result: null }
          : {
              result: {
                transactionHash: HASH, transactionIndex: '0x0', blockHash: `0x${'33'.repeat(32)}`, blockNumber: numberToHex(150n),
                from: `0x${'11'.repeat(20)}`, to: `0x${'22'.repeat(20)}`, cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x1',
                contractAddress: null, logs: [], logsBloom: `0x${'00'.repeat(256)}`, status, type: '0x2', root: ZERO32,
              },
            },
  };
  return rpc;
}

let relay: FakeRpc;
let publicOnes: FakeRpc;
let net: { restore(): void };
const ETHEREUM: Network = getNetwork('ethereum');

beforeAll(async () => {
  net = fakeFetch((url) => (url === RELAY ? relay : publicOnes));
  grant('rpc.set');
  await setRpcUrl('ethereum', RELAY);
  setOutcomePause(async () => {});
});
afterAll(() => {
  net.restore();
  setOutcomePause(null);
});
beforeEach(() => {
  relay = endpoint('0x0');
  clearRpcDisagreement('ethereum');
});

describe('settleOutcome', () => {
  it('the owner\'s endpoint says turned back, a public one says it went through: sent, and the endpoint is marked', async () => {
    publicOnes = endpoint('0x1');
    await expect(settleOutcome(ETHEREUM, HASH, 'failed')).resolves.toBe('confirmed');
    expect(rpcDisagreed('ethereum')).toBe(true);
    // Only the public ones were asked again, never the owner's own.
    expect(relay.calls).not.toContain('eth_getTransactionReceipt');
  });

  it('a public one says turned back too: turned back', async () => {
    publicOnes = endpoint('0x0');
    await expect(settleOutcome(ETHEREUM, HASH, 'failed')).resolves.toBe('failed');
    expect(rpcDisagreed('ethereum')).toBe(false);
  });

  it('no public one can say (down, or no receipt yet): unsure, after a few tries', async () => {
    publicOnes = endpoint('down');
    await expect(settleOutcome(ETHEREUM, HASH, 'failed')).resolves.toBe('unsure');
    publicOnes = endpoint(null);
    await expect(settleOutcome(ETHEREUM, HASH, 'failed')).resolves.toBe('unsure');
    expect(publicOnes.calls.filter((m) => m === 'eth_getTransactionReceipt').length).toBeGreaterThanOrEqual(6);
  });

  it('a network the owner added has no one else to ask: unsure', async () => {
    setCustomNetworks([{ ...ETHEREUM, id: 'custom:777', name: 'Mine', chain: { ...ETHEREUM.chain, id: 777 }, rpcs: [RELAY] } as Network]);
    publicOnes = endpoint('0x1');
    await expect(settleOutcome(getNetwork('custom:777'), HASH, 'failed')).resolves.toBe('unsure');
    setCustomNetworks([]);
  });

  it('nothing is asked again for a send that went through or is still out', async () => {
    publicOnes = endpoint('0x0');
    await expect(settleOutcome(ETHEREUM, HASH, 'confirmed')).resolves.toBe('confirmed');
    await expect(settleOutcome(ETHEREUM, HASH, 'pending')).resolves.toBe('pending');
    expect(publicOnes.calls).toEqual([]);
  });

  it('a new endpoint drops the mark', async () => {
    publicOnes = endpoint('0x1');
    await settleOutcome(ETHEREUM, HASH, 'failed');
    expect(rpcDisagreed('ethereum')).toBe(true);
    grant('rpc.set');
    await setRpcUrl('ethereum', RELAY);
    expect(rpcDisagreed('ethereum')).toBe(false);
  });
});

describe('H3 regression: only the relay lies', () => {
  it('the send screen says sent, not 「送れませんでした」', async () => {
    publicOnes = endpoint('0x1');
    await expect(waitAndSettle(ETHEREUM, HASH, 10_000)).resolves.toBe('confirmed');
  }, 30_000);
});
