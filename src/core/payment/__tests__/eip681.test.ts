import { encodePaymentRequest, parsePaymentRequest } from '../eip681';

// Public development addresses (Hardhat/Foundry), no real funds.
const TO = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';

describe('EIP-681', () => {
  it('round-trips ETH and token requests', () => {
    const eth = { to: TO, chainId: 1, token: null, amount: 1500000000000000000n } as const;
    expect(encodePaymentRequest(eth)).toBe(`ethereum:${TO}@1?value=1500000000000000000`);
    expect(parsePaymentRequest(encodePaymentRequest(eth))).toEqual(eth);

    const tok = { to: TO, chainId: 137, token: JPYC, amount: 1200n * 10n ** 18n } as const;
    expect(encodePaymentRequest(tok)).toBe(`ethereum:${JPYC}@137/transfer?address=${TO}&uint256=1200000000000000000000`);
    expect(parsePaymentRequest(encodePaymentRequest(tok))).toEqual(tok);
  });

  it('reads bare addresses, pay- prefix, lowercase and scientific notation', () => {
    expect(parsePaymentRequest(TO.toLowerCase())).toEqual({ to: TO, token: null });
    expect(parsePaymentRequest(`ethereum:pay-${TO}@1?value=2.014e18`)).toMatchObject({ to: TO, chainId: 1, amount: 2014000000000000000n });
    expect(parsePaymentRequest(`ethereum:${TO}`)).toEqual({ to: TO, chainId: undefined, token: null, amount: undefined });
  });

  it('rejects what it does not understand', () => {
    expect(parsePaymentRequest('hello')).toBeNull();
    expect(parsePaymentRequest(`ethereum:${TO}?value=1.5`)).toBeNull(); // not a whole number of wei
    expect(parsePaymentRequest(`ethereum:${JPYC}/approve?address=${TO}&uint256=1`)).toBeNull();
    expect(parsePaymentRequest(`ethereum:${JPYC}/transfer?uint256=1`)).toBeNull();
    expect(parsePaymentRequest(`ethereum:${TO}@0`)).toBeNull();
    expect(parsePaymentRequest('0x123')).toBeNull();
  });

  // L10 (docs/security/AUDIT_2026-12-09.md): a mixed-case address whose EIP-55 checksum is wrong
  // (one letter changed in print, by hand or on purpose) used to be corrected silently by getAddress.
  describe('checksum of mixed-case addresses (L10)', () => {
    // TO with the case of one letter changed: mixed case, checksum no longer right.
    const BAD_TO = TO.replace('C51812', 'c51812');
    const BAD_JPYC = JPYC.replace('E7C3', 'e7C3');

    it('refuses a wrong checksum in a bare address, the target and the transfer address', () => {
      expect(BAD_TO).not.toBe(TO);
      expect(parsePaymentRequest(BAD_TO)).toBeNull();
      expect(parsePaymentRequest(`ethereum:${BAD_TO}`)).toBeNull();
      expect(parsePaymentRequest(`ethereum:${BAD_TO}@1?value=1`)).toBeNull();
      expect(parsePaymentRequest(`ethereum:${JPYC}@137/transfer?address=${BAD_TO}&uint256=1`)).toBeNull();
      expect(parsePaymentRequest(`ethereum:${BAD_JPYC}@137/transfer?address=${TO}&uint256=1`)).toBeNull();
    });

    it('still takes all lower case, all upper case and a right checksum', () => {
      const upper = `0x${TO.slice(2).toUpperCase()}`;
      expect(parsePaymentRequest(TO.toLowerCase())).toEqual({ to: TO, token: null });
      expect(parsePaymentRequest(upper)).toEqual({ to: TO, token: null });
      expect(parsePaymentRequest(`ethereum:${upper}@1?value=1`)).toMatchObject({ to: TO, amount: 1n });
      expect(parsePaymentRequest(`ethereum:${JPYC.toLowerCase()}@137/transfer?address=${TO.toLowerCase()}&uint256=1`)).toMatchObject({ to: TO, token: JPYC });
      expect(parsePaymentRequest(TO)).toEqual({ to: TO, token: null });
    });
  });
});
