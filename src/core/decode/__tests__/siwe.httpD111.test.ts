/**
 * D111 ① (audit A2-L35, the owner's decision of 2026-12-13): on an http page with a name (an http test site, which only
 * a development build opens), a sign-in is this site's only when its first line writes http://. One with no scheme
 * (EIP-4361 takes it as https) or with https:// is for the https site of that name, which someone on the same Wi-Fi
 * may be answering for: red. localhost, 127.0.0.1 and IP addresses (the development pages) and https
 * pages are as before.
 */
import { stringToHex } from 'viem';

import { decodeMessage, riskOf } from '../decode';

// A public development address (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const TAIL = 'Version: 1\nChain ID: 1\nNonce: abcdEFGH1234\nIssued At: 2026-12-12T00:00:00Z';
const signIn = (head: string, uri: string) => `${head} wants you to sign in with your Ethereum account:\n${ME}\n\nURI: ${uri}\n${TAIL}`;
const read = (text: string, site: string) => {
  const d = decodeMessage(stringToHex(text), site, ME);
  return { d, risk: riskOf(d) };
};

describe('D111 ①: a named http page', () => {
  const SITE = 'http://shop.test.example';

  it('a sign-in that writes http:// is green, as before', () => {
    for (const uri of [SITE, 'http://shop.test.example/login']) {
      const r = read(signIn('http://shop.test.example', uri), SITE);
      expect(r.d).toMatchObject({ signIn: { matches: true } });
      expect(r.risk).toBe('safe');
    }
  });

  it.each(['shop.test.example', 'https://shop.test.example'])('a sign-in whose first line is "%s" is red', (head) => {
    const r = read(signIn(head, SITE), SITE);
    expect(r.d).toMatchObject({ kind: 'message', signIn: { domain: 'shop.test.example', matches: false } });
    expect(r.risk).toBe('danger');
  });

  it('with a port too', () => {
    expect(read(signIn('shop.test.example:8080', 'http://shop.test.example:8080'), 'http://shop.test.example:8080').risk).toBe('danger');
    expect(read(signIn('http://shop.test.example:8080', 'http://shop.test.example:8080'), 'http://shop.test.example:8080').risk).toBe('safe');
  });
});

describe('D111 ①: the development pages and https pages are as before', () => {
  it.each([
    ['http://localhost:8090', 'localhost:8090'],
    ['http://127.0.0.1:8090', '127.0.0.1:8090'],
    ['http://192.168.1.20:8090', '192.168.1.20:8090'],
  ])('%s: a sign-in with no scheme is green', (site, head) => {
    const r = read(signIn(head, site), site);
    expect(r.d).toMatchObject({ signIn: { matches: true } });
    expect(r.risk).toBe('safe');
  });

  it('an https page: no scheme and https:// are green', () => {
    expect(read(signIn('app.example', 'https://app.example'), 'https://app.example').risk).toBe('safe');
    expect(read(signIn('https://app.example', 'https://app.example'), 'https://app.example').risk).toBe('safe');
  });
});
