/**
 * ERC-8499 test values, copied from the "Test Cases" section of the primary
 * text (Draft, read 2026-12-04). Public test vectors only: the phrases are
 * BIP-39's published ones and hold no funds.
 */
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

import { seedFromMnemonic } from '@/core/wallet/derive';
import { checkMnemonic } from '@/core/wallet/mnemonic';

import { fingerprintOf, HbkdError, MAX_ACCOUNT, rootFromSeed, slhDsaN, statelessSeed } from '../hbkd';
import { NEW_KEY_TYPE } from '../keyType';
import { isSlhDsaKeyType, publicKeyBytes, slhDsaKeyPair, slhDsaPublicKey, slhDsaSign, slhDsaVerify } from '../slhDsa';

const ABANDON_ART = `${'abandon '.repeat(23)}art`;
const LEGAL = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const STATELESS = 'example.org/stateless/v1';

const hex = (b: Uint8Array) => bytesToHex(b);

const PHRASES = [
  {
    name: 'abandon ... art, no passphrase',
    mnemonic: ABANDON_ART,
    passphrase: '',
    S: '408b285c123836004f4b8842c89324c1f01382450c0d439af345ba7fc49acf705489c6fc77dbd4e3dc1dd8cc6bc9f043db8ada1e243c4a0eafb290d399480840',
    R: '31a48aa502c800ed2e98d6ea19e8121861876ac755601b53f3772c4c910cc292e8f1650268f6df3f7b7f030536b6b4e55a13b0d673b24e7e6a8fdecb9c5854ed',
    account0: 'd724df7121d82fbc67c21468830ca1863081352c1391e18b7e1ffa888a95f246',
    account1: '702abeccf825b2a720f7164ba6a907047ae27f95fe397e859ce04c80abd7c63b',
  },
  {
    name: 'abandon ... art, passphrase TREZOR',
    mnemonic: ABANDON_ART,
    passphrase: 'TREZOR',
    S: 'bda85446c68413707090a52022edd26a1c9462295029f2e60cd7c4f2bbd3097170af7a4d73245cafa9c3cca8d561a7c3de6f5d4a10be8ed2a5e608d68f92fcc8',
    R: '36115dbd5c9909f705901905fdfcd5b59af8a03773b107a4cbc01de190810425edabf87db6ceaebf3684dbfaf5ea46ec34d2b91a0d7661310b03b4ec1b5202bf',
    account0: '9291d8cc2bf5b773de7a0e457238b9ccb52787e77c4b2574edd98cdff151f4ed',
    account1: 'b9dd04f479458611e3bbf614dd578dde7a25704a493ff9d17bfe13319fa2f01b',
  },
  {
    name: 'legal winner ..., passphrase TREZOR',
    mnemonic: LEGAL,
    passphrase: 'TREZOR',
    S: '2e8905819b8723fe2c1d161860e5ee1830318dbf49a83bd451cfb8440c28bd6fa457fe1296106559a3c80937a1c1069be3a3a5bd381ee6260e8d9739fce1f607',
    R: 'c9f92a198541dcb5caf89f801827ef3baa8aafadcd3cee67d973ddbced8edad230dd8e77b5d30e60650c5d6ac22328a701b0e87ef959ea6a78c7e170354c3fbf',
    account0: '90852588b7c847b8ee95d8d9a09f2ee854c1e6ebb47a7ff57f7d47bbc377c7cd',
    account1: '639eb64ad4b058fa9ff9c07672b7a981e3ccc778433bb1c322fd1f7cf8575eb3',
  },
];

describe('ERC-8499 root and stateless seeds', () => {
  it.each(PHRASES)('$name', (v) => {
    const S = seedFromMnemonic(v.mnemonic, v.passphrase);
    expect(hex(S)).toBe(v.S);
    const R = rootFromSeed(S);
    expect(hex(R)).toBe(v.R);
    expect(hex(statelessSeed(R, STATELESS, 32, 0))).toBe(v.account0);
    expect(hex(statelessSeed(R, STATELESS, 32, 1))).toBe(v.account1);
  });

  it('makes a root from random input, and a seed for the largest account', () => {
    const R = rootFromSeed(hexToBytes('202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f'));
    expect(hex(R)).toBe(
      '719bbea6f6e3bec595afff3dccc8558972a4aa4893a654ce6b793616eab6f3d5c18887c81e3a4009c5488c1070b86a65e6bb32279473b8d8a21548e8d02fc07a',
    );
    expect(MAX_ACCOUNT).toBe(2 ** 32 - 1);
    expect(hex(statelessSeed(R, STATELESS, 32, MAX_ACCOUNT))).toBe('378b8c43ad96699148d8ea3c076901654ac7152fde1652f66b7649f8300d6c76');
  });

  it('a longer seed does not start with the shorter one', () => {
    const R = rootFromSeed(seedFromMnemonic(ABANDON_ART));
    const a = hex(statelessSeed(R, STATELESS, 32, 0));
    const b = hex(statelessSeed(R, STATELESS, 48, 0));
    expect(b.startsWith(a)).toBe(false);
  });
});

