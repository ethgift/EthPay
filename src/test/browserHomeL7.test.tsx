/**
 * Audit L7: the browser's home names a recently visited site by its registrable domain and its initial; the name
 * and icon a page gave itself (og:site_name 'Uniswap', a copied logo) are not shown there. Since 2026-12-17 the
 * recent sites are in a sheet that the small link under the search field opens: the rule holds there.
 */
import { fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), useFocusEffect: () => {} }));
jest.mock('@/wallet/siteMetaState', () => ({
  useSiteMeta: () => ({ name: 'Uniswap', icon: 'data:image/png;base64,iVBORw0KGgo=', bleed: true, guessed: false, at: 1, v: 2 }),
  useSiteMetaReader: () => () => ({ name: 'Uniswap', icon: 'data:image/png;base64,iVBORw0KGgo=', bleed: true, guessed: false, at: 1, v: 2 }),
  refreshSiteIcon: jest.fn(async () => {}),
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
// The site's own icon, as SiteIcon would draw it from what is kept.
jest.mock('@/components/browser/SiteIcon', () => {
  const { Text } = jest.requireActual('react-native');
  return { SiteIcon: () => <Text>site-icon</Text> };
});

// eslint-disable-next-line import/first
import BrowserHomeScreen from '@/app/(tabs)/browser';
// eslint-disable-next-line import/first
import { agreeToBrowserNotice } from '@/wallet/browserNotice';
// eslint-disable-next-line import/first
import { getBrowserStore } from '@/wallet/browserState';

describe('L7: recent sites on the browser home', () => {
  it('show the registrable domain and its initial, never the name or icon the page gave itself', async () => {
    agreeToBrowserNotice();
    getBrowserStore().update((d) => ({ ...d, recent: [{ url: 'https://app.uniswap-app.example/swap', title: 'app.uniswap-app.example', at: 1 }], favorites: [] }));
    await renderWithTheme(<BrowserHomeScreen /> as ReactNode as never);
    // Not on the home itself any more.
    expect(screen.queryByText('uniswap-app.example')).toBeNull();
    await fireEvent.press(screen.getByLabelText('さいきん見たサイト'));
    expect(screen.getByText('uniswap-app.example')).toBeTruthy();
    expect(screen.getByText('app.uniswap-app.example')).toBeTruthy();
    expect(screen.queryByText('Uniswap')).toBeNull();
    expect(screen.getByTestId('domain-mark', { includeHiddenElements: true })).toHaveTextContent('U');
    expect(screen.queryByText('site-icon', { includeHiddenElements: true })).toBeNull();
  });
});
