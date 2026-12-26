/**
 * A2-L18 (docs/security/AUDIT_2026-12-11.md): a long personal_sign text costs time in step with its length, and the
 * router does not take one far beyond any sign-in or notice. KEY_WORDS went back over the whole of a long word at
 * every "generat" in it: 128 KiB of "generat" repeated took about 1.2 s with V8's JIT and 7.7 s with its regex
 * interpreter (Hermes runs regexes in an interpreter), and the app took no tap meanwhile. From the PoC
 * docs/security/poc/2026-12-11/tests/G02-01-code/keyWordsCost.test.ts.
 */
import { maxUint256, stringToHex } from 'viem';

import { ERR, MAX_SIGN_TEXT, route } from '@/core/provider/router';

import { decodeMessage, decodeTypedData, typedChainId } from '../decode';

// A public development address (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SITE = 'https://evil.example';
const on = { chainId: 1, connected: ME } as const;
const KIB = 1024;

function ms(f: () => unknown): number {
  const t0 = performance.now();
  f();
  return performance.now() - t0;
}

describe('A2-L18: a long text is read in time in step with its length', () => {
  it('128 KiB of "generat" repeated, with no white space: read as a message, in well under a second', () => {
    const text = 'generat'.repeat(Math.floor((128 * KIB) / 7));
    let d: ReturnType<typeof decodeMessage> | null = null;
    const took = ms(() => (d = decodeMessage(text, SITE)));
    expect(d).toEqual({ kind: 'message', text });
    expect(took).toBeLessThan(250);
  });

  it.each([
    'Sign this message to generate your encryption key.',
    'Generating your account key now',
    'the generated account',
    'Approve key generation for your account',
    'derive a key for this account',
    '暗号鍵を作ります',
  ])('a signature that makes a key is still found: %s', (text) => {
    expect(decodeMessage(text, SITE)).toEqual({ kind: 'message', text, keyLike: true });
    expect(decodeMessage(stringToHex(text), SITE)).toEqual({ kind: 'message', text, keyLike: true });
  });
});

describe('A2-L18: the router takes a personal_sign of 64 KiB at most', () => {
  const refused = { type: 'error', error: ERR.invalid };
  const signs = (data: string) => ({ type: 'sign', request: { method: 'personal_sign', data } });

  it('the cap is 64 KiB', () => {
    expect(MAX_SIGN_TEXT).toBe(64 * KIB);
  });

  it('text: 64 Ki characters are taken, one more is refused, in either order', () => {
    const most = 'a'.repeat(64 * KIB);
    const over = `${most}a`;
    expect(route('personal_sign', [most, ME], on)).toEqual(signs(most));
    expect(route('personal_sign', [ME, most], on)).toEqual(signs(most));
    expect(route('personal_sign', [over, ME], on)).toEqual(refused);
    expect(route('personal_sign', [ME, over], on)).toEqual(refused);
  });

  it('hex, as wagmi, viem and ethers send it: 64 KiB of bytes are taken, one more byte is refused, in either order', () => {
    const most = `0x${'61'.repeat(64 * KIB)}`;
    const over = `${most}61`;
    expect(route('personal_sign', [most, ME], on)).toEqual(signs(most));
    expect(route('personal_sign', [ME, most], on)).toEqual(signs(most));
    expect(route('personal_sign', [over, ME], on)).toEqual(refused);
    expect(route('personal_sign', [ME, over], on)).toEqual(refused);
  });

  it('a megabyte of text from a connected site is refused; a site not connected is told 4100 first, as before', () => {
    const big = 'generat'.repeat(150_000);
    expect(route('personal_sign', [big, ME], on)).toEqual(refused);
    expect(route('personal_sign', [big, ME], { chainId: 1, connected: null })).toEqual({ type: 'error', error: ERR.unauthorized });
  });
});

describe('A2-L18: a number in typed data is read up to a uint256\'s 78 digits (64 in hex)', () => {
  const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
  const SPENDER = '0xbad0000000000000000000000000000000000bad';
  const mail = (chainId: unknown) => ({
    domain: { name: 'JPY Coin', version: '1', chainId, verifyingContract: JPYC },
    types: { Mail: [{ name: 'body', type: 'string' }] },
    primaryType: 'Mail',
    message: { body: 'hello' },
  });
  const permit = (value: string) => ({
    domain: { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: JPYC },
    types: {
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'Permit',
    message: { owner: ME, spender: SPENDER, value, nonce: '0', deadline: '1' },
  });

  it('a chainId a million digits long is refused in route() without being read whole', () => {
    let r: unknown = null;
    const took = ms(() => (r = route('eth_signTypedData_v4', [ME, mail('7'.repeat(1_000_000))], on)));
    expect(r).toEqual({ type: 'error', error: ERR.invalid });
    expect(took).toBeLessThan(40);
  });

  it('one padded past 78 digits (64 in hex) is no number; up to that, numbers read as before', () => {
    for (const c of [`${'0'.repeat(78)}1`, `0x${'0'.repeat(64)}1`]) {
      expect(typedChainId(JSON.stringify(mail(c)))).toBe('bad');
      expect(route('eth_signTypedData_v4', [ME, mail(c)], on)).toEqual({ type: 'error', error: ERR.invalid });
    }
    for (const c of [`${'0'.repeat(77)}1`, `0x${'0'.repeat(63)}1`]) {
      expect(typedChainId(JSON.stringify(mail(c)))).toBe(1);
      expect(route('eth_signTypedData_v4', [ME, mail(c)], on)).toMatchObject({ type: 'sign' });
    }
    // The largest uint256 has 78 digits: an unlimited Permit reads as one, in decimal and in hex.
    for (const v of [maxUint256.toString(), `0x${'f'.repeat(64)}`]) {
      expect(decodeTypedData(permit(v))).toMatchObject({ kind: 'permit', amount: maxUint256, unlimited: true });
    }
    // A digit more is no uint256 at all: not read as an amount (red, as typed data the app cannot read).
    expect(decodeTypedData(permit(`${maxUint256}0`))).toMatchObject({ kind: 'typed-data' });
  });
});
