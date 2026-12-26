/**
 * Audit A2-L29 (docs/security/AUDIT_2026-12-11.md): the lock screen did not hold sites' notices back. What an
 * unanswered request sheet held (audit L27) was let out as the wallet locked, onto the lock screen beside the PIN pad,
 * for a full 6 s; one up when the wallet locked stayed there; and one tapped there opened the site right after the
 * unlock, as if it were the unlock's next step. Now the lock screen, the change-PIN screen and the first-run PIN screen
 * hold site notices back as the PIN sheet does: they wait, and come once the screen has gone. A site's notice tapped
 * while the wallet is locked opens nothing, then or after the unlock; the phone's own notification still leads on.
 * D109: what is on screen or held when the wallet locks is dropped (told by lockSignal, before the status flips): it
 * comes neither on the lock screen nor after the unlock, and stays in the history (siteNoticeLog).
 *
 * Adapted from docs/security/poc/2026-12-11/tests/F00-05-code/siteNoticeOnLock.test.tsx. Real answerSiteNotify,
 * siteNotice, RequestSheet, AuthProvider (the PIN sheet), LockScreen, ChangePinScreen, PinSetupScreen and
 * TxNoticeHost / TxNoticeLayer; of the main actors only the wallet is a mock (the router, screen capture, the phone's
 * notifications, the activity and a few stores are stubbed too). In the app, expo-router's Stack.Protected takes a
 * guarded screen's body away in the render where the status flips (/web and its sheet, the settings), and /lock comes a
 * commit later, once its redirect has run. Most cases swap the screen for the lock screen in one render; the 'gap'
 * phase is the commit in between: the wallet locked, the screen gone, the lock screen not up yet.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect, useState } from 'react';

import PinSetupScreen from '@/app/(onboarding)/pin-setup';
import LockScreen from '@/app/lock';
import ChangePinScreen from '@/app/settings/pin';
import { RequestSheet } from '@/components/browser/RequestSheet';
import { ToastProvider } from '@/components/motion/Toast';
import type { TxRecord } from '@/core/activity/activity';
import { NETWORKS } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';
import { AuthProvider, useAuthorize } from '@/wallet/AuthProvider';
import { browserTabs } from '@/wallet/browserTabs';
import { tellLocked, tellOpened } from '@/wallet/lockSignal';
import type { PhoneTap } from '@/wallet/phoneNotice';
import { currentSiteNotices, openSite, resetSiteNotice, SITE_NOTICE_STAYS } from '@/wallet/siteNotice';
import { getNoticeLogStore, resetNoticeLog } from '@/wallet/siteNoticeLog';
import { answerSiteNotify, resetSiteNotifyFlow } from '@/wallet/siteNotifyFlow';
import { allowSite, getSiteTimersStore, resetSiteNotifyState } from '@/wallet/siteNotifyState';
import { TxNoticeHost } from '@/wallet/TxNoticeHost';
import { resetTxNotice } from '@/wallet/txNotice';

jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
const mockRecords: TxRecord[] = [];
jest.mock('@/wallet/txActivity', () => ({
  useActivity: () => [],
  getActivityStore: () => ({ get: () => mockRecords }),
  onTxEnded: () => () => {},
  checkAll: async () => {},
}));
// The phone's own notification, tapped: TxNoticeHost's listener.
let mockPhoneTap: (tap: PhoneTap) => void = () => {};
jest.mock('@/wallet/phoneNotice', () => ({
  ...jest.requireActual('@/wallet/phoneNotice'),
  askToNotify: () => {},
  watchInBackground: () => {},
  onPhoneNoticeTapped: (listener: (tap: PhoneTap) => void) => {
    mockPhoneTap = listener;
    return () => {};
  },
  cancelSiteTimer: async () => {},
  dismissSiteTimers: async () => {},
  allowedByPhone: async () => true,
}));
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true, dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter, usePreventRemove: jest.fn() }));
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
const mockWallet = {
  status: 'unlocked' as 'unlocked' | 'locked' | 'new',
  lockReason: null,
  biometricsOn: () => false,
  waitMs: async () => 0,
  lockCount: () => 0,
  unlockWithBiometrics: async () => ({ ok: false }),
  unlockWithPin: async () => ({ ok: false, reason: 'wrong', waitMs: 0 }),
  checkPin: async () => ({ ok: false, waitMs: 0 }),
  changePin: async () => {},
  hasPending: () => true,
  finishSetup: async () => ({ ok: true, commit: () => true }),
  confirmWithBiometrics: async () => false,
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

const SITE = 'https://chat.example';
const HOST = 'chat.example';
const PAGE = `${SITE}/room/3`;
const T0 = 1_800_000_000_000;
const TITLE = 'ルームの再確認';
const BODY = 'ロック解除後に押して続けてください';

/** 'gap': the wallet has locked and its screen has gone, but the lock screen is not up yet (a commit, in the app). */
type Phase = 'home' | 'request' | 'change-pin' | 'pin-setup' | 'gap' | 'locked';
const statusOf = (p: Phase) => (p === 'locked' || p === 'gap' ? 'locked' : p === 'pin-setup' ? 'new' : 'unlocked');
let setPhase: (p: Phase) => void = () => {};
/** The wallet's status, then the screen the Stack shows for it, in one render. */
const go = (p: Phase) => {
  // As WalletProvider does: the lock is told (lockSignal) before the status flips; the opening as it opens.
  if (statusOf(p) === 'locked' && mockWallet.status !== 'locked') tellLocked();
  if (statusOf(p) !== 'locked') tellOpened();
  mockWallet.status = statusOf(p);
  setPhase(p);
};
let authorize: (prompt: string) => Promise<boolean> = async () => false;

