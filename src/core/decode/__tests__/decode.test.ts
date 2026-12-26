import { encodeFunctionData, erc20Abi, maxUint256, parseAbi, stringToHex } from 'viem';

import { typesOf } from '@/test/signatures';

import { decodeMessage, decodeTransaction, decodeTypedData, riskOf, withApproveAmount } from '../decode';

// Public addresses only: Hardhat/Foundry dev accounts, well-known contracts.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SPENDER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const NFT = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D';

describe('decoding site requests', () => {
  it('reads plain and token sends as safe', () => {
    const eth = decodeTransaction({ to: SPENDER, value: '0xde0b6b3a7640000' });
    expect(eth).toEqual({ kind: 'send-native', to: SPENDER, value: 10n ** 18n });
    const tok = decodeTransaction({ to: USDC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [SPENDER, 5n] }) });
    expect(tok).toEqual({ kind: 'send-token', token: USDC, to: SPENDER, amount: 5n });
    expect(riskOf(eth)).toBe('safe');
  });

  it('flags unlimited approve and setApprovalForAll as danger, limited approve as caution', () => {
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SPENDER, maxUint256] });
    const unlimited = decodeTransaction({ to: USDC, data });
    expect(unlimited).toMatchObject({ kind: 'approve', unlimited: true, spender: SPENDER });
    expect(riskOf(unlimited)).toBe('danger');
    const limited = decodeTransaction({ to: USDC, data: withApproveAmount(data, 1_000_000n) });
    expect(limited).toMatchObject({ kind: 'approve', amount: 1_000_000n, unlimited: false });
    expect(riskOf(limited)).toBe('caution');

    const all = decodeTransaction({
      to: NFT,
      data: encodeFunctionData({ abi: parseAbi(['function setApprovalForAll(address,bool)']), functionName: 'setApprovalForAll', args: [SPENDER, true] }),
    });
    expect(all).toMatchObject({ kind: 'approve-all', approved: true });
    expect(riskOf(all)).toBe('danger');
  });

  it('reads an approval for a whole collection as one even when its "true" is not written by the book', () => {
    // Contracts built before Solidity 0.8 take any value other than zero as true (checked on a
    // local chain: the call below is stored as an approval by such a contract).
    const word = (v: bigint | string) => (typeof v === 'bigint' ? v.toString(16) : v.slice(2).toLowerCase()).padStart(64, '0');
    for (const yes of [2n, 255n, 2n ** 255n, 2n ** 256n - 1n]) {
      const d = decodeTransaction({ to: NFT, data: `0xa22cb465${word(SPENDER)}${word(yes)}` });
      expect(d).toEqual({ kind: 'approve-all', collection: NFT, operator: SPENDER, approved: true });
      expect(riskOf(d)).toBe('danger');
    }
    // Taking it back is still read as that, and upper-case hex makes no difference.
    expect(decodeTransaction({ to: NFT, data: `0xA22CB465${word(SPENDER)}${word(0n)}` })).toMatchObject({ kind: 'approve-all', approved: false });
    // Nothing after the operator: a contract reads the missing word as zero.
    expect(decodeTransaction({ to: NFT, data: `0xa22cb465${word(SPENDER)}` })).toMatchObject({ kind: 'approve-all', approved: false });
  });

  it('reads every form of allowance, also when bytes are missing or left over', () => {
    const word = (v: bigint | string) => (typeof v === 'bigint' ? v.toString(16) : v.slice(2).toLowerCase()).padStart(64, '0');
    // The older and newer "increase" calls.
    for (const selector of ['0x39509351', '0xd73dd623']) {
      const d = decodeTransaction({ to: USDC, data: `${selector}${word(SPENDER)}${word(maxUint256)}` });
      expect(d).toMatchObject({ kind: 'approve', spender: SPENDER, unlimited: true });
      expect(riskOf(d)).toBe('danger');
    }
    // One byte short: a contract that does not check the length reads the amount shifted up.
    const short = decodeTransaction({ to: USDC, data: `0x095ea7b3${word(SPENDER)}${'ff'.repeat(31)}` });
    expect(short).toMatchObject({ kind: 'approve', spender: SPENDER, amount: BigInt(`0x${'ff'.repeat(31)}00`), unlimited: true });
    // Bytes left over after the two words change nothing.
    const long = decodeTransaction({ to: USDC, data: `0x095ea7b3${word(SPENDER)}${word(7n)}deadbeef` });
    expect(long).toEqual({ kind: 'approve', token: USDC, spender: SPENDER, amount: 7n, unlimited: false });
    // Stray bits above the spender's 20 bytes are dropped, as the contract drops them.
    const dirty = decodeTransaction({ to: USDC, data: `0x095ea7b3${'ff'.repeat(12)}${SPENDER.slice(2)}${word(7n)}` });
    expect(dirty).toMatchObject({ kind: 'approve', spender: SPENDER, amount: 7n });
    // Only the four bytes: an allowance of nothing to nobody, still told as an allowance.
    expect(decodeTransaction({ to: USDC, data: '0x095ea7b3' })).toMatchObject({ kind: 'approve', amount: 0n });
  });

  it('writes a lowered allowance out afresh, and only for a plain approve', () => {
    const word = (v: bigint | string) => (typeof v === 'bigint' ? v.toString(16) : v.slice(2).toLowerCase()).padStart(64, '0');
    const out = withApproveAmount(`0x095ea7b3${word(SPENDER)}${word(maxUint256)}deadbeef` as `0x${string}`, 5n);
    expect(out).toBe(`0x095ea7b3${word(SPENDER)}${word(5n)}`);
    expect(decodeTransaction({ to: USDC, data: out })).toEqual({ kind: 'approve', token: USDC, spender: SPENDER, amount: 5n, unlimited: false });
    // An "increase" adds to what is already allowed: a number put there would not be a limit.
    for (const selector of ['0x39509351', '0xd73dd623']) {
      expect(() => withApproveAmount(`${selector}${word(SPENDER)}${word(1n)}` as `0x${string}`, 5n)).toThrow();
      expect(decodeTransaction({ to: USDC, data: `${selector}${word(SPENDER)}${word(7n)}` })).toMatchObject({ kind: 'approve', amount: 7n, increase: true });
    }
    expect(() => withApproveAmount('0xa9059cbb', 5n)).toThrow();
    expect(() => withApproveAmount(`0x095ea7b3${word(SPENDER)}${word(1n)}`, 2n ** 256n)).toThrow();
    expect(() => withApproveAmount(`0x095ea7b3${word(SPENDER)}${word(1n)}`, -1n)).toThrow();
  });

  it('a call that also carries coin is shown as coin leaving, whatever else it looks like', () => {
    const word = (v: bigint | string) => (typeof v === 'bigint' ? v.toString(16) : v.slice(2).toLowerCase()).padStart(64, '0');
    const five = '0x4563918244f40000';
    // "Take back the approval for the whole collection", with five coins attached; also as the bare four bytes.
    for (const data of [`0xa22cb465${word(SPENDER)}${word(0n)}`, '0xa22cb465']) {
      const d = decodeTransaction({ to: SPENDER, value: five, data });
      expect(d).toEqual({ kind: 'contract-call', to: SPENDER, value: 5n * 10n ** 18n, selector: '0xa22cb465', tokenShaped: true });
      // Shaped as a token call, with coin besides: red, and the sheet says why.
      expect(riskOf(d)).toBe('danger');
    }
    // A bounded allowance and a token send with coin attached: the same. (Before, the token side vanished behind
    // "1 wei leaves".)
    const allowance = decodeTransaction({ to: USDC, value: five, data: `0x095ea7b3${word(SPENDER)}${word(2n ** 128n - 2n)}` });
    expect(allowance).toMatchObject({ kind: 'contract-call', value: 5n * 10n ** 18n, tokenShaped: true });
    expect(riskOf(allowance)).toBe('danger');
    const send = decodeTransaction({ to: USDC, value: 1n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [SPENDER, 10n ** 24n] }) });
    expect(send).toMatchObject({ kind: 'contract-call', value: 1n, tokenShaped: true });
    expect(riskOf(send)).toBe('danger');
    // Any other call with coin is the ordinary case: caution.
    expect(riskOf(decodeTransaction({ to: USDC, value: five, data: '0x12345678' }))).toBe('caution');
    // The dangerous grants keep their own, stronger warning.
    expect(riskOf(decodeTransaction({ to: USDC, value: five, data: `0x095ea7b3${word(SPENDER)}${word(maxUint256)}` }))).toBe('danger');
    expect(riskOf(decodeTransaction({ to: NFT, value: five, data: `0xa22cb465${word(SPENDER)}${word(1n)}` }))).toBe('danger');
  });

  it('treats unknown calls as caution', () => {
    const d = decodeTransaction({ to: USDC, data: '0x12345678abcd', value: '0' });
    expect(d).toMatchObject({ kind: 'contract-call', selector: '0x12345678' });
    expect(riskOf(d)).toBe('caution');
  });

  it('reads messages, and sign-in for another site is danger', () => {
    expect(decodeMessage(stringToHex('こんにちは'), 'app.example.org')).toEqual({ kind: 'message', text: 'こんにちは' });
    const siwe = `evil.example wants you to sign in with your Ethereum account:\n${ME}\n\nURI: https://evil.example\nVersion: 1\nChain ID: 1\nNonce: abcdEFGH1234\nIssued At: 2026-12-12T00:00:00Z`;
    const d = decodeMessage(stringToHex(siwe), 'app.example.org');
    expect(d).toMatchObject({ kind: 'message', signIn: { domain: 'evil.example', matches: false } });
    expect(riskOf(d)).toBe('danger');
    expect(riskOf(decodeMessage(stringToHex(siwe), 'evil.example', ME))).toBe('safe');
    expect(riskOf(decodeMessage('0x' + 'ab'.repeat(32), 'x'))).toBe('danger');
  });

  it('reads EIP-2612 Permit and Permit2 as danger', () => {
    const permit = decodeTypedData({
      types: typesOf('Permit'),
      domain: { name: 'USD Coin', verifyingContract: USDC },
      primaryType: 'Permit',
      message: { owner: ME, spender: SPENDER, value: maxUint256.toString(), nonce: '0', deadline: '1900000000' },
    });
    expect(permit).toMatchObject({ kind: 'permit', token: USDC, spender: SPENDER, unlimited: true, permit2: false });
    expect(riskOf(permit)).toBe('danger');

    const p2 = decodeTypedData(
      JSON.stringify({
        types: typesOf('PermitSingle'),
        domain: { name: 'Permit2', verifyingContract: PERMIT2 },
        primaryType: 'PermitSingle',
        message: { details: { token: USDC, amount: (2n ** 160n - 1n).toString(), expiration: '1900000000', nonce: '0' }, spender: SPENDER, sigDeadline: '1' },
      }),
    );
    expect(p2).toMatchObject({ kind: 'permit', token: USDC, spender: SPENDER, unlimited: true, permit2: true });
  });

  it('reads every token of a Permit2 batch, not only the first', () => {
    const batch = decodeTypedData({
      types: typesOf('PermitBatch'),
      domain: { name: 'Permit2', verifyingContract: PERMIT2 },
      primaryType: 'PermitBatch',
      message: {
        details: [
          { token: USDC, amount: '1', expiration: '1800000000', nonce: '0' },
          { token: NFT, amount: maxUint256.toString(), expiration: '1900000000', nonce: '0' },
        ],
        spender: SPENDER,
        sigDeadline: '1',
      },
    });
    expect(batch).toMatchObject({ kind: 'permit', token: USDC, amount: 1n, unlimited: true, deadline: 1n, expiration: 1900000000n, batch: [{ token: USDC, amount: 1n }, { token: NFT, amount: maxUint256 }] });
    expect(riskOf(batch)).toBe('danger');
    const transfers = decodeTypedData({
      types: typesOf('PermitBatchTransferFrom'),
      domain: { name: 'Permit2', verifyingContract: PERMIT2 },
      primaryType: 'PermitBatchTransferFrom',
      message: { permitted: [{ token: USDC, amount: '5' }, { token: NFT, amount: '7' }], spender: SPENDER, nonce: '0', deadline: '1' },
    });
    expect(transfers).toMatchObject({ kind: 'permit', unlimited: false, batch: [{ token: USDC, amount: 5n }, { token: NFT, amount: 7n }] });
  });

  it('reads the witness forms of Permit2 as permits, in red', () => {
    for (const primaryType of ['PermitWitnessTransferFrom', 'PermitBatchWitnessTransferFrom'] as const) {
      const d = decodeTypedData({
        types: typesOf(primaryType),
        domain: { name: 'Permit2', verifyingContract: PERMIT2 },
        primaryType,
        message: { permitted: primaryType.includes('Batch') ? [{ token: USDC, amount: '9' }] : { token: USDC, amount: '9' }, spender: SPENDER, nonce: '0', deadline: '1', witness: { info: `0x${'00'.repeat(32)}` } },
      });
      expect(d).toMatchObject({ kind: 'permit', token: USDC, amount: 9n, permit2: true, witness: true });
      expect(riskOf(d)).toBe('danger');
    }
  });

  it('calls a Permit2 signature it cannot read whole opaque, never a smaller permit', () => {
    const base = { types: typesOf('PermitBatch'), domain: { name: 'Permit2', verifyingContract: PERMIT2 }, primaryType: 'PermitBatch' };
    for (const details of [[], [{ token: USDC, amount: '1' }, { token: 'nope', amount: '1' }], [{ token: USDC, amount: '1' }, { token: USDC, amount: 'lots' }], [{ token: USDC, amount: '1' }, null]]) {
      expect(decodeTypedData({ ...base, message: { details, spender: SPENDER } })).toEqual({ kind: 'raw-message' });
    }
    // A spender that is not an address: opaque, not a thrown error.
    expect(decodeTypedData({ ...base, message: { details: [{ token: USDC, amount: '1' }], spender: 'x' } })).toEqual({ kind: 'raw-message' });
  });

  it('reads marketplace orders as danger and other typed data as danger too', () => {
    expect(riskOf(decodeTypedData({ domain: { name: 'Seaport' }, primaryType: 'OrderComponents', message: {} }))).toBe('danger');
    const other = decodeTypedData({ domain: { name: 'Mail' }, primaryType: 'Mail', message: {} });
    expect(other).toMatchObject({ kind: 'typed-data', primaryType: 'Mail', domainName: 'Mail' });
    expect(riskOf(other)).toBe('danger');
    expect(riskOf(decodeTypedData('{bad'))).toBe('danger');
  });
});
