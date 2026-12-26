/**
 * A2-L18, round 3: a number written longer than a uint256 can be is refused in route() (-32602) before anything reads
 * it. A transaction's value went to BigInt at any length (allowanceWithCoin in route(), then decodeTransaction and
 * quantity in web.tsx), before a blocked, paused or busy site was told no: a decimal value a million digits long took
 * about 60 ms each time here (Hermes not measured). A uint256 has 78 digits at most, 64 in hex. The same holds for the
 * deadline of a Permit or of a Permit2 transfer, the numbers of typed data the sheet reads the same way.
 * Since audit A4-H1 route() is the one that reads the value, once (txValue: router.valueForms.test.ts).
 */
import { maxUint256 } from 'viem';

import { decodeTypedData } from '@/core/decode/decode';

import { ERR, route } from '../router';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const TO = '0x000000000000000000000000000000000000dEaD';
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const SPENDER = '0xbad0000000000000000000000000000000000bad';
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const on = { chainId: 1, connected: ME } as const;
const refused = { type: 'error', error: ERR.invalid };
const MILLION = '7'.repeat(1_000_000);

const send = (value: unknown) => route('eth_sendTransaction', [{ from: ME, to: TO, value }], on);

/** What BigInt is given while `f` runs, with the time it takes. */
function watched(f: () => unknown): { result: unknown; took: number; read: unknown[] } {
  const real = globalThis.BigInt;
  const read: unknown[] = [];
  globalThis.BigInt = new Proxy(real, {
    apply: (target, self, args: unknown[]) => {
      read.push(args[0]);
      return Reflect.apply(target, self, args);
    },
  });
  try {
    const t0 = performance.now();
    const result = f();
    return { result, took: performance.now() - t0, read };
  } finally {
    globalThis.BigInt = real;
  }
}
/** Anything BigInt was given that is longer than a uint256, or a list (BigInt reads a list by its text). */
const long = (read: unknown[]) => read.filter((v) => Array.isArray(v) || (typeof v === 'string' && v.length > 78));

describe('A2-L18 round 3: a transaction value longer than a uint256 is refused in route()', () => {
  it('a decimal over 78 characters, or 0x and more than 64 hex digits, is refused (-32602)', () => {
    for (const value of [
      '1'.repeat(79),
      `${'0'.repeat(78)}1`,
      `${maxUint256}0`,
      `${maxUint256} `,
      `0x${'0'.repeat(64)}1`,
      `0x${'f'.repeat(65)}`,
      `0X${'0'.repeat(65)}`,
      ` 0x${'0'.repeat(65)}`,
      `0x${'f'.repeat(1_000_000)}`,
    ]) {
      expect(send(value)).toEqual(refused);
    }
  });

  it('a list is refused, whatever it holds: BigInt reads a list by its text', () => {
    for (const value of [[MILLION], ['0xde0b6b3a7640000'], [], [[1]]]) expect(send(value)).toEqual(refused);
  });

  it('a value a million digits long is refused at once, before BigInt or anything else reads it', () => {
    for (const value of [MILLION, [MILLION]]) {
      const { result, took, read } = watched(() => send(value));
      expect(result).toEqual(refused);
      expect(long(read)).toEqual([]);
      // Before this change route() took about 60 ms here, reading it with BigInt.
      expect(took).toBeLessThan(20);
    }
    // The same with an allowance besides: refused as too long, not read to see whether it carries coin.
    const approve = `0x095ea7b3${SPENDER.slice(2).padStart(64, '0')}${'f'.repeat(64)}`;
    const { result, read } = watched(() => route('eth_sendTransaction', [{ from: ME, to: JPYC, value: MILLION, data: approve }], on));
    expect(result).toEqual(refused);
    expect(long(read)).toEqual([]);
  });

  it('honest values go on to the sheet, each as the one number read here (A4-H1): hex, a 64-digit hex, decimals up to 78 digits, numbers, none', () => {
    const honest: [unknown, bigint][] = [
      ['0x0', 0n],
      ['0xde0b6b3a7640000', 10n ** 18n],
      [`0x${'de0b6b3a7640000'.padStart(64, '0')}`, 10n ** 18n],
      [`0x${'f'.repeat(64)}`, maxUint256],
      [`0X${'f'.repeat(64)}`, maxUint256],
      ['1000000000000000000', 10n ** 18n],
      [maxUint256.toString(), maxUint256],
      [`${'0'.repeat(77)}1`, 1n],
      [0, 0n],
      [1e15, 10n ** 15n],
      ['', 0n],
      ['0x', 0n],
      [null, 0n],
      [undefined, 0n],
    ];
    for (const [value, wei] of honest) {
      expect(send(value)).toEqual({ type: 'sign', request: { method: 'eth_sendTransaction', tx: { to: TO, value: wei, data: undefined } } });
    }
    // No value at all.
    expect(route('eth_sendTransaction', [{ from: ME, to: TO }], on)).toEqual({ type: 'sign', request: { method: 'eth_sendTransaction', tx: { to: TO, value: 0n, data: undefined } } });
    // These went on too until A4-H1: 78 digits that are more than a uint256, and a JSON number too large to be exact.
    for (const value of ['9'.repeat(78), 1e18]) expect(send(value)).toEqual(refused);
  });

  it('an allowance with coin besides is still told so (D42) when the coin is written in full', () => {
    const approve = `0x095ea7b3${SPENDER.slice(2).padStart(64, '0')}${'f'.repeat(64)}`;
    for (const value of ['0x1', `0x${'1'.padStart(64, '0')}`, `${'0'.repeat(77)}1`]) {
      expect(route('eth_sendTransaction', [{ from: ME, to: JPYC, value, data: approve }], on)).toEqual({ type: 'error', error: ERR.coinWithAllowance });
    }
  });

  it('a site that is not connected, or another from, is still told so first', () => {
    expect(route('eth_sendTransaction', [{ from: ME, to: TO, value: MILLION }], { chainId: 1, connected: null })).toEqual({ type: 'error', error: ERR.unauthorized });
    expect(route('eth_sendTransaction', [{ from: SPENDER, to: TO, value: MILLION }], on)).toEqual({ type: 'error', error: ERR.unauthorized });
  });

  it('eth_signTransaction and wallet_sendCalls are not taken at all (4200): their values are never read', () => {
    const { result, read } = watched(() => route('eth_signTransaction', [{ from: ME, to: TO, value: MILLION }], on));
    expect(result).toEqual({ type: 'error', error: ERR.unsupported });
    const calls = watched(() => route('wallet_sendCalls', [{ version: '2.0.0', from: ME, chainId: '0x1', calls: [{ to: TO, value: MILLION }] }], on));
    expect(calls.result).toEqual({ type: 'error', error: ERR.unsupported });
    expect(long([...read, ...calls.read])).toEqual([]);
  });
});

