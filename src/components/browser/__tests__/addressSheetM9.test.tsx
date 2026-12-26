/**
 * A2-M9 (docs/security/AUDIT_2026-12-11.md): a page whose address is no web address names no site, and has the
 * warning sign. Since 2026-12-23 no page has a lock (the owner; audit A4-M6), so a page like any other has no sign.
 * "app.uniswap.org:443" is an address whose scheme is "app.uniswap.org"; read with "https://" before it, it named
 * app. / uniswap.org in the address sheet, with the green lock of then (siteWarnings says nothing of an address that is no
 * web address). From docs/security/poc/2026-12-11/tests/F04-03-code and F04-03-impact, with their expectations turned.
 */
import { cleanup, screen } from '@testing-library/react-native';

import { siteWarnings } from '@/core/provider/phishing';
import { renderWithTheme } from '@/test/render';
import { light } from '@/theme';

import { AddressSheet } from '../AddressSheet';
import { SiteName } from '../SiteName';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockNone: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
// The real Icon, with the names and colours it is drawn with kept (to tell the lock from the warning sign).
const mockIcons: { name: string; color?: string }[] = [];
jest.mock('@/components/ui/Icon', () => {
  const real = jest.requireActual('@/components/ui/Icon');
  return { ...real, Icon: (p: { name: string; color?: string }) => (mockIcons.push({ name: p.name, color: p.color }), real.Icon(p)) };
});

/** The address sheet for a tab at this address, with the warnings the screen gives it. */
async function sheet(url: string) {
  // One sheet at a time.
  await cleanup();
  mockIcons.length = 0;
  await renderWithTheme(<AddressSheet visible onClose={() => {}} url={url} warnings={siteWarnings(url)} onGo={() => {}} connected={false} />);
  return mockIcons.map((i) => i.name);
}
/** The colours the sign was drawn in, each once however often it was drawn. */
const sign = (name: 'warning') => [...new Set(mockIcons.filter((i) => i.name === name).map((i) => i.color))];

describe('A2-M9: a page address is read as it is', () => {
  it("SiteName: a page's address that is no web address names no site; a host keeps its port", async () => {
    await renderWithTheme(<SiteName site="app.uniswap.org:443" page />);
    expect(screen.getByText('読めないアドレス')).toBeTruthy();
    expect(screen.queryByText(/uniswap/)).toBeNull();
    // A host as hostOf gives it, as the request sheet and the notify settings pass it: read as before.
    await renderWithTheme(<SiteName site="app.uniswap.org:8443" />);
    expect(screen.getByText(':8443')).toBeTruthy();
    // A web address reads the same either way.
    await renderWithTheme(<SiteName site="https://app.uniswap.org/swap" page />);
    expect(screen.getByTestId('site-registrable').props.children[0]).toBe('uniswap.org');
    expect(screen.getByTestId('site-sub').props.children).toBe('app.');
  });

  it.each(['app.uniswap.org:443', 'ethpay.dev:443', 'www.metamask.io:443/restore', 'mailto:x'])(
    'the address sheet for %s names no site, and draws the warning sign, not the lock',
    async (url) => {
      const names = await sheet(url);
      expect(screen.queryByTestId('site-registrable')).toBeNull();
      expect(screen.queryByTestId('site-sub')).toBeNull();
      expect(screen.getByText('読めないアドレス')).toBeTruthy();
      expect(names).toContain('warning');
      expect(names).not.toContain('lock');
      expect(sign('warning')).toEqual([light.danger]);
      // No warning line is added: the red lines are still the page's warnings (none for such an address).
      expect(screen.queryByText(/開きません|似せたサイト|暗号化/)).toBeNull();
    },
  );

  it('a web address names its site with no sign at all, nor has about:blank one; a warned page has the warning sign', async () => {
    let names = await sheet('https://app.uniswap.org/swap');
    expect(screen.getByTestId('site-registrable').props.children[0]).toBe('uniswap.org');
    expect(screen.getByTestId('site-sub').props.children).toBe('app.');
    expect(names).not.toContain('lock');
    expect(names).not.toContain('warning');

    names = await sheet('about:blank');
    expect(screen.getByText('読めないアドレス')).toBeTruthy();
    expect(names).not.toContain('lock');
    expect(names).not.toContain('warning');

    names = await sheet('http://uniswap-claim.com/');
    expect(screen.getByTestId('site-registrable').props.children[0]).toBe('uniswap-claim.com');
    expect(names).toContain('warning');
    expect(names).not.toContain('lock');
    expect(screen.getByText(/uniswap\.org に似せたサイトかもしれません/)).toBeTruthy();
  });
});
