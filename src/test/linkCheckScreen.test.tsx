/** L28: a web link from outside (dev builds only, D62) shows the site's name first and opens only on 開く. */
import { act, fireEvent, screen } from '@testing-library/react-native';

import LinkCheck from '@/app/link-check';
import { renderWithTheme } from '@/test/render';

const mockRouter = { push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() };
let mockParams: { url?: string } = {};
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams }));

beforeEach(() => mockRouter.replace.mockClear());

describe('link-check (L28)', () => {
  it('shows the registrable domain large and the whole address; 開く opens it in the browser', async () => {
    mockParams = { url: 'https://app.example.com/a?b=1' };
    await renderWithTheme(<LinkCheck />);
    expect(screen.getByText('EthPay の外から来たリンクです')).toBeTruthy();
    expect(screen.getByText('example.com')).toBeTruthy();
    expect(screen.getByText('app.')).toBeTruthy();
    expect(screen.getByText('https://app.example.com/a?b=1')).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    await act(async () => fireEvent.press(screen.getByText('開く')));
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/web', params: { url: 'https://app.example.com/a?b=1', open: expect.any(String) } });
  });

  it('やめる goes home; a lookalike is named in red', async () => {
    mockParams = { url: 'https://uniswap-claim.com/' };
    await renderWithTheme(<LinkCheck />);
    expect(screen.getByText('uniswap.org に似せたサイトかもしれません')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('やめる')));
    expect(mockRouter.replace).toHaveBeenCalledWith('/');
  });

  it('an address it cannot read as a site (a user name) offers nothing to open', async () => {
    mockParams = { url: 'https://jpyc.co.jp@evil.example/' };
    await renderWithTheme(<LinkCheck />);
    expect(screen.getByText('このリンクは開けません。')).toBeTruthy();
    expect(screen.queryByText('開く')).toBeNull();
    expect(screen.queryByText(/jpyc/)).toBeNull();
  });
});
