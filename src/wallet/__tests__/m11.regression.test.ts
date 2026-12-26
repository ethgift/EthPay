/**
 * M11 (docs/security/AUDIT_2026-12-09.md; PoC docs/security/poc/tests/ts/sendflow/m11.test.ts, expectation reversed):
 * a site's transactions waiting their turn were not in the history, so the 24-hour check did not see them: ε, then
 * C−ε three times while the first was not in a block, all went with the swipe alone. Now what the owner says yes to
 * is counted as reserved from that moment (the owner's decision of 2026-12-11), its own history rows take its place
 * as it is signed, and taking it back (or it being lost) gives it up. The real requestFlow.confirmation() that
 * web.tsx calls after the swipe, the real txActivity / spending / chainState / nonces / broadcast; only the Keychain
 * is memory, the owner's settings plain values, and fetch a fake chain (nothing leaves the test). A public test key.
 */
import { encodeFunctionData, erc20Abi, type Address, type Hex } from 'viem';

import { quoteFee } from '@/core/chain/fees';
import { decodeTransaction } from '@/core/decode/decode';
import { clockNow, setClockSource } from '@/core/guard/clock';
import { usedInWindow } from '@/core/limits/limits';
import { nativeToken } from '@/core/tokens/registry';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { getClient, getHistoryStore } from '../chainState';
import { confirmation } from '../requestFlow';
import { reservedSpends } from '../reserved';
import { setRpcUrl } from '../rpcKeys';
import { needsAuthNow } from '../spending';
import { cancelWaiting, checkAll, getActivityStore, NotSent, resetTxActivity, setTxSigner, submitTx } from '../txActivity';
import { markUnlocked } from '../unlockClock';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
// The wait for a site's receipt that recordSent starts on its own is not what is looked at here.
jest.mock('../outcome', () => ({ ...jest.requireActual('../outcome'), waitAndSettle: async () => 'pending' }));
const mockLimits: Record<string, string> = {};
const mockContacts: { name: string; address: string; trusted: boolean }[] = [];
jest.mock('../protectedStores', () => ({
  ...jest.requireActual('../protectedStores'),
  getLimitsStore: () => ({ get: () => mockLimits }),
  getContactsStore: () => ({ get: () => mockContacts }),
  // 送金認証の設定の通り (the shipped default, the one the audit tried).
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SITE = '0x000000000000000000000000000000000000dEaD' as Address;
const ETH = nativeToken('ethereum');
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29' as Address;
/** 1 ETH goes with the swipe alone in 24 hours. */
const C = 10n ** 18n;
const EPS = 10n ** 16n;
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
  for (const k of Object.keys(mockLimits)) delete mockLimits[k];
  mockLimits[ETH.id] = C.toString();
  mockContacts.length = 0;
  markUnlocked(clockNow());
  setTxSigner(signer);
});

/**
 * What web.tsx does with a site's eth_sendTransaction: the fee is on the sheet; after the swipe, confirmation(); if
 * it asks, the owner here does not give the PIN (nothing is sent), else submitTx at once.
 */
async function siteAsks(tx: { to: Address; value: bigint; data?: Hex }) {
  const req = { from: ME, ...tx };
  const fee = await quoteFee(getClient('ethereum'), req);
  const decoded = decodeTransaction(tx);
  const { ask } = confirmation({ decoded, saw: { told: true, alike: false }, isTransaction: true, networkId: 'ethereum', plain: 'サイトの依頼を確認します。' });
  if (ask) return { ask, r: null };
  return { ask, r: submitTx({ from: ME, networkId: 'ethereum', tx: req, fee, decoded, site: 'evil.example' }) };
}
const pay = (value: bigint) => siteAsks({ to: SITE, value });

/** Lets what was started run to its end. */
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(() => r()));
};
/** The 24-hour count of a token as the checks see it: the history and what is reserved. */
const counted = (tokenId: string) => usedInWindow([...getHistoryStore().get(), ...reservedSpends()], [], tokenId, clockNow());

