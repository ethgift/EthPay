/**
 * Audit A2-L17, D108: a lock is treated like closing the app. Every site transaction that waits (発信待ち) when the
 * wallet locks ends 送れず, unsent, with no notice, and its page is told no (NotSent 'locked'); nothing of it goes out
 * at the next unlock. So does one whose turn is under way: its fee re-ask that the lock answers no (AuthProvider), a
 * Face ID yes heard after the lock, a send whose key can no longer be had, and one signed just as the wallet locked
 * and opened again. A site's transaction handed over after the lock ends at once. Before D108 these kept waiting and
 * went out at the next unlock, hours later if so. With no wallet screen while the screen is made anew (not a lock),
 * it still waits (relaunchFeeAskA2L48.test.tsx).
 * From the audit's PoC (docs/security/poc/2026-12-11/tests/G01-03-code/heldAcrossLock.test.ts, case 2), with the
 * fixtures of m12.regression.test.ts. The real txActivity / feeQuote / chainState / rpcKeys / nonces / broadcast;
 * only the Keychain is memory and fetch a fake chain (nothing leaves the test). A public test key only.
 */
import { numberToHex, parseTransaction, type Address, type Hex } from 'viem';

import { priced } from '@/core/chain/feeGuard';
import type { TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { fakeChain, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { getHistoryStore } from '../chainState';
import { guardedQuote } from '../feeQuote';
import { tellLocked, tellOpened } from '../lockSignal';
import { setRpcUrl } from '../rpcKeys';
import { checkAll, getActivityStore, NotSent, onTxEnded, resetTxActivity, setTxSigner, submitTx, type FeeReconfirm } from '../txActivity';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
// The wait for a site's receipt that recordSent starts on its own is not what is looked at here.
jest.mock('../outcome', () => ({ ...jest.requireActual('../outcome'), waitAndSettle: async () => 'pending' }));

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const ROUTER = '0x000000000000000000000000000000000000dEaD' as Address;
const GWEI = 10n ** 9n;
/** The owner's own RPC; then the public ones. */
const OWN = 'https://own-rpc.example.org/v3/0123456789abcdef0123456789abcdef';
const PUBLIC = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
const ethereum = NETWORKS.ethereum;

let chain: FakeChain;
let net: { restore(): void };
/** The base fee every RPC answers. */
let base = 10n * GWEI;

function answer(url: string) {
  const rpc = chain.rpc(url);
  rpc.handlers.eth_maxPriorityFeePerGas = () => ({ result: numberToHex(GWEI) });
  rpc.handlers.eth_estimateGas = () => ({ result: numberToHex(50_000n) });
  rpc.handlers.eth_feeHistory = (params) => ({
    result: {
      oldestBlock: numberToHex(90n),
      baseFeePerGas: Array.from({ length: Number(params[0]) + 1 }, () => numberToHex(base)),
      gasUsedRatio: Array.from({ length: Number(params[0]) }, () => 0.5),
      reward: Array.from({ length: Number(params[0]) }, () => [numberToHex(GWEI)]),
    },
  });
}

/** The vault's session: while it is closed the key cannot be had (WalletProvider.withSigningKey throws 'Locked.'). */
let open = true;
/** Set to lock the wallet just as the key is asked for: in the middle of a send. */
let lockOnSign = false;
/** What TxRunner hands over while the wallet is unlocked. */
const signer = {
  withSigningKey: <T,>(_id: string, fn: (k: Hex) => Promise<T>): Promise<T> => {
    if (lockOnSign) {
      lockOnSign = false;
      lock();
    }
    return open ? fn(KEY) : Promise.reject(new Error('Locked.'));
  },
  accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined),
};
/** What WalletProvider.lockFor does at once. TxRunner takes the signer away only after React's next commit. */
function lock() {
  open = false;
  tellLocked();
}
/** TxRunner's effect has taken the signer away; then WalletProvider.unlocked(), and TxRunner's effect again. */
function unlock() {
  setTxSigner(null);
  open = true;
  tellOpened();
  setTxSigner(signer);
}
const flush = () => new Promise((r) => setTimeout(r, 20));
/** Waits until `done` holds (the send has got that far), then lets what follows it run. */
async function until(done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) await flush();
  if (!done()) throw new Error('Never got there.');
  await flush();
}
const stateOf = (id: string) => getActivityStore().get().find((x) => x.id === id)?.state;

