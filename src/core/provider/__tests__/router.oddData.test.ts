/**
 * A2-L31 (docs/security/AUDIT_2026-12-11.md): eth_sendTransaction data that is not whole bytes of 0x-hex is refused
 * (-32602) before anything is shown, quoted or signed. Hex of odd length was read one digit off on the sheet (a yellow
 * call 0x95ea7b30) but signed with a 0 put in front (viem's hexToBytes): JPYC approve(attacker, max). From the PoC
 * docs/security/poc/2026-12-11/tests/F02-06-code/oddHex.poc.test.ts (case 1).
 */
import { encodeFunctionData, getAddress, maxUint256, parseAbi, type Hex } from 'viem';

import { decodeTransaction } from '@/core/decode/decode';

import { ERR, route } from '../router';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const on = { chainId: 1, connected: ME } as const;
const REAL = encodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), functionName: 'approve', args: [ATTACKER, maxUint256] });
/** The same call with its first hex digit left off: 0x95ea7b30… (odd length). */
const ODD = `0x${REAL.slice(3)}` as Hex;

const send = (data: unknown, value?: string) => route('eth_sendTransaction', [{ from: ME, to: JPYC, value, data }], on);

describe('A2-L31: transaction data that is not whole bytes of hex', () => {
  it('approve(attacker, max) with its first digit left off is refused, not read as a yellow 0x95ea7b30 call', () => {
    expect(ODD.length % 2).toBe(1);
    expect(decodeTransaction({ to: JPYC, data: ODD })).toMatchObject({ kind: 'contract-call', selector: '0x95ea7b30' });
    expect(send(ODD)).toEqual({ type: 'error', error: ERR.invalid });
    // With coin besides too: D42's check read the same odd string, and let it through.
    expect(send(ODD, '0x1')).toEqual({ type: 'error', error: ERR.invalid });
  });

  it('text, hex without 0x or with 0X, a lone digit, a stray space, and values that are not strings are refused too', () => {
    for (const data of ['hello', REAL.slice(2), `0X${REAL.slice(2)}`, '0x0', '0xzz', `${REAL} `, ` ${REAL}`, 0, 1234, true, {}, []]) {
      expect(send(data)).toEqual({ type: 'error', error: ERR.invalid });
    }
  });

  it('whole bytes (either case), 0x, an empty string, null and no data go on to the sheet as before', () => {
    expect(send(REAL)).toEqual({ type: 'sign', request: { method: 'eth_sendTransaction', tx: { to: JPYC, value: 0n, data: REAL } } });
    // Handed on in small letters, however it came (audit A4-M3): every reader after this one finds the same function.
    expect(send(`0x${REAL.slice(2).toUpperCase()}`)).toEqual(send(REAL));
    expect(send(`0x095EA7b3${REAL.slice(10)}`)).toEqual(send(REAL));
    for (const data of ['0x', '', null, undefined]) expect(send(data, '0x1')).toMatchObject({ type: 'sign' });
    expect(route('eth_sendTransaction', [{ from: ME, to: JPYC, value: '0x1' }], on)).toMatchObject({ type: 'sign' });
    // '' is what web3.js v1 and viem pass on when given it: a plain send, as it is today (the Gate's note).
    const empty = send('', '0x1');
    if (empty.type !== 'sign' || empty.request.method !== 'eth_sendTransaction') throw new Error('not routed to the sheet');
    expect(decodeTransaction(empty.request.tx)).toEqual({ kind: 'send-native', to: JPYC, value: 1n });
  });

  it('long data is checked whole: a megabyte of whole bytes goes on, a digit more or a stray character at its end is refused', () => {
    const long = `0x${'ab'.repeat(1 << 20)}`;
    expect(send(long)).toMatchObject({ type: 'sign' });
    expect(send(`${long}a`)).toEqual({ type: 'error', error: ERR.invalid });
    expect(send(`${long}zz`)).toEqual({ type: 'error', error: ERR.invalid });
    expect(send(`${long.slice(0, -1)}g`)).toEqual({ type: 'error', error: ERR.invalid });
  });

  it('a site that is not connected, or another from, is still told so first', () => {
    expect(route('eth_sendTransaction', [{ from: ME, to: JPYC, data: ODD }], { chainId: 1, connected: null })).toEqual({ type: 'error', error: ERR.unauthorized });
    expect(route('eth_sendTransaction', [{ from: ATTACKER, to: JPYC, data: ODD }], on)).toEqual({ type: 'error', error: ERR.unauthorized });
  });
});
