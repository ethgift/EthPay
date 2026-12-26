/**
 * The owner's decision D8 of 2026-12-24: a site's transaction whose sheet said what trying it showed is looked at once
 * more right before it is signed. The browser does so for one that goes at once (web.tsx's lookAgain). One that waits
 * (behind another of the account's, for the app to come back, or for a yes to a higher fee) is signed later: a site can
 * have its contract do something else by then, or have the transaction in front change it. submitTx's `look` is asked
 * then, and its no ends it unsent. The real txActivity / feeQuote / nonces / broadcast; the Keychain is memory and fetch
 * a fake chain (nothing leaves the test). A public test key.
 */
import type { Address, Hex } from 'viem';

import { quoteFee, type TxRequest } from '@/core/chain/fees';
import { clockNow } from '@/core/guard/clock';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { getClient, getHistoryStore } from '../chainState';
import { tellAway, tellBack, tellLocked, tellOpened } from '../lockSignal';
import { cancelWaiting, checkAll, getActivityStore, onTxEnded, resetTxActivity, setTxSigner, submitTx, type FeeReconfirm } from '../txActivity';
import { markUnlocked } from '../unlockClock';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('../outcome', () => ({ ...jest.requireActual('../outcome'), waitAndSettle: async () => 'pending' }));

const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SITE = '0x000000000000000000000000000000000000dEaD' as Address;
const PUBLIC = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
let signed = 0;
const signer = {
  withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => {
    signed += 1;
    return fn(KEY);
  },
  accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined),
};

let chain: FakeChain;
let net: { restore(): void };
/** Told of every transaction that ended with a notice. */
let ended: string[] = [];
let off = () => {};
beforeAll(() => {
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
});
afterAll(() => {
  setTxSigner(null);
  net.restore();
});
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of PUBLIC) chain.rpc(url);
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  markUnlocked(clockNow());
  tellOpened();
  tellBack();
  setTxSigner(signer);
  signed = 0;
  ended = [];
  off = onTxEnded((r) => ended.push(`${r.id} ${r.state}`));
});
afterEach(() => off());

type More = { look?: () => Promise<boolean>; reconfirm?: FeeReconfirm; shown?: bigint };
async function siteSends(value: bigint, { look, reconfirm, shown }: More = {}) {
  const tx: TxRequest = { from: ME, to: SITE, value };
  const quoted = await quoteFee(getClient('ethereum'), tx);
  const fee = shown === undefined ? quoted : { ...quoted, maxFee: shown, maxFeePerGas: shown };
  return submitTx({ from: ME, networkId: 'ethereum', tx, fee, decoded: undefined, site: 'shop.example', look, reconfirm });
}
const settle = () => new Promise<void>((r) => setTimeout(r, 200));
const stateOf = (id: string) => getActivityStore().get().find((x) => x.id === id)?.state;
const values = async () => (await Promise.all(chain.taken.map(whatIs))).map((x) => x.value);

/** One is out, and the other waits behind it; `end` gets the first into a block, so that the other has its turn. */
async function oneBehind(more: More) {
  const first = await siteSends(1n);
  await first.sent;
  const second = await siteSends(2n, more);
  expect(second.waits).toBe(true);
  const answer = second.sent.then(
    () => 'sent',
    (e: { reason?: string }) => e.reason,
  );
  return {
    second,
    answer,
    end: async () => {
      chain.mine();
      await checkAll();
      await settle();
    },
  };
}

it('one that goes at once is not looked at again', async () => {
  const look = jest.fn(async () => false);
  await (await siteSends(1n, { look })).sent;
  expect(look).not.toHaveBeenCalled();
  expect(await values()).toEqual([1n]);
});

it('one that waited is looked at once, on its turn and not before, and goes on a yes', async () => {
  const look = jest.fn(async () => signed === 1);
  const { end, answer } = await oneBehind({ look });
  await settle();
  expect(look).not.toHaveBeenCalled();
  await end();
  expect(await answer).toBe('sent');
  expect(look).toHaveBeenCalledTimes(1);
  expect(await values()).toEqual([1n, 2n]);
});

it.each([
  ['a no', async () => false],
  ['no answer', async () => Promise.reject(new Error('Nobody there.'))],
])('%s ends it: nothing is signed, it is listed 送れず with its notice, its page is told, and the next one goes', async (_name, look) => {
  const { second, end, answer } = await oneBehind({ look });
  const third = await siteSends(3n);
  await end();
  expect(await answer).toBe('failed');
  expect(stateOf(second.id)).toBe('lost');
  expect(ended).toContain(`${second.id} lost`);
  await third.sent;
  expect(await values()).toEqual([1n, 3n]);
  expect(signed).toBe(2);
});

it('one without a look goes as before', async () => {
  const { end, answer } = await oneBehind({});
  await end();
  expect(await answer).toBe('sent');
});

it('a question about its fee that was answered late: looked at after the yes, right before it is signed', async () => {
  const order: string[] = [];
  const { end, answer } = await oneBehind({
    shown: 1n,
    reconfirm: async () => {
      order.push('asked');
      return true;
    },
    look: async () => {
      order.push(`looked, ${signed} signed`);
      return false;
    },
  });
  await end();
  expect(await answer).toBe('failed');
  expect(order).toEqual(['asked', 'looked, 1 signed']);
  expect(await values()).toEqual([1n]);
});

it('locked while it is looked at, and opened again: it ends unsent, as every one that waits at a lock does (D108)', async () => {
  const { second, end, answer } = await oneBehind({
    look: async () => {
      tellLocked();
      tellOpened();
      return true;
    },
  });
  await end();
  expect(await answer).toBe('locked');
  expect(stateOf(second.id)).toBe('lost');
  expect(await values()).toEqual([1n]);
});

it('the app left while it is looked at: neither signed nor ended, and looked at again once the app is back', async () => {
  let looks = 0;
  const { second, end, answer } = await oneBehind({
    look: async () => {
      looks += 1;
      if (looks > 1) return true;
      tellAway();
      // What is tried with no connection says nothing.
      return false;
    },
  });
  await end();
  expect(stateOf(second.id)).toBe('waiting');
  expect(signed).toBe(1);
  tellBack();
  expect(await answer).toBe('sent');
  expect(looks).toBe(2);
  expect(await values()).toEqual([1n, 2n]);
});

it('taken back by the owner while it is looked at: nothing is signed, whatever the look says', async () => {
  let taken = false;
  const { second, end, answer } = await oneBehind({
    look: async () => {
      taken = cancelWaiting(second.id);
      return true;
    },
  });
  await end();
  expect(taken).toBe(true);
  expect(await answer).toBe('cancelled');
  expect(stateOf(second.id)).toBe('cancelled');
  expect(await values()).toEqual([1n]);
});

it('the screen is being made anew while it is looked at (no signer, not locked): it still waits', async () => {
  let looks = 0;
  const { second, end, answer } = await oneBehind({
    look: async () => {
      looks += 1;
      if (looks === 1) setTxSigner(null);
      return true;
    },
  });
  await end();
  expect(stateOf(second.id)).toBe('waiting');
  setTxSigner(signer);
  expect(await answer).toBe('sent');
  expect(await values()).toEqual([1n, 2n]);
});
