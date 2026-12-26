/**
 * R2-L2, R2-L4, R2-I1 (docs/security): the guide's browser (the AI key's; the RPC guides open the phone's own since
 * 2026-12-26) names the page that has loaded, turns red outside the
 * provider's hosts, asks before a link leaves for the ordinary browser, keeps no sign-in, and fetches no guide.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Linking, Platform } from 'react-native';

import { renderWithTheme } from '@/test/render';

const mockWebProps: Record<string, unknown>[] = [];
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => {
      mockWebProps.push(props);
      return React.createElement(View, { testID: 'webview' });
    },
  };
});
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), push: mockPush }),
  useLocalSearchParams: () => ({ provider: 'claude' }),
}));

// eslint-disable-next-line import/first
import AiGuideScreen from '@/app/settings/ai-guide';
// eslint-disable-next-line import/first
import { ASK_OUTSIDE, BACK_FIRST, OUTSIDE_BAND } from '../GuideBrowser';

type Fn = (x: unknown) => unknown;
const web = () => mockWebProps.at(-1)!;
const go = (url: string, isTopFrame?: boolean) => (web().onShouldStartLoadWithRequest as Fn)({ url, isTopFrame });
const loaded = async (url: string) => act(async () => void (web().onLoad as Fn)({ nativeEvent: { url } }));

let fetchSpy: jest.Mock;
let openSpy: jest.SpyInstance;
beforeEach(() => {
  // Its question comes up over the steps: each sheet a window of its own. (An iPhone waits for the steps to go, A4 C262.)
  jest.replaceProperty(Platform, 'OS', 'android');
  mockWebProps.length = 0;
  mockPush.mockClear();
  fetchSpy = jest.fn(async () => {
    throw new Error('offline');
  });
  globalThis.fetch = fetchSpy as never;
  openSpy = jest.spyOn(Linking, 'openURL').mockImplementation(async () => {});
});
afterEach(() => openSpy.mockRestore());

async function openGuide() {
  await renderWithTheme(<AiGuideScreen />);
}

describe('R2-L2: the guide browser', () => {
  it('keeps no sign-in, decides every navigation, refuses the camera and downloads', async () => {
    await openGuide();
    const p = web();
    expect(p.incognito).toBe(true);
    expect(p.originWhitelist).toEqual(['*']);
    expect(p.setSupportMultipleWindows).toBe(false);
    expect(p.mediaCapturePermissionGrantType).toBe('deny');
    expect(typeof p.onShouldStartLoadWithRequest).toBe('function');
    expect(typeof p.onLoad).toBe('function');
    expect(typeof p.onFileDownload).toBe('function');
    expect(screen.getByTestId('guide-pill').props.accessibilityLabel).toMatch(/^手順のサイトです：/);
    expect(screen.queryByTestId('guide-band')).toBeNull();
  });

  it('the provider\'s pages load; a page elsewhere asks first and opens in the ordinary browser', async () => {
    await openGuide();
    expect(go('https://platform.claude.com/settings/keys', true)).toBe(true);
    let r: unknown;
    await act(async () => {
      r = go('https://evil.example/', true);
    });
    expect(r).toBe(false);
    expect(screen.getByText('このページは手順の外です。ふだんのブラウザで開きますか？')).toBeTruthy();
    expect(openSpy).not.toHaveBeenCalled();
    await act(async () => fireEvent.press(screen.getByText('開く')));
    expect(openSpy).toHaveBeenCalledWith('https://evil.example/');
  });

  it('EthPay\'s own links and other apps are refused without a question', async () => {
    await openGuide();
    let r: unknown;
    await act(async () => {
      r = go('ethpay://manage/limits', true);
    });
    expect(r).toBe(false);
    expect(screen.queryByText('このページは手順の外です。ふだんのブラウザで開きますか？')).toBeNull();
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('a page that keeps leaving is asked about only a few times', async () => {
    await openGuide();
    let asked = 0;
    for (let i = 0; i < 5; i++) {
      await act(async () => void go(`https://evil.example/${i}`, true));
      if (screen.queryByText(ASK_OUTSIDE)) {
        asked += 1;
        await act(async () => fireEvent.press(screen.getByText('やめる')));
      }
    }
    expect(asked).toBe(3);
    await act(async () => void go('https://evil.example/again', true));
    expect(screen.queryByText('このページは手順の外です。ふだんのブラウザで開きますか？')).toBeNull();
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('a page outside that has loaded turns the bar red, shows the band, and the last step waits', async () => {
    await openGuide();
    await loaded('https://evil.example/fake-dashboard');
    expect(screen.getByTestId('guide-pill').props.accessibilityLabel).toBe('手順のサイトの外です：evil.example');
    expect(screen.getByText(OUTSIDE_BAND)).toBeTruthy();
    expect(screen.getByTestId('site-registrable').props.children[0]).toBe('evil.example');
    for (let i = 0; i < 5; i++) await act(async () => fireEvent.press(screen.getByText('つぎへ')));
    expect(screen.getByText(BACK_FIRST)).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('APIキーを登録する')));
    expect(mockPush).not.toHaveBeenCalled();
    // Back on the provider's page: the last step goes on.
    await loaded('https://platform.claude.com/settings/keys');
    expect(screen.queryByTestId('guide-band')).toBeNull();
    await act(async () => fireEvent.press(screen.getByText('APIキーを登録する')));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/settings/ai-key', params: { provider: 'claude' } });
  });

  it("A4-M5: a page's own windows only with nothing of the app over it, titled with the provider's domain", async () => {
    const NONE = { site: '', title: '', ok: '', cancel: '' };
    await openGuide();
    // The steps are up from the start: none over them.
    expect(web().pageDialogs).toEqual(NONE);
    await act(async () => fireEvent.press(screen.getByLabelText('閉じる', { includeHiddenElements: true })));
    expect(web().pageDialogs).toEqual({ site: 'claude.com', title: 'claude.com からのメッセージ', ok: 'OK', cancel: 'キャンセル' });
    // The question before a link leaves for the ordinary browser, and the steps again.
    await act(async () => void go('https://evil.example/', true));
    expect(screen.getByText(ASK_OUTSIDE)).toBeTruthy();
    expect(web().pageDialogs).toEqual(NONE);
    await act(async () => fireEvent.press(screen.getByText('やめる')));
    expect(web().pageDialogs).toMatchObject({ site: 'claude.com' });
    // A page outside the provider's hosts says nothing in a window of its own.
    await loaded('https://evil.example/fake-dashboard');
    expect(web().pageDialogs).toEqual(NONE);
  });

  it('a navigation report from another site does not rename the bar; one on the same site does', async () => {
    await openGuide();
    await act(async () => void (web().onNavigationStateChange as Fn)({ url: 'https://evil.example/' }));
    expect(screen.getByTestId('guide-pill').props.accessibilityLabel).toMatch(/^手順のサイトです：/);
    await act(async () => void (web().onNavigationStateChange as Fn)({ url: 'https://platform.claude.com/settings/keys/new' }));
    expect(screen.getByTestId('guide-pill').props.accessibilityLabel).toMatch(/^手順のサイトです：/);
  });

  // The library only reports it (Android, and the iPhone); before, the place of the page stayed white (2026-12-24).
  it.each(['onRenderProcessGone', 'onContentProcessDidTerminate'])('a page whose process has ended (%s): its place says so, and the guide starts again when asked', async (end) => {
    await openGuide();
    const { source } = web();
    await loaded('https://evil.example/fake-dashboard');
    const first = web();
    for (let i = 0; i < 2; i++) {
      // The owner is at the second step, and has put the steps away.
      await act(async () => fireEvent.press(screen.getByText('つぎへ')));
      expect(screen.getByLabelText('前の手順').props.accessibilityState?.disabled).not.toBe(true);
      await act(async () => fireEvent.press(screen.getByLabelText('閉じる', { includeHiddenElements: true })));
      await act(async () => void (web()[end] as Fn)({ nativeEvent: {} }));
      expect(screen.getAllByText('ページを開けませんでした')).toHaveLength(1);
      expect(screen.queryByTestId('webview')).toBeNull();
      const drawn = mockWebProps.length;
      await act(async () => fireEvent.press(screen.getByText('もう一度')));
      expect(mockWebProps.length).toBeGreaterThan(drawn);
      expect(screen.getByTestId('webview')).toBeTruthy();
      expect(screen.queryByText('ページを開けませんでした')).toBeNull();
      // The provider's page the guide starts on, and the bar names it again.
      expect(web().source).toEqual(source);
      expect(screen.getByTestId('guide-pill').props.accessibilityLabel).toMatch(/^手順のサイトです：/);
      // So do its steps: nobody is signed in any more.
      expect(screen.getByLabelText('前の手順').props.accessibilityState?.disabled).toBe(true);
    }
    // What the web view that was taken out still tells is not of the one there now.
    await act(async () => void (first[end] as Fn)({ nativeEvent: {} }));
    expect(screen.getByTestId('webview')).toBeTruthy();
  });
});

describe('R2-L4: no guide is fetched', () => {
  it('opening the guides reads nothing from the network', async () => {
    await openGuide();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