describe('M11: a site\'s waiting transactions count toward the 24-hour amount from the yes', () => {
  it('ε, then three of C−ε: the second C−ε asks (and the third); what goes out stays within C', async () => {
    const asks = [await pay(EPS)];
    await settle();
    for (let i = 0; i < 3; i++) asks.push(await pay(C - EPS));
    expect(asks.map((a) => a.ask)).toEqual([false, false, true, true]);
    expect(asks[1].r?.waits).toBe(true);

    // Each one in a block lets the next waiting one go: the two the owner let through, and nothing more.
    await asks[0].r!.sent;
    chain.mine();
    await checkAll();
    await asks[1].r!.sent;
    chain.mine();
    await checkAll();
    const out = await Promise.all(chain.taken.map(whatIs));
    expect(out.map((x) => x.value)).toEqual([EPS, C - EPS]);
    expect(out.reduce((a, b) => a + (b.value ?? 0n), 0n)).toBe(C);
    expect(getActivityStore().get().map((x) => x.state)).toEqual(['done', 'done']);
  });

  it('while it waits it is reserved; signed, its own history row takes the place (counted once)', async () => {
    const first = await pay(EPS);
    await first.r!.sent;
    const second = await pay(C - EPS);
    expect(second.r!.waits).toBe(true);
    expect(reservedSpends()).toMatchObject([{ tokenId: ETH.id, to: SITE, amount: (C - EPS).toString(), status: 'pending' }]);
    expect(getHistoryStore().get()).toHaveLength(1);
    expect(counted(ETH.id)).toBe(C);

    chain.mine();
    await checkAll();
    const hash = await second.r!.sent;
    expect(reservedSpends()).toEqual([]);
    expect(getHistoryStore().get()).toMatchObject([{ hash, amount: (C - EPS).toString() }, { amount: EPS.toString() }]);
    expect(counted(ETH.id)).toBe(C);
  });

  it('one that waits longer than the 24 hours still counts until it is signed (it has not gone yet)', async () => {
    let wall = Date.now();
    let ms = 5_000_000;
    setClockSource({ wall: () => wall, mono: () => ({ boot: 'm11', ms }) });
    try {
      markUnlocked(clockNow());
      await (await pay(EPS)).r!.sent;
      expect((await pay(C - EPS)).r!.waits).toBe(true);
      // The first one stuck out of a block for a day and an hour, the app open all along.
      wall += 25 * 3_600_000;
      ms += 25 * 3_600_000;
      // ε is out of the window now; the C−ε still waiting is not: C−ε + 2ε is past C.
      expect(needsAuthNow({ tokenId: ETH.id, to: SITE, amount: EPS })).toBe(false);
      expect(needsAuthNow({ tokenId: ETH.id, to: SITE, amount: 2n * EPS })).toBe(true);
      expect((await pay(2n * EPS)).ask).toBe(true);
    } finally {
      setClockSource(null);
    }
  });

  it('the send screen counts a waiting one too', async () => {
    await (await pay(EPS)).r!.sent;
    await pay(C / 2n);
    expect(needsAuthNow({ tokenId: ETH.id, to: SITE, amount: C / 2n })).toBe(true);
    expect(needsAuthNow({ tokenId: ETH.id, to: SITE, amount: C / 2n - EPS })).toBe(false);
  });

  it('taken back while it waits: the reservation goes, and the next is judged without it', async () => {
    await (await pay(EPS)).r!.sent;
    const second = await pay(C - EPS);
    const gone = second.r!.sent.catch((e: unknown) => e);
    expect(counted(ETH.id)).toBe(C);
    expect(cancelWaiting(second.r!.id)).toBe(true);
    expect(await gone).toBeInstanceOf(NotSent);
    expect(reservedSpends()).toEqual([]);
    expect(counted(ETH.id)).toBe(EPS);
    expect((await pay(C - EPS)).ask).toBe(false);
  });

  it('lost while it waits (its address taken out of use): the reservation goes', async () => {
    await (await pay(EPS)).r!.sent;
    const second = await pay(C - EPS);
    const gone = second.r!.sent.catch((e: unknown) => e);
    expect(reservedSpends()).toHaveLength(1);
    setTxSigner({ ...signer, accountIdOf: () => undefined });
    // Its turn comes when the first is in a block: then it is found to have no account to sign it.
    chain.mine();
    await checkAll();
    expect(await gone).toBeInstanceOf(NotSent);
    expect(getActivityStore().get().find((x) => x.id === second.r!.id)?.state).toBe('lost');
    expect(reservedSpends()).toEqual([]);
  });

  it('dropped with the app (a restart): no reservation is left (what waited never goes)', async () => {
    await (await pay(EPS)).r!.sent;
    await pay(C - EPS);
    expect(reservedSpends()).toHaveLength(1);
    resetTxActivity();
    expect(reservedSpends()).toEqual([]);
  });

  it('a waiting allowance of a listed token is reserved like a send', async () => {
    mockLimits['ethereum:JPYC'] = (10_000n * 10n ** 18n).toString();
    await (await pay(EPS)).r!.sent;
    const approve = (amount: bigint) => siteAsks({ to: JPYC, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SITE, amount] }) });
    const a = await approve(6_000n * 10n ** 18n);
    expect(a.ask).toBe(false);
    expect(a.r!.waits).toBe(true);
    expect(reservedSpends()).toMatchObject([{ tokenId: 'ethereum:JPYC', kind: 'allowance', to: SITE }]);
    // 6,000 waiting + 6,000 more is past the 10,000.
    expect((await approve(6_000n * 10n ** 18n)).ask).toBe(true);
  });
});
