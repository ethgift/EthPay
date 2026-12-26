/**
 * M10 (docs/security/AUDIT_2026-12-09.md; PoC docs/security/poc/tests/ts/sendflow/m10.test.ts, expectation reversed):
 * the node takes the transaction but the answer is lost, and the next RPC says "already known" / "nonce too low".
 * The send screen said "send again", kept nothing, and sending again went out with the next number: two payments.
 * Now the transaction is written down (history and activity, with its bytes) before it goes, an answer that is lost
 * is "not known yet" (never "not sent"), a second send to the same recipient is called out and asks Face ID or the
 * PIN, and a site gets the hash instead of "failed". The real chainState / rpcKeys / txActivity / nonces / broadcast
 * modules; only the Keychain is memory and fetch a fake chain (nothing leaves the test). A public test key only.
 */
import type { Address, Hex } from 'viem';

import { quoteFee } from '@/core/chain/fees';
import { clockNowOrWall } from '@/core/guard/clock';
import { addSend } from '@/core/history/history';
import { recentTwin } from '@/core/history/twin';
import { nativeToken } from '@/core/tokens/registry';
import { buildTransfer } from '@/core/tokens/transfer';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { getClient, getHistoryStore } from '../chainState';
import { setRpcUrl } from '../rpcKeys';
import { sentAt } from '../spending';
import { checkAll, getActivityStore, NotSent, resetTxActivity, sendNow, setTxSigner, submitTx, type Sent } from '../txActivity';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
// The wait for a site's receipt that recordSent starts on its own is not what is looked at here (it would poll the
// fake chain for two minutes after the test).
jest.mock('../outcome', () => ({ ...jest.requireActual('../outcome'), waitAndSettle: async () => 'pending' }));

// (The project has no type definitions for Node's own modules: this one is named here as far as it is used.)
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const HERE = expect.getState().testPath!.replace(/\/[^/]+$/, '');

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SHOP = '0x00000000000000000000000000000000000000aa' as Address;
const ETH = nativeToken('ethereum');
const HALF = 5n * 10n ** 17n;
/** The owner's own RPC (asked first), which really takes the transaction; then the public ones. */
const OWN = 'https://own-rpc.example.org/v3/0123456789abcdef0123456789abcdef';
const PUBLIC = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
const wallet = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY) };

let chain: FakeChain;
let net: { restore(): void };

beforeAll(async () => {
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  grant('rpc.set');
  await setRpcUrl('ethereum', OWN);
});
afterAll(() => net.restore());
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  chain.rpc(OWN);
  for (const url of PUBLIC) chain.rpc(url);
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
});

/** The own RPC takes it and its answer is lost; every public one answers `others`. */
function ownTakesItAndTheAnswerIsLost(others: string) {
  chain.rpcs.get(OWN)!.send = 'lost';
  for (const url of PUBLIC) chain.rpcs.get(url)!.send = others;
}

/** What send/confirm.tsx does after the swipe, with the same modules; the phase it shows. */
async function confirmScreen(): Promise<{ out: Sent; phase: 'sending' | 'failed' | 'unsure'; twinBefore: boolean }> {
  const tx = buildTransfer(ETH, ME, SHOP, HALF);
  const fee = await quoteFee(getClient('ethereum'), tx);
  const twinBefore = !!recentTwin(getHistoryStore().get(), { to: SHOP, network: 'ethereum', now: clockNowOrWall() });
  const out = await sendNow({
    signer: wallet,
    accountId: 'acc',
    from: ME,
    networkId: 'ethereum',
    tx,
    fee,
    fn: '送金',
    site: null,
    kind: 'send',
    record: (hash) => getHistoryStore().update((l) => addSend(l, { hash, network: 'ethereum', tokenId: ETH.id, from: ME, to: SHOP, amount: HALF.toString(), ...sentAt(), status: 'pending' })),
  });
  return { out, phase: out.outcome === 'refused' ? 'failed' : out.outcome === 'unknown' ? 'unsure' : 'sending', twinBefore };
}

