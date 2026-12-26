/**
 * A4-J251 (found with A4-J249, 2026-12-25; what was left of A4-I17): a request with a value of the wrong kind where the
 * router reads a text. An object without a text of its own made it throw where nobody waited for the answer, and the page
 * was never told anything; a list with the owner's address in it was sometimes taken for that address.
 */
import { getAddress } from 'viem';

import { ERR, route, type Route } from '../router';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const SHOP = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const on = { chainId: 1, connected: ME } as const;
/** As JSON can carry it: neither of the two gives a text or a number. */
const NO_TEXT = { toString: 1, valueOf: 1 };

it.each([[NO_TEXT], [{ toString: null }], [[ME]], [[[ME]]], [[NO_TEXT]], [{ address: ME }], [7], [true]])('a sender that is no text is not the connected account: %j', (from) => {
  // The address is known to viem by then, as it is in the app: it was read by its text from a list as well.
  expect(getAddress(ME)).toBe(ME);
  expect(route('eth_sendTransaction', [{ from, to: SHOP, value: '0x1' }], on)).toEqual({ type: 'error', error: ERR.unauthorized });
});

it('the connected account in any form, or none, goes on', () => {
  for (const from of [ME, ME.toLowerCase(), undefined, null, '']) expect(route('eth_sendTransaction', [{ from, to: SHOP, value: '0x1' }], on)).toMatchObject({ type: 'sign' });
});

it.each([[NO_TEXT], [{ toString: null }], [['0x89']], [[NO_TEXT]], [{}], [true], [null], [undefined], ['']])('a network to switch to that is no text and no number is refused: %j', (chainId) => {
  expect(route('wallet_switchEthereumChain', [{ chainId }], on)).toEqual({ type: 'error', error: ERR.invalid });
});

it.each([['0x89'], ['137'], [137]])('one that is goes on: %j', (chainId) => {
  expect(route('wallet_switchEthereumChain', [{ chainId }], on)).toEqual({ type: 'switch-chain', chainId: 137 });
});

const FIELDS = { name: 'string', version: 'string', chainId: 'uint256', verifyingContract: 'address' };
const typed = (primaryType: string, fields: Record<string, string>, message: object) => ({
  domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: SHOP },
  types: { EIP712Domain: Object.entries(FIELDS).map(([name, type]) => ({ name, type })), [primaryType]: Object.entries(fields).map(([name, type]) => ({ name, type })) },
  primaryType,
  message,
});
const PERMIT = typed('Permit', { owner: 'address', spender: 'address', value: 'uint256', nonce: 'uint256', deadline: 'uint256' }, { owner: ME, spender: SHOP, value: '100', nonce: 0, deadline: '1999999999' });
const ASKED: [string, unknown[]][] = [
  ['wallet_requestPermissions', [{ eth_accounts: {} }]],
  ['wallet_switchEthereumChain', [{ chainId: '0x89' }]],
  ['personal_sign', ['0x68656c6c6f', ME]],
  ['personal_sign', [ME, 'hello']],
  ['eth_signTypedData_v4', [ME, PERMIT]],
  ['eth_signTypedData_v4', [ME, typed('Mail', { to: 'address', text: 'string' }, { to: SHOP, text: 'hello' })]],
  ['eth_sendTransaction', [{ from: ME, to: SHOP, value: '0x1', data: '0xa9059cbb', chainId: '0x1', gas: '0x5208' }]],
  ['eth_sendTransaction', [{ from: ME, to: SHOP, input: '0xa9059cbb' }]],
  ['eth_call', [{ to: SHOP, data: '0x' }, 'latest']],
  ['ethpay_setTimers', [{ timers: [{ id: 'a', at: 5, title: 'x', body: 'y' }] }]],
];
const odd = (v: unknown): unknown[] => [null, true, 0, -1, 1.5, 1e300, '', 'x', [], [v], [[v]], {}, { a: 1 }, NO_TEXT, { toString: null }, { length: 5 }, [null], [NO_TEXT]];
/** `v` with each of its parts, and itself, in turn replaced by what is odd there. */
function* bent(v: unknown): Generator<unknown> {
  yield* odd(v);
  if (!v || typeof v !== 'object') return;
  for (const [key, part] of Object.entries(v)) for (const x of bent(part)) yield Array.isArray(v) ? v.map((y: unknown, i) => (String(i) === key ? x : y)) : { ...v, [key]: x };
}

it('whatever stands in one place of a request, it is answered, and what goes on to a sheet is of the kinds the sheet reads', () => {
  let tried = 0;
  for (const connected of [ME, null])
    for (const [method, params] of ASKED)
      for (const p of bent(params)) {
        tried += 1;
        // As it comes from the page.
        const r: Route = route(method, JSON.parse(JSON.stringify(p)), { chainId: 1, connected });
        if (r.type === 'switch-chain') expect(Number.isSafeInteger(r.chainId)).toBe(true);
        if (r.type !== 'sign') continue;
        if (r.request.method !== 'eth_sendTransaction') expect(typeof r.request.data).toBe('string');
        else {
          const { to, value, data } = r.request.tx;
          expect([to === null || typeof to === 'string', typeof value, data === undefined || typeof data === 'string']).toEqual([true, 'bigint', true]);
        }
      }
  expect(tried).toBeGreaterThan(2000);
});
