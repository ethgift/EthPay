import { KNOWN_SITES, NO_LOOKALIKES, registrableDomain, siteWarnings } from '../phishing';

/**
 * Audit A4-I187: well-known sites whose own names are near one on the app's list were called look-alikes of it, in red
 * (bitcoin.org of bitcoinu.org). They are not any more; what imitates a listed name is, as before.
 */
const kinds = (url: string) => siteWarnings(url).map((w) => (w.kind === 'lookalike' ? `like ${w.of}` : w.kind));

describe('real sites near a known name by chance', () => {
  it.each(['https://bitcoin.org/ja/', 'https://www.bitcoin.com/', 'https://wallet.bitcoin.com/', 'https://gitcoin.co/', 'https://grants.gitcoin.co/x', 'https://bscscan.com/tx/0x1', 'https://testnet.bscscan.com/', 'https://blastscan.io/'])('%s: nothing is said', (url) => {
    expect(kinds(url)).toEqual([]);
  });

  it('a page about bitcoin on another site is no look-alike either', () => {
    expect(kinds('https://bitcoin.stackexchange.com/questions/1')).toEqual([]);
    expect(kinds('https://bitcoin.it/')).toEqual([]);
  });

  it('only on their usual port, and only these very domains', () => {
    expect(kinds('https://gitcoin.co:8443/')).toEqual(['like bitcoinu.org', 'port']);
    expect(kinds('https://gitcoin.app/')).toEqual(['like bitcoinu.org']);
    expect(kinds('https://bscscan.org/')).toEqual(['like basescan.org']);
    expect(kinds('https://bscscan.com.example/')).toEqual(['like basescan.org']);
  });

  it('they are registrable domains, and no known sites', () => {
    for (const site of NO_LOOKALIKES) {
      expect(registrableDomain(site)).toBe(site);
      expect(KNOWN_SITES).not.toContain(site);
    }
  });
});

describe('what imitates COINU’s site is said as before', () => {
  it.each(['https://bitcoinu.com/', 'https://bitcoin-u.org/', 'https://bitcoim.org/', 'https://bitc0inu.org/', 'https://bitcoinu.org.claim.example/', 'https://coinu.org/', 'https://coinu-airdrop.com/', 'https://bitcoinuu.org/'])('%s', (url) => {
    expect(kinds(url)).toEqual(['like bitcoinu.org']);
  });
});
