/**
 * The rows of a Permit2 signature (the security review of 2026-12-23). A4-I19: a site may ask for one token in several
 * rows; it is one token, not several, and its amount is what can move in all. A4-I21: a signature in Permit2's form for
 * another contract, or for none, says so; DAI's form of a Permit is told from EIP-2612's. Through the browser screen:
 * components/browser/__tests__/audit4Sheet2.e2e.test.tsx.
 */
import { getAddress } from 'viem';

import { batchKinds, decodeTypedData, PERMIT2, type Decoded } from '../decode';

// Public development addresses (Hardhat/Foundry) and well-known contracts, no real funds.
const SPENDER = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const E18 = 10n ** 18n;
const u = (name: string, size = 256) => ({ name, type: `uint${size}` });
const a = (name: string) => ({ name, type: 'address' });
const domain = { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 };
type Row = [token: string, amount: bigint];

/** Permit2's one-time form: every row is taken, once. */
const once = (...rows: Row[]) => ({
  types: { PermitBatchTransferFrom: [{ name: 'permitted', type: 'TokenPermissions[]' }, a('spender'), u('nonce'), u('deadline')], TokenPermissions: [a('token'), u('amount')] },
  primaryType: 'PermitBatchTransferFrom',
  domain,
  message: { permitted: rows.map(([token, amount]) => ({ token, amount: amount.toString() })), spender: SPENDER, nonce: '0', deadline: '1900000000' },
});
/** Its allowance, which lasts: a row of a token replaces the one before it. */
const lasting = (...rows: Row[]) => ({
  types: { PermitBatch: [{ name: 'details', type: 'PermitDetails[]' }, a('spender'), u('sigDeadline')], PermitDetails: [a('token'), u('amount', 160), u('expiration', 48), u('nonce', 48)] },
  primaryType: 'PermitBatch',
  domain,
  message: { details: rows.map(([token, amount], i) => ({ token, amount: amount.toString(), expiration: '1900000000', nonce: String(i) })), spender: SPENDER, sigDeadline: '1900000000' },
});
const read = (v: object) => {
  const d = decodeTypedData(JSON.stringify(v));
  if (d.kind !== 'permit') throw new Error(d.kind);
  return d as Extract<Decoded, { kind: 'permit' }>;
};

describe('A4-I19: one token in several rows', () => {
  it('the one-time form: one token, for the sum of its rows; the rows are kept', () => {
    const d = read(once([JPYC, 900n * E18], [JPYC, 100n * E18]));
    expect(batchKinds(d)).toBe(1);
    expect(d).toMatchObject({ token: JPYC, amount: 1000n * E18, unlimited: false });
    expect(d.batch).toEqual([{ token: JPYC, amount: 900n * E18 }, { token: JPYC, amount: 100n * E18 }]);
  });

  it('an allowance that lasts: one token, for its largest row', () => {
    const d = read(lasting([JPYC, 100n * E18], [JPYC, 900n * E18], [JPYC, 5n * E18]));
    expect(batchKinds(d)).toBe(1);
    expect(d).toMatchObject({ token: JPYC, amount: 900n * E18, unlimited: false });
    expect(d.batch).toHaveLength(3);
  });

  it('written in other letters, it is still one token', () => {
    expect(batchKinds(read(once([JPYC, 1n], [JPYC.toLowerCase(), 2n])))).toBe(1);
  });

  it('unlimited when a row is, and when the rows add up to it', () => {
    expect(read(once([JPYC, 5n], [JPYC, 2n ** 256n - 1n])).unlimited).toBe(true);
    expect(read(once([JPYC, 2n ** 127n], [JPYC, 2n ** 127n])).unlimited).toBe(true);
    expect(read(lasting([JPYC, 2n ** 127n], [JPYC, 2n ** 127n])).unlimited).toBe(false);
  });

  it('several tokens: each counted once, the first row leading as before', () => {
    const d = read(once([JPYC, 5n], [USDC, 6n], [JPYC, 7n]));
    expect(batchKinds(d)).toBe(2);
    expect(d).toMatchObject({ token: JPYC, amount: 5n });
    expect(d.batch).toHaveLength(3);
  });

  it('one row is no batch, as before', () => {
    const d = read(once([JPYC, 5n]));
    expect(d.batch).toBeUndefined();
    expect(batchKinds(d)).toBe(1);
  });
});

describe('A4-I21: whose signature it is', () => {
  // PancakeSwap's own Permit2, and a made-up contract.
  const PANCAKE = getAddress('0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768');
  const at = (v: ReturnType<typeof once> | ReturnType<typeof lasting>, verifyingContract?: string) => ({ ...v, domain: { name: 'Permit2', chainId: 1, ...(verifyingContract ? { verifyingContract } : null) } });

  it.each([
    ['its own address', PERMIT2],
    ['its own address in small letters', PERMIT2.toLowerCase()],
  ])('Permit2 at %s: nothing more is said', (_name, address) => {
    for (const v of [once([JPYC, 5n]), lasting([JPYC, 5n])]) expect(read(at(v, address))).not.toHaveProperty('contract');
  });

  it('another contract with the same form: its address', () => {
    for (const v of [once([JPYC, 5n]), lasting([JPYC, 5n], [USDC, 6n])]) expect(read(at(v, PANCAKE))).toMatchObject({ permit2: true, contract: PANCAKE });
  });

  it('none named: null', () => {
    for (const v of [once([JPYC, 5n]), lasting([JPYC, 5n])]) expect(read(at(v)).contract).toBeNull();
  });

  it("DAI's form of a Permit is marked, EIP-2612's is not; neither has a contract of its own (it is the token)", () => {
    const token = { name: 'T', chainId: 1, verifyingContract: JPYC };
    const dai = read({
      types: { Permit: [a('holder'), a('spender'), u('nonce'), u('expiry'), { name: 'allowed', type: 'bool' }] },
      primaryType: 'Permit',
      domain: token,
      message: { holder: SPENDER, spender: SPENDER, nonce: '0', expiry: '0', allowed: true },
    });
    const eip2612 = read({
      types: { Permit: [a('owner'), a('spender'), u('value'), u('nonce'), u('deadline')] },
      primaryType: 'Permit',
      domain: token,
      message: { owner: SPENDER, spender: SPENDER, value: '5', nonce: '0', deadline: '1900000000' },
    });
    expect(dai.dai).toBe(true);
    expect(eip2612).not.toHaveProperty('dai');
    for (const d of [dai, eip2612]) expect(d).not.toHaveProperty('contract');
  });
});
