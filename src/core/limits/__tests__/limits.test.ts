import type { Contact } from '@/core/contacts/contacts';
import type { Stamp } from '@/core/guard/stamp';
import type { SendRecord } from '@/core/history/history';

import { authAmount, DEFAULT_LIMITS, LOCKED_LIMITS, parseLimits, sendNeedsAuth, setLimit, usedInWindow, type Limits } from '../limits';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SHOP = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const FRIEND = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const TOKEN = 'ethereum:JPYC';
const H = 3_600_000;
const NOW = 100 * H;
// Records without a stamp are measured by the phone's clock (see window.test.ts for stamped ones).
const now: Stamp = { wall: NOW, boot: 'a1', ms: 1_000 };

const limits: Limits = { [TOKEN]: '30000' };
const contacts: Contact[] = [{ id: 'c', address: SHOP, name: 'お店', icon: 'shop', color: 'blue', trusted: true, createdAt: 0 }];

let n = 0;
const send = (to: `0x${string}`, amount: number, hoursAgo: number, status: SendRecord['status'] = 'confirmed'): SendRecord => ({
  hash: `0x${(++n).toString(16).padStart(64, '0')}`,
  network: 'ethereum',
  tokenId: TOKEN,
  from: ME,
  to,
  amount: String(amount),
  at: NOW - hoursAgo * H,
  status,
});

describe('送金認証の設定', () => {
  it('counts untrusted sends of the last 24 hours, turned back or not (audit H3); not one the app replaced', () => {
    const h = [send(FRIEND, 10000, 1), send(SHOP, 99999, 2), send(FRIEND, 5000, 3, 'failed'), send(FRIEND, 3000, 4, 'unsure'), send(FRIEND, 2000, 5, 'replaced'), send(FRIEND, 7000, 25)];
    expect(usedInWindow(h, contacts, TOKEN, now)).toBe(18000n);
  });

  it('a send said to be turned back still fills the amount: the next one asks', () => {
    const h = [send(FRIEND, 30000, 1, 'failed')];
    expect(sendNeedsAuth({ limits, history: h, contacts, tokenId: TOKEN, to: FRIEND, amount: 1n, now })).toBe(true);
  });

  it('is 0 for a token nobody set an amount for', () => {
    expect(authAmount(limits, TOKEN)).toBe(30000n);
    expect(authAmount(limits, 'ethereum:ETH')).toBe(0n);
    expect(authAmount({ [TOKEN]: 'lots' }, TOKEN)).toBe(0n);
  });

  it('sets an amount, and 0 takes it out again', () => {
    const set = setLimit({}, TOKEN, 500n);
    expect(set).toEqual({ [TOKEN]: '500' });
    expect(setLimit(set, TOKEN, 0n)).toEqual({});
    expect(setLimit(set, 'ethereum:ETH', 0n)).toEqual(set);
  });

  it('reads saved amounts and leaves out anything that is not one', () => {
    expect(parseLimits(null)).toEqual({});
    expect(parseLimits({ [TOKEN]: '30000', a: '0', b: '-5', c: 12, d: '007', e: null })).toEqual({ [TOKEN]: '30000', d: '7' });
  });

  it('reads records from before: a switched-off token is 0, a switched-on one keeps its amount', () => {
    const old = { [TOKEN]: { on: true, cap: '30000' }, off: { on: false, cap: '50000' }, odd: { on: 'yes', cap: '10' }, bad: { on: true, cap: '-5' } };
    expect(parseLimits(old)).toEqual({ [TOKEN]: '30000' });
  });
});

describe('when a send needs Face ID or the PIN', () => {
  const ask = (to: string, amount: bigint, over: { limits?: Limits; history?: SendRecord[] } = {}) =>
    sendNeedsAuth({ limits: over.limits ?? limits, history: over.history ?? [], contacts, tokenId: TOKEN, to, amount, now });

  it('lets sends up to the amount go with the swipe alone, and asks past it', () => {
    expect(ask(FRIEND, 1n)).toBe(false);
    expect(ask(FRIEND, 30000n)).toBe(false);
    expect(ask(FRIEND, 30001n)).toBe(true);
  });

  it('adds up the last 24 hours, so many small sends cannot pass unasked', () => {
    const h = [send(FRIEND, 10000, 20), send(FRIEND, 15000, 2)];
    expect(ask(FRIEND, 5000n, { history: h })).toBe(false);
    expect(ask(FRIEND, 5001n, { history: h })).toBe(true);
    // A day later the room is back.
    expect(ask(FRIEND, 30000n, { history: [send(FRIEND, 30000, 25)] })).toBe(false);
  });

  it('never asks for a 「認証なしOK」 person, and does not count what went to them', () => {
    expect(ask(SHOP, 10_000_000n)).toBe(false);
    expect(ask(FRIEND, 30000n, { history: [send(SHOP, 500000, 1)] })).toBe(false);
  });

  it('asks every time while the amount of that token is 0, empty sends included', () => {
    const zero = setLimit(limits, TOKEN, 0n);
    expect(ask(FRIEND, 1n, { limits: zero })).toBe(true);
    expect(ask(FRIEND, 0n, { limits: zero })).toBe(true);
    // A token the owner added and left at 0.
    expect(sendNeedsAuth({ limits, history: [], contacts, tokenId: 'ethereum:0xabc', to: FRIEND, amount: 1n, now })).toBe(true);
  });

  it('never asks for a 「認証なしOK」 person whatever the amount, 0 included', () => {
    const zero = setLimit(limits, TOKEN, 0n);
    expect(ask(SHOP, 1n, { limits: zero })).toBe(false);
    expect(ask(SHOP, 10_000_000n, { limits: zero })).toBe(false);
    expect(sendNeedsAuth({ limits: DEFAULT_LIMITS, history: [], contacts, tokenId: 'ethereum:ETH', to: SHOP, amount: 1n, now })).toBe(false);
    // Without the mark the same person is asked about again (a tampered address book loses every mark).
    const unmarked = contacts.map((c) => ({ ...c, trusted: false }));
    expect(sendNeedsAuth({ limits: zero, history: [], contacts: unmarked, tokenId: TOKEN, to: SHOP, amount: 1n, now })).toBe(true);
  });

  it('asks every time by default and after tampering (every amount is 0)', () => {
    for (const l of [DEFAULT_LIMITS, LOCKED_LIMITS]) {
      expect(l).toEqual({});
      for (const tokenId of [TOKEN, 'ethereum:COINU', 'ethereum:ETH']) {
        expect(sendNeedsAuth({ limits: l, history: [], contacts, tokenId, to: FRIEND, amount: 1n, now })).toBe(true);
      }
    }
  });

  it('counts allowances given to sites like sends', () => {
    const allowed: SendRecord = { ...send(FRIEND, 20000, 3), kind: 'allowance' };
    expect(usedInWindow([allowed], contacts, TOKEN, now)).toBe(20000n);
    expect(ask(FRIEND, 10000n, { history: [allowed] })).toBe(false);
    expect(ask(FRIEND, 10001n, { history: [allowed] })).toBe(true);
  });
});
