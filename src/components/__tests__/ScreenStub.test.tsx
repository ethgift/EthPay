import { fireEvent, screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';

import { ScreenStub } from '../ScreenStub';

const mockRouter = { canGoBack: jest.fn(() => false), back: jest.fn(), replace: jest.fn() };

jest.mock('expo-router', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    Link: ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>,
    useRouter: () => mockRouter,
  };
});

describe('ScreenStub', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the title and links', async () => {
    await renderWithTheme(<ScreenStub title="ホーム" screenId="2-1" links={[{ href: '/send', label: '送る' }]} />);
    expect(screen.getByText('ホーム')).toBeTruthy();
    expect(screen.getByText('送る')).toBeTruthy();
  });

  it('has no back button on a tab root', async () => {
    await renderWithTheme(<ScreenStub title="ホーム" back={false} />);
    expect(screen.queryByRole('button', { name: '戻る' })).toBeNull();
  });

  it('goes back from a pushed screen', async () => {
    mockRouter.canGoBack.mockReturnValue(true);
    await renderWithTheme(<ScreenStub title="金額" />);
    fireEvent.press(screen.getByRole('button', { name: '戻る' }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });
});
