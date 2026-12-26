/** How a save to the cloud ended that the lock cut off from its screen: said once, on the home screen (audit A4-L24). */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { CloudError } from '@/core/backup/cloudStore';
import { renderWithTheme } from '@/test/render';
import { cloudOutcome } from '@/wallet/cloudOutcome';
import { lockCount, tellLocked } from '@/wallet/lockSignal';

import { CloudOutcomeSheet } from '../CloudOutcomeSheet';

const mockPush = jest.fn();
const mockFocus = { on: true };
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (f: () => void) => {
    const { useEffect } = jest.requireActual('react');
    useEffect(() => (mockFocus.on ? f() : undefined), [f]);
  },
}));
const mockStart = jest.fn();
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ startBackup: mockStart }) }));
const mockDue = { active: false };
jest.mock('@/wallet/activeNotice', () => ({ useActiveNotice: () => mockDue.active }));
jest.mock('../A11yNotice', () => ({ useA11yFresh: () => false }));

const mockLock = { seconds: 60 };
jest.mock('@/wallet/lockSettings', () => ({ useAutoLockSeconds: () => mockLock.seconds }));

const press = (label: string) =>
  act(async () => {
    fireEvent.press(screen.getByText(label));
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockFocus.on = true;
  mockDue.active = false;
  cloudOutcome.answered();
});

it('nothing to say: nothing there', async () => {
  await renderWithTheme(<CloudOutcomeSheet />);
  expect(screen.queryByTestId('cloud-outcome')).toBeNull();
});

it('not saved: why, and the way to do it again for the same phrase', async () => {
  cloudOutcome.tell({ kind: 'not-saved', walletId: 'w2', line: { text: '途中でロックされたので、止まりました。もう一度ためしてください。' } });
  await renderWithTheme(<CloudOutcomeSheet />);
  expect(screen.getByText('途中でロックされたので、止まりました。もう一度ためしてください。')).toBeTruthy();
  await press('もう一度ためす');
  expect(mockStart).toHaveBeenCalledWith('w2');
  expect(mockPush).toHaveBeenCalledWith('/cloud-backup');
  expect(cloudOutcome.get()).toBeNull();
});

it('saved: the words of the last screen, once', async () => {
  cloudOutcome.tell({ kind: 'saved', walletId: 'w1', cloud: 'Google ドライブ', where: 'someone@example.com', oldLeft: false });
  await renderWithTheme(<CloudOutcomeSheet />);
  expect(screen.getByText('バックアップ完了')).toBeTruthy();
  expect(screen.getByTestId('cloud-done-keep')).toBeTruthy();
  expect(screen.getByTestId('cloud-done-where').props.children).toBe('保存先：someone@example.com');
  expect(screen.queryByText('もう一度ためす')).toBeNull();
  await press('わかりました');
  expect(cloudOutcome.get()).toBeNull();
});

describe('an account picked while the app locked behind Google’s chooser (J10)', () => {
  const TITLE = '別のアカウントに保存する';
  const picked = (e: unknown) => {
    const since = lockCount();
    tellLocked();
    cloudOutcome.tellPick(e, since, TITLE);
  };

  it.each([
    [0, 'アカウントを選ぶ間にロックされたので、使っていません。設定の自動ロックを「1分」にしてから、もう一度選んでください。'],
    [60, '途中でロックされたので、止まりました。もう一度ためしてください。'],
  ])('auto-lock after %i s: said once', async (seconds, line) => {
    mockLock.seconds = seconds;
    picked(new CloudError('stopped'));
    await renderWithTheme(<CloudOutcomeSheet />);
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText('もう一度ためす')).toBeNull();
    await press('わかりました');
    expect(cloudOutcome.get()).toBeNull();
  });

  it('nothing picked, or the screen left without a lock: nothing to say', () => {
    picked(new CloudError('cancelled'));
    expect(cloudOutcome.get()).toBeNull();
    cloudOutcome.tellPick(new CloudError('stopped'), lockCount(), TITLE);
    expect(cloudOutcome.get()).toBeNull();
  });
});

it('not over another screen, nor over another one-time sheet', async () => {
  cloudOutcome.tell({ kind: 'saved', walletId: 'w1', cloud: 'iCloud', where: null, oldLeft: true });
  mockFocus.on = false;
  await renderWithTheme(<CloudOutcomeSheet />);
  expect(screen.queryByTestId('cloud-outcome')).toBeNull();
  await screen.unmount();
  mockFocus.on = true;
  mockDue.active = true;
  await renderWithTheme(<CloudOutcomeSheet />);
  expect(screen.queryByTestId('cloud-outcome')).toBeNull();
  expect(cloudOutcome.get()).not.toBeNull();
});
