import { DEFAULT_FAVORITES } from '@/core/browser/bookmarks';
import { originOf } from '@/core/provider/sites';

import { MARKED_SITES, siteMark } from '../siteMark';

describe('the marks the app carries for sites', () => {
  it('are for the sites of built-in bookmarks only, by their exact address', () => {
    const builtIn = DEFAULT_FAVORITES.map((f) => originOf(f.url));
    for (const site of MARKED_SITES) expect(builtIn).toContain(site);
    expect([...MARKED_SITES].sort()).toEqual(['https://bitcoinu.org', 'https://ethpay.dev', 'https://jpyc.co.jp']);
  });

  it('are found: each names a picture the app really carries', () => {
    for (const site of MARKED_SITES) {
      const mark = siteMark(`${site}/`);
      expect(mark).not.toBeNull();
      if (mark?.kind === 'picture') expect(mark.source).toBeTruthy();
    }
    expect(siteMark('https://ethpay.dev/feedback/')).toEqual({ kind: 'brand' });
    // JPYC's official symbol stands on white, whatever the theme: the colour version, as its owner asks.
    expect(siteMark('https://jpyc.co.jp')).toMatchObject({ kind: 'picture', ground: '#FFFFFF' });
    expect(siteMark('https://bitcoinu.org/mine?x=1#y')?.kind).toBe('picture');
  });

  // The owner, 2026-12-17: another project's logo is not handed out as a file of the app (Uniswap's trademark
  // guidelines ask for written permission). Their cards show the icon the site itself serves.
  it('are not carried for Uniswap or Aave: those show their own favicon, like any saved page', () => {
    expect(siteMark('https://app.uniswap.org')).toBeNull();
    expect(siteMark('https://app.aave.com/')).toBeNull();
  });

  it('are not given to a look-alike, another host of the same project, another port or plain http', () => {
    for (const url of [
      'https://uniswap.org/',
      'https://app.uniswap.org.example/',
      'https://app-uniswap.org/',
      'https://app.uniswap.org:8443/',
      'http://app.uniswap.org/',
      'https://app.uniswap.org@evil.example/',
      'https://aave.com/',
      'https://app.aave.com.evil.example/',
      'https://www.bitcoinu.org/',
      'https://xn--bitcoin-u.org/',
      'https://feedback.ethpay.dev/',
      'https://www.jpyc.co.jp/',
      'https://jpyc.jp/',
      'https://jpyc.co.jp.example/',
      'http://jpyc.co.jp/',
      'not an address',
    ]) {
      expect([url, siteMark(url)]).toEqual([url, null]);
    }
  });
});
