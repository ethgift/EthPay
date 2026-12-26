import { ERR, route } from '../router';

// Public development address (Hardhat/Foundry), no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const data = (primaryType: unknown) => ({ domain: { name: 'Mail', chainId: 1 }, types: { Mail: [{ name: 'body', type: 'string' }] }, primaryType, message: { body: 'hi' } });
const ask = (typed: unknown) => route('eth_signTypedData_v4', [ME, typed], { chainId: 1, connected: ME });

/**
 * A4-I118 (the security review of 2026-12-23): typed data whose primaryType is an object got a red sheet, and くわしく見る
 * on it brought the whole screen down. A list of one name got past the refusal of a TypedDataSign.
 */
describe('typed data whose primaryType is no text (A4-I118)', () => {
  it.each([[{ a: 1 }], [[{ a: 1 }]], [['TypedDataSign']], [['Mail']], [7], [true], [null], [undefined]])('%j: refused, no sheet', (primaryType) => {
    expect(ask(data(primaryType))).toEqual({ type: 'error', error: ERR.invalid });
    expect(ask(JSON.stringify(data(primaryType)))).toEqual({ type: 'error', error: ERR.invalid });
  });

  it('text goes on to the sheet, whatever it says', () => {
    expect(ask(data('Mail'))).toMatchObject({ type: 'sign' });
    expect(ask(data('Letter'))).toMatchObject({ type: 'sign' });
  });
});