describe('ERC-8499 SLH-DSA key types', () => {
  const R = rootFromSeed(seedFromMnemonic(ABANDON_ART));
  const KEYS = [
    {
      keyType: 'SLH-DSA-SHA2-128s',
      seed: '9a4f5ec07d81f8f9b5ad67afe96d81793158212491f532a49a3139ac24e971059feb56347e8b95e5c18e1879d3ecf3bd',
      publicKey: '9feb56347e8b95e5c18e1879d3ecf3bd8aa1a5ce8e63e5240b7521b3648b8298',
    },
    {
      keyType: 'SLH-DSA-SHA2-192s',
      seed: 'dd0257c7e6c82971da01e82c2e100827025e587bf4beb0837771faee59e9da383041f5ef899c5c7af8527461fb5922b0b2ee3215b5859539d83576885c3ec29135f3878148585575',
      publicKey: 'b2ee3215b5859539d83576885c3ec29135f387814858557560f7ac4140534ed355a93fffba557aeb7a425407ff4bdd96',
    },
    {
      keyType: 'SLH-DSA-SHAKE-256s',
      seed: '0771852b79bc31a74ed79f000965b5c36263e098f19def34204fdcefad597187e11fbe0ccf0aa665307ab0becd1d7183af5c2a3f8c136e6976161b6d6fe9e4acbe4e3fe70e626bafe1538ed6c50cdffe7918192469ce47798357d6ca901f3d78',
      publicKey: 'be4e3fe70e626bafe1538ed6c50cdffe7918192469ce47798357d6ca901f3d787a7fd9278d47cc69476b93a1b22fe671b4c1c102e5dddaf05870138189dc068e',
    },
    {
      keyType: 'SLH-DSA-SHAKE-128f',
      seed: '6a8a31898b4ab2a82c3a74f9797a13a8680611af9815ca2ace0d69a78b9c4cefb5deb0a4a71c25b9dbaf6f870b09470e',
      publicKey: 'b5deb0a4a71c25b9dbaf6f870b09470e6a193927b7519f45abde3cc062c9751b',
    },
  ];

  it.each(KEYS)('$keyType: seed and public key', (v) => {
    const n = slhDsaN(v.keyType) as number;
    expect(hex(statelessSeed(R, v.keyType, 3 * n, 0))).toBe(v.seed);
    expect(publicKeyBytes(v.keyType)).toBe(2 * n);
    expect(hex(slhDsaPublicKey(R, v.keyType, 0))).toBe(v.publicKey);
  });

  it('the fingerprint of this root is 35d10f26', () => {
    expect(fingerprintOf(hexToBytes(KEYS[0].publicKey))).toBe('35d10f26');
  });

  it('knows the twelve parameter sets and nothing else', () => {
    expect(slhDsaN('SLH-DSA-SHA2-128s')).toBe(16);
    expect(slhDsaN('SLH-DSA-SHAKE-192f')).toBe(24);
    expect(slhDsaN('SLH-DSA-SHA2-256s')).toBe(32);
    expect(slhDsaN('SLH-DSA-SHA2-128')).toBeNull();
    expect(slhDsaN('constructor')).toBeNull();
    expect(isSlhDsaKeyType('SLH-DSA-SHAKE-256f')).toBe(true);
    expect(isSlhDsaKeyType('xmss')).toBe(false);
  });

  it('a derived secret key signs and its public key verifies (fast set, to keep the test short)', () => {
    const pair = slhDsaKeyPair(R, 'SLH-DSA-SHAKE-128f', 0);
    const message = new TextEncoder().encode('not a transaction');
    const signature = slhDsaSign('SLH-DSA-SHAKE-128f', pair.secretKey, message);
    expect(slhDsaVerify('SLH-DSA-SHAKE-128f', pair.publicKey, message, signature)).toBe(true);
    const other = slhDsaPublicKey(R, 'SLH-DSA-SHAKE-128f', 1);
    expect(slhDsaVerify('SLH-DSA-SHAKE-128f', other, message, signature)).toBe(false);
    expect(slhDsaVerify('SLH-DSA-SHAKE-128f', pair.publicKey, new TextEncoder().encode('another'), signature)).toBe(false);
  });

  it("the wallet's own key type is one the ERC defines (it is a stand-in for leanSPHINCS)", () => {
    expect(NEW_KEY_TYPE).toBe('SLH-DSA-SHA2-128s');
    expect(isSlhDsaKeyType(NEW_KEY_TYPE)).toBe(true);
  });
});