const approveTx: TxRequest = { from: ME, to: ROUTER, value: 0n, data: '0x095ea7b3' };
const swapTx: TxRequest = { from: ME, to: ROUTER, value: 0n, data: '0x38ed1739' };

beforeAll(async () => {
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  chain = fakeChain({ from: ME, nonce: 7 });
  grant('rpc.set');
  await setRpcUrl('ethereum', OWN);
});
afterAll(() => net.restore());
beforeEach(() => {
  base = 10n * GWEI;
  open = true;
  lockOnSign = false;
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of [OWN, ...PUBLIC]) answer(url);
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
});
afterEach(() => {
  setTxSigner(null);
  // The lock is module state (lockSignal): each test starts with the wallet open.
  tellOpened();
});

/** The approve goes out; the swap waits behind it. */
async function approveThenSwap(reconfirm: FeeReconfirm) {
  setTxSigner(signer);
  const a = submitTx({ from: ME, networkId: 'ethereum', tx: approveTx, fee: priced(await guardedQuote(ethereum, approveTx), 1), decoded: undefined, site: 'dex.example' });
  await a.sent;
  const b = submitTx({ from: ME, networkId: 'ethereum', tx: swapTx, fee: priced(await guardedQuote(ethereum, swapTx), 1), reconfirm, decoded: undefined, site: 'dex.example' });
  expect(b.waits).toBe(true);
  return b;
}

/** How the page was answered: the hash, or why not. */
function outcome(p: Promise<Hex>) {
  const s: { v: Hex | NotSent | null } = { v: null };
  p.then(
    (h) => (s.v = h),
    (e: NotSent) => (s.v = e),
  );
  return s;
}
/** It ended 送れず because of the lock, and nothing more went out, then or after the unlock. */
async function endedByLock(id: string, got: { v: Hex | NotSent | null }, taken: number) {
  await until(() => got.v !== null);
  expect(stateOf(id)).toBe('lost');
  expect(got.v).toBeInstanceOf(NotSent);
  expect((got.v as NotSent).reason).toBe('locked');
  expect(chain.taken).toHaveLength(taken);
  unlock();
  await checkAll();
  await flush();
  expect(stateOf(id)).toBe('lost');
  expect(chain.taken).toHaveLength(taken);
}

it('a site transaction waiting behind another when the wallet locks ends 送れず at once, unsent, with no notice', async () => {
  const reconfirm = jest.fn<ReturnType<FeeReconfirm>, Parameters<FeeReconfirm>>(async () => true);
  const b = await approveThenSwap(reconfirm);
  const got = outcome(b.sent);
  const ended: string[] = [];
  onTxEnded((r) => ended.push(r.id));
  lock();
  expect(stateOf(b.id)).toBe('lost');
  expect(ended).toEqual([]);
  // Nothing more is reserved of the 24-hour amount for it.
  chain.mine();
  await endedByLock(b.id, got, 1);
  expect(reconfirm).not.toHaveBeenCalled();
});