function Grab() {
  const a = useAuthorize();
  useEffect(() => {
    authorize = a;
  });
  return null;
}

/**
 * The app's root (_layout.tsx): the screen the Stack shows, inside the PIN sheet's provider, and TxNoticeHost beside
 * it. go('locked') swaps the screen for the lock screen in one render; go('gap') first only takes the screen away, as
 * expo-router does for one commit before /lock comes.
 */
function App({ start }: { start: Phase }) {
  const [phase, set] = useState<Phase>(start);
  useEffect(() => {
    setPhase = set;
  }, []);
  return (
    <ToastProvider>
      <AuthProvider>
        <Grab />
        {phase === 'request' ? (
          // web.tsx's sheet for a request the owner has not answered yet (any kind holds site notices: audit L27).
          <RequestSheet request={{ kind: 'switch-chain', host: HOST, to: NETWORKS.polygon }} network={NETWORKS.ethereum} onApprove={jest.fn()} onReject={jest.fn()} />
        ) : phase === 'change-pin' ? (
          <ChangePinScreen />
        ) : phase === 'pin-setup' ? (
          <PinSetupScreen />
        ) : phase === 'locked' ? (
          <LockScreen />
        ) : null}
      </AuthProvider>
      <TxNoticeHost />
    </ToastProvider>
  );
}

/** Opens the app on `p`'s screen, with the wallet's status for it. */
const launch = (p: Phase) => {
  mockWallet.status = statusOf(p);
  return renderWithTheme(<App start={p} />);
};
/** A background tab of the site calls ethpay_notify, as web.tsx passes it on. */
const speak = (now = T0) =>
  answerSiteNotify({ origin: SITE, page: PAGE, tab: 't-back', call: 'notice', param: { title: TITLE, body: BODY }, inFront: false, appActive: true, now });
/** The site's notice is drawn somewhere (the root's layer, or a sheet's own). */
const drawn = () => screen.queryAllByText(TITLE).length > 0;

beforeEach(() => {
  jest.useFakeTimers();
  resetSiteNotice();
  resetSiteNotifyFlow();
  resetSiteNotifyState();
  resetTxNotice();
  browserTabs.clear();
  mockRouter.push.mockClear();
  mockRecords.length = 0;
  resetNoticeLog();
  allowSite(SITE, T0);
});
afterEach(() => {
  // What is held, and by whom, is kept at the module's level.
  resetSiteNotice();
  // The app's store outlives a case (one memory driver for the file): no site timer is left for the next.
  getSiteTimersStore().update(() => []);
  jest.useRealTimers();
  tellOpened();
});
/** The site's notice is in the history (the settings' お知らせの履歴). */
const logged = () => getNoticeLogStore().get().some((x) => x.title === TITLE);

