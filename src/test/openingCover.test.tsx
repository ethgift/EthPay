/**
 * The cover between the lock screen and the home screen's first frame (the owner's report of 2026-12-17: a black screen
 * for 10 to 20 seconds after the PIN on a slow phone). Raised by the lock screen as it opens the wallet, gone when the
 * home screen has drawn (homeMajorPage.test.tsx), or after MAX_COVER_MS whatever happens. The lock screen also reads
 * the home screen's list of major tokens while it waits for the PIN.
 *
 * 2026-12-18 (the owner asked whether 1-2 s could be shorter): the wallet opens as soon as the vault accepts the PIN
 * (audit A2-L36's first fix), and the done ring plays on the cover while the home screen is drawn under it.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import LockScreen from '@/app/lock';
import { OpeningCover } from '@/components/wallet/OpeningCover';
import { forgetMajorTokens, majorTokensIfRead } from '@/core/tokens/majorList';
import { renderWithTheme } from '@/test/render';
import { MAX_COVER_MS, openingCover, RING_MS } from '@/wallet/openingCover';

// The lock screen with the wallet replaced: every PIN is right, and the test says whether the wallet then opens.
const mockOpens = { value: true, coverAtCommit: null as boolean | null };
const mockCommit = jest.fn(() => {
  mockOpens.coverAtCommit = openingCover.get();
  return mockOpens.value;
});
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn() }) }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({
    biometricsOn: () => false,
    waitMs: async () => 0,
    unlockWithBiometrics: async () => ({ ok: false }),
    unlockWithPin: async () => ({ ok: true, commit: mockCommit }),
    lockCount: () => 0,
    lockReason: null,
  }),
}));

afterEach(() => {
  openingCover.drop();
  jest.useRealTimers();
});

describe('the cover', () => {
  it('stands from the raise until the drop, and tells who listens', () => {
    const seen: boolean[] = [];
    const stop = openingCover.subscribe(() => seen.push(openingCover.get()));
    expect(openingCover.get()).toBe(false);
    openingCover.raise();
    openingCover.raise();
    expect(openingCover.get()).toBe(true);
    openingCover.drop();
    openingCover.drop();
    expect(openingCover.get()).toBe(false);
    stop();
    expect(seen).toEqual([true, false]);
  });

  it("shows the app on the lock screen's ground, saying it is opening, and nothing of the wallet", async () => {
    openingCover.raise();
    await renderWithTheme(<OpeningCover />);
    expect(screen.getByLabelText('開いています')).toBeTruthy();
    expect(screen.getByTestId('opening-cover')).toBeTruthy();
    expect(screen.getByTestId('opening-cover-gem')).toBeTruthy();
    expect(screen.queryByTestId('opening-cover-ring')).toBeNull();
  });

  it('plays the done ring when raised with it (opened with the PIN)', async () => {
    openingCover.raise({ ring: true });
    expect(openingCover.ring()).toBe(true);
    await renderWithTheme(<OpeningCover />);
    expect(screen.getByTestId('opening-cover-ring')).toBeTruthy();
    expect(screen.getByLabelText('確認しました')).toBeTruthy();
  });

  it('goes as soon as the home screen has drawn when raised without the ring', () => {
    openingCover.raise();
    expect(openingCover.ring()).toBe(false);
    openingCover.homeDrawn();
    expect(openingCover.get()).toBe(false);
  });

  it('does nothing when the home screen draws with no cover up', () => {
    const seen: boolean[] = [];
    const stop = openingCover.subscribe(() => seen.push(openingCover.get()));
    openingCover.homeDrawn();
    stop();
    expect(seen).toEqual([]);
  });
});

describe('the lock screen', () => {
  async function unlock() {
    // A test PIN, not an easy one.
    for (const d of '583920') {
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: d }));
      });
    }
    // The pad's short wait (50 ms) and the check: the wallet opens then, with no ring before it.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });
  }

  beforeEach(() => {
    mockCommit.mockClear();
    mockOpens.coverAtCommit = null;
  });

  it('opens the wallet as soon as the PIN is accepted, under the cover with the done ring', async () => {
    mockOpens.value = true;
    await renderWithTheme(<LockScreen />);
    await unlock();
    expect(mockCommit).toHaveBeenCalledTimes(1);
    expect(mockOpens.coverAtCommit).toBe(true);
    expect(openingCover.get()).toBe(true);
    expect(openingCover.ring()).toBe(true);
    // The pad does not play a ring of its own, nor open the wallet a second time after it.
    expect(screen.queryByLabelText('確認しました')).toBeNull();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 800));
    });
    expect(mockCommit).toHaveBeenCalledTimes(1);
  });

  it('takes it away and starts the pad over when the wallet did not open (it locked meanwhile)', async () => {
    mockOpens.value = false;
    await renderWithTheme(<LockScreen />);
    await unlock();
    expect(mockCommit).toHaveBeenCalledTimes(1);
    expect(openingCover.get()).toBe(false);
    // The pad is back, empty and with no wait: the PIN can be typed again.
    expect(screen.getByLabelText('6桁のうち0桁入力済み')).toBeTruthy();
    expect(screen.queryByText('番号がちがいます')).toBeNull();
  });

  it("reads the major tokens' list while it waits for the PIN", async () => {
    forgetMajorTokens();
    await renderWithTheme(<LockScreen />);
    expect(majorTokensIfRead('ethereum')).toBeNull();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 2000));
    });
    expect(majorTokensIfRead('ethereum')).not.toBeNull();
  });
});

// Last: fake timers.
it('stays, once the home screen has drawn, until the done ring has played whole', () => {
  jest.useFakeTimers();
  openingCover.raise({ ring: true });
  jest.advanceTimersByTime(200);
  openingCover.homeDrawn();
  expect(openingCover.get()).toBe(true);
  jest.advanceTimersByTime(RING_MS - 200 - 1);
  expect(openingCover.get()).toBe(true);
  jest.advanceTimersByTime(1);
  expect(openingCover.get()).toBe(false);
});

it('goes at once when the home screen draws after the ring has played', () => {
  jest.useFakeTimers();
  openingCover.raise({ ring: true });
  jest.advanceTimersByTime(RING_MS + 300);
  expect(openingCover.get()).toBe(true);
  openingCover.homeDrawn();
  expect(openingCover.get()).toBe(false);
});

it('never stands longer than MAX_COVER_MS', () => {
  jest.useFakeTimers();
  openingCover.raise();
  jest.advanceTimersByTime(MAX_COVER_MS - 1);
  expect(openingCover.get()).toBe(true);
  jest.advanceTimersByTime(1);
  expect(openingCover.get()).toBe(false);
});
