/**
 * A2-M8 (docs/security/AUDIT_2026-12-11.md; PoC docs/security/poc/2026-12-11/tests/F02-02-code/tokenForms.poc.test.ts,
 * turned around): the other standard token calls are read word by word, as approve is, and are what they do. DAI's
 * push, transferAndCall (ERC-677, ERC-1363) and ERC-777's send are token sends; DAI's move, transferFromAndCall
 * (ERC-1363) and ERC-777's operatorSend move a holding (red, as transferFrom is); approveAndCall (ERC-1363) is an
 * allowance, and ERC-777's authorizeOperator an unlimited one. transfer is read word by word too: a call by the book
 * reads as before, and one a byte short as the send a token that does not check the length makes.
 */
import { encodeFunctionData, erc20Abi, getAddress, maxUint256, parseAbi, type Hex } from 'viem';

import { callWhat, functionName } from '@/core/activity/activity';
import { recipientsOf } from '@/core/contacts/lookalike';

import { allowanceWithCoin, decodeTransaction, riskOf } from '../decode';

// Public development addresses (Hardhat/Foundry), well-known token contracts and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
const LINK = getAddress('0x514910771AF9Ca656af840dff83E8264EcF986CA');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const ZERO = getAddress('0x0000000000000000000000000000000000000000');
const E18 = 10n ** 18n;
const ALL = 50_000n * E18;

const abi = parseAbi([
  'function push(address usr, uint256 wad)',
  'function move(address src, address dst, uint256 wad)',
  'function transferAndCall(address to, uint256 value, bytes data)',
  'function transferAndCall(address to, uint256 value)',
  'function send(address recipient, uint256 amount, bytes data)',
  'function transferFromAndCall(address from, address to, uint256 value)',
  'function transferFromAndCall(address from, address to, uint256 value, bytes data)',
  'function operatorSend(address sender, address recipient, uint256 amount, bytes data, bytes operatorData)',
  'function approveAndCall(address spender, uint256 value)',
  'function approveAndCall(address spender, uint256 value, bytes data)',
  'function authorizeOperator(address operator)',
]);
const enc = (fn: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName: fn, args } as never) as Hex;
const transfer = (to: string, amount: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to as Hex, amount] });

const SENDS: [string, Hex][] = [
  ['DAI push(attacker, all)', enc('push', [ATTACKER, ALL])],
  ['transferAndCall(attacker, all, 0x) (ERC-677, ERC-1363)', enc('transferAndCall', [ATTACKER, ALL, '0x'])],
  ['transferAndCall(attacker, all) (ERC-1363)', enc('transferAndCall', [ATTACKER, ALL])],
  ['ERC-777 send(attacker, all, 0x)', enc('send', [ATTACKER, ALL, '0x'])],
];
const MOVES: [string, Hex][] = [
  ['DAI move(me, attacker, all)', enc('move', [ME, ATTACKER, ALL])],
  ['transferFromAndCall(me, attacker, all) (ERC-1363)', enc('transferFromAndCall', [ME, ATTACKER, ALL])],
  ['transferFromAndCall(me, attacker, all, 0x) (ERC-1363)', enc('transferFromAndCall', [ME, ATTACKER, ALL, '0x'])],
  ['ERC-777 operatorSend(me, attacker, all, 0x, 0x)', enc('operatorSend', [ME, ATTACKER, ALL, '0x', '0x'])],
];
const APPROVE_AND_CALL = (amount: bigint): [string, Hex][] => [
  ['approveAndCall(attacker, n)', enc('approveAndCall', [ATTACKER, amount])],
  ['approveAndCall(attacker, n, 0x)', enc('approveAndCall', [ATTACKER, amount, '0x'])],
];
const selectorOf = (data: Hex) => data.slice(0, 10) as Hex;

describe('A2-M8: a send by another standard form is a token send, read as transfer is', () => {
  it.each(SENDS)('%s says what leaves and to whom, and is compared as a recipient (M16)', (_name, data) => {
    const d = decodeTransaction({ to: DAI, data });
    expect(d).toEqual({ kind: 'send-token', token: DAI, to: ATTACKER, amount: ALL, selector: selectorOf(data) });
    // As a transfer: the sheet's colour comes from who receives it (M16) and the 24-hour amount.
    expect(riskOf(d)).toBe('safe');
    expect(recipientsOf(d)).toEqual([ATTACKER]);
  });
});

describe('A2-M8: a move out of a holding by another standard form is a move (red, as transferFrom is)', () => {
  it.each(MOVES)('%s moves the owner\'s tokens to the attacker', (_name, data) => {
    const d = decodeTransaction({ to: DAI, data });
    expect(d).toEqual({ kind: 'move', token: DAI, from: ME, to: ATTACKER, shape: 'transferFrom', amount: ALL, items: [{ id: ALL, amount: ALL }], selector: selectorOf(data) });
    expect(riskOf(d)).toBe('danger');
    expect(recipientsOf(d)).toEqual([ATTACKER]);
  });
});