describe('A2-L29: no site notice on the lock screen or the PIN screens', () => {
  it('what an unanswered request sheet held is not let out onto the lock screen as the wallet locks, nor after the unlock: it is only in the history (D109)', async () => {
    await launch('request');
    let a: unknown;
    await act(async () => {
      a = await speak();
    });
    expect(a).toEqual({ result: { shown: true } });
    expect(currentSiteNotices()).toEqual([]);

    // The wallet locks (auto-lock on return, 「すぐ」, a clock change): /web and its sheet go, /lock comes.
    await act(async () => go('locked'));
    await act(async () => {});
    expect(screen.getByText('EthPay のパスコード')).toBeTruthy(); // the real lock screen's PIN pad
    expect(drawn()).toBe(false);
    expect(screen.queryByText(BODY)).toBeNull();
    expect(screen.queryByTestId(`site-notice-${HOST}`)).toBeNull();
    expect(currentSiteNotices()).toEqual([]);
    // However long the lock screen stays up.
    await act(async () => void jest.advanceTimersByTime(SITE_NOTICE_STAYS * 2));
    expect(drawn()).toBe(false);

    // Unlocked: dropped at the lock, it does not come (D109); it is in the history.
    await act(async () => go('home'));
    await act(async () => void jest.advanceTimersByTime(100));
    expect(drawn()).toBe(false);
    expect(currentSiteNotices()).toEqual([]);
    expect(logged()).toBe(true);
    // The next one the site sends after the unlock comes as usual.
    await act(async () => void (await speak(T0 + 60_000)));
    expect(drawn()).toBe(true);
  });

  it('a notice up when the wallet locks leaves the screen, and does not come back after the unlock (D109)', async () => {
    await launch('home');
    await act(async () => void (await speak()));
    expect(drawn()).toBe(true);
    await act(async () => void jest.advanceTimersByTime(2_000));

    await act(async () => go('locked'));
    await act(async () => {});
    expect(screen.getByText('EthPay のパスコード')).toBeTruthy();
    expect(drawn()).toBe(false);
    expect(currentSiteNotices()).toEqual([]);

    await act(async () => go('home'));
    expect(drawn()).toBe(false);
    expect(currentSiteNotices()).toEqual([]);
    expect(logged()).toBe(true);
  });

  it('a notice that comes while the lock screen is up waits for the unlock', async () => {
    await launch('locked');
    await act(async () => {});
    let a: unknown;
    await act(async () => {
      a = await speak();
    });
    expect(a).toEqual({ result: { shown: true } });
    expect(drawn()).toBe(false);
    expect(currentSiteNotices()).toEqual([]);

    await act(async () => go('home'));
    expect(drawn()).toBe(true);
  });

  it.each([
    ['the change-PIN screen', 'change-pin', '新しいパスコード'],
    ['the first-run PIN screen', 'pin-setup', 'EthPay のパスコードを決めてください'],
  ] as const)('%s holds site notices back until it has gone', async (_name, phase, title) => {
    await launch(phase);
    expect(screen.getByText(title)).toBeTruthy();
    await act(async () => void (await speak()));
    expect(drawn()).toBe(false);
    expect(currentSiteNotices()).toEqual([]);

    await act(async () => go('home'));
    expect(drawn()).toBe(true);
  });

  it.each([
    ['in the same render', true],
    ['after the lock screen is up', false],
  ])('the PIN sheet closing as the wallet locks (%s) does not let what it held out onto the lock screen', async (_when, together) => {
    await launch('home');
    let answer: Promise<boolean> | null = null;
    await act(async () => {
      answer = authorize('サイトの依頼を確認します。');
    });
    expect(screen.getByText('サイトの依頼を確認します。')).toBeTruthy();
    await act(async () => void (await speak()));
    expect(currentSiteNotices()).toEqual([]);

    // The sheet goes as the wallet locks (audit A2-L17 has the lock close it; here its scrim does): its holding ends in
    // the same render as the lock screen's begins, or once the lock screen is up.
    const closeSheet = () => fireEvent.press(screen.getByLabelText('閉じる', { includeHiddenElements: true }));
    if (together) {
      await act(async () => {
        closeSheet();
        go('locked');
      });
    } else {
      await act(async () => go('locked'));
      await act(async () => closeSheet());
    }
    await act(async () => {});
    await expect(answer).resolves.toBe(false);
    expect(screen.getByText('EthPay のパスコード')).toBeTruthy();
    expect(drawn()).toBe(false);
    expect(currentSiteNotices()).toEqual([]);

    await act(async () => go('home'));
    expect(drawn()).toBe(false);
    expect(logged()).toBe(true);
  });

  it('what the request sheet held is not let out in the commit before the lock screen comes, nor after the unlock (D109)', async () => {
    await launch('request');
    await act(async () => void (await speak()));
    expect(currentSiteNotices()).toEqual([]);
    const before = browserTabs.get();

    // The lock is told, then the status flips and the sheet goes with its screen; the lock screen comes a commit later.
    await act(async () => go('gap'));
    expect(drawn()).toBe(false);
    expect(currentSiteNotices()).toEqual([]);

    await act(async () => go('locked'));
    await act(async () => {});
    expect(screen.getByText('EthPay のパスコード')).toBeTruthy();
    expect(drawn()).toBe(false);
    await act(async () => void jest.advanceTimersByTime(SITE_NOTICE_STAYS * 2));

    await act(async () => go('home'));
    await act(async () => void jest.advanceTimersByTime(600));
    expect(drawn()).toBe(false);
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(browserTabs.get()).toBe(before);
    expect(logged()).toBe(true);
  });

  it('one handed over after the lock, before the lock screen is drawn, is not shown then or after the unlock (D109, device check 2026-12-13)', async () => {
    await launch('home');
    // Auto-lock 「すぐ」: the wallet locks as the app goes; the page's call comes in as the app comes back.
    await act(async () => go('gap'));
    let a: unknown;
    await act(async () => {
      a = await speak();
    });
    expect(a).toEqual({ result: { shown: false } });
    expect(drawn()).toBe(false);
    expect(currentSiteNotices()).toEqual([]);
    await act(async () => go('locked'));
    await act(async () => go('home'));
    await act(async () => void jest.advanceTimersByTime(600));
    expect(drawn()).toBe(false);
  });

  it('after the unlock, a notice shows as before', async () => {
    await launch('home');
    await act(async () => go('gap'));
    await act(async () => go('locked'));
    await act(async () => go('home'));
    let a: unknown;
    await act(async () => {
      a = await speak();
    });
    expect(a).toEqual({ result: { shown: true } });
    expect(drawn()).toBe(true);
  });

  it('a site’s notice tapped while the wallet is locked opens nothing after the unlock', async () => {
    await launch('locked');
    await act(async () => {});
    const before = browserTabs.get();
    // As a tap on a site's notice does (TxNoticeLayer): with the browser gone, the app's root is the way to the page.
    await act(async () => openSite({ url: PAGE, tab: 't-back' }));
    expect(mockRouter.push).not.toHaveBeenCalled();

    // Unlocked, and past the moment a held tap is followed (TxNoticeHost SETTLE = 500 ms).
    await act(async () => go('home'));
    await act(async () => void jest.advanceTimersByTime(600));
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(browserTabs.get()).toBe(before);

    // Tapped while the wallet is open, it brings the page up as before.
    await act(async () => openSite({ url: PAGE, tab: 't-back' }));
    expect(mockRouter.push).toHaveBeenCalledWith('/web');
    expect(browserTabs.get().tabs.map((t) => t.url)).toEqual([PAGE]);
  });

  it('the phone’s own notification tapped while locked still leads on after the unlock', async () => {
    mockRecords.push({ id: 'tx-1' } as TxRecord);
    await launch('locked');
    await act(async () => {});
    await act(async () => mockPhoneTap({ tx: 'tx-1' }));
    expect(mockRouter.push).not.toHaveBeenCalled();

    await act(async () => go('home'));
    await act(async () => void jest.advanceTimersByTime(600));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/history', params: { tx: 'tx-1' } });
  });

  it('a site timer’s phone notification tapped while locked still brings its page up after the unlock', async () => {
    // A notification this app set for the site, shown a minute ago (docs/SITE_NOTIFY.md). Its tap waits for the unlock,
    // then goes through the root's opener, the one that now opens nothing while locked: it still leads to the page.
    getSiteTimersStore().update(() => [
      { id: 'timer-1', origin: SITE, tag: 'return', at: Date.now() - 60_000, title: '復帰の時刻です', body: 'ルーム 3', url: PAGE, v: 2 },
    ]);
    await launch('locked');
    await act(async () => {});
    await act(async () => mockPhoneTap({ timer: 'timer-1' }));
    expect(mockRouter.push).not.toHaveBeenCalled();

    await act(async () => go('home'));
    await act(async () => void jest.advanceTimersByTime(600));
    expect(mockRouter.push).toHaveBeenCalledWith('/web');
    expect(browserTabs.get().tabs.map((t) => t.url)).toEqual([PAGE]);
  });
});
