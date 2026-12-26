/**
 * A4-I17 (the security review of 2026-12-23): an eth_sendTransaction whose `to` is there but is no address. The router
 * let it through, the decoder threw on it where nobody waited for the answer, and the page was never told anything. It
 * is refused here. No `to` at all is as before (the screen refuses to make a contract). Through the browser screen:
 * components/browser/__tests__/audit4Sheet2.e2e.test.tsx.
 */
import { getAddress } from 'viem';

import { ERR, route } from '../router';

// Public development address (Hardhat/Foundry), no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const on = { chainId: 1, connected: ME } as const;
const ask = (to: unknown) => route('eth_sendTransaction', [{ from: ME, to, value: '0x1' }], on);

it.each([
  ['a name', 'vitalik.eth'],
  ['one letter short', SHOP.slice(0, -1)],
  ['one letter long', `${SHOP}0`],
  ['no 0x', SHOP.slice(2)],
  ['0X', `0X${SHOP.slice(2)}`],
  ['a letter that is no hex', `${SHOP.slice(0, -1)}g`],
  ['a space after it', `${SHOP} `],
  ['a line after it', `${SHOP}\n`],
  ['0x alone', '0x'],
  ['a number', 1],
  ['a list with an address', [SHOP]],
  ['an object', { address: SHOP }],
  ['true', true],
])('%s: refused as wrong parameters', (_name, to) => {
  expect(ask(to)).toEqual({ type: 'error', error: ERR.invalid });
});

// The fee and the signature refuse one whose letters' case is off, after the sheet has come up (audit A4-I23).
it.each([
  ['its right form', SHOP],
  ['small letters', SHOP.toLowerCase()],
  ['capitals', `0x${SHOP.slice(2).toUpperCase()}`],
  ["one letter's case off", SHOP.replace('CdDdB6', 'cdDdB6')],
])('an address in %s goes on in its right form', (_name, to) => {
  expect(ask(to)).toMatchObject({ type: 'sign', request: { method: 'eth_sendTransaction', tx: { to: SHOP } } });
});

it.each([
  ['none', undefined],
  ['null', null],
  ["''", ''],
])('%s: as before, no address (the screen refuses to make a contract)', (_name, to) => {
  const r = ask(to);
  expect(r).toMatchObject({ type: 'sign' });
  expect((r as { request: { tx: { to: unknown } } }).request.tx.to || null).toBeNull();
});