describe('M10', () => {
  it('answer lost + next RPC says "already known": taken, written down once, and a second send is called out first', async () => {
    ownTakesItAndTheAnswerIsLost('ok');
    const first = await confirmScreen();
    expect(first.out.outcome).toBe('accepted');
    expect(first.phase).toBe('sending');
    expect(getHistoryStore().get()).toMatchObject([{ hash: first.out.hash, status: 'pending' }]);
    expect(getActivityStore().get()).toMatchObject([{ state: 'sent', hashes: [first.out.hash], nonce: 7, delivery: 'accepted' }]);
    expect(chain.taken).toHaveLength(1);
    // Swiping again for the same recipient: the screen calls out the send of a moment ago, and asks Face ID or the
    // PIN whatever the amount, before anything is signed (confirm.tsx: needsAuthNow || twin).
    expect(recentTwin(getHistoryStore().get(), { to: SHOP, network: 'ethereum', now: clockNowOrWall() })).toMatchObject({ send: { hash: first.out.hash }, minutes: 1 });
    expect(first.twinBefore).toBe(false);
  });

  it('answer lost + next RPC says "nonce too low": not known yet (never "send again"), and the watcher finds it in a block', async () => {
    ownTakesItAndTheAnswerIsLost('nonce too low: next nonce 8, tx nonce 7');
    const first = await confirmScreen();
    expect(first.out.outcome).toBe('unknown');
    expect(first.phase).toBe('unsure');
    expect(getActivityStore().get()).toMatchObject([{ state: 'sent', hashes: [first.out.hash], delivery: 'unknown' }]);
    chain.mine();
    await checkAll();
    expect(getActivityStore().get()[0]).toMatchObject({ state: 'done', mined: first.out.hash });
    expect(chain.taken).toHaveLength(1);
    expect(await whatIs(chain.taken[0])).toMatchObject({ nonce: 7, to: SHOP, value: HALF });
  });

  it('every RPC turns it away: 送れませんでした with the reason, and its number is free for the next', async () => {
    ownTakesItAndTheAnswerIsLost('insufficient funds for gas * price + value');
    chain.rpcs.get(OWN)!.send = 'insufficient funds for gas * price + value';
    const first = await confirmScreen();
    expect(first.phase).toBe('failed');
    expect(getActivityStore().get()).toMatchObject([{ state: 'lost', hashes: [] }]);
    // Still counted toward the 24-hour amount (signed is signed), but not called out as a send that may have arrived.
    expect(getHistoryStore().get()).toMatchObject([{ status: 'failed' }]);
    expect(recentTwin(getHistoryStore().get(), { to: SHOP, network: 'ethereum', now: clockNowOrWall() })).toBeNull();
    chain.rpcs.forEach((r) => (r.send = 'ok'));
    const second = await confirmScreen();
    expect(second.out.nonce).toBe(7);
    expect(chain.taken).toHaveLength(1);
  });

  it('the send screen never says "send again", and no longer talks about numbers', () => {
    const src = readFileSync(`${HERE}/../../app/send/confirm.tsx`, 'utf8');
    expect(src).not.toMatch(/もう一度送って/);
    expect(src).not.toMatch(/前の送金がまだ終わっていません/);
    expect(src).toMatch(/まだ確かめられません/);
  });

  it('a site transaction (txActivity.send) whose answer was lost: the page gets the hash, and it stays out, not lost', async () => {
    ownTakesItAndTheAnswerIsLost('nonce too low: next nonce 8, tx nonce 7');
    setTxSigner({ withSigningKey: (_id, fn) => fn(KEY), accountIdOf: (a) => (a === ME ? 'acc' : undefined) });
    try {
      const tx = buildTransfer(ETH, ME, SHOP, HALF);
      const fee = await quoteFee(getClient('ethereum'), tx);
      const r = submitTx({ from: ME, networkId: 'ethereum', tx, fee, decoded: { kind: 'send-native', to: SHOP, value: HALF } as never, site: 'shop.example' });
      const got = await r.sent.then(
        (hash) => hash,
        (e: unknown) => e,
      );
      expect(got).not.toBeInstanceOf(NotSent);
      const rec = getActivityStore().get().find((x) => x.id === r.id);
      expect(rec).toMatchObject({ state: 'sent', hashes: [got], delivery: 'unknown', kind: 'site' });
      expect(getHistoryStore().get()).toMatchObject([{ hash: got, to: SHOP }]);
      expect(chain.taken).toHaveLength(1);
    } finally {
      setTxSigner(null);
    }
  });
});
