/**
 * Public test vectors only. The "test … junk" phrase is the well-known
 * Hardhat/Foundry development phrase; the BIP39 vectors are the official
 * Trezor ones (passphrase "TREZOR"). None of these hold real funds.
 */
import { bytesToHex } from '@noble/hashes/utils.js';

import {
  addressFromPrivateKey,
  checkPrivateKey,
  deriveAddresses,
  derivePrivateKey,
  ethPath,
  seedFromMnemonic,
} from '../derive';
import {
  checkMnemonic,
  generateMnemonic,
  isWord,
  makeWordQuiz,
  normalizeMnemonic,
  pickCheckPositions,
  splitWords,
  suggestWords,
} from '../mnemonic';

const DEV_PHRASE = 'test test test test test test test test test test test junk';

describe('BIP39', () => {
  it('matches the official Trezor seed vectors', () => {
    expect(bytesToHex(seedFromMnemonic('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', 'TREZOR'))).toBe(
      'c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04',
    );
    expect(bytesToHex(seedFromMnemonic('legal winner thank year wave sausage worth useful legal winner thank yellow', 'TREZOR'))).toBe(
      '2e8905819b8723fe2c1d161860e5ee1830318dbf49a83bd451cfb8440c28bd6fa457fe1296106559a3c80937a1c1069be3a3a5bd381ee6260e8d9739fce1f607',
    );
  });

  it('generates 12 and 24 valid words', () => {
    const twelve = generateMnemonic(12);
    const twentyFour = generateMnemonic(24);
    expect(splitWords(twelve)).toHaveLength(12);
    expect(splitWords(twentyFour)).toHaveLength(24);
    expect(checkMnemonic(twelve).ok).toBe(true);
    expect(checkMnemonic(twentyFour).ok).toBe(true);
    expect(generateMnemonic()).not.toBe(twelve);
  });

  it('normalises pasted text', () => {
    expect(normalizeMnemonic('  Test　TEST\ntest  ')).toBe('test test test');
    expect(checkMnemonic(DEV_PHRASE.toUpperCase().replace(/ /g, '\n'))).toEqual({ ok: true, mnemonic: DEV_PHRASE });
  });

  it('says what is wrong with a bad phrase', () => {
    expect(checkMnemonic('test test test')).toEqual({ ok: false, reason: 'count' });
    expect(checkMnemonic(DEV_PHRASE.replace('junk', 'junkk'))).toEqual({ ok: false, reason: 'unknown-word', badIndex: 11 });
    expect(checkMnemonic(DEV_PHRASE.replace('junk', 'test'))).toEqual({ ok: false, reason: 'checksum' });
  });

  it('suggests words from a prefix', () => {
    expect(suggestWords('aban')).toEqual(['abandon']);
    expect(suggestWords('ab').length).toBeGreaterThan(1);
    expect(suggestWords('')).toEqual([]);
    expect(isWord('Zoo')).toBe(true);
    expect(isWord('zooo')).toBe(false);
  });

  it('picks distinct, sorted positions to check', () => {
    for (let i = 0; i < 20; i++) {
      const p = pickCheckPositions(12, 3);
      expect(p).toHaveLength(3);
      expect(new Set(p).size).toBe(3);
      expect([...p].sort((a, b) => a - b)).toEqual(p);
      expect(p.every((n) => n >= 0 && n < 12)).toBe(true);
    }
  });
});

describe('word quiz', () => {
  it('asks three positions with the answer and three outside decoys', () => {
    const words = generateMnemonic().split(' ');
    const quiz = makeWordQuiz(words);
    expect(quiz).toHaveLength(3);
    for (const q of quiz) {
      expect(q.answer).toBe(words[q.position]);
      expect(q.choices).toHaveLength(4);
      expect(new Set(q.choices).size).toBe(4);
      expect(q.choices).toContain(q.answer);
      expect(q.choices.filter((c) => c !== q.answer).some((c) => words.includes(c))).toBe(false);
    }
  });
});

describe('BIP44 derivation', () => {
  const seed = seedFromMnemonic(DEV_PHRASE);

  it('derives the well-known development addresses', () => {
    expect(deriveAddresses(seed, 0, 3).map((a) => a.address)).toEqual([
      '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
      '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
      '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
    ]);
    expect(deriveAddresses(seed, 1, 1)[0].path).toBe("m/44'/60'/0'/0/1");
  });

  it('derives a private key that matches its address', () => {
    const key = derivePrivateKey(seed, 0);
    expect(addressFromPrivateKey(key)).toBe('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
  });

  it('rejects bad indexes', () => {
    expect(() => ethPath(-1)).toThrow();
    expect(() => ethPath(1.5)).toThrow();
    expect(() => ethPath(2 ** 31)).toThrow();
  });
});

describe('private key import', () => {
  const DEV_KEY = 'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

  it('accepts a key with or without 0x', () => {
    for (const input of [DEV_KEY, `0x${DEV_KEY}`, `  0X${DEV_KEY.toUpperCase()}  `]) {
      const r = checkPrivateKey(input);
      expect(r.ok && r.address).toBe('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
    }
  });

  it('rejects malformed and out-of-range keys', () => {
    expect(checkPrivateKey('1234').ok).toBe(false);
    expect(checkPrivateKey('zz'.repeat(32)).ok).toBe(false);
    expect(checkPrivateKey('0'.repeat(64)).ok).toBe(false);
    expect(checkPrivateKey('f'.repeat(64)).ok).toBe(false);
  });
});
