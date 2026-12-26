/**
 * Audit A2-L3 (docs/security/AUDIT_2026-12-11.md, PoCs F09-02-code/oneEndpointFailed and F09-02-impact/oneLiarDefault):
 * the "turned back" re-check (audit H3) asked rpcs[0] of the network again, the public endpoint the wallet's fallback
 * client answers from when no own endpoint is set or the own one fails. One wrong rpcs[0] then made a send that went
 * through read 「取り消しになりました」, and the owner could pay twice. Now the re-check asks rpcs[1] and rpcs[2]
 * only. A test network keeps rpcs[0] and rpcs[1], as before (review of the merged fixes): Sepolia's rpcs[1] refuses
 * free use, and with it alone nothing settled there. The real opinions / outcome / rpcKeys / rpcTrust / chainState /
 * viem code; only global fetch is faked per URL (nothing leaves the test).
 */
import { numberToHex, type Hex } from 'viem';

import { customNetwork, getNetwork, setCustomNetworks, type Network } from '@/core/chain/networks';
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { opinions, publicOpinions } from '../opinions';
import { settleOutcome, setOutcomePause, waitAndSettle } from '../outcome';
import { setRpcUrl } from '../rpcKeys';
import { clearRpcDisagreement, rpcDisagreed } from '../rpcTrust';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

const OWN = 'https://relay.example.org/v1/key';
const HASH = `0x${'cd'.repeat(32)}` as Hex;
const ZERO32 = `0x${'00'.repeat(32)}`;

/** An endpoint that answers the receipt of HASH with `status` (null: no receipt yet; 'down': 503). */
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
                transactionHash: HASH, transactionIndex: '0x0', blockHash: `0x${'44'.repeat(32)}`, blockNumber: numberToHex(150n),
                from: `0x${'11'.repeat(20)}`, to: `0x${'22'.repeat(20)}`, cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x1',
                contractAddress: null, logs: [], logsBloom: `0x${'00'.repeat(256)}`, status, type: '0x2', root: ZERO32,
              },
            },
  };
  return rpc;
}

const ETHEREUM: Network = getNetwork('ethereum');
const [FIRST, SECOND, THIRD] = ETHEREUM.rpcs;
let byUrl: Record<string, FakeRpc> = {};
let net: { restore(): void };
const receipts = (url: string) => (byUrl[url]?.calls ?? []).filter((m) => m === 'eth_getTransactionReceipt').length;
const urlsOf = (n: Network) => publicOpinions(n).map((c) => (c.transport as { url?: string }).url);

async function setOwn(id: 'ethereum' | 'polygon' | 'base', url: string | null) {
  grant(url ? 'rpc.set' : 'rpc.remove');
  await setRpcUrl(id, url);
}

beforeAll(() => {
  net = fakeFetch((url) => byUrl[url.replace(/\/$/, '')]);
  setOutcomePause(async () => {});
});
afterAll(() => {
  net.restore();
  setOutcomePause(null);
});
beforeEach(() => clearRpcDisagreement('ethereum'));
afterEach(async () => {
  for (const id of ['ethereum', 'polygon', 'base'] as const) await setOwn(id, null);
});

describe('A2-L3: which public endpoints the re-check asks', () => {
  it('ethereum, polygon and base: rpcs[1] and rpcs[2], with no own endpoint and with one set (rpcs[0] is the fallback\'s)', async () => {
    for (const id of ['ethereum', 'polygon', 'base'] as const) {
      const n = getNetwork(id);
      expect(urlsOf(n)).toEqual([n.rpcs[1], n.rpcs[2]]);
      await setOwn(id, OWN);
      expect(urlsOf(n)).toEqual([n.rpcs[1], n.rpcs[2]]);
      await setOwn(id, null);
    }
  });

  it('an own endpoint that is one of rpcs[1] and rpcs[2] (a host EthPay does not know, kept from before D80) is left out by its URL too', async () => {
    const base = getNetwork('base');
    await setOwn('base', base.rpcs[1]);
    expect(urlsOf(base)).toEqual([base.rpcs[2]]);
    await setOwn('ethereum', THIRD);
    expect(urlsOf(ETHEREUM)).toEqual([SECOND]);
  });

  it('a test network keeps rpcs[0], as before A2-L3 (review of the merged fixes): sepolia rpcs[0] and rpcs[1], the local chain its one RPC; a network the owner added: none', () => {
    const sepolia = getNetwork('sepolia');
    expect(urlsOf(sepolia)).toEqual([sepolia.rpcs[0], sepolia.rpcs[1]]);
    const local = getNetwork('local');
    expect(urlsOf(local)).toEqual([local.rpcs[0]]);
    const mine = customNetwork({ chainId: 777, name: 'Mine', rpc: OWN, symbol: 'ETH' });
    setCustomNetworks([mine]);
    expect(urlsOf(getNetwork(mine.id))).toEqual([]);
    setCustomNetworks([]);
  });
});

