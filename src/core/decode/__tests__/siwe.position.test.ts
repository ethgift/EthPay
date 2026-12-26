/**
 * A2-L35 (docs/security/AUDIT_2026-12-11.md): a sign-in (EIP-4361) is read where the standard puts it. Every "URI: "
 * in it must be on the page's own site, a statement's line included and all the text after it on the line counted;
 * and a head that does not start the text (blank lines before it allowed) is not this site's sign-in: it is read as
 * words, a key's first. From the PoCs docs/security/poc/2026-12-11/tests/G00-05-code and G00-05-impact.
 * The owner's decision D111 (2026-12-13): the scheme of a named http page (dev builds only; siwe.httpD111.test.ts),
 * and a key's words read before a sign-in's field lines in a text with no head (below).
 */
import { stringToHex } from 'viem';
import { parseSiweMessage, validateSiweMessage } from 'viem/siwe';

import { decodeMessage, riskOf } from '../decode';

// A public development address (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SITE = 'https://evil.example';
const NONCE = 'abcdEFGH1234';
const TAIL = `Version: 1\nChain ID: 1\nNonce: ${NONCE}\nIssued At: 2026-12-12T00:00:00Z`;
// A key handed the right to act for the owner (SIWE/ReCap session forms), not a web origin.
const KEY_URI = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK';
const head = (host: string) => `${host} wants you to sign in with your Ethereum account:\n${ME}`;
const read = (text: string, site = SITE) => {
  const d = decodeMessage(stringToHex(text), site, ME);
  return { d, risk: riskOf(d) };
};

describe('A2-L35: every "URI: " of a sign-in is on the page\'s own site', () => {
  it('a statement line "URI: <this site>" does not stand in for the real URI: red', () => {
    const trick = `${head('evil.example')}\n\nURI: https://evil.example\n\nURI: ${KEY_URI}\n${TAIL}`;
    // A reader of sign-ins takes the statement as words and the key as the URI, and the sign-in as valid.
    const parsed = parseSiweMessage(trick);
    expect(parsed).toMatchObject({ domain: 'evil.example', statement: 'URI: https://evil.example', uri: KEY_URI });
    expect(validateSiweMessage({ message: parsed, domain: 'evil.example', nonce: NONCE, address: ME })).toBe(true);
    const r = read(trick);
    expect(r.d).toMatchObject({ kind: 'message', signIn: { domain: 'evil.example', matches: false } });
    expect(r.risk).toBe('danger');
    // The same sign-in without the statement line was red already.
    expect(read(`${head('evil.example')}\n\nGive this session access.\n\nURI: ${KEY_URI}\n${TAIL}`).risk).toBe('danger');
  });

  it('a URI line with words after the URI is read whole: red', () => {
    const text = `${head('evil.example')}\n\nSign in.\n\nURI: ${KEY_URI} x\n${TAIL}`;
    expect(parseSiweMessage(text).uri).toBe(`${KEY_URI} x`);
    expect(read(text).risk).toBe('danger');
  });

  it('a "URI: " that does not start its line is checked too, for a reader that takes a field anywhere on a line', () => {
    expect(read(`${head('evil.example')}\n\nSign in.\n\n URI: ${KEY_URI}\n${TAIL}`).risk).toBe('danger');
    expect(read(`${head('evil.example')}\n\nSign in.\n\nxURI: ${KEY_URI}\n${TAIL}`).risk).toBe('danger');
    expect(read(`${head('evil.example')}\n\nSign in. URI: ${KEY_URI}\n\nURI: https://evil.example\n${TAIL}`).risk).toBe('danger');
  });

  it('this site\'s sign-in stays green, with a statement that names one of its own addresses too', () => {
    const own = `${head('evil.example')}\n\nSign in.\n\nURI: https://evil.example/login\n${TAIL}`;
    expect(validateSiweMessage({ message: parseSiweMessage(own), domain: 'evil.example', nonce: NONCE, address: ME })).toBe(true);
    const r = read(own);
    expect(r.d).toMatchObject({ kind: 'message', signIn: { domain: 'evil.example', matches: true } });
    expect(r.risk).toBe('safe');
    expect(read(`${head('evil.example')}\n\nTerms: URI: https://evil.example/terms\n\nURI: https://evil.example/login\n${TAIL}`).risk).toBe('safe');
    expect(read(`${head('evil.example')}\n\nURI: https://evil.example/login\n${TAIL}`.replace(/\n/g, '\r\n')).risk).toBe('safe');
  });
});

