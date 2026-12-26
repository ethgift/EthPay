/**
 * docs/DEVICE_LOCK.md 3 (the owner, 2026-12-26): the rows of the lock in Settings, the question before パスコードを変える, and
 * that screen's choice of what opens EthPay.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import SettingsScreen from '@/app/(tabs)/settings';
import PasscodeWayScreen from '@/app/settings/passcode-way';
import { phone } from '@/test/phoneKeys';
import { renderWithTheme } from '@/test/render';
import { beginPasscodeVisit, clearGrants, grant, inPasscodeVisit, NotAuthorized, type Guarded } from '@/wallet/authGate';

jest.mock('@/core/vault/secureStorage', () => jest.requireActual('@/test/phoneKeys'));
jest.mock('@/core/guard/screenLock', () => jest.requireActual('@/test/phoneKeys'));
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
/** What useFocusEffect was given last, to bring the screen back in front. */
let mockFocus: () => void | (() => void) = () => {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  Link: 'Link',
  useFocusEffect: (f: () => void | (() => void)) => {
    mockFocus = f;
    (jest.requireActual('react') as typeof import('react')).useEffect(() => f(), [f]);
  },
  usePathname: () => '/settings',
}));
jest.mock('@/wallet/aiKeys', () => ({ useMaskedAiKeys: () => ({}) }));
jest.mock('@/wallet/lockSettings', () => ({ ...jest.requireActual('@/wallet/lockSettings'), takeAutoLockNotice: () => null, useAutoLockSeconds: () => 60 }));
jest.mock('@/wallet/protectedStores', () => ({
  ...jest.requireActual('@/wallet/protectedStores'),
  getSiteAuthStore: () => ({ get: () => 'large', subscribe: () => () => {} }),
}));
const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => mockToast }));
const mockWallet = {
  mode: 'device' as 'device' | 'app',
  biometricSupport: async () => 'ok',
  biometricLabel: async () => 'Face ID',
  passcodeOff: jest.fn(async (): Promise<string> => 'ok'),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAskPin = jest.fn(async () => false);
let mockYes = true;
/** As the real one: a yes leaves a leave for what it was asked for. */
const mockAuthorize = jest.fn(async (_prompt: string, action?: Guarded, _opts?: object) => {
  if (mockYes && action) grant(action);
  return mockYes;
});
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize, useAskPin: () => mockAskPin }));

const heard = new Set<(s: AppStateStatus) => void>();
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
const PHONE = 'スマホのパスコードと同じ';
const OWN = 'アプリ専用のパスコード';
const way = (name: string) => screen.getByRole('radio', { name: new RegExp(`^${name}`) });
const press = async (name: string) => {
  await act(async () => void fireEvent.press(way(name)));
  await settle();
};
const send = (s: AppStateStatus) => act(async () => heard.forEach((f) => f(s)));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, f: (s: AppStateStatus) => void) => {
    if (type === 'change') heard.add(f);
    return { remove: () => void heard.delete(f) };
  }) as never);
  phone.reset();
  clearGrants();
  mockYes = true;
  mockWallet.mode = 'device';
});

describe('the rows in Settings', () => {
  const draw = async () => {
    await renderWithTheme(<SettingsScreen />);
    await settle();
  };
  const row = async () => {
    await act(async () => void fireEvent.press(screen.getByText('パスコードを変える')));
    await settle();
  };

  it.each(['device', 'app'] as const)('no switch, and パスコードを変える with either lock: %s', async (mode) => {
    mockWallet.mode = mode;
    await draw();
    expect(screen.queryByText(OWN)).toBeNull();
    expect(screen.getByText('パスコードを変える')).toBeTruthy();
    // Face ID apart only beside a passcode of the app's own.
    expect(screen.queryByText('Face ID') !== null).toBe(mode === 'app');
  });

  it('asks who it is, and only then goes on', async () => {
    await draw();
    mockYes = false;
    await row();
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).not.toHaveBeenCalled();
    mockYes = true;
    await row();
    expect(mockRouter.push.mock.calls).toEqual([['/settings/passcode-way']]);
  });

  it('two presses are one question', async () => {
    let answer: (ok: boolean) => void = () => {};
    mockAuthorize.mockImplementationOnce(() => new Promise((r) => void (answer = r)));
    await draw();
    await row();
    await row();
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    await act(async () => answer(false));
  });
});

