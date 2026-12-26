/**
 * The sending of the 2026-12-23 audit (A4-L40, A4-I122, A4-I123, A4-I124), in the way of m11.regression.test.ts: the
 * real txActivity / requestFlow / nonces / broadcast / history; the Keychain is memory and fetch a fake chain
 * (nothing leaves the test). A public test key.
 */
import type { Address, Hex } from 'viem';

import { quoteFee } from '@/core/chain/fees';
import * as networks from '@/core/chain/networks';
import { decodeTransaction } from '@/core/decode/decode';
import { clockNow } from '@/core/guard/clock';
import { addSend, type SendRecord } from '@/core/history/history';
import { nativeToken } from '@/core/tokens/registry';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { getClient, getHistoryStore } from '../chainState';
import { reservedSpends } from '../reserved';
import { setRpcUrl } from '../rpcKeys';
import { cancelWaiting, checkAll, getActivityStore, NotSent, resetTxActivity, sendNow, setTxSigner, submitTx } from '../txActivity';
import { markUnlocked } from '../unlockClock';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
// The wait for a receipt that recordSent starts on its own is not what is looked at here.
jest.mock('../outcome', () => ({ ...jest.requireActual('../outcome'), waitAndSettle: async () => 'pending' }));

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SITE = '0x000000000000000000000000000000000000dEaD' as Address;
const ETH = nativeToken('ethereum');
const OWN = 'https://own-rpc.example.org/v3/0123456789abcdef0123456789abcdef';
const PUBLIC = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY), accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined) };

let chain: FakeChain;
let net: { restore(): void };

beforeAll(async () => {
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  grant('rpc.set');
  await setRpcUrl('ethereum', OWN);
});
afterAll(() => {
  setTxSigner(null);
  net.restore();
});
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  chain.rpc(OWN);
  for (const url of PUBLIC) chain.rpc(url);
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  markUnlocked(clockNow());
  setTxSigner(signer);
});
afterEach(() => jest.restoreAllMocks());

async function siteSends(value: bigint) {
  const tx = { from: ME, to: SITE, value };
  const fee = await quoteFee(getClient('ethereum'), tx);
  return submitTx({ from: ME, networkId: 'ethereum', tx, fee, decoded: decodeTransaction(tx), site: 'shop.example' });
}
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise<void>((r) => setImmediate(() => r()));
};
const until = async (holds: () => boolean) => {
  for (let i = 0; i < 200 && !holds(); i++) await new Promise<void>((r) => setTimeout(r, 10));
  expect(holds()).toBe(true);
};
const full = () => {
  throw new Error('database or disk is full');
};

describe('A4-L40: what cannot be written down does not go out', () => {
  it("a site's transaction whose history row cannot be written is not sent, and its page is told", async () => {
    const write = jest.spyOn(getHistoryStore(), 'update').mockImplementation(full);
    const { sent } = await siteSends(10n ** 17n);
    await expect(sent).rejects.toBeInstanceOf(NotSent);
    expect(write).toHaveBeenCalled();
    expect(chain.taken).toEqual([]);
    expect(getActivityStore().get().map((x) => x.state)).toEqual(['lost']);
    expect(reservedSpends()).toEqual([]);
  });

  it('nor does its page wait for ever when the list of transactions cannot be written either', async () => {
    const list = getActivityStore();
    const real = list.update;
    let left = 1; // The line 発信待ち is still written; nothing after it.
    jest.spyOn(list, 'update').mockImplementation((fn) => (left-- > 0 ? real(fn) : full()));
    const { sent } = await siteSends(10n ** 17n);
    await expect(sent).rejects.toMatchObject({ reason: 'failed' });
    expect(chain.taken).toEqual([]);
    // With room again, the next look ends the line.
    jest.restoreAllMocks();
    await checkAll();
    expect(getActivityStore().get().map((x) => x.state)).toEqual(['lost']);
  });

  it('one that cannot be put in the list at all is not taken: nothing stays reserved', async () => {
    jest.spyOn(getActivityStore(), 'update').mockImplementation(full);
    await expect(siteSends(10n ** 17n)).rejects.toThrow('disk is full');
    expect(reservedSpends()).toEqual([]);
    expect(chain.taken).toEqual([]);
  });

  it('written, it goes and is counted', async () => {
    const { sent } = await siteSends(10n ** 17n);
    const hash = await sent;
    expect((await Promise.all(chain.taken.map(whatIs))).map((x) => x.value)).toEqual([10n ** 17n]);
    expect(getHistoryStore().get()).toMatchObject([{ hash, tokenId: ETH.id, amount: (10n ** 17n).toString(), fromSite: true }]);
    await settle();
  });
});

/** Makes every question of `method` wait for its answer until the returned function is called. */
function hold(method: string): () => void {
  const real = globalThis.fetch;
  let go!: () => void;
  const gate = new Promise<void>((r) => (go = r));
  const spy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(init?.body ?? '').includes(`"${method}"`)) await gate;
    return real(input, init);
  });
  return () => {
    spy.mockRestore();
    go();
  };
}

