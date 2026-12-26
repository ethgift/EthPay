// i18n: skip-file — development builds only (docs/I18N.md).
/**
 * AI拡張 情報の画面: removing one says first that it does not come back, as removing a recipe does (found 2026-12-17:
 * the sheet asked 「この画面を消しますか？」 and nothing more).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import PageScreen from '@/app/extension/page';
import { renderWithTheme } from '@/test/render';

const mockRouter = { back: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => ({ id: 'p1' }) }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
const mockRemove = jest.fn();
const mockEntry = { id: 'p1', page: { title: 'stand-in' }, createdAt: 1 };
jest.mock('@/wallet/pageStore', () => ({ usePages: () => [mockEntry], pageStore: { imageUri: () => null, remove: (id: string) => mockRemove(id) } }));
// What the page shows is another test's (InfoPageView.test.tsx).
jest.mock('@/components/extensions/InfoPageView', () => ({ InfoPageView: () => null }));

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};

it('the sheet says it cannot be undone before 「消す」 removes the page', async () => {
  await renderWithTheme(<PageScreen />);
  await press(screen.getByText('この画面を消す'));
  expect(await screen.findByText('この画面を消しますか？')).toBeTruthy();
  expect(screen.getByText(/元にもどせません/)).toBeTruthy();
  expect(mockRemove).not.toHaveBeenCalled();
  await press(screen.getByText('消す'));
  expect(mockRemove).toHaveBeenCalledWith('p1');
  expect(mockToast).toHaveBeenCalledWith('消しました');
});