describe('A2-L35: a sign-in starts the text', () => {
  it('key words, then this site\'s head on a later line: the key warning, not this site\'s sign-in', () => {
    const text = 'Sign this message to generate your encryption key\nevil.example wants you to sign in with your Ethereum account';
    // No reader of sign-ins takes it as one.
    expect(parseSiweMessage(text).domain).toBeUndefined();
    const r = read(text);
    expect(r.d).toEqual({ kind: 'message', text, keyLike: true });
    expect(r.risk).toBe('caution');
  });

  it('the same with the sign-in\'s fields after the later head: the key warning still', () => {
    const text = `Sign this message to generate your encryption key\n${head('evil.example')}\n\nURI: https://evil.example\n${TAIL}`;
    expect(parseSiweMessage(text).domain).toBeUndefined();
    expect(read(text).d).toEqual({ kind: 'message', text, keyLike: true });
  });

  it('other words, then this site\'s head on a later line: a plain text, yellow', () => {
    const text = 'Withdraw everything to 0xbad0000000000000000000000000000000000bad\nevil.example wants you to sign in with your Ethereum account';
    const r = read(text);
    expect(r.d).toEqual({ kind: 'message', text });
    expect(r.risk).toBe('caution');
  });

  it('another site\'s head stays red wherever it stands, and so does this site\'s with another URI', () => {
    expect(read(`Sign in.\n${head('victim.example')}\n\nURI: https://victim.example\n${TAIL}`).d).toMatchObject({ signIn: { domain: 'victim.example', matches: false } });
    expect(read(`${head('victim.example')}\n\nevil.example wants you to sign in with your Ethereum account\n\nURI: https://victim.example\n${TAIL}`).risk).toBe('danger');
    const other = `${head('victim.example')}\n\nSign in.\n\nURI: https://victim.example/login\n${TAIL}`;
    expect(read(`${other}\nevil.example wants you to sign in with your Ethereum account\nURI: https://evil.example`).risk).toBe('danger');
    expect(read(`Sign in.\n${head('evil.example')}\n\nURI: ${KEY_URI}\n${TAIL}`).risk).toBe('danger');
  });

  it.each(['\n', '\n\n', ' \n', '\r\n'])('this site\'s sign-in after blank lines (%j) stays green', (before) => {
    const r = read(`${before}${head('evil.example')}\n\nSign in.\n\nURI: https://evil.example/login\n${TAIL}`);
    expect(r.d).toMatchObject({ signIn: { domain: 'evil.example', matches: true } });
    expect(r.risk).toBe('safe');
  });
});

describe('A2-L35: a text with no head', () => {
  // The owner's decision D111 ② (2026-12-13): words of a key or an account come first, so a sign-in's field line
  // (Nonce:, URI:) no longer takes the key's warning away. The colour and the asking are as before (yellow).
  it('words of an account with a sign-in\'s field line are read as a key\'s words (D111 ②)', () => {
    const text = 'Sign in to access your account\n\nNonce: 1234';
    const r = read(text);
    expect(r.d).toEqual({ kind: 'message', text, keyLike: true });
    expect(r.risk).toBe('caution');
  });

  it('a sign-in\'s field line without such words is still a headless sign-in', () => {
    const text = 'Welcome back\n\nNonce: 1234';
    expect(read(text).d).toEqual({ kind: 'message', text, signInLike: true });
  });
});