describe('A4-I122: 発信待ち can be taken back until it is written down as sent', () => {
  it('while its number is asked for: it ends at once, its page is told, and nothing goes out', async () => {
    const release = hold('eth_getTransactionCount');
    const { id, sent } = await siteSends(1n);
    await settle();
    expect(getActivityStore().get()[0].state).toBe('waiting');
    expect(cancelWaiting(id)).toBe(true);
    await expect(sent).rejects.toMatchObject({ reason: 'cancelled' });
    release();
    await new Promise<void>((r) => setTimeout(r, 200));
    expect(chain.taken).toEqual([]);
    expect(getActivityStore().get()[0]).toMatchObject({ state: 'cancelled', hashes: [] });
    expect(getHistoryStore().get()).toEqual([]);
    expect(reservedSpends()).toEqual([]);
    // The number it was given is free for the next.
    const next = await siteSends(2n);
    await next.sent;
    expect((await Promise.all(chain.taken.map(whatIs))).map((x) => [x.nonce, x.value])).toEqual([[7, 2n]]);
  });

  it('taken back while the fee of now is read: the owner is not asked about it any more', async () => {
    const first = await siteSends(1n);
    await first.sent;
    const asked = jest.fn(async () => true);
    const tx = { from: ME, to: SITE, value: 2n };
    const fee = { ...(await quoteFee(getClient('ethereum'), tx)), maxFee: 1n, maxFeePerGas: 1n };
    const second = submitTx({ from: ME, networkId: 'ethereum', tx, fee, decoded: decodeTransaction(tx), site: 'shop.example', reconfirm: asked });
    expect(second.waits).toBe(true);
    const release = hold('eth_getBlockByNumber');
    chain.mine();
    await checkAll();
    await settle();
    expect(cancelWaiting(second.id)).toBe(true);
    await expect(second.sent).rejects.toMatchObject({ reason: 'cancelled' });
    release();
    await new Promise<void>((r) => setTimeout(r, 200));
    expect(asked).not.toHaveBeenCalled();
    expect(chain.taken).toHaveLength(1);
  });

  it('once it is out, it is not taken back', async () => {
    const { id, sent } = await siteSends(1n);
    await sent;
    expect(cancelWaiting(id)).toBe(false);
  });
});

/** The owner's own send, from the send screen. */
async function ownSend(value: bigint) {
  const tx = { from: ME, to: SITE, value };
  const fee = await quoteFee(getClient('ethereum'), tx);
  return sendNow({
    signer,
    accountId: 'acc',
    from: ME,
    networkId: 'ethereum',
    tx,
    fee,
    fn: '送金',
    site: null,
    kind: 'send',
    record: (hash) =>
      getHistoryStore().update((l) => addSend(l, { hash, network: 'ethereum', tokenId: ETH.id, from: ME, to: SITE, amount: value.toString(), at: Date.now(), status: 'pending' })),
  });
}

describe('A4-I124: what waits behind a send that never went out goes at once', () => {
  it("the owner's own send is turned away by every RPC: the site's transaction behind it goes out with its number", async () => {
    const release = hold('eth_sendRawTransaction');
    for (const rpc of chain.rpcs.values()) rpc.send = 'insufficient funds for gas * price + value';
    const own = ownSend(1n);
    await until(() => getActivityStore().get().some((x) => x.state === 'sent'));
    const site = await siteSends(2n);
    expect(site.waits).toBe(true);
    release();
    expect((await own).outcome).toBe('refused');
    for (const rpc of chain.rpcs.values()) rpc.send = 'ok';
    await site.sent;
    expect((await Promise.all(chain.taken.map(whatIs))).map((x) => [x.nonce, x.value])).toEqual([[7, 2n]]);
  });
});

describe('A4-I123: how a send ended reaches its history row, also when the screen no longer waits for it', () => {
  const rows = () => getHistoryStore().get().map((x) => x.status);
  const mark = (status: SendRecord['status']) => getHistoryStore().update((l) => l.map((x) => ({ ...x, status })));

  it.each(['pending', 'unsure'] as const)('turned back in its block, said by the public endpoints too: a row %s becomes failed', async (before) => {
    await ownSend(1n);
    mark(before);
    chain.mine('reverted');
    await checkAll();
    expect(getActivityStore().get()[0].state).toBe('failed');
    expect(rows()).toEqual(['failed']);
  });

  it('gone through: a row that could not be settled becomes confirmed', async () => {
    await ownSend(1n);
    mark('unsure');
    chain.mine();
    await checkAll();
    expect(rows()).toEqual(['confirmed']);
  });

  it('one endpoint alone says turned back, and there is no other to ask: it is 確かめ中, so the warning about paying twice stays', async () => {
    const network = networks.findNetwork('ethereum')!;
    await ownSend(1n);
    chain.mine('reverted');
    // As a network the owner added: only its own endpoint answers for it.
    const only = jest.spyOn(networks, 'findNetwork').mockReturnValue({ ...network, rpcs: [] });
    await checkAll();
    only.mockRestore();
    expect(getActivityStore().get()[0].state).toBe('failed');
    expect(rows()).toEqual(['unsure']);
  });

  it('nothing of it got in: the row stays as it was (the home list says 送れず)', async () => {
    await ownSend(1n);
    chain.latest += 1;
    chain.nonce += 1;
    chain.pool = [];
    for (let i = 0; i < 3; i++) await checkAll();
    expect(getActivityStore().get()[0].state).toBe('lost');
    expect(rows()).toEqual(['pending']);
  });
});