describe('ERC-8499 inputs an implementation rejects', () => {
  const R = rootFromSeed(seedFromMnemonic(ABANDON_ART));
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return e instanceof HbkdError ? e.code : `other: ${String(e)}`;
    }
    return 'accepted';
  };

  it('the mnemonic "abandon" 24 times, whose checksum fails', () => {
    expect(checkMnemonic('abandon '.repeat(24))).toEqual({ ok: false, reason: 'checksum' });
  });

  it('input key material of fewer than 32 bytes', () => {
    expect(code(() => rootFromSeed(new Uint8Array(31)))).toBe('input-key-material');
    expect(code(() => rootFromSeed(new Uint8Array(32)))).toBe('accepted');
  });

  it('key types: empty, with a space, of 256 bytes, and "xmss"', () => {
    expect(code(() => statelessSeed(R, '', 32))).toBe('key-type');
    expect(code(() => statelessSeed(R, 'example.org/a b', 32))).toBe('key-type');
    expect(code(() => statelessSeed(R, `example.org/${'a'.repeat(244)}`, 32))).toBe('key-type');
    expect(code(() => statelessSeed(R, `example.org/${'a'.repeat(243)}`, 32))).toBe('accepted');
    expect(code(() => statelessSeed(R, 'xmss', 32))).toBe('key-type');
    // A definer's name has to come before the slash, and every byte is 0x21 to 0x7e.
    expect(code(() => statelessSeed(R, '/v1', 32))).toBe('key-type');
    expect(code(() => statelessSeed(R, 'example.org/é', 32))).toBe('key-type');
    expect(code(() => statelessSeed(R, 'example.org/a\u007f', 32))).toBe('key-type');
  });

  it('account 2^32, and accounts that are not whole numbers from 0', () => {
    expect(code(() => statelessSeed(R, STATELESS, 32, 2 ** 32))).toBe('account');
    expect(code(() => statelessSeed(R, STATELESS, 32, -1))).toBe('account');
    expect(code(() => statelessSeed(R, STATELESS, 32, 1.5))).toBe('account');
    expect(code(() => statelessSeed(R, STATELESS, 32, Number.NaN))).toBe('account');
  });

  it('the lengths 31 and 16321', () => {
    expect(code(() => statelessSeed(R, STATELESS, 31))).toBe('length');
    expect(code(() => statelessSeed(R, STATELESS, 16321))).toBe('length');
    expect(code(() => statelessSeed(R, STATELESS, 16320))).toBe('accepted');
  });

  it('a root that is not 64 bytes', () => {
    expect(code(() => statelessSeed(R.subarray(0, 63), STATELESS, 32))).toBe('root');
    expect(code(() => statelessSeed(new Uint8Array(65), STATELESS, 32))).toBe('root');
  });

  it('the key type SLH-DSA-SHA2-128s with a length other than 48', () => {
    expect(code(() => statelessSeed(R, 'SLH-DSA-SHA2-128s', 32))).toBe('length');
    expect(code(() => statelessSeed(R, 'SLH-DSA-SHA2-128s', 64))).toBe('length');
    expect(code(() => statelessSeed(R, 'SLH-DSA-SHA2-128s', 48))).toBe('accepted');
  });

  // The remaining entries of the ERC's list are about the optional
  // derivations (labels, `context` and `instance`, SLH-DSA as a stateful
  // key). EthPay implements none of them, so there is nothing to call.

  it('a key type the library cannot make keys for', () => {
    expect(code(() => slhDsaKeyPair(R, STATELESS, 0))).toBe('key-type');
  });
});

describe('ERC-8499: no BIP-32 and no elliptic curve', () => {
  it('derives a key with the BIP-32 code and every curve library made unloadable', () => {
    const R = rootFromSeed(seedFromMnemonic(ABANDON_ART));
    jest.isolateModules(() => {
      const refuse = (what: string) => () => {
        throw new Error(`${what} was loaded by the hash-based derivation`);
      };
      jest.doMock('@/core/wallet/bip32', refuse('BIP-32'));
      jest.doMock('@/core/wallet/derive', refuse('the old key derivation'));
      jest.doMock('@noble/curves/secp256k1.js', refuse('secp256k1'));
      jest.doMock('@noble/curves/abstract/weierstrass.js', refuse('a curve'));
      jest.doMock('@scure/bip32', refuse('@scure/bip32'));
      /* eslint-disable @typescript-eslint/no-require-imports -- loaded inside the isolated registry */
      const slh = require('../slhDsa') as typeof import('../slhDsa');
      require('../keyType');
      /* eslint-enable @typescript-eslint/no-require-imports */
      expect(hex(slh.slhDsaPublicKey(R, 'SLH-DSA-SHAKE-128f', 0))).toBe('b5deb0a4a71c25b9dbaf6f870b09470e6a193927b7519f45abde3cc062c9751b');
    });
  });
});
