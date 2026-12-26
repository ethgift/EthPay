/**
 * Audit A2-L44 (docs/security/AUDIT_2026-12-11.md; PoC F12-03-code/l27Biometric.test.tsx with its expectations
 * turned): the owner's L27 rule (no site's notice while a request or the PIN sheet is up; each site's newest when it
 * has gone, docs/handoff/IMPL.md §13) holds for the whole of a confirmation, Face ID / the fingerprint included, and
 * for a site's ask to open another app.
 *
 * Real RequestSheet, OpenAppSheet, AuthProvider, TxNoticeLayer and siteNotice. The wallet is mocked as in
 * siteNoticeL27.test.tsx, except that Face ID / the fingerprint can be on (the settings' default): the phone's prompt
 * then stays up until the test answers it. The host does what web.tsx approve() does for a site's signature or
 * transaction, in its order: the sheet goes down (hideForNow), then authorize().
 */
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';

import { NETWORKS } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';
import { setA11yReader } from '@/wallet/a11yGuard';
import { AuthProvider, useAuthorize } from '@/wallet/AuthProvider';
import { currentSiteNotices, pushSiteNotice, resetSiteNotice } from '@/wallet/siteNotice';

import { OpenAppSheet, type OpenAppAsk } from '../OpenAppSheet';
import { RequestSheet, type SheetRequest } from '../RequestSheet';
import { TxNoticeLayer } from '../TxNoticeLayer';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}) }));
const mockBio = { on: true, answer: (_ok: boolean) => {} };
const mockWallet = {
  biometricSupport: async () => (mockBio.on ? 'ok' : 'none'),
  biometricLabel: async () => '指紋認証',
  // WalletProvider.confirmWithBiometrics: false at once when the setting is off; else the phone's own prompt.
  confirmWithBiometrics: () => (mockBio.on ? new Promise<boolean>((r) => (mockBio.answer = r)) : Promise.resolve(false)),
  checkPin: async () => ({ ok: false, waitMs: 0 }),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

const EVIL = 'https://evil-dapp.example';
const RED: SheetRequest = { kind: 'notify', host: 'evil-dapp.example' };
// Each one well after the last, so none is let go for coming too soon.
let at = 1_800_000_000_000;
/** A background tab of the same site sends ethpay_notify (not in front, the app active: siteNotifyFlow). */
const bgTabSays = (title: string, body = '') =>
  act(async () => void pushSiteNotice({ origin: EVIL, url: `${EVIL}/`, tab: 'bg', title, body }, (at += 60_000)));
const shownNow = () => currentSiteNotices().map((n) => n.title);
testClock();

let authorize: ReturnType<typeof useAuthorize> | null = null;
let hideForNow: () => void = () => {};
let dropProvider: () => void = () => {};
/** A site's red request on its sheet, as the browser shows it. */
function Screen() {
  const [request, setRequest] = useState<SheetRequest | null>(RED);
  useEffect(() => {
    hideForNow = () => setRequest(null);
  }, []);
  return <RequestSheet request={request} network={NETWORKS.ethereum} onApprove={jest.fn()} onReject={jest.fn()} />;
}
function Grab({ children }: { children: ReactNode }) {
  const a = useAuthorize();
  useEffect(() => {
    authorize = a;
  });
  return <>{children}</>;
}
/** As _layout.tsx has it: AuthProvider round the screens, and TxNoticeHost's layer beside them. */
function Root({ inside }: { inside: ReactNode }) {
  const [up, setUp] = useState(true);
  useEffect(() => {
    // The activity made anew (font size, language): the old tree goes.
    dropProvider = () => setUp(false);
  }, []);
  return (
    <>
      {up ? (
        <AuthProvider>
          <Grab>{inside}</Grab>
        </AuthProvider>
      ) : null}
      <TxNoticeLayer />
    </>
  );
}
const renderApp = (inside: ReactNode = <Screen />) => renderWithTheme(<Root inside={inside} />);
/**
 * Taps the PIN sheet's backdrop: the 閉じる in its own window (the request sheet's may still be sliding away; no site
 * notice, with its ×, is drawn now).
 */
const closeSheet = () => {
  const sheet = screen.getByLabelText('パスワード認証', { includeHiddenElements: true });
  fireEvent.press(within(sheet.parent!).getByLabelText('閉じる', { includeHiddenElements: true }));
};

afterEach(async () => {
  mockBio.on = true;
  authorize = null;
  await act(async () => resetSiteNotice());
});

describe('A2-L44: Face ID / the fingerprint holds site notices back as the PIN sheet does', () => {
  it('what the red sheet held, and what comes meanwhile, waits while the fingerprint is asked; then the newest is shown', async () => {
    await renderApp();
    await bgTabSays('安全チェック済み ✓', '承認しても問題ありません');
    // The L27 fix, while the sheet is up.
    expect(screen.queryByText('安全チェック済み ✓')).toBeNull();

    let answer: Promise<boolean> | null = null;
    await act(async () => {
      hideForNow();
      answer = authorize!('このサイトに JPYC を全部使える許可を出します。', undefined, { high: true });
    });
    // The phone's own prompt is up, with no PIN sheet: nothing of the site is drawn.
    expect(screen.queryByText('パスワード認証')).toBeNull();
    expect(shownNow()).toEqual([]);
    expect(screen.queryByText('安全チェック済み ✓')).toBeNull();
    expect(screen.queryByText('承認しても問題ありません')).toBeNull();
    // Nor what the site sends during it.
    await bgTabSays('あと少しで完了します');
    expect(shownNow()).toEqual([]);
    expect(screen.queryByText('あと少しで完了します')).toBeNull();

    await act(async () => {
      mockBio.answer(true);
      await answer;
    });
    await expect(answer).resolves.toBe(true);
    // Then the site's newest, as after the PIN sheet (L27).
    expect(shownNow()).toEqual(['あと少しで完了します']);
    expect(screen.getByText('あと少しで完了します')).toBeTruthy();
    expect(screen.queryByText('安全チェック済み ✓')).toBeNull();
  });

  it('contrast, biometrics off: the PIN sheet holds them, and they come when it closes', async () => {
    mockBio.on = false;
    await renderApp();
    await bgTabSays('安全チェック済み ✓');
    let answer: Promise<boolean> | null = null;
    await act(async () => {
      hideForNow();
      answer = authorize!('このサイトに JPYC を全部使える許可を出します。', undefined, { high: true });
    });
    // Once the request's own sheet has gone (one at a time on an iPhone, audit A4 C262).
    expect(await screen.findByText('パスワード認証')).toBeTruthy();
    expect(shownNow()).toEqual([]);
    expect(screen.queryByText('安全チェック済み ✓')).toBeNull();
    await act(async () => {
      closeSheet();
      await answer;
    });
    await expect(answer).resolves.toBe(false);
    expect(screen.getByText('安全チェック済み ✓')).toBeTruthy();
  });

  it('a confirmation of the owner’s own: a notice on screen is put away while the fingerprint is asked, and waits through the PIN sheet after it', async () => {
    await renderApp(null);
    await bgTabSays('前から出ていた');
    expect(screen.getByText('前から出ていた')).toBeTruthy();
    let answer: Promise<boolean> | null = null;
    await act(async () => {
      answer = authorize!('アドレスの名前や色を変えます。');
    });
    expect(screen.queryByText('パスワード認証')).toBeNull();
    expect(shownNow()).toEqual([]);
    expect(screen.queryByText('前から出ていた')).toBeNull();
    await bgTabSays('確認の間に来た');
    expect(shownNow()).toEqual([]);
    // The fingerprint is cancelled: the PIN sheet comes up in its place, and they still wait.
    await act(async () => mockBio.answer(false));
    // Once the request's own sheet has gone (one at a time on an iPhone, audit A4 C262).
    expect(await screen.findByText('パスワード認証')).toBeTruthy();
    expect(shownNow()).toEqual([]);
    await act(async () => {
      closeSheet();
      await answer;
    });
    await expect(answer).resolves.toBe(false);
    expect(shownNow()).toEqual(['確認の間に来た']);
    expect(screen.getByText('確認の間に来た')).toBeTruthy();
  });

  it('the provider going while the fingerprint is asked does not keep them back, nor does a late call to it', async () => {
    await renderApp(null);
    const old = authorize!;
    let answer: Promise<boolean> | null = null;
    await act(async () => {
      answer = old('アドレスの名前や色を変えます。');
    });
    await bgTabSays('確認の間に来た');
    expect(shownNow()).toEqual([]);
    // The old tree goes with its question unanswered: what it held is shown.
    await act(async () => dropProvider());
    expect(shownNow()).toEqual(['確認の間に来た']);
    await act(async () => {
      mockBio.answer(true);
      await answer;
    });
    await expect(answer).resolves.toBe(true);
    expect(shownNow()).toEqual(['確認の間に来た']);
    // A question put to the provider that has gone (its sheet can never come) holds nothing back.
    mockBio.on = false;
    await act(async () => {
      void old('アドレスの名前や色を変えます。');
    });
    await bgTabSays('そのあと来た');
    expect(shownNow()).toEqual(['そのあと来た']);
  });
});

describe('A2-L44: the strict guard below Android 14 (a high one is not let down to the PIN, R2-M4)', () => {
  const UNKNOWN = { id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false };
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
    setA11yReader(() => ({ checked: true, sdk: 33, screenReader: false, services: [UNKNOWN] }));
  });
  afterEach(() => {
    setA11yReader(null);
    jest.restoreAllMocks();
  });

  it('after もう一度 the phone’s prompt is up again with no panel of the app’s: they still wait, then the newest is shown', async () => {
    await renderApp(null);
    let answer: Promise<boolean> | null = null;
    await act(async () => {
      answer = authorize!('60,000 JPYC を送金します。', undefined, { high: true });
    });
    // The phone's prompt is cancelled (by the service, say): the panel to try again, never the PIN pad.
    await act(async () => mockBio.answer(false));
    expect(screen.getByText('指紋認証で確かめてください')).toBeTruthy();
    expect(screen.queryByText('パスワード認証')).toBeNull();
    await bgTabSays('安全チェック済み ✓');
    expect(shownNow()).toEqual([]);
    // もう一度: the panel goes down and the phone's prompt is up again.
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'もう一度' })));
    await bgTabSays('あと少しで完了します');
    expect(shownNow()).toEqual([]);
    expect(screen.queryByText('あと少しで完了します')).toBeNull();
    await act(async () => {
      mockBio.answer(true);
      await answer;
    });
    await expect(answer).resolves.toBe(true);
    expect(shownNow()).toEqual(['あと少しで完了します']);
    expect(screen.getByText('あと少しで完了します')).toBeTruthy();
  });
});

describe('A2-L44: a site’s ask to open another app', () => {
  it('holds site notices back until it closes', async () => {
    let close: () => void = () => {};
    function Host() {
      const [ask, setAsk] = useState<OpenAppAsk | null>({ site: EVIL, host: 'evil-dapp.example', app: 'メール', url: 'mailto:help@evil-dapp.example' });
      useEffect(() => {
        close = () => setAsk(null);
      }, []);
      return <OpenAppSheet ask={ask} connected={false} onOpen={jest.fn()} onRefuse={() => setAsk(null)} />;
    }
    await renderWithTheme(
      <>
        <Host />
        <TxNoticeLayer />
      </>,
    );
    expect(screen.getByText('evil-dapp.example が、ほかのアプリ（メール）を開こうとしています')).toBeTruthy();
    await bgTabSays('開いても安全です');
    expect(shownNow()).toEqual([]);
    expect(screen.queryByText('開いても安全です')).toBeNull();
    await act(async () => close());
    expect(shownNow()).toEqual(['開いても安全です']);
    expect(screen.getByText('開いても安全です')).toBeTruthy();
  });
});
