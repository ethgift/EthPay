/**
 * D112 ① (audit A2-L47, the owner's decision of 2026-12-13): typed data whose domain names its network by its salt
 * (Polygon's bridged tokens: a MetaTransaction's domain has no chainId, the salt is 137 as 32 bytes) is refused when
 * that is another network the app knows, as another chainId is (D35: the toast 「ネットワークのちがう署名の依頼を、
 * ことわりました」 follows ERR.chainMismatch in web.tsx). A salt that is no known network's number, and a domain that
 * names no network at all, go on as before.
 */
import { getAddress, numberToHex, type Hex } from 'viem';

import { NETWORKS, setCustomNetworks } from '@/core/chain/networks';

import { ERR, route, saltNamesOther } from '../router';

// A public development address (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const TOKEN = getAddress('0x00000000000000000000000000000000000a11ce');
const salt = (n: number | bigint) => numberToHex(BigInt(n), { size: 32 }) as Hex;
const metaTx = (domain: Record<string, unknown>) =>
  JSON.stringify({
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'verifyingContract', type: 'address' },
        { name: 'salt', type: 'bytes32' },
      ],
      MetaTransaction: [
        { name: 'nonce', type: 'uint256' },
        { name: 'from', type: 'address' },
        { name: 'functionSignature', type: 'bytes' },
      ],
    },
    primaryType: 'MetaTransaction',
    domain: { name: 'USDT0', version: '1', verifyingContract: TOKEN, ...domain },
    message: { nonce: '0', from: ME, functionSignature: '0xa9059cbb' },
  });
const ask = (json: string, chainId: number) => route('eth_signTypedData_v4', [ME, json], { chainId, connected: ME });

afterEach(() => setCustomNetworks([]));

describe('D112 ①: a salt that names another known network is refused', () => {
  it('Polygon by its salt, while on Ethereum: refused as another chainId is', () => {
    expect(ask(metaTx({ salt: salt(137) }), 1)).toEqual({ type: 'error', error: ERR.chainMismatch });
    expect(saltNamesOther(metaTx({ salt: salt(137) }), 1)).toBe(true);
  });

  it('Polygon by its salt, while on Polygon: shown', () => {
    expect(ask(metaTx({ salt: salt(137) }), 137)).toMatchObject({ type: 'sign' });
  });

  it('every network the app has, an added one too', () => {
    expect(ask(metaTx({ salt: salt(1) }), 137)).toEqual({ type: 'error', error: ERR.chainMismatch });
    expect(ask(metaTx({ salt: salt(11155111) }), 1)).toEqual({ type: 'error', error: ERR.chainMismatch });
    expect(ask(metaTx({ salt: salt(4242) }), 1)).toMatchObject({ type: 'sign' });
    setCustomNetworks([{ ...NETWORKS.base, id: 'custom:4242', chain: { ...NETWORKS.base.chain, id: 4242 } }]);
    expect(ask(metaTx({ salt: salt(4242) }), 1)).toEqual({ type: 'error', error: ERR.chainMismatch });
  });

  it('a domain with a chainId names its network by that alone, as the sheet reads it (review of b81a300)', () => {
    expect(ask(metaTx({ chainId: 1, salt: salt(137) }), 1)).toMatchObject({ type: 'sign' });
    expect(saltNamesOther(metaTx({ chainId: 1, salt: salt(137) }), 1)).toBe(false);
    expect(ask(metaTx({ chainId: 137, salt: salt(1) }), 1)).toEqual({ type: 'error', error: ERR.chainMismatch });
  });

  it('a salt that is no network\'s number, or none at all, goes on as before', () => {
    expect(ask(metaTx({ salt: `0x${'ab'.repeat(32)}` }), 1)).toMatchObject({ type: 'sign' });
    expect(ask(metaTx({}), 1)).toMatchObject({ type: 'sign' });
    expect(ask(metaTx({ salt: 'not hex' }), 1)).toMatchObject({ type: 'sign' });
  });
});