describe('A2-L18 round 3: a deadline the sheet reads with BigInt, longer than a uint256, is refused in route()', () => {
  const domain = { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: JPYC };
  const permit = (deadline: unknown) => ({
    domain,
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
    message: { owner: ME, spender: SPENDER, value: '1', nonce: '0', deadline },
  });
  const daiPermit = (expiry: unknown) => ({
    domain,
    types: {
      Permit: [
        { name: 'holder', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'nonce', type: 'uint256' },
        { name: 'expiry', type: 'uint256' },
        { name: 'allowed', type: 'bool' },
      ],
    },
    primaryType: 'Permit',
    message: { holder: ME, spender: SPENDER, nonce: '0', expiry, allowed: true },
  });
  const transfer = (primaryType: string, deadline: unknown) => ({
    domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
    types: {
      [primaryType]: [
        { name: 'permitted', type: 'TokenPermissions' },
        { name: 'spender', type: 'address' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
      TokenPermissions: [
        { name: 'token', type: 'address' },
        { name: 'amount', type: 'uint256' },
      ],
    },
    primaryType,
    message: { permitted: { token: JPYC, amount: '1' }, spender: SPENDER, nonce: '0', deadline },
  });
  const sign = (td: object) => route('eth_signTypedData_v4', [ME, td], on);
  const TOO_LONG = [`${'0'.repeat(78)}1`, `${maxUint256}0`, `0x${'0'.repeat(64)}1`, ` 0x${'f'.repeat(65)}`, ['1700000000'], MILLION];
  const FITS = [maxUint256.toString(), `0x${'f'.repeat(64)}`, `${'0'.repeat(77)}1`, '1700000000', 1700000000, 0, undefined];

  it("a Permit's deadline, DAI's expiry and a Permit2 transfer's deadline: refused when longer, in a string or a list", () => {
    for (const v of TOO_LONG) {
      expect(sign(permit(v))).toEqual(refused);
      expect(sign(daiPermit(v))).toEqual(refused);
      for (const form of ['PermitTransferFrom', 'PermitBatchTransferFrom', 'PermitWitnessTransferFrom', 'PermitBatchWitnessTransferFrom']) {
        expect(sign(transfer(form, v))).toEqual(refused);
      }
    }
    // Sent as text, as most sites send it: the same.
    expect(route('eth_signTypedData_v4', [ME, JSON.stringify(permit(`${maxUint256}0`))], on)).toEqual(refused);
  });

  it('every Permit has both its deadline and its expiry checked as sent, whatever its form, not only the field the sheet reads', () => {
    const LONG = '1'.repeat(79);
    const plus = (td: ReturnType<typeof permit> | ReturnType<typeof daiPermit>, extra: object) => ({ ...td, message: { ...td.message, ...extra } });
    // A key beside the declared ones: EIP-2612's form with an expiry, DAI's with a deadline.
    expect(sign(plus(permit('1700000000'), { expiry: LONG }))).toEqual(refused);
    expect(sign(plus(daiPermit('1700000000'), { deadline: LONG }))).toEqual(refused);
    // DAI's types with a value the message carries and the types leave out. As sent it has a value, so it looks like
    // EIP-2612's form, and a check of that form's one field would look at its deadline only; the sheet reads the
    // declared message, where the value is gone, as DAI's form, by this expiry.
    expect(sign(plus(daiPermit(LONG), { value: '1' }))).toEqual(refused);
    // With an expiry a uint256 can be, the same Permit goes on to the sheet and is read by its expiry, as before.
    const fits = plus(daiPermit('1700000000'), { value: '1' });
    expect(sign(fits)).toMatchObject({ type: 'sign' });
    expect(decodeTypedData(fits)).toMatchObject({ kind: 'permit', unlimited: true, deadline: 1700000000n });
  });

  it('a deadline a million digits long is refused before BigInt reads it, where the sheet took about 60 ms to read it', () => {
    const { result, took, read } = watched(() => sign(permit(MILLION)));
    expect(result).toEqual(refused);
    expect(long(read)).toEqual([]);
    // Most of the time is the JSON of a megabyte, made and read again (route() has always done so).
    expect(took).toBeLessThan(40);
  });

  it('deadlines a uint256 can be go on to the sheet, and read as before', () => {
    for (const v of FITS) {
      expect(sign(permit(v))).toMatchObject({ type: 'sign' });
      expect(sign(daiPermit(v))).toMatchObject({ type: 'sign' });
      expect(sign(transfer('PermitTransferFrom', v))).toMatchObject({ type: 'sign' });
    }
    expect(decodeTypedData(permit(maxUint256.toString()))).toMatchObject({ kind: 'permit', deadline: maxUint256 });
    expect(decodeTypedData(transfer('PermitTransferFrom', '1700000000'))).toMatchObject({ kind: 'permit', permit2: true, deadline: 1700000000n });
  });

  it('other typed data is not looked at for this: a long text named deadline, or a Permit2 allowance, goes on as before', () => {
    const mail = {
      domain,
      types: { Mail: [{ name: 'deadline', type: 'string' }] },
      primaryType: 'Mail',
      message: { deadline: 'Answer by the end of the month, please, or the offer lapses and has to be made again from the start.' },
    };
    expect(sign(mail)).toMatchObject({ type: 'sign' });
    const single = {
      domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
      types: {
        PermitSingle: [
          { name: 'details', type: 'PermitDetails' },
          { name: 'spender', type: 'address' },
          { name: 'sigDeadline', type: 'uint256' },
        ],
        PermitDetails: [
          { name: 'token', type: 'address' },
          { name: 'amount', type: 'uint160' },
          { name: 'expiration', type: 'uint48' },
          { name: 'nonce', type: 'uint48' },
        ],
      },
      primaryType: 'PermitSingle',
      message: { details: { token: JPYC, amount: '1', expiration: '1700000000', nonce: '0' }, spender: SPENDER, sigDeadline: '1700000000' },
    };
    expect(sign(single)).toMatchObject({ type: 'sign' });
  });

  it('the chainId checks come out as before: another network is told so, a bad one is refused', () => {
    expect(sign({ ...permit('1'), domain: { ...domain, chainId: 137 } })).toEqual({ type: 'error', error: ERR.chainMismatch });
    expect(sign({ ...permit('1'), domain: { ...domain, chainId: 'x' } })).toEqual(refused);
    expect(sign({ ...permit('1'), domain: { name: 'JPY Coin', verifyingContract: JPYC } })).toMatchObject({ type: 'sign' });
  });
});
