import { screen } from '@testing-library/react-native';

import { ToastProvider } from '@/components/motion/Toast';
import { renderWithTheme } from '@/test/render';

import { Showcase } from '../Showcase';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));

describe('Showcase', () => {
  it('renders every part and all 16 motions', async () => {
    await renderWithTheme(
      <ToastProvider>
        <Showcase />
      </ToastProvider>,
    );
    for (const n of ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16']) {
      expect(screen.getByText(n)).toBeTruthy();
    }
    expect(screen.getByText('数字キー')).toBeTruthy();
    expect(screen.getByText('下部タブ')).toBeTruthy();
  });
});
