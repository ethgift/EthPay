import { typedChainId } from '@/core/decode/decode';

import { ERR, route } from '../router';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const JPYC = '0x431D5dfF03120AFA4bDf332c61A6e1766eF37BDB';
const on = { chainId: 1, connected: ME } as const;

const typed = (chainId: unknown) => ({
  domain: { name: 'JPY Coin', version: '1', ...(chainId === undefined ? null : { chainId }), verifyingContract: JPYC },
  types: { Mail: [{ name: 'body', type: 'string' }] },
  primaryType: 'Mail',
  message: { body: 'hello' },
});

describe('typed data for another network (audit H1)', () => {
  it('H1: typed data for chainId 137 while on chainId 1 is refused (-32602)', () => {
    expect(route('eth_signTypedData_v4', [ME, typed(137)], on)).toEqual({ type: 'error', error: ERR.chainMismatch });
    expect(route('eth_signTypedData_v4', [ME, JSON.stringify(typed('0x89'))], on)).toEqual({ type: 'error', error: ERR.chainMismatch });
    expect(ERR.chainMismatch.code).toBe(-32602);
  });

  it('H1: typed data without chainId is passed on; a chainId that is not a number is refused as invalid', () => {
    expect(route('eth_signTypedData_v4', [ME, typed(undefined)], on)).toMatchObject({ type: 'sign' });
    for (const bad of ['one', -1, 0, 1.5, '0x', '1e3', { n: 1 }, null, '99999999999999999999']) {
      expect(route('eth_signTypedData_v4', [ME, typed(bad)], on)).toEqual({ type: 'error', error: ERR.invalid });
    }
  });

  it('H1: "0x1" and "1" and 1 all count as chainId 1', () => {
    for (const c of ['0x1', '1', 1, '0x01']) {
      expect(route('eth_signTypedData_v4', [ME, typed(c)], on)).toMatchObject({ type: 'sign' });
      expect(typedChainId(JSON.stringify(typed(c)))).toBe(1);
    }
  });

  it('reads the last of two chainId keys, as the signing does (the same JSON.parse)', () => {
    const json = `{"domain":{"chainId":1,"chainId":137},"types":{},"primaryType":"Mail","message":{}}`;
    expect(typedChainId(json)).toBe(137);
    expect(route('eth_signTypedData_v4', [ME, json], on)).toEqual({ type: 'error', error: ERR.chainMismatch });
  });

  it('refuses typed data that is not JSON', () => {
    expect(route('eth_signTypedData_v4', [ME, '{not json'], on)).toEqual({ type: 'error', error: ERR.invalid });
    expect(() => typedChainId('{not json')).toThrow();
  });
});
