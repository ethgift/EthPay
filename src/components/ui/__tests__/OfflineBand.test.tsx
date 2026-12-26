import { act, screen } from '@testing-library/react-native';
import type { NetworkState, NetworkStateType } from 'expo-network';
import { AccessibilityInfo, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DevBand } from '@/components/dev/DevBand';
import { setLanguage } from '@/i18n';
import { setNetwork } from '@/test/fakeNetwork';
import { renderWithTheme } from '@/test/render';
import { isOffline, OFFLINE_AFTER_MS } from '@/wallet/online';

import { OFFLINE_BAND, OfflineArea, OfflineBand } from '../OfflineBand';

const OFFLINE: NetworkState = { type: 'NONE' as NetworkStateType, isConnected: false, isInternetReachable: false };
/** Android: a Wi-Fi joined but leading nowhere (not VALIDATED). */
const NO_INTERNET: NetworkState = { type: 'WIFI' as NetworkStateType, isConnected: true, isInternetReachable: false };
const ONLINE: NetworkState = { type: 'WIFI' as NetworkStateType, isConnected: true, isInternetReachable: true };

/** A screen: says where its top safe area ends. */
function Top() {
  return <Text testID="top">{useSafeAreaInsets().top}</Text>;
}

const app = () =>
  renderWithTheme(
    <OfflineArea>
      <Top />
    </OfflineArea>,
  );

async function go(state: NetworkState, wait = OFFLINE_AFTER_MS) {
  await act(async () => setNetwork(state));
  await act(async () => jest.advanceTimersByTime(wait));
}

beforeEach(() => {
  jest.useFakeTimers();
  jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {})
    .mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  setLanguage('ja');
});

describe('the offline strip (owner, 2026-12-17)', () => {
  it('is not shown while the phone is online, and the screens keep their place', async () => {
    await app();
    await act(async () => jest.advanceTimersByTime(OFFLINE_AFTER_MS * 2));
    expect(screen.queryByTestId('offline-band')).toBeNull();
    expect(screen.queryByText('ネットに接続できていません')).toBeNull();
    expect(screen.getByTestId('top').props.children).toBe(0);
  });

  it('says 「ネットに接続できていません」 at the top while offline, moves the screens down under it, and lets touches through', async () => {
    await app();
    await go(OFFLINE);
    expect(screen.getByText('ネットに接続できていません')).toBeTruthy();
    const band = screen.getByTestId('offline-band');
    expect(band.props.pointerEvents).toBe('none');
    expect(screen.getByTestId('top').props.children).toBe(OFFLINE_BAND);
  });

  it('counts a network that is joined but does not reach the internet as offline', async () => {
    await app();
    await go(NO_INTERNET);
    expect(screen.getByText('ネットに接続できていません')).toBeTruthy();
  });

  it('follows the changes: hidden at once when the connection is back, shown again when it goes', async () => {
    await app();
    await go(OFFLINE);
    expect(screen.getByTestId('offline-band')).toBeTruthy();
    await go(ONLINE, 0);
    expect(screen.queryByTestId('offline-band')).toBeNull();
    expect(screen.getByTestId('top').props.children).toBe(0);
    await go(OFFLINE);
    expect(screen.getByTestId('offline-band')).toBeTruthy();
  });

  it('does not blink on for a drop shorter than the wait', async () => {
    await app();
    await go(OFFLINE, OFFLINE_AFTER_MS - 100);
    expect(screen.queryByTestId('offline-band')).toBeNull();
    await go(ONLINE, OFFLINE_AFTER_MS * 2);
    expect(screen.queryByTestId('offline-band')).toBeNull();
  });

  it('says nothing before the first answer comes', async () => {
    await act(async () => setNetwork({}));
    await app();
    await act(async () => jest.advanceTimersByTime(OFFLINE_AFTER_MS * 2));
    expect(screen.queryByTestId('offline-band')).toBeNull();
  });

  it('is heard once by a screen reader as it appears', async () => {
    await renderWithTheme(
      <OfflineArea>
        {/* A sheet's own copy of the strip does not speak. */}
        <OfflineBand />
      </OfflineArea>,
    );
    await go(OFFLINE);
    expect(screen.getAllByTestId('offline-band')).toHaveLength(2);
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('ネットに接続できていません');
  });

  it('is in the language of the app', async () => {
    setLanguage('en');
    await app();
    await go(OFFLINE);
    expect(screen.getByText('No internet connection')).toBeTruthy();
  });

  it('stacks over the development build band, which moves down under it', async () => {
    await renderWithTheme(
      <OfflineArea>
        <DevBand />
      </OfflineArea>,
    );
    const top = () => [screen.getByTestId('dev-band').props.style].flat(9).find((s) => s && 'top' in s)?.top;
    expect(top()).toBe(0);
    await go(OFFLINE);
    expect(top()).toBe(OFFLINE_BAND);
  });
});

describe('isOffline', () => {
  it('takes only a definite "no" as offline', () => {
    expect(isOffline(OFFLINE)).toBe(true);
    expect(isOffline(NO_INTERNET)).toBe(true);
    expect(isOffline(ONLINE)).toBe(false);
    expect(isOffline({})).toBe(false);
    // iOS and the web: both fields always agree.
    expect(isOffline({ isConnected: false, isInternetReachable: false })).toBe(true);
  });
});
