/**
 * Audit R2-L7: the wallet's own surfaces for a site (the sheet that asks to notify, the notices on the app's screen)
 * never show the icon the site chose (it could be EthPay's gem or the wallet's tick): the globe, or the initial of
 * the site's registrable domain.
 */
import { act, screen } from '@testing-library/react-native';

import { NETWORKS } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';
import { pushSiteNotice, resetSiteNotice } from '@/wallet/siteNotice';

import { RequestSheet } from '../RequestSheet';
import { TxNoticeLayer } from '../TxNoticeLayer';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}) }));
// What a site's own icon would draw: the gem it copied.
jest.mock('../SiteIcon', () => {
  const { Text } = jest.requireActual('react-native');
  return { SiteIcon: () => <Text>site-icon</Text> };
});

afterEach(async () => {
  await act(async () => resetSiteNotice());
});

describe('R2-L7', () => {
  it('the sheet that asks to notify shows the globe, not the site\'s icon', async () => {
    await renderWithTheme(<RequestSheet request={{ kind: 'notify', host: 'gem-copy.example' }} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />);
    expect(screen.getByText(/通知を受け取りますか/)).toBeTruthy();
    expect(screen.queryByText('site-icon', { includeHiddenElements: true })).toBeNull();
  });

  it("a site's notice shows the initial of its domain, not its icon", async () => {
    await renderWithTheme(<TxNoticeLayer />);
    await act(async () => void pushSiteNotice({ origin: 'https://app.gem-copy.example', url: 'https://app.gem-copy.example/x', tab: 't1', title: '確認が必要です', body: '' }));
    expect(screen.getByTestId('site-notice-app.gem-copy.example')).toBeTruthy();
    expect(screen.queryByText('site-icon', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('domain-mark', { includeHiddenElements: true })).toHaveTextContent('G');
  });
});
