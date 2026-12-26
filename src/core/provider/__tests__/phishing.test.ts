import { registrableDomain, siteWarnings } from '../phishing';

describe('site warnings', () => {
  it('finds the registrable domain', () => {
    expect(registrableDomain('app.uniswap.org')).toBe('uniswap.org');
    expect(registrableDomain('www.jpyc.co.jp')).toBe('jpyc.co.jp');
  });

  it('says nothing about the real sites', () => {
    expect(siteWarnings('https://app.uniswap.org/swap')).toEqual([]);
    expect(siteWarnings('https://jpyc.co.jp')).toEqual([]);
    expect(siteWarnings('https://example.org')).toEqual([]);
    expect(siteWarnings('http://localhost:3000')).toEqual([]);
  });

  it('warns about plain http, punycode and lookalikes', () => {
    expect(siteWarnings('http://example.org')).toEqual([{ kind: 'http' }]);
    expect(siteWarnings('https://xn--uniswp-9za.org')).toContainEqual({ kind: 'punycode' });
    expect(siteWarnings('https://uniswaap.org')).toEqual([{ kind: 'lookalike', of: 'uniswap.org' }]);
    expect(siteWarnings('https://app.uniswap.app')).toEqual([{ kind: 'lookalike', of: 'uniswap.org' }]);
    expect(siteWarnings('https://uniswap-claim.com')).toEqual([{ kind: 'lookalike', of: 'uniswap.org' }]);
    expect(siteWarnings('https://opensae.io')).toEqual([{ kind: 'lookalike', of: 'opensea.io' }]);
  });
});
