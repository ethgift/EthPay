/** The screen of the ★ checks (docs/DEVICE_LOCK.md 10.4) works before it reaches a real phone. */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';

import { DeviceLockCheck } from '../DeviceLockCheck';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/core/vault/secureStorage', () => {
  const { memoryStorage } = jest.requireActual<typeof import('@/core/vault/storage')>('@/core/vault/storage');
  return { makeSecureStorage: () => memoryStorage(), secureStorage: memoryStorage() };
});

jest.mock('@/core/guard/screenLock', () => ({ screenLock: () => 'set', openScreenLockSettings: jest.fn() }));

const press = (name: string) =>
  act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await new Promise((r) => setTimeout(r, 20));
  });

it('makes, opens, looks at and erases the throwaway key; the spare stays shut while the key is there', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await renderWithTheme(<DeviceLockCheck />);
  await press('聞かずに調べる');
  expect(screen.getByText(/調べる → .*まだ作っていません/)).toBeTruthy();
  await press('作る');
  expect(screen.getByText(/作る → ○ 開きました（作るのに \d+ ミリ秒/)).toBeTruthy();
  await press('開く');
  expect(screen.getByText(/ 開く → ○ 開きました/)).toBeTruthy();
  // The answer also stands alone, right under the button pressed: the record is out of sight on a phone.
  expect(screen.getByText('○ 開きました')).toBeTruthy();
  await press('聞かずに調べる');
  expect(screen.getByText(/調べる → .*いつもの鍵=ある、予備=ある、判断=ふつうに開ける/)).toBeTruthy();
  await press('予備で開いて、番号を決める');
  expect(screen.getByText(/番号を決める → × The key is still there/)).toBeTruthy();
  await press('開かない鍵を、予備で開く');
  expect(screen.getByText(/予備で開く → × The key was not tried/)).toBeTruthy();
  await press('使い捨ての鍵を消す');
  await press('開く');
  expect(screen.getByText(/ 開く → × 開きません/)).toBeTruthy();
});