it('the fee re-ask that the lock answers no: the swap ends 送れず, and is not asked again after the unlock', async () => {
  const reconfirm = jest
    .fn<ReturnType<FeeReconfirm>, Parameters<FeeReconfirm>>()
    // The wallet locks with the re-ask up: AuthProvider answers it no at once.
    .mockImplementationOnce(async () => {
      lock();
      return false;
    })
    .mockImplementation(async () => true);
  const b = await approveThenSwap(reconfirm);
  const got = outcome(b.sent);
  base = 30n * GWEI; // past 1.25× of what was shown, while it waits
  chain.mine();
  await checkAll();
  await endedByLock(b.id, got, 1);
  expect(reconfirm).toHaveBeenCalledTimes(1);
  // The lock's no is not the owner's: not 取り消し.
  expect(getActivityStore().get().some((x) => x.state === 'cancelled')).toBe(false);
});

it('a yes to the fee re-ask heard after the lock (Face ID passing as it locks) sends nothing: 送れず', async () => {
  const reconfirm = jest
    .fn<ReturnType<FeeReconfirm>, Parameters<FeeReconfirm>>()
    // Face ID passes as the wallet locks: AuthProvider takes that yes (the owner's rule), but it comes after the lock.
    .mockImplementationOnce(async () => {
      lock();
      return true;
    })
    .mockImplementation(async () => true);
  const b = await approveThenSwap(reconfirm);
  const got = outcome(b.sent);
  base = 30n * GWEI;
  chain.mine();
  await checkAll();
  await endedByLock(b.id, got, 1);
  expect(reconfirm).toHaveBeenCalledTimes(1);
});

it('a site’s transaction handed over after the lock (a yes heard after it) ends 送れず at once', async () => {
  setTxSigner(signer);
  const fee = priced(await guardedQuote(ethereum, approveTx), 1);
  // The lock is told at once; TxRunner takes the signer away only after React's next commit.
  lock();
  const s = submitTx({ from: ME, networkId: 'ethereum', tx: approveTx, fee, decoded: undefined, site: 'dex.example' });
  const got = outcome(s.sent);
  expect(stateOf(s.id)).toBe('lost');
  setTxSigner(null);
  await endedByLock(s.id, got, 0);
});

it('a send under way when the wallet locks (its key can no longer be had) ends 送れず, and does not go after the unlock', async () => {
  const reconfirm = jest.fn<ReturnType<FeeReconfirm>, Parameters<FeeReconfirm>>(async () => true);
  const b = await approveThenSwap(reconfirm);
  const got = outcome(b.sent);
  lockOnSign = true;
  chain.mine();
  await checkAll();
  await until(() => !lockOnSign);
  await endedByLock(b.id, got, 1);
  // The fee did not go up: nothing to ask again.
  expect(reconfirm).not.toHaveBeenCalled();
});

it('locked and opened again while its turn was under way: signed, but neither written down nor sent', async () => {
  const reconfirm = jest.fn<ReturnType<FeeReconfirm>, Parameters<FeeReconfirm>>(async () => true);
  const b = await approveThenSwap(reconfirm);
  const got = outcome(b.sent);
  // The lock and the unlock both come as the key is asked for: the key is there again when it signs.
  const sign = signer.withSigningKey;
  signer.withSigningKey = <T,>(id: string, fn: (k: Hex) => Promise<T>): Promise<T> => {
    signer.withSigningKey = sign;
    lock();
    open = true;
    tellOpened();
    return fn(KEY);
  };
  chain.mine();
  await checkAll();
  await until(() => got.v !== null);
  expect(stateOf(b.id)).toBe('lost');
  expect((got.v as NotSent).reason).toBe('locked');
  expect(chain.taken).toHaveLength(1);
  // Not in the list as out, under any number.
  expect(getActivityStore().get().some((x) => x.state === 'sent')).toBe(false);
});

it('control: with no lock it goes out as before', async () => {
  const reconfirm = jest.fn<ReturnType<FeeReconfirm>, Parameters<FeeReconfirm>>(async () => true);
  const b = await approveThenSwap(reconfirm);
  chain.mine();
  await checkAll();
  await b.sent;
  expect(chain.taken).toHaveLength(2);
  expect(parseTransaction(chain.taken[1]).nonce).toBe(8);
  expect(stateOf(b.id)).toBe('sent');
});
