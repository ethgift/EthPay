import { ERR, route } from '../router';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const ask = (chainId: unknown, on = 1) => route('eth_sendTransaction', [{ from: ME, to: TO, value: '0x1', chainId }], { chainId: on, connected: ME });

/**
 * A4-L44 (the security review of 2026-12-23): the network a site wrote on its transaction was dropped, and 1,000 JPYC
 * "for Polygon" went out on Ethereum. Read as a typed data's chainId is: hex, decimal text or a number.
 */
describe('a transaction that names a network (A4-L44)', () => {
  it.each(['0x89', '137', 137, '0x2105', 8453])('%p while on Ethereum: refused, with the word a signature gets', (id) => {
    expect(ask(id)).toEqual({ type: 'error', error: ERR.chainMismatch });
  });

  it.each([undefined, null, '0x1', '0x01', '1', 1])('%p while on Ethereum goes on', (id) => {
    expect(ask(id)).toMatchObject({ type: 'sign' });
  });

  it('the network in use counts, not Ethereum', () => {
    expect(ask('0x89', 137)).toMatchObject({ type: 'sign' });
    expect(ask('0x1', 137)).toEqual({ type: 'error', error: ERR.chainMismatch });
  });

  it.each(['one', '', -1, 0, 1.5, '0x', {}, [1], true, '9'.repeat(1000)])('%p is no network: refused as unreadable', (id) => {
    expect(ask(id)).toEqual({ type: 'error', error: ERR.invalid });
  });

  it('what goes on carries no chainId of the site: the app signs for its own', () => {
    expect(ask('0x1')).toEqual({ type: 'sign', request: { method: 'eth_sendTransaction', tx: { to: TO, value: 1n, data: undefined } } });
  });
});