describe('パスコードを変える', () => {
  const draw = async ({ asked = true } = {}) => {
    if (asked) grant('passcode.open');
    await renderWithTheme(<PasscodeWayScreen />);
    await settle();
  };

  it('from Settings: not asked again, and the leave is for that visit alone', async () => {
    await draw();
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(way(PHONE)).toBeTruthy();
    expect(inPasscodeVisit()).toBe(true);
    await screen.unmount();
    expect(inPasscodeVisit()).toBe(false);
    expect(beginPasscodeVisit()).toBeNull();
  });

  it('arrived at in any other way: nothing is shown before the answer, and a no closes it', async () => {
    let answer: () => void = () => {};
    mockAuthorize.mockImplementationOnce(
      () =>
        new Promise((r) => {
          answer = () => {
            grant('passcode.open');
            r(true);
          };
        }),
    );
    await draw({ asked: false });
    expect(screen.queryByRole('radio')).toBeNull();
    await act(async () => answer());
    expect(way(PHONE)).toBeTruthy();
    await screen.unmount();

    mockYes = false;
    await draw({ asked: false });
    expect(screen.queryByRole('radio')).toBeNull();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    await screen.unmount();
    mockRouter.canGoBack.mockReturnValueOnce(false);
    await draw({ asked: false });
    expect(mockRouter.replace).toHaveBeenCalledWith('/settings');
  });

  it('the app is left: the screen closes, and what is over it closes it when it is back', async () => {
    await draw();
    await send('inactive');
    expect(way(PHONE)).toBeTruthy();
    await send('background');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(inPasscodeVisit()).toBe(false);
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    await screen.unmount();

    mockRouter.back.mockClear();
    await draw();
    // Another screen comes over this one.
    const blur = mockFocus();
    if (blur) blur();
    await send('background');
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(screen.queryByRole('radio')).toBeNull();
    await act(async () => void mockFocus());
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('with the phone’s lock: that one is chosen, and the other leads to its screen', async () => {
    await draw();
    expect(way(PHONE)).toBeChecked();
    expect(way(OWN)).not.toBeChecked();
    expect(screen.queryByText('設定済み')).toBeNull();
    await press(PHONE);
    expect(mockWallet.passcodeOff).not.toHaveBeenCalled();
    await press(OWN);
    expect(mockRouter.push.mock.calls).toEqual([['/settings/passcode']]);
  });

  it('with a passcode of its own: said to be set, no digits, and it leads to the change', async () => {
    mockWallet.mode = 'app';
    await draw();
    expect(way(OWN)).toBeChecked();
    expect(screen.getByText('設定済み')).toBeTruthy();
    expect(screen.queryByText(/\d/)).toBeNull();
    await press(OWN);
    expect(mockRouter.push.mock.calls).toEqual([['/settings/pin']]);
  });

  it('back to the phone’s lock: asked at the door alone', async () => {
    mockWallet.mode = 'app';
    await draw();
    expect(screen.getByText('スマホを開ける人は、EthPay も開けます。')).toBeTruthy();
    await press(PHONE);
    expect(mockWallet.passcodeOff).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockAskPin).not.toHaveBeenCalled();
    mockWallet.passcodeOff.mockResolvedValueOnce('failed');
    await press(PHONE);
    expect(mockToast.show).toHaveBeenCalledWith('できませんでした');
  });

  it('after the minute it asks once more; a no changes nothing', async () => {
    mockWallet.mode = 'app';
    await draw();
    mockWallet.passcodeOff.mockRejectedValueOnce(new NotAuthorized('passcode.off'));
    await press(PHONE);
    expect(mockAuthorize.mock.calls).toEqual([['アプリ専用のパスコードをやめます。', 'passcode.off', { sheetFirst: true }]]);
    expect(mockWallet.passcodeOff).toHaveBeenCalledTimes(2);
    mockWallet.passcodeOff.mockRejectedValueOnce(new NotAuthorized('passcode.off'));
    mockYes = false;
    await press(PHONE);
    expect(mockWallet.passcodeOff).toHaveBeenCalledTimes(3);
    expect(mockToast.show).not.toHaveBeenCalled();
  });

  it('under the red band it cannot be done, and the sheet says why', async () => {
    mockWallet.mode = 'app';
    await draw();
    mockWallet.passcodeOff.mockResolvedValueOnce('strict');
    await press(PHONE);
    expect(mockAskPin).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('without a screen lock on the phone it cannot be chosen, and says what to do first', async () => {
    mockWallet.mode = 'app';
    phone.lock = 'none';
    await draw();
    expect(screen.getByText('先に、スマホの画面ロックを決めてください。')).toBeTruthy();
    expect(screen.queryByText('スマホを開ける人は、EthPay も開けます。')).toBeNull();
    expect(way(PHONE)).toBeDisabled();
    await press(PHONE);
    expect(mockWallet.passcodeOff).not.toHaveBeenCalled();
  });
});
