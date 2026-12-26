/**
 * M4 (docs/security/AUDIT_2026-12-09.md): a user name in a URL ("https://jpyc.co.jp@evil.example/") is never shown as
 * the site. Since the one URL reader (core/browser/siteUrl, browser-links.md 0-2) such an address is no site at all:
 * no origin (nothing to connect or ask), no host to show; the warnings still name the site it pretends to be.
 */
import { screen } from '@testing-library/react-native';

import { NETWORKS } from '@/core/chain/networks';
import { siteWarnings } from '@/core/provider/phishing';
import { hostOf, originOf, parseSites } from '@/core/provider/sites';
import { renderWithTheme } from '@/test/render';

import { AddressSheet } from '../AddressSheet';
import { RequestSheet } from '../RequestSheet';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockNone: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));

/** [url, what the browser (WHATWG URL) says the host is] */
const USERINFO: [string, string][] = [
  ['https://jpyc.co.jp@evil.example/', 'evil.example'],
  ['https://app.uniswap.org:443@evil.example/', 'evil.example'],
  ['https://app.uniswap.org@evil.example/', 'evil.example'],
  ['https://app.uniswap.org:443@secure-session-verify-account-login.example/', 'secure-session-verify-account-login.example'],
  ['https://jpyc.co.jp%E2%80%8B@evil.example/', 'evil.example'],
  ['https://jpyc.co.jp‮@elpmaxe.live/', 'elpmaxe.live'],
  ['https://a@b@evil.example/x', 'evil.example'],
  ['https://user:pass@evil.example:8443/', 'evil.example'],
  ['https://evil.example\\@jpyc.co.jp/', 'evil.example'],
];

describe('M4: an address with a user name names no site', () => {
  it.each(USERINFO)('%s (really %s): no origin, no host', (url, host) => {
    expect(hostOf(url)).toBe('');
    expect(originOf(url)).toBeNull();
    if (!url.includes('‮')) expect(new URL(url).hostname).toBe(host); // what it would have been
  });

  it('the origin (the key for connections) is only ever that of a plain address', () => {
    expect(originOf('https://app.uniswap.org:443@evil.example/')).toBeNull();
    expect(originOf('https://user:pass@evil.example:8443/x')).toBeNull();
    expect(originOf('https://evil.example:8443/x')).toBe('https://evil.example:8443');
    expect(originOf('https://App.Example.org/path?x=1')).toBe('https://app.example.org');
    expect(originOf('https://@/')).toBeNull();
    // A saved connection under a user-name origin is not read back.
    expect(parseSites(JSON.stringify([{ origin: 'https://jpyc.co.jp@evil.example', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', at: 1 }]))).toEqual([]);
  });

  it('an address with a user name is warned as one that is not opened, with the known site it names (D70)', () => {
    const named = (of: string) => [{ kind: 'userinfo' }, { kind: 'lookalike', of }];
    expect(siteWarnings('https://jpyc.co.jp@evil.example/')).toEqual(named('jpyc.co.jp'));
    expect(siteWarnings('https://app.uniswap.org:443@evil.example/')).toEqual(named('uniswap.org'));
    expect(siteWarnings('https://jpyc.co.jp%E2%80%8B@evil.example/')).toEqual(named('jpyc.co.jp'));
    expect(siteWarnings('https://jpyc.co.jp‮@elpmaxe.live/')).toEqual(named('jpyc.co.jp'));
    expect(siteWarnings('https://uniswaap.org@evil.example/')).toEqual(named('uniswap.org'));
    expect(siteWarnings('http://app.uniswap.org@evil.example/')).toEqual(named('uniswap.org'));
    // Any user name, even before the real site: not opened.
    expect(siteWarnings('https://user:pass@example.org/')).toEqual([{ kind: 'userinfo' }]);
    expect(siteWarnings('https://user@app.uniswap.org/')).toEqual([{ kind: 'userinfo' }]);
    expect(siteWarnings('https://evil.example\\@jpyc.co.jp/')).toEqual([{ kind: 'bad-url' }]);
  });

  it('ordinary addresses: the host, with a port other than the default one', () => {
    expect(hostOf('https://app.example.org:8443/x')).toBe('app.example.org:8443');
    expect(hostOf('https://app.example.org/x')).toBe('app.example.org');
    expect(siteWarnings('https://app.uniswap.org/swap')).toEqual([]);
    expect(siteWarnings('http://localhost:3000')).toEqual([]);
    expect(siteWarnings('https://uniswap-claim.com/')).toEqual([{ kind: 'lookalike', of: 'uniswap.org' }]);
  });

  const u = 'https://app.uniswap.org:443@evil.example/';

  it('the connect sheet shows the host it is given (a plain address)', async () => {
    const plain = 'https://evil.example/';
    await renderWithTheme(
      <RequestSheet request={{ kind: 'connect', host: hostOf(originOf(plain) ?? ''), accountName: 'メイン' }} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />,
    );
    expect(screen.getByText('evil.example')).toBeTruthy();
  });

  it('the address sheet never shows the site named before the "@" as the host, and warns in red', async () => {
    await renderWithTheme(<AddressSheet visible onClose={() => {}} url={u} warnings={siteWarnings(u)} onGo={() => {}} connected={false} />);
    expect(screen.queryByText('app.uniswap.org')).toBeNull();
    expect(screen.queryByText('app.uniswap.org:443@evil.example')).toBeNull();
    expect(screen.getByText(/ユーザー名の入ったアドレスです。開きません/)).toBeTruthy();
    expect(screen.getByText(/uniswap.org に似せたサイトかもしれません/)).toBeTruthy();
  });
});
