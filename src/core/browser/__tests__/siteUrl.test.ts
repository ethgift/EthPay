/**
 * The one reader of web addresses (browser-links.md 0-2). Jest runs on Node, so every input is checked against
 * the real WHATWG URL: the reader either refuses it, or reads the same host a browser would. That keeps it on the
 * refusing side by machine, not by eye.
 */
import { parseWebUrl, siteInAddress, siteKey, siteName } from '../siteUrl';

const CORPUS = [
  // From the M4 PoC.
  'https://app.unisvvap.org/',
  'https://app.uniswap.org.secure-session-verify.com/',
  'https://app.uniswap.org:443@evil.example/',
  'https://app.uniswap.org:443@secure-session-verify-account-login.example/',
  'https://app.uniswap.org:8443/',
  'https://app.uniswap.org@evil.example/',
  'https://app.uniswаp.org/',
  'https://evil‮example.com/',
  'https://jpyc.co.jp.evil.example/',
  'https://jpyc.co.jp@evil.example/',
  'https://jpyc.co.jp​@evil.example/',
  'https://jpyc.co.jp‮@elpmaxe.live/',
  'https://jpyc​.co.jp/',
  'https://jрyc.co.jp/',
  'https://uniswap-claim.com/',
  'https://арр.uniswap.org.evil.example/',
  // Backslashes, encodings, dots, case, ports.
  'https://evil.example\\@jpyc.co.jp/',
  'https://evil.example\\.jpyc.co.jp/',
  'https://jpyc.co.jp/a\\b',
  'https://ex%61mple.com/',
  'https://example.com%2e/',
  'https://%2e%2e/',
  'https://example.com./',
  'https://EXAMPLE.com/',
  'HTTPS://Example.COM/path',
  'https://example.com:443/',
  'https://example.com:0443/',
  'https://example.com:8443/',
  'http://example.com:80/',
  'https://example.com:/',
  'https://example.com:99999/',
  'https://example.com:0/',
  'https://a..b.com/',
  'https://exa\tmple.com/',
  'https://exa mple.com/',
  'https://under_score.example/',
  'https:/example.com/',
  'https:example.com',
  'https:///example.com',
  'javascript:alert(1)',
  'ethpay://web?url=https://evil.example/',
  'data:text/html,hi',
  // IP addresses.
  'http://127.0.0.1:8090/',
  'http://192.168.0.1/',
  'http://0x7f.1/',
  'http://2130706433/',
  'http://127.1/',
  'http://0177.0.0.1/',
  'http://256.1.1.1/',
  'http://1.2.3.4.5/',
  'http://[::1]:8545/',
  'http://[0:0::1]/',
  'http://localhost:8081/',
  // International names.
  'https://ü.example/',
  'https://xn--tda.example/',
  'https://example.コム/',
];

describe('parseWebUrl', () => {
  it.each(CORPUS)('refuses %j or reads the host a browser reads', (raw) => {
    const p = parseWebUrl(raw);
    if (!p.ok) return;
    const w = new URL(raw);
    expect(p.url.host).toBe(w.hostname.replace(/\.$/, ''));
    expect(p.url.scheme).toBe(w.protocol.slice(0, -1));
    expect(p.url.port).toBe(w.port ? Number(w.port) : null);
  });

  it('refuses a user name, a backslash, a raw international name, a non-web scheme, and odd hosts and ports', () => {
    const why = (u: string) => {
      const p = parseWebUrl(u);
      return p.ok ? 'ok' : p.reason;
    };
    expect(why('https://jpyc.co.jp@evil.example/')).toBe('userinfo');
    expect(why('https://app.uniswap.org:443@evil.example/')).toBe('userinfo');
    expect(why('https://evil.example\\@jpyc.co.jp/')).toBe('backslash');
    expect(why('https://jpyc.co.jp/a\\b')).toBe('backslash');
    expect(why('https://jрyc.co.jp/')).toBe('non-ascii-host');
    expect(why('https://jpyc​.co.jp/')).toBe('non-ascii-host');
    expect(why('javascript:alert(1)')).toBe('not-web');
    expect(why('https:/example.com/')).toBe('not-web');
    expect(why('https://ex%61mple.com/')).toBe('bad-host');
    expect(why('http://0x7f.1/')).toBe('bad-host');
    expect(why('http://2130706433/')).toBe('bad-host');
    expect(why('http://[::1]:8545/')).toBe('bad-host');
    expect(why('https://example.com:/')).toBe('bad-port');
    expect(why('https://example.com:99999/')).toBe('bad-port');
    expect(why('https://example.com:0/')).toBe('bad-port');
  });

  it('gives the origin without the default port, and the registrable domain with what is before it', () => {
    const r = (u: string) => {
      const p = parseWebUrl(u);
      if (!p.ok) throw new Error(p.reason);
      return p.url;
    };
    expect(r('HTTPS://App.Uniswap.org:443/swap?x=1#y')).toEqual({
      scheme: 'https',
      host: 'app.uniswap.org',
      port: null,
      origin: 'https://app.uniswap.org',
      registrable: 'uniswap.org',
      sub: 'app.',
    });
    expect(r('https://app.uniswap.org:8443/').origin).toBe('https://app.uniswap.org:8443');
    expect(r('https://app.uniswap.org.secure-session-verify.com/').registrable).toBe('secure-session-verify.com');
    expect(r('https://www.jpyc.co.jp/').registrable).toBe('jpyc.co.jp');
    // A private suffix: someone's page on a shared host is theirs, not the host's.
    expect(r('https://evil.github.io/').registrable).toBe('evil.github.io');
    expect(r('https://x.vercel.app/').registrable).toBe('x.vercel.app');
    expect(r('http://localhost:8090/').registrable).toBe('localhost');
    expect(r('http://127.0.0.1:8090/').registrable).toBe('127.0.0.1');
    expect(r('https://example.com./').origin).toBe('https://example.com');
  });
});

