/**
 * M7 (docs/security/AUDIT_2026-12-09.md): a sign-in (EIP-4361) in any scheme or case is read as a sign-in, and is
 * "this site's" (green) only when it is for http(s) on the page's own origin. No sign-in asks for Face ID or the PIN by
 * default, nor does one for another site, which is red: no money moves by it, and the red words are enough (the owner's
 * decisions D15 of 2026-12-24 and D27 of 2026-12-25; until then every red one asked).
 */
import { parseSiweMessage, validateSiweMessage } from 'viem/siwe';

import { alwaysAsked, DEFAULT_SITE_AUTH, movesMoney, needsAuth } from '@/core/provider/authPolicy';

import { decodeMessage, riskOf, type Decoded } from '../decode';

const ADDR = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const body = (prefix: string, uri = 'https://opensea.io') =>
  `${prefix} wants you to sign in with your Ethereum account:\n${ADDR}\n\nSign in to OpenSea\n\nURI: ${uri}\nVersion: 1\nChain ID: 1\nNonce: abcdef1234567890\nIssued At: 2026-12-09T00:00:00.000Z`;

const asks = (d: Decoded) => needsAuth(DEFAULT_SITE_AUTH, { movesMoney: movesMoney(d), always: alwaysAsked(d) !== null });
const read = (prefix: string, site: string, uri?: string) => {
  const d = decodeMessage(body(prefix, uri), site, ADDR);
  return { signIn: d.kind === 'message' ? d.signIn : undefined, risk: riskOf(d), asks: asks(d) };
};

describe('M7: sign-in detection', () => {
  it.each(['wss://opensea.io', 'ftp://opensea.io', 'web+eth://opensea.io', 'HTTPS://opensea.io', 'Https://opensea.io', 'https://opensea.io', 'opensea.io'])(
    'another site asking for a sign-in to "%s" is red',
    (prefix) => {
      const r = read(prefix, 'https://evil.example');
      expect(r.signIn?.matches).toBe(false);
      expect(r.risk).toBe('danger');
      expect(r.asks).toBe(false);
      // The service on the other side would take it (viem, unless the server passes a scheme): the red is needed.
      const parsed = parseSiweMessage(body(prefix));
      expect(validateSiweMessage({ message: parsed, domain: 'opensea.io', address: ADDR, time: new Date('2026-12-09T01:00:00Z') })).toBe(true);
    },
  );

  it.each(['wss://opensea.io', 'ftp://opensea.io', 'web+eth://opensea.io'])('"%s" on opensea.io itself is not a web sign-in: red, shown with its scheme', (prefix) => {
    const r = read(prefix, 'https://opensea.io');
    expect(r.risk).toBe('danger');
    expect(r.signIn).toEqual({ domain: prefix, matches: false });
  });

  it.each(['https://opensea.io', 'HTTPS://opensea.io', 'Https://OpenSea.io', 'opensea.io', 'opensea.io:443', 'https://opensea.io:443', 'http://opensea.io'])(
    '"%s" on https://opensea.io is this site’s: green',
    (prefix) => {
      const r = read(prefix, 'https://opensea.io');
      expect(r.signIn?.matches).toBe(true);
      expect(r.risk).toBe('safe');
    },
  );

  it('a user name, or another port, is not this site', () => {
    expect(read('https://user@opensea.io', 'https://opensea.io').risk).toBe('danger');
    expect(read('opensea.io@evil.example', 'https://evil.example').risk).toBe('danger');
    expect(read('https://opensea.io:8443', 'https://opensea.io').risk).toBe('danger');
    expect(read('opensea.io', 'https://opensea.io:8443').risk).toBe('danger');
  });

  it('a local development site on a port matches its own sign-in', () => {
    const L = 'http://localhost:8090';
    expect(read('localhost:8090', L, L).risk).toBe('safe');
    expect(read('http://localhost:8090', L, `${L}/login`).risk).toBe('safe');
    expect(read('http://localhost:8091', L, L).risk).toBe('danger');
  });

  it('a bare host as the site is taken as https', () => {
    expect(read('opensea.io', 'opensea.io').risk).toBe('safe');
    expect(read('wss://opensea.io', 'opensea.io').risk).toBe('danger');
  });

  it('a message that is not a sign-in is yellow (D71): words can hide a key or a sign-in elsewhere', () => {
    const d = decodeMessage('Welcome to OpenSea!\n\nwss://opensea.io', 'https://opensea.io');
    expect(d).toEqual({ kind: 'message', text: 'Welcome to OpenSea!\n\nwss://opensea.io' });
    expect(riskOf(d)).toBe('caution');
    // Words ask for no auth with the settings the app ships with.
    expect(asks(d)).toBe(false);
  });

  it('the URI line must be on the page\'s own site too', () => {
    expect(read('opensea.io', 'https://opensea.io', 'https://opensea.io/login?x=1').risk).toBe('safe');
    expect(read('opensea.io', 'https://opensea.io', 'https://evil.example/').risk).toBe('danger');
    expect(read('opensea.io', 'https://opensea.io', 'https://opensea.io@evil.example/').risk).toBe('danger');
    expect(read('opensea.io', 'https://opensea.io', 'did:pkh:eip155:1:0xabc').risk).toBe('danger');
    expect(read('user@opensea.io', 'https://opensea.io').risk).toBe('danger');
  });

  it('a sign-in without its first line, and a signature that makes a key, are yellow', () => {
    const headless = decodeMessage('Sign in\nURI: https://evil.example\nNonce: 1234567890abcdef', 'https://opensea.io');
    expect(headless).toMatchObject({ signInLike: true });
    expect(riskOf(headless)).toBe('caution');
    const key = decodeMessage('Sign this message to generate your encryption key.', 'https://chat.example');
    expect(key).toMatchObject({ keyLike: true });
    expect(riskOf(key)).toBe('caution');
  });

  it('the name shown for another site carries no unseen characters', () => {
    expect(read('opensea.io\u202e', 'https://evil.example').signIn?.domain).toBe('opensea.io');
  });

  it('every sign-in viem can read is read as one', () => {
    for (const prefix of ['opensea.io', 'https://opensea.io', 'opensea.io:443', 'localhost:8090', 'sub.example.co.jp']) {
      expect(parseSiweMessage(body(prefix)).domain).toBeTruthy();
      expect(decodeMessage(body(prefix), 'https://other.example')).toMatchObject({ signIn: expect.anything() });
    }
  });
});
