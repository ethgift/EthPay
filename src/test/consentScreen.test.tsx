/**
 * The first screen of all (the owner's request of 2026-12-25): with no wallet yet, nothing of the first run is reached
 * until the terms of use and the privacy policy have been agreed to, once. The app's own root and its real router, with
 * the real layout of the first-run screens; the wallet is a fixed one, and what is kept goes to a driver of the test's.
 */
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Linking, Text } from 'react-native';

const mockWallet = { status: 'new', accounts: { wallets: [], accounts: [], activeId: null }, backupWalletId: null, setupRound: 0 };
jest.mock('@/wallet/WalletProvider', () => ({ WalletProvider: (p: { children: ReactNode }) => p.children, useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ AuthProvider: (p: { children: ReactNode }) => p.children, useAuthorize: () => async () => true }));
jest.mock('@/wallet/TxRunner', () => ({ TxRunner: () => null }));
jest.mock('@/store/db/database', () => ({ ...jest.requireActual('@/store/db/database'), prepareDatabase: async () => {} }));
jest.mock('@expo-google-fonts/outfit', () => ({ useFonts: () => [true] }));
jest.mock('@/core/guard/protect', () => ({ ...jest.requireActual('@/core/guard/protect'), useAppSwitcherCover: () => {} }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ ToastProvider: (p: { children: ReactNode }) => p.children, useToast: () => ({ show: mockToast }) }));
const mockKept = new Map<string, string>();
let mockFull = false;
jest.mock('@/wallet/appDriver', () => ({
  appDriver: () => ({
    get: (k: string) => mockKept.get(k) ?? null,
    set: (k: string, v: string) => {
      if (mockFull) throw new Error('disk I/O error');
      mockKept.set(k, v);
    },
    delete: (k: string) => void mockKept.delete(k),
  }),
  driverPersists: () => true,
}));

// eslint-disable-next-line import/first
import RootLayout from '@/app/_layout';
// eslint-disable-next-line import/first
import OnboardingLayout from '@/app/(onboarding)/_layout';
// eslint-disable-next-line import/first
import ConsentScreen from '@/app/(onboarding)/consent';
// eslint-disable-next-line import/first
import { CONSENT_PARTS, CONSENT_TICK, CONSENT_VERSION } from '@/core/legal/consent';
// eslint-disable-next-line import/first
import { setLanguage } from '@/i18n';
// eslint-disable-next-line import/first
import { getConsentStore, giveConsent } from '@/wallet/consent';

const opened = Linking.openURL as jest.Mock;
const plain = (name: string) =>
  function Plain() {
    return <Text>{name}</Text>;
  };
const settle = (ms = 800) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const FIRST_RUN = ['welcome', 'import', 'cloud-restore', 'pick-address', 'pin-setup'];

async function start(initialUrl = '/') {
  const app = await renderRouter(
    {
      _layout: RootLayout,
      '(onboarding)/_layout': OnboardingLayout,
      '(onboarding)/consent': ConsentScreen,
      ...Object.fromEntries(FIRST_RUN.map((n) => [`(onboarding)/${n}`, plain(n)])),
      '(onboarding)/backup-ask': plain('backup-ask'),
      '(tabs)/index': plain('HOME'),
      lock: plain('LOCK'),
    } as never,
    { initialUrl },
  );
  await settle();
  return app;
}
const tick = () => screen.getByRole('checkbox', { name: CONSENT_TICK });
const next = () => screen.getByRole('button', { name: 'つぎへ' });
const asked = () => screen.queryByText(CONSENT_PARTS[0].text) !== null;
const kept = () => mockKept.get('consent.v1');

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockToast.mockClear();
  opened.mockReset().mockResolvedValue(true);
  mockFull = false;
  mockWallet.status = 'new';
  getConsentStore().update(() => ({ agreed: 0, at: 0 }));
  mockKept.clear();
});
afterEach(() => {
  jest.restoreAllMocks();
  setLanguage('ja');
});