// Audit A2-L14, A3-L8: what stops a site (a pause, a block, a no to notifying, its line, its reads) goes by this name.
describe('siteKey', () => {
  it('is the registrable domain, any port (A3-L8)', () => {
    expect(siteKey('https://a.evil.example')).toBe('evil.example');
    expect(siteKey('http://b.evil.example/x')).toBe('evil.example');
    expect(siteKey('https://evil.example:443/')).toBe('evil.example');
    expect(siteKey('https://evil.example:8443')).toBe('evil.example');
    expect(siteKey('https://r1.chat.example')).toBe('chat.example');
    expect(siteKey('https://www.jpyc.co.jp/')).toBe('jpyc.co.jp');
  });

  it('keeps sites on a shared host apart, and an IP or localhost as it is (no port)', () => {
    expect(siteKey('https://foo.github.io')).toBe('foo.github.io');
    expect(siteKey('https://bar.github.io')).toBe('bar.github.io');
    expect(siteKey('https://x.vercel.app')).toBe('x.vercel.app');
    expect(siteKey('https://a.example')).toBe('a.example');
    expect(siteKey('https://b.example')).toBe('b.example');
    expect(siteKey('http://127.0.0.1:8090')).toBe('127.0.0.1');
    expect(siteKey('http://192.168.0.1/')).toBe('192.168.0.1');
    expect(siteKey('http://localhost:8081')).toBe('localhost');
  });

  it('gives back what is not a web address as it is', () => {
    expect(siteKey('')).toBe('');
    expect(siteKey('s')).toBe('s');
    expect(siteKey('javascript:alert(1)')).toBe('javascript:alert(1)');
  });
});

// Audit A3-L8: the screen still names the port; what stops a site covers it.
describe('siteName', () => {
  it('is the registrable domain with a port other than the scheme\'s own', () => {
    expect(siteName('https://a.evil.example:8443/x')).toBe('evil.example:8443');
    expect(siteName('https://evil.example:443')).toBe('evil.example');
    expect(siteName('http://localhost:8081')).toBe('localhost:8081');
    expect(siteName('javascript:alert(1)')).toBe('');
  });
});

// Audit A4-M6: the address sheet draws a page's address with the name of its site standing out.
describe('siteInAddress', () => {
  const cut = (raw: string) => {
    const p = siteInAddress(raw);
    return p ? [p.before, p.site, p.after] : null;
  };
  it.each(CORPUS)('%j: its three parts are the address letter for letter, the middle one the registrable domain; none if it is refused', (raw) => {
    const p = parseWebUrl(raw);
    const parts = cut(raw);
    if (!p.ok) return expect(parts).toBeNull();
    expect(parts!.join('')).toBe(raw);
    expect(parts![1].toLowerCase()).toBe(p.url.registrable);
    expect(parts![0].toLowerCase()).toBe(`${p.url.scheme}://${p.url.sub}`);
  });

  it('finds the site where it stands, not where its name is written again', () => {
    expect(cut('https://app.uniswap.org/swap')).toEqual(['https://app.', 'uniswap.org', '/swap']);
    expect(cut('https://uniswap.org.uniswap.org/uniswap.org')).toEqual(['https://uniswap.org.', 'uniswap.org', '/uniswap.org']);
    expect(cut('https://evil.example/https://app.uniswap.org/')).toEqual(['https://', 'evil.example', '/https://app.uniswap.org/']);
    expect(cut('https://evil.example?https://app.uniswap.org/')).toEqual(['https://', 'evil.example', '?https://app.uniswap.org/']);
    expect(cut('https://evil.example#app.uniswap.org')).toEqual(['https://', 'evil.example', '#app.uniswap.org']);
    expect(cut('HTTPS://App.Uniswap.ORG:443/x')).toEqual(['HTTPS://App.', 'Uniswap.ORG', ':443/x']);
    expect(cut('https://evil.github.io')).toEqual(['https://', 'evil.github.io', '']);
    expect(cut('https://example.com./')).toEqual(['https://', 'example.com', './']);
    expect(cut('  https://app.example.org/ ')).toEqual(['  https://app.', 'example.org', '/ ']);
    expect(cut('http://127.0.0.1:8090/')).toEqual(['http://', '127.0.0.1', ':8090/']);
    expect(cut('about:blank')).toBeNull();
  });
});