describe('A2-M8: an allowance by another standard form is an allowance', () => {
  it.each(APPROVE_AND_CALL(maxUint256))('%s with max is an unlimited allowance, red', (_name, data) => {
    const d = decodeTransaction({ to: LINK, data });
    expect(d).toEqual({ kind: 'approve', token: LINK, spender: ATTACKER, amount: maxUint256, unlimited: true, form: 'and-call', selector: selectorOf(data) });
    expect(riskOf(d)).toBe('danger');
  });

  it.each(APPROVE_AND_CALL(5n * E18))('%s with a bounded amount is a bounded allowance, yellow as approve is', (_name, data) => {
    const d = decodeTransaction({ to: LINK, data });
    expect(d).toEqual({ kind: 'approve', token: LINK, spender: ATTACKER, amount: 5n * E18, unlimited: false, form: 'and-call', selector: selectorOf(data) });
    expect(riskOf(d)).toBe('caution');
  });

  it('ERC-777 authorizeOperator(attacker) lets the attacker move all of it: an unlimited allowance, red', () => {
    const d = decodeTransaction({ to: LINK, data: enc('authorizeOperator', [ATTACKER]) });
    expect(d).toEqual({ kind: 'approve', token: LINK, spender: ATTACKER, amount: 2n ** 256n - 1n, unlimited: true, form: 'operator', selector: '0x959b8c3f' });
    expect(riskOf(d)).toBe('danger');
  });
});

describe('A2-M8: with the network\'s coin besides', () => {
  it('a send, a move or a bounded approveAndCall is a call shaped like a token call: red', () => {
    for (const data of [...SENDS, ...MOVES, ...APPROVE_AND_CALL(5n * E18)].map(([, x]) => x)) {
      const d = decodeTransaction({ to: DAI, value: 1n, data });
      expect(d).toEqual({ kind: 'contract-call', to: DAI, value: 1n, selector: selectorOf(data), tokenShaped: true });
      expect(riskOf(d)).toBe('danger');
    }
  });

  it('approveAndCall and authorizeOperator with coin are refused before a sheet (D42); without coin, and sends with coin, are not', () => {
    for (const data of [...APPROVE_AND_CALL(5n * E18), ...APPROVE_AND_CALL(maxUint256)].map(([, x]) => x).concat(enc('authorizeOperator', [ATTACKER]))) {
      expect(allowanceWithCoin({ to: LINK, value: '0x1', data })).toBe(true);
      expect(allowanceWithCoin({ to: LINK, value: '0x1', data: data.toUpperCase().replace('0X', '0x') })).toBe(true);
      expect(allowanceWithCoin({ to: LINK, value: '0x0', data })).toBe(false);
    }
    for (const data of [...SENDS, ...MOVES].map(([, x]) => x)) expect(allowanceWithCoin({ to: LINK, value: '0x1', data })).toBe(false);
  });
});

describe('A2-M8: transfer, read word by word', () => {
  it('a transfer by the book reads exactly as before, also with bytes left over after it', () => {
    const data = transfer(ATTACKER, ALL);
    const before = { kind: 'send-token', token: DAI, to: ATTACKER, amount: ALL };
    expect(decodeTransaction({ to: DAI, data })).toEqual(before);
    // A data suffix (an attribution tag some sites add) changes nothing: the token reads the two words.
    expect(decodeTransaction({ to: DAI, data: `${data}deadbeefcafe` })).toEqual(before);
    // Stray bits above the recipient's 20 bytes are dropped, as the token drops them.
    expect(decodeTransaction({ to: DAI, data: `${data.slice(0, 10)}${'ff'.repeat(12)}${data.slice(34)}` as Hex })).toEqual(before);
  });

  it('a transfer one byte short is the send a token that does not check the length makes (the amount padded with zero)', () => {
    const short = transfer(ATTACKER, ALL + 0x7fn).slice(0, -2) as Hex;
    const d = decodeTransaction({ to: DAI, data: short });
    expect(d).toEqual({ kind: 'send-token', token: DAI, to: ATTACKER, amount: ALL + 0x7fn - ((ALL + 0x7fn) % 256n) });
    expect(recipientsOf(d)).toEqual([ATTACKER]);
  });

  it('the four bytes alone are a send of nothing to the zero address, as such a token reads them', () => {
    expect(decodeTransaction({ to: DAI, data: '0xa9059cbb' })).toEqual({ kind: 'send-token', token: DAI, to: ZERO, amount: 0n });
  });
});

describe('A2-M8: names in the lists stay as they were; the card before a resend says what the call does', () => {
  it('functionName: a standard form other than transfer, transferFrom or approve is still named by its first four bytes', () => {
    for (const [, data] of [...SENDS, ...MOVES, ...APPROVE_AND_CALL(maxUint256)]) expect(functionName(decodeTransaction({ to: DAI, data }))).toBe(selectorOf(data));
    expect(functionName(decodeTransaction({ to: DAI, data: enc('authorizeOperator', [ATTACKER]) }))).toBe('0x959b8c3f');
    // The plain forms keep their names, the short transfer included (it was named by its four bytes before).
    expect(functionName(decodeTransaction({ to: DAI, data: transfer(ATTACKER, ALL) }))).toBe('transfer');
    expect(functionName(decodeTransaction({ to: DAI, data: transfer(ATTACKER, ALL).slice(0, -2) as Hex }))).toBe('transfer');
  });

  it('callWhat: a send names the amount and the recipient, an allowance the one allowed; a move is a call, as before', () => {
    const TO = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
    expect(callWhat({ to: JPYC, value: '0', data: enc('push', [TO, 5n * E18]) }, 'ethereum')).toEqual({ what: '5 JPYC を送る', to: TO });
    expect(callWhat({ to: JPYC, value: '0', data: enc('transferAndCall', [TO, 5n * E18, '0x']) }, 'ethereum')).toEqual({ what: '5 JPYC を送る', to: TO });
    expect(callWhat({ to: JPYC, value: '0', data: enc('authorizeOperator', [TO]) }, 'ethereum')).toEqual({ what: 'JPYC を使ってよいとする', to: TO });
    expect(callWhat({ to: JPYC, value: '0', data: enc('move', [ME, TO, 5n * E18]) }, 'ethereum')).toEqual({ what: 'コントラクトを呼ぶ（0xbb35783b）', to: JPYC });
  });
});