describe('A4-L77: an own endpoint of a company that runs a standard one', () => {
  const DRPC = 'https://lb.drpc.org/ogrpc?network=ethereum&dkey=k';
  const asked = (n: Network) => opinions(n).map((c) => (c.transport as { url?: string }).url);

  it('the opinions: that standard one is left out, and the next comes in', async () => {
    expect(asked(ETHEREUM)).toEqual([FIRST, SECOND, THIRD]);
    await setOwn('ethereum', DRPC);
    expect(asked(ETHEREUM)).toEqual([DRPC, FIRST, THIRD]);
    await setOwn('ethereum', OWN);
    expect(asked(ETHEREUM)).toEqual([OWN, FIRST, SECOND]);
    await setOwn('base', DRPC);
    const base = getNetwork('base');
    expect(asked(base)).toEqual([DRPC, base.rpcs[0], base.rpcs[1]]);
  });

  it('the public opinions: it is only left out; rpcs[0] never comes in its place (A2-L3)', async () => {
    await setOwn('ethereum', DRPC);
    expect(urlsOf(ETHEREUM)).toEqual([THIRD]);
    await setOwn('base', DRPC);
    expect(urlsOf(getNetwork('base'))).toEqual([getNetwork('base').rpcs[1]]);
  });

  it('a send that dRPC alone says was turned back, at both its doors, is not failed', async () => {
    await setOwn('ethereum', DRPC);
    byUrl = { [DRPC]: endpoint('0x0'), [FIRST]: endpoint(null), [SECOND]: endpoint('0x0'), [THIRD]: endpoint(null) };
    await expect(waitAndSettle(ETHEREUM, HASH, 10_000)).resolves.toBe('unsure');
    expect(receipts(SECOND)).toBe(0);
  }, 30_000);
});

describe('A2-L3: one wrong rpcs[0] no longer settles a send "turned back"', () => {
  it('no own endpoint: rpcs[0] says 0x0, the others have no receipt yet: unsure on the send screen and in the watcher', async () => {
    byUrl = { [FIRST]: endpoint('0x0'), [SECOND]: endpoint(null), [THIRD]: endpoint(null) };
    await expect(waitAndSettle(ETHEREUM, HASH, 10_000)).resolves.toBe('unsure');
    // The watcher's call (txActivity.check).
    await expect(settleOutcome(ETHEREUM, HASH, 'failed', 1)).resolves.toBe('unsure');
    // rpcs[0] gave the first answer only; rpcs[1] and rpcs[2] were asked again.
    expect(receipts(FIRST)).toBe(1);
    expect(receipts(SECOND)).toBeGreaterThanOrEqual(1);
    expect(receipts(THIRD)).toBeGreaterThanOrEqual(1);
  }, 30_000);

  it('own endpoint set but answering 503: the fallback answers from rpcs[0], which is not asked again: unsure', async () => {
    await setOwn('ethereum', OWN);
    byUrl = { [OWN]: endpoint('down'), [FIRST]: endpoint('0x0'), [SECOND]: endpoint(null), [THIRD]: endpoint(null) };
    await expect(waitAndSettle(ETHEREUM, HASH, 10_000)).resolves.toBe('unsure');
    expect(receipts(OWN)).toBeGreaterThanOrEqual(1);
    expect(receipts(FIRST)).toBe(1);
  }, 30_000);

  it('an own endpoint kept from before D80 that is rpcs[1] says 0x0, and no other has a receipt: it is not asked again, unsure', async () => {
    await setOwn('ethereum', SECOND);
    byUrl = { [FIRST]: endpoint(null), [SECOND]: endpoint('0x0'), [THIRD]: endpoint(null) };
    await expect(waitAndSettle(ETHEREUM, HASH, 10_000)).resolves.toBe('unsure');
    expect(receipts(SECOND)).toBe(1);
    expect(receipts(THIRD)).toBeGreaterThanOrEqual(1);
  }, 30_000);
});

describe('A2-L3 controls: honest answers settle as before', () => {
  it('rpcs[1] says turned back too: failed', async () => {
    byUrl = { [FIRST]: endpoint('0x0'), [SECOND]: endpoint('0x0'), [THIRD]: endpoint(null) };
    await expect(waitAndSettle(ETHEREUM, HASH, 10_000)).resolves.toBe('failed');
  }, 30_000);

  it('the own endpoint says turned back and rpcs[2] says it went through: confirmed, and the own endpoint is marked', async () => {
    await setOwn('ethereum', OWN);
    byUrl = { [OWN]: endpoint('0x0'), [FIRST]: endpoint(null), [SECOND]: endpoint(null), [THIRD]: endpoint('0x1') };
    await expect(waitAndSettle(ETHEREUM, HASH, 10_000)).resolves.toBe('confirmed');
    expect(rpcDisagreed('ethereum')).toBe(true);
  }, 30_000);

  it('sepolia, rpcs[1] refusing everything as sepolia.drpc.org does today (HTTP 400): rpcs[0] says turned back: failed on the send screen and in the watcher, as before A2-L3 (not unsure for ever)', async () => {
    const sepolia = getNetwork('sepolia');
    const refused = fakeRpc();
    for (const m of ['eth_chainId', 'eth_blockNumber', 'eth_getTransactionReceipt']) refused.handlers[m] = () => ({ httpStatus: 400, body: 'chain is not available on free plan' });
    byUrl = { [sepolia.rpcs[0]]: endpoint('0x0'), [sepolia.rpcs[1]]: refused };
    await expect(waitAndSettle(sepolia, HASH, 10_000)).resolves.toBe('failed');
    await expect(settleOutcome(sepolia, HASH, 'failed', 1)).resolves.toBe('failed');
    // rpcs[0] gave the first answer and was asked again (one server's word, on a test network); rpcs[1] was asked too.
    expect(receipts(sepolia.rpcs[0])).toBeGreaterThanOrEqual(2);
    expect(receipts(sepolia.rpcs[1])).toBeGreaterThanOrEqual(1);
  }, 30_000);
});
