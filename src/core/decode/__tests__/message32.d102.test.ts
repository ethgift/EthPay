/**
 * D102 (audit A2-M10, the owner's decision of 2026-12-13; an exception to D71): a personal_sign message of exactly 32
 * bytes, as signed (a string's UTF-8 bytes, or hex as sent), is read as bytes whose content cannot be told, red, and
 * confirmed under every setting, whatever its bytes read as: a transaction's or an order's hash is 32 bytes, and one
 * that reads as text is easy to find. Its bytes are kept for the sheet to show as 0x…. 31 and 33 bytes are words.
 */
import { keccak256, stringToHex } from 'viem';

import { alwaysAsked, movesMoney, needsAuth, type SiteAuth } from '@/core/provider/authPolicy';

import { decodeMessage, riskOf, type Decoded } from '../decode';

const SITE = 'https://evil.example';
const DIGEST_TEXT = 'q8#J,7tW!x2@Lm^4Rz&9Kd%3Vb*6Hn$P';
const SETTINGS: SiteAuth[] = ['always', 'money', 'large', 'never'];
const askedUnder = (d: Decoded) => SETTINGS.filter((p) => needsAuth(p, { movesMoney: movesMoney(d), always: alwaysAsked(d) !== null }));

describe('D102: exactly 32 bytes is never a message of words', () => {
  it('32 printable characters, as text or as hex: red, asked under every setting, the bytes kept', () => {
    expect(DIGEST_TEXT.length).toBe(32);
    const hex = stringToHex(DIGEST_TEXT);
    for (const data of [DIGEST_TEXT, hex]) {
      const d = decodeMessage(data, SITE);
      expect(d).toEqual({ kind: 'raw-message', bytes: hex });
      expect(riskOf(d)).toBe('danger');
      expect(askedUnder(d)).toEqual(SETTINGS);
    }
  });

  it('a hash sent as hex is kept as sent', () => {
    const hash = keccak256('0x01');
    expect(decodeMessage(hash, SITE)).toEqual({ kind: 'raw-message', bytes: hash });
  });

  it('counts UTF-8 bytes, not characters', () => {
    // 10 kana of 3 bytes each and 2 letters: 12 characters, 32 bytes.
    const kana = 'ありがとうございます' + 'ok';
    expect([...kana].length).toBe(12);
    expect(decodeMessage(kana, SITE)).toMatchObject({ kind: 'raw-message' });
    // 32 characters of kana are 96 bytes: words.
    expect(decodeMessage('あ'.repeat(32), SITE)).toEqual({ kind: 'message', text: 'あ'.repeat(32) });
  });

  it('31 and 33 bytes are words, yellow, as before', () => {
    for (const text of [DIGEST_TEXT.slice(0, 31), `${DIGEST_TEXT}x`]) {
      const d = decodeMessage(text, SITE);
      expect(d).toEqual({ kind: 'message', text });
      expect(riskOf(d)).toBe('caution');
      expect(decodeMessage(stringToHex(text), SITE)).toEqual({ kind: 'message', text });
    }
  });

  it('bytes that cannot be words keep their bytes too', () => {
    expect(decodeMessage('0xff', SITE)).toEqual({ kind: 'raw-message', bytes: '0xff' });
    expect(decodeMessage('\u0001\u0002', SITE)).toEqual({ kind: 'raw-message', bytes: '0x0102' });
  });
});