describe('before the terms and the policy are agreed to', () => {
  it.each(['/', ...FIRST_RUN.map((n) => `/${n}`)])('a start at %s shows the consent, and nothing of the first run', async (url) => {
    await start(url);
    expect(asked()).toBe(true);
    expect(screen.getByText(CONSENT_PARTS[1].text)).toBeTruthy();
    for (const n of FIRST_RUN) expect(screen.queryByText(n)).toBeNull();
  });

  it('a link that comes in while it stands leads nowhere else', async () => {
    const app = await start();
    for (const n of FIRST_RUN) {
      await act(async () => router.push(`/${n}` as never));
      await settle();
      expect([n, app.getPathname(), asked()]).toEqual([n, '/consent', true]);
      expect(screen.queryByText(n)).toBeNull();
    }
  });

  it('what is read, the tick and the button all stand in the part that scrolls, so all are reached at any text size', async () => {
    await start();
    const scrolls = within(screen.getByTestId('screen-scroll'));
    expect(scrolls.getByText(CONSENT_PARTS[1].text)).toBeTruthy();
    expect(scrolls.getByRole('checkbox', { name: CONSENT_TICK })).toBeTruthy();
    expect(scrolls.getByRole('button', { name: 'つぎへ' })).toBeTruthy();
    expect(screen.queryByTestId('screen-footer')).toBeNull();
  });

  it('the button does nothing until the tick is set, and again once it is taken back', async () => {
    await start();
    expect(tick().props.accessibilityState).toEqual({ checked: false });
    await fireEvent.press(next());
    await fireEvent.press(tick());
    expect(tick().props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(tick());
    await fireEvent.press(next());
    await settle();
    expect(asked()).toBe(true);
    expect(kept()).toBeUndefined();
  });

  it('an answer that cannot be written is said, and leads nowhere', async () => {
    await start();
    mockFull = true;
    await fireEvent.press(tick());
    await fireEvent.press(next());
    await settle(100);
    expect(mockToast.mock.calls).toEqual([['保存できませんでした']]);
    expect(asked()).toBe(true);
    mockFull = false;
    await fireEvent.press(next());
    await settle();
    expect(screen.getByText('welcome')).toBeTruthy();
  });
});

describe('once agreed to', () => {
  it('goes on to the welcome screen, whatever the start was, and keeps the version and the time', async () => {
    const app = await start('/import');
    const before = Date.now();
    await fireEvent.press(tick());
    await fireEvent.press(next());
    await settle();
    expect(app.getPathname()).toBe('/welcome');
    expect(asked()).toBe(false);
    const answer = JSON.parse(kept()!) as { agreed: number; at: number };
    expect(answer.agreed).toBe(CONSENT_VERSION);
    expect(answer.at).toBeGreaterThanOrEqual(before);
    // Neither back nor a link brings it up again.
    expect(router.canGoBack()).toBe(false);
    await act(async () => router.push('/consent' as never));
    await settle();
    expect(app.getPathname()).toBe('/welcome');
    // The rest of the first run is open.
    await act(async () => router.push('/import' as never));
    await settle();
    expect(app.getPathname()).toBe('/import');
  });

  it('is not asked at the next start', async () => {
    giveConsent();
    const app = await start();
    expect(app.getPathname()).toBe('/welcome');
    expect(asked()).toBe(false);
  });
});

describe('someone who has a wallet', () => {
  it.each([
    ['locked', 'LOCK'],
    ['unlocked', 'HOME'],
  ])('%s: is never asked, by a link neither', async (status, seen) => {
    mockWallet.status = status;
    await start('/consent');
    expect(asked()).toBe(false);
    expect(screen.getByText(seen)).toBeTruthy();
  });
});

describe('the two pages', () => {
  it.each([
    ['ja', '利用規約', 'https://ethpay.dev/terms/'],
    ['ja', 'プライバシーポリシー', 'https://ethpay.dev/privacy/'],
    ['de', 'Nutzungsbedingungen', 'https://ethpay.dev/en/terms/'],
    ['de', 'Datenschutzerklärung', 'https://ethpay.dev/en/privacy/'],
  ] as const)("%s: %s opens in the phone's own browser", async (language, name, url) => {
    await start();
    await act(async () => setLanguage(language));
    await settle();
    await fireEvent.press(screen.getByRole('link', { name }));
    expect(opened.mock.calls).toEqual([[url]]);
  });

  it('says so when it cannot be opened', async () => {
    opened.mockRejectedValue(new Error('no browser'));
    await start();
    await fireEvent.press(screen.getByRole('link', { name: '利用規約' }));
    await settle(100);
    expect(mockToast.mock.calls).toEqual([['開けませんでした']]);
  });
});
