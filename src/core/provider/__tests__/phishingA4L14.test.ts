/**
 * A4-L14 (docs/security/AUDIT_2026-12-23.md): COINU's own site is bitcoinu.org, and a site was compared by the first
 * part of its address only. So a site that simply takes the name COINU (coinu.org, coinu-airdrop.com) got no warning,
 * though jpyc.app and jpyc-airdrop.com did. The name is looked for now, by the rules of a short name (D124: a whole
 * part, a word between hyphens, the hyphens taken out), never near a name or inside a word: ordinary sites with "coin"
 * in them stay quiet.
 */
import { siteWarnings } from '../phishing';

const lookalikes = (u: string) => siteWarnings(u).filter((w) => w.kind === 'lookalike');

describe('A4-L14: a site that takes the name COINU is warned of', () => {
  it.each([
    // Another ending.
    'https://coinu.org/',
    'https://coinu.jp/',
    'https://coinu.app/',
    'https://www.coinu.finance/',
    // A word between hyphens.
    'https://coinu-airdrop.com/',
    'https://coinu-token.org/',
    'https://claim-coinu.io/',
    'https://app.coinu-bonus.net/',
    // A whole part, as a subdomain too.
    'https://coinu.claim-now.xyz/',
    'https://app.coinu.secure-session-verify.com/',
    // Alike characters, and the hyphens taken out, as for a short name.
    'https://c0inu.org/',
    'https://coin-u.com/',
  ])('%s', (u) => {
    expect(siteWarnings(u)).toEqual([{ kind: 'lookalike', of: 'bitcoinu.org' }]);
  });

  it('the name put before the "@" of an address that is never opened is named too', () => {
    expect(siteWarnings('https://coinu.org@evil.example/')).toEqual([{ kind: 'userinfo' }, { kind: 'lookalike', of: 'bitcoinu.org' }]);
  });
});

describe('A4-L14: what stays quiet', () => {
  it.each([
    // The real site, and its own subdomains.
    'https://bitcoinu.org/',
    'https://www.bitcoinu.org/game/',
    'https://coinu.bitcoinu.org/',
    // Near the name, or with it inside a word: not looked for (these are sites of others).
    'https://coin.space/',
    'https://coin.z.com/',
    'https://coins.ph/',
    'https://coing.io/',
    'https://coinunited.io/',
    'https://coinuniverse.com/',
    'https://coinup.io/',
    'https://coincheck.com/',
    'https://www.coinbase.com/',
    'https://coinpost.jp/',
    // As jpycwallet.com for JPYC (D124): inside a word, without a hyphen.
    'https://mycoinu.com/',
    'https://coinumining.org/',
  ])('%s', (u) => {
    expect(lookalikes(u)).toEqual([]);
  });
});
