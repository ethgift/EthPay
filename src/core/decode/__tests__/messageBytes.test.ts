/**
 * A2-M10 (docs/security/AUDIT_2026-12-11.md): personal_sign data sent as hex is read as text only when its bytes are
 * UTF-8 exactly as they stand. A stray or broken byte (the decoder shows it as U+FFFD, so the text shown is not what
 * is signed) or an odd number of digits makes it unreadable bytes: red, and confirmed whatever the owner chose. The
 * 95% rule let one such byte in twenty through as a yellow message. From the PoC
 * docs/security/poc/2026-12-11/tests/G00-04-code/printableDigest.poc.test.tsx (part 1).
 */
import { bytesToHex, concat, hexToBytes, stringToHex } from 'viem';

import { alwaysAsked, movesMoney, needsAuth, type SiteAuth } from '@/core/provider/authPolicy';

import { decodeMessage, riskOf, type Decoded } from '../decode';

const SITE = 'https://evil.example';
// The PoC's stand-in for a 32-byte digest whose bytes are printable.
const DIGEST_TEXT = 'q8#J,7tW!x2@Lm^4Rz&9Kd%3Vb*6Hn$P';
const LONG = 'Sign this message to continue on example.org.';
const SETTINGS: SiteAuth[] = ['always', 'money', 'large', 'never'];

/** The text's UTF-8 bytes with the given bytes after them, as hex. */
const withBytes = (text: string, ...bytes: number[]) => concat([stringToHex(text), bytesToHex(new Uint8Array(bytes))]);
const askedUnder = (d: Decoded) => SETTINGS.filter((p) => needsAuth(p, { movesMoney: movesMoney(d), always: alwaysAsked(d) !== null }));

describe('A2-M10: hex that is not UTF-8 as it stands is read as unreadable bytes', () => {
  it.each([
    ['a lone continuation byte', 0x9f],
    ['a byte UTF-8 never uses', 0xff],
    ['the first byte of a two-byte character, cut off', 0xc3],
  ])('31 printable bytes of a digest and %s: red, and asked under every setting', (_label, byte) => {
    const hex = withBytes(DIGEST_TEXT.slice(0, 31), byte);
    expect(hexToBytes(hex).length).toBe(32);
    const d = decodeMessage(hex, SITE);
    expect(d).toMatchObject({ kind: 'raw-message' });
    expect(riskOf(d)).toBe('danger');
    expect(askedUnder(d)).toEqual(SETTINGS);
  });

  it('a longer text with one broken byte, at its end or in its middle, is unreadable bytes too', () => {
    expect(LONG.length).toBe(45);
    expect(decodeMessage(withBytes(LONG, 0xff), SITE)).toMatchObject({ kind: 'raw-message' });
    expect(decodeMessage(concat([stringToHex(LONG.slice(0, 20)), '0xff', stringToHex(LONG.slice(20))]), SITE)).toMatchObject({ kind: 'raw-message' });
    // Forms the decoder also shows as U+FFFD: an overlong "/" and an encoded surrogate.
    const longer = LONG + LONG.slice(0, 15);
    expect(decodeMessage(withBytes(longer, 0xc0, 0xaf), SITE)).toMatchObject({ kind: 'raw-message' });
    expect(decodeMessage(withBytes(longer, 0xed, 0xa0, 0x80), SITE)).toMatchObject({ kind: 'raw-message' });
  });

  it('an odd number of hex digits is unreadable bytes', () => {
    expect(decodeMessage('0x123', SITE)).toMatchObject({ kind: 'raw-message' });
    // Decoded with a 0 put in front, this one would show as a NUL and the long text.
    expect(decodeMessage(`0x0${stringToHex(LONG).slice(2)}`, SITE)).toMatchObject({ kind: 'raw-message' });
  });

  it('text encoded as UTF-8 reads as before, upper-case digits and a leading BOM included', () => {
    for (const text of ['hello', 'Hello from the example shop\nOrder 42, thank you', 'こんにちは、EthPay です', 'おめでとう 🎉', LONG]) {
      const hex = stringToHex(text);
      expect(decodeMessage(hex, SITE)).toEqual({ kind: 'message', text });
      expect(decodeMessage(`0x${hex.slice(2).toUpperCase()}`, SITE)).toEqual({ kind: 'message', text });
    }
    // viem decodes with ignoreBOM: the BOM stays in the text, so the bytes are UTF-8 as they stand.
    const bom = stringToHex('\ufeffhello');
    expect(bom.startsWith('0xefbbbf')).toBe(true);
    expect(decodeMessage(bom, SITE)).toEqual({ kind: 'message', text: '\ufeffhello' });
    // Plain text is not touched; empty hex stays unreadable.
    expect(decodeMessage('hello', SITE)).toEqual({ kind: 'message', text: 'hello' });
    expect(decodeMessage('0x', SITE)).toMatchObject({ kind: 'raw-message' });
  });
});
