/**
 * A4-I22: a sign-in whose first line names this site and whose `URI:` goes elsewhere. It is red as before (M7,
 * A2-L35); the reading now carries the URI that is not this site's, and signInSite names the site it goes to: the
 * sheet had called the page's own name "another site", and said nothing of what differs.
 */
import { stringToHex } from 'viem';

import { decodeMessage, riskOf } from '../decode';
import { signInSite } from '../siteWords';

// A public development address (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const TAIL = 'Version: 1\nChain ID: 1\nNonce: abcdEFGH1234\nIssued At: 2026-12-12T00:00:00Z';
const signIn = (head: string, uri: string, statement = 'Sign in.') => `${head} wants you to sign in with your Ethereum account:\n${ME}\n\n${statement}\n\nURI: ${uri}\n${TAIL}`;
const read = (text: string, site = 'https://shop.example') => {
  const d = decodeMessage(stringToHex(text), site, ME);
  if (d.kind !== 'message' || !d.signIn) throw new Error('not read as a sign-in');
  return { signIn: d.signIn, risk: riskOf(d), site: signInSite(d.signIn) };
};

describe('A4-I22: the URI that is not this site\'s', () => {
  it.each([
    ['another host', 'https://auth.shop.example/login?x=1', 'auth.shop.example'],
    ['another host over http', 'http://auth.shop.example/', 'http://auth.shop.example'],
    ['this host over http', 'http://shop.example/login', 'http://shop.example'],
    ['this host on another port', 'https://shop.example:8443/', 'https://shop.example:8443'],
    ['a key', 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK', null],
    ['a host that is hidden behind a name', 'https://shop.example@evil.example/', null],
    ['nothing', '', null],
  ])('%s', (_, uri, site) => {
    const r = read(signIn('shop.example', uri));
    expect(r.signIn).toEqual({ domain: 'shop.example', matches: false, uri });
    expect(r.risk).toBe('danger');
    expect(r.site).toBe(site);
  });

  it('of several, the first that is not this site\'s', () => {
    const r = read(signIn('shop.example', 'https://shop.example/login', 'Terms: URI: https://evil.example/terms'));
    expect(r.signIn).toEqual({ domain: 'shop.example', matches: false, uri: 'https://evil.example/terms' });
    expect(r.site).toBe('evil.example');
  });

  it('carries no unseen characters', () => {
    expect(read(signIn('shop.example', 'https://evil.example/\u202emoc.elpmaxe')).signIn.uri).toBe('https://evil.example/moc.elpmaxe');
  });

  it('a first line that names another site is still what is named, whatever the URI', () => {
    const r = read(signIn('victim.example', 'https://auth.victim.example/'));
    expect(r.signIn).toEqual({ domain: 'victim.example', matches: false });
    expect(r.site).toBe('victim.example');
  });

  it('this site\'s own sign-in carries no URI', () => {
    expect(read(signIn('shop.example', 'https://shop.example/login'))).toEqual({ signIn: { domain: 'shop.example', matches: true }, risk: 'safe', site: 'shop.example' });
  });

  it('a named http page (development builds) whose URI is the https site of its name', () => {
    const r = read(signIn('http://shop.test.example', 'https://shop.test.example/'), 'http://shop.test.example');
    expect(r.site).toBe('https://shop.test.example');
    expect(r.risk).toBe('danger');
  });
});
