import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { HDKey } from '@scure/bip32';

import { childNode, ethParentNode, masterNode, setBip32Backend } from '../bip32';

beforeAll(() => setBip32Backend('js'));

const H = 0x80000000;

describe('BIP32', () => {
  it('matches BIP32 test vector 1 (m/0H/1/2H/2/1000000000)', () => {
    const seed = hexToBytes('000102030405060708090a0b0c0d0e0f');
    let n = masterNode(seed);
    expect(bytesToHex(n.key)).toBe('e8f32e723decf4051aefac8e2c93c9c5b214313817cdb01a1494b917c8436b35');
    for (const i of [0 + H, 1, 2 + H, 2, 1000000000]) n = childNode(n, i);
    expect(bytesToHex(n.key)).toBe('471b76e389e528d6de6d816857e012c5455051cad6660850e58372a6c3e6e7c8');
    expect(bytesToHex(n.chain)).toBe('c783e67b921d2beb8f6b389cc646d7263b4145701dadd2161548a8b078e65e9e');
  });

  it('agrees with @scure/bip32 on the Ethereum parent and children', () => {
    for (const hex of ['5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4', 'ff'.repeat(32)]) {
      const seed = hexToBytes(hex);
      const parent = ethParentNode(seed);
      const ref = HDKey.fromMasterSeed(seed).derive("m/44'/60'/0'/0");
      expect(bytesToHex(parent.key)).toBe(bytesToHex(ref.privateKey!));
      for (const i of [0, 1, 7, 99]) {
        expect(bytesToHex(childNode(parent, i).key)).toBe(bytesToHex(ref.deriveChild(i).privateKey!));
      }
    }
  });
});
