/**
 * M4 (docs/security/AUDIT_2026-12-09.md), from the PoC with its expectations turned: a known site's name in a
 * subdomain (app.uniswap.org.secure-session-verify.com), alike letters (unisvvap) and a port showed the known name
 * and a green lock. Now the registrable domain is what is large, on one line cut from the head, and they are warned.
 */
import { screen } from '@testing-library/react-native';

import { NETWORKS } from '@/core/chain/networks';
import { siteWarnings } from '@/core/provider/phishing';
import { renderWithTheme } from '@/test/render';

import { RequestSheet } from '../RequestSheet';
import { SiteName } from '../SiteName';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockNone: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}) }));

const kinds = (u: string) => siteWarnings(u).map((w) => w.kind + ('of' in w ? `:${w.of}` : ''));

describe('M4: lookalikes the warning missed', () => {
  it('a known site inside a subdomain, alike letters, a port, a long address', () => {
    expect(kinds('https://jpyc.co.jp.evil.example/')).toEqual(['lookalike:jpyc.co.jp', 'long']);
    expect(kinds('https://app.uniswap.org.secure-session-verify.com/')).toEqual(['lookalike:uniswap.org', 'long']);
    expect(kinds('https://app.unisvvap.org/')).toEqual(['lookalike:uniswap.org']);
    expect(kinds('https://app.uniswap.org:8443/')).toEqual(['port']);
    expect(kinds('https://a.b.c.d.example.com/')).toEqual(['long']);
    expect(kinds('https://арр.uniswap.org.evil.example/')).toEqual(['bad-url']);
    expect(kinds('https://uniswap-claim.com/')).toEqual(['lookalike:uniswap.org']);
  });

  it('ordinary addresses stay quiet', () => {
    for (const u of ['about:blank', 'https://app.uniswap.org/swap', 'https://www.jpyc.co.jp/', 'https://jpyc.jp/', 'https://sepolia.etherscan.io/tx/1', 'https://example.com/', 'http://localhost:8090/', 'https://evil.github.io/']) expect(kinds(u)).toEqual([]);
  });
});

describe('M4: the name shown large is the registrable domain, on one line cut from the head', () => {
  const big = () => screen.getByTestId('site-registrable');

  it('SiteName', async () => {
    await renderWithTheme(<SiteName site="https://app.uniswap.org.secure-session-verify.com/x" />);
    expect(big().props.children).toEqual(['secure-session-verify.com', null]);
    expect(big().props.numberOfLines).toBe(1);
    expect(big().props.ellipsizeMode).toBe('head');
    expect(screen.getByTestId('site-sub').props.children).toBe('app.uniswap.org.');
  });

  it('a port is written after it (in red)', async () => {
    await renderWithTheme(<SiteName site="app.uniswap.org:8443" />);
    expect(screen.getByText(':8443')).toBeTruthy();
  });

  it('an address with a user name names no site', async () => {
    await renderWithTheme(<SiteName site="https://jpyc.co.jp@evil.example/" />);
    expect(screen.getByText('ユーザー名の入ったアドレス')).toBeTruthy();
    expect(screen.queryByText(/jpyc/)).toBeNull();
  });

  it('the connect sheet', async () => {
    await renderWithTheme(
      <RequestSheet request={{ kind: 'connect', host: 'app.uniswap.org.secure-session-verify.com', accountName: 'メイン' }} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />,
    );
    // Never cut there, and no line ends at a hyphen (audit A4-C270).
    expect(big()).toHaveTextContent('secure-\u2060session-\u2060verify.com');
    expect(big().props.numberOfLines).toBeUndefined();
  });
});
