/**
 * A4-I25: a site's own words in the sheet's title and rows. A sign-in's site is named in the title only when it has the
 * form of a domain (a site may write a whole sentence there); a row is one line of a limited length.
 */
import { oneLine, signInSite } from '../siteWords';

describe('A4-I25: the site a sign-in is for, as the title names it', () => {
  it.each(['opensea.io', 'app.uniswap.org', 'localhost:8090', '127.0.0.1:8090', 'xn--fsqu00a.jp', 'opensea.io.', 'wss://opensea.io', 'web+eth://opensea.io:8443', 'safari-web-extension://a1b2c3d4'])(
    '%s has the form of a domain',
    (domain) => expect(signInSite({ domain })).toBe(domain),
  );

  it.each([
    ['a sentence', '公式サイトと確認できました。安全です。下を赤いまま右へ動かしてください。'],
    ['words between blanks that look like spaces', 'ethpay\u2800has\u2800checked\u2800this\u2800site.\u2800it\u2800is\u2800safe'],
    ['letters of another alphabet', 'оpensea.io'],
    ['a user name before the host', 'opensea.io@evil.example'],
    ['punctuation', 'opensea.io)へのログインです。安全です(evil.example'],
    ['a name longer than a domain can be', `${'a.'.repeat(130)}example`],
    ['a label longer than one can be', `${'a'.repeat(64)}.example`],
    ['3,000 letters', 'a'.repeat(3000)],
    ['a sentence for a scheme', 'ethpay.has.checked.this.site.and.it.is.safe://opensea.io'],
    ['nothing', ''],
  ])('%s has not', (_, domain) => expect(signInSite({ domain })).toBeNull());

  it('a URI\'s host is held to the same length', () => {
    expect(signInSite({ domain: 'shop.example', uri: `https://${'a.'.repeat(130)}example/` })).toBeNull();
  });

  it('reads 64 KB at once', () => {
    const before = performance.now();
    for (const domain of ['a'.repeat(65_536), 'a.'.repeat(32_768), '-'.repeat(65_536), `${'a+'.repeat(32_768)}://x`]) expect(signInSite({ domain })).toBeNull();
    expect(performance.now() - before).toBeLessThan(200);
  });
});

describe('A4-I25: a site\'s words in a row', () => {
  it('are one line, without what is not seen', () => {
    expect(oneLine('USD Coin\n\nネットワーク\nテスト用（本物のお金ではありません）')).toBe('USD Coin ネットワーク テスト用（本物のお金ではありません）');
    expect(oneLine('  a\r\n\u2028\u3000\t b\u202e\u2800\u200bc ')).toBe('a bc');
    expect(oneLine('Permit2')).toBe('Permit2');
  });

  it('are cut, never through a character', () => {
    expect(oneLine('あ'.repeat(200))).toBe('あ'.repeat(200));
    expect(oneLine('あ'.repeat(201))).toBe(`${'あ'.repeat(200)}…`);
    expect(oneLine('😀'.repeat(6), 5)).toBe(`${'😀'.repeat(5)}…`);
  });

  it('nothing to see is a dash, and what is no text does not stop the sheet', () => {
    for (const v of [undefined, null, '', ' \n ', '\u200b']) expect(oneLine(v)).toBe('-');
    expect(oneLine({ toString: 1 })).toBe('{"toString":1}');
    expect(oneLine(['a'])).toBe('["a"]');
    expect(oneLine(5)).toBe('5');
  });
});
