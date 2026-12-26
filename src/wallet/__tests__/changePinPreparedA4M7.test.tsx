/**
 * Audit A4-M7: someone who borrows the phone puts a new PIN of their own in 暗証番号の変更 twice and hands the phone back
 * at 「いまのパスコード」. The owner, thinking the app asks for the PIN, types it, and the other person's PIN is set. The last
 * step now says what typing the PIN does, and the prepared number is let go when the app is left.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import ChangePinScreen from '@/app/settings/pin';
import { renderWithTheme } from '@/test/render';

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter, usePreventRemove: jest.fn() }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = { checkPin: jest.fn(async () => ({ ok: true })), changePin: jest.fn(async () => {}) };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

const heard = new Set<(s: AppStateStatus) => void>();
jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, f: (s: AppStateStatus) => void) => {
  if (type === 'change') heard.add(f);
  return { remove: () => void heard.delete(f) };
}) as never);

const OWNER = '482913';
const THEIRS = '730561';
const SAYS = 'パスコードを変えます。';

beforeEach(() => {
  jest.clearAllMocks();
  mockWallet.checkPin.mockImplementation(async () => ({ ok: true }));
  mockWallet.changePin.mockImplementation(async () => {});
});

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function enter(pin: string) {
  for (const d of pin) await act(async () => void fireEvent.press(screen.getByRole('button', { name: d })));
  await wait(80);
}
const leave = (s: AppStateStatus) => act(async () => heard.forEach((f) => f(s)));

/** The other person's part, up to the step the owner is handed. */
async function prepare() {
  await renderWithTheme(<ChangePinScreen />);
  expect(screen.queryByText(SAYS)).toBeNull();
  await enter(THEIRS);
  await enter(THEIRS);
  expect(screen.getByText('いまのパスコード')).toBeTruthy();
}

it('the last step says that typing the PIN changes it', async () => {
  await prepare();
  expect(screen.getByTestId('pin-warning')).toHaveTextContent(SAYS);
});

it('leaving the app lets the prepared number go: the owner’s PIN then changes nothing', async () => {
  await prepare();
  await leave('inactive');
  expect(screen.getByText('いまのパスコード')).toBeTruthy();
  await leave('background');
  await leave('active');
  expect(screen.getByText('新しいパスコード')).toBeTruthy();
  await enter(OWNER);
  expect(mockWallet.checkPin).not.toHaveBeenCalled();
  expect(mockWallet.changePin).not.toHaveBeenCalled();
});

it('digits half typed at the last step do not stay for the first one', async () => {
  await prepare();
  for (const d of '482') await act(async () => void fireEvent.press(screen.getByRole('button', { name: d })));
  expect(screen.getByLabelText('6桁のうち3桁入力済み')).toBeTruthy();
  await leave('background');
  expect(screen.getByLabelText('6桁のうち0桁入力済み')).toBeTruthy();
});

it('a PIN being checked as the app is left is answered: a right one changes it, a wrong one lets the new number go', async () => {
  let answer: (r: { ok: boolean; reason?: string; waitMs?: number }) => void = () => {};
  mockWallet.checkPin.mockImplementation(() => new Promise((r) => void (answer = r as never)));
  await prepare();
  await enter(OWNER);
  await leave('background');
  await act(async () => answer({ ok: false, reason: 'wrong', waitMs: 0 }));
  expect(screen.getByText('新しいパスコード')).toBeTruthy();
  await enter(THEIRS);
  await enter(THEIRS);
  await enter(OWNER);
  await leave('background');
  await act(async () => answer({ ok: true }));
  expect(mockWallet.changePin).toHaveBeenCalledWith(THEIRS);
  await wait(800);
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});

describe('audit A4, C263: 「やめる」 while the last PIN is checked', () => {
  const held = () => (jest.requireMock('expo-router') as { usePreventRemove: jest.Mock }).usePreventRemove.mock.lastCall?.[0];

  it('before the change has begun: it is called off, and nothing is closed afterwards', async () => {
    let answer: (r: { ok: boolean }) => void = () => {};
    mockWallet.checkPin.mockImplementation(() => new Promise((r) => void (answer = r)));
    await prepare();
    await enter(OWNER);
    expect(held()).toBe(false);
    await act(async () => void fireEvent.press(screen.getByText('やめる')));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    await screen.unmount();
    await act(async () => answer({ ok: true }));
    await wait(800);
    expect(mockWallet.changePin).not.toHaveBeenCalled();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('once it has begun: 「やめる」 and Back do nothing, and the screen closes itself when it is made', async () => {
    let made: () => void = () => {};
    mockWallet.changePin.mockImplementation(() => new Promise<void>((r) => void (made = r)));
    await prepare();
    await enter(OWNER);
    expect(mockWallet.changePin).toHaveBeenCalledTimes(1);
    expect(held()).toBe(true);
    await act(async () => void fireEvent.press(screen.getByText('やめる')));
    expect(mockRouter.back).not.toHaveBeenCalled();
    await act(async () => made());
    expect(held()).toBe(false);
    await wait(800);
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('left while the ring is up: the change is said, and no other screen is closed', async () => {
    await prepare();
    await enter(OWNER);
    await screen.unmount();
    await wait(800);
    expect(mockWallet.changePin).toHaveBeenCalledTimes(1);
    expect(mockRouter.back).not.toHaveBeenCalled();
  });
});
