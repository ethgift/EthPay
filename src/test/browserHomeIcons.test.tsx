/**
 * The bookmarks still without an icon are seen to again while the browser's home stays in view (2026-12-24): the
 * connection may come back with the owner looking on. Which of them really ask is siteMetaState's (siteIconOffline).
 */
import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';

jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return { useRouter: () => ({ push: jest.fn(), back: jest.fn() }), useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(() => cb(), [cb]) };
});
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/browserNotice', () => ({ useBrowserNoticeAgreed: () => true }));
const mockRefresh = jest.fn(async (..._a: unknown[]) => {});
jest.mock('@/wallet/siteMetaState', () => ({
  useSiteMeta: () => null,
  useSiteMetaReader: () => () => null,
  refreshSiteIcon: (...a: unknown[]) => mockRefresh(...a),
}));

// eslint-disable-next-line import/first
import BrowserHomeScreen from '@/app/(tabs)/browser';

const asked = () => [...new Set(mockRefresh.mock.calls.map(([o]) => o))].sort();
const BOTH = ['https://app.aave.com', 'https://app.uniswap.org'];

it('Uniswap and Aave are asked at the first look, with no visit, and again while the home is in view; not once it has gone', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
  try {
    const { unmount } = await renderWithTheme(<BrowserHomeScreen /> as ReactNode as never);
    expect(asked()).toEqual(BOTH);
    mockRefresh.mockClear();
    await act(async () => {
      jest.advanceTimersByTime(20_000);
    });
    expect(asked()).toEqual(BOTH);
    await act(async () => void (await unmount()));
    mockRefresh.mockClear();
    jest.advanceTimersByTime(60_000);
    expect(mockRefresh).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
