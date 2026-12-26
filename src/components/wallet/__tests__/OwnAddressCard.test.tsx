import { fireEvent, screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';

import { OwnAddressCard } from '../OwnAddressCard';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

// Audit R2-M3: the receive screen says whose address it is, and shows enough of it to tell a look-alike.
const ACCOUNT = { name: '貯金', icon: 'star' as const, color: 'blue' as const, address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as const };

describe('OwnAddressCard', () => {
  it('the name and 0x with 8 + 8 characters; all of it on a tap, and back', async () => {
    await renderWithTheme(<OwnAddressCard account={ACCOUNT} />);
    expect(screen.getByText('貯金')).toBeTruthy();
    expect(screen.getByText('0xf39F d6e5 … fFb9 2266')).toBeTruthy();
    expect(screen.queryByText('鍵から読み込み')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: `アドレス ${ACCOUNT.address}` }));
    expect(screen.getByText('0xf39F d6e5 1aad 88F6 F4ce 6aB8 8272 79cf fFb9 2266')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: `アドレス ${ACCOUNT.address}` }));
    expect(screen.getByText('0xf39F d6e5 … fFb9 2266')).toBeTruthy();
  });

  it('is never cut to a number of lines: with large text the end of the address stays (audit A4, C323)', async () => {
    await renderWithTheme(<OwnAddressCard account={ACCOUNT} compact />);
    expect(screen.getByText('0xf39F d6e5 … fFb9 2266').props.numberOfLines).toBeUndefined();
  });

  it('marks a key imported on its own', async () => {
    await renderWithTheme(<OwnAddressCard account={ACCOUNT} imported />);
    expect(screen.getByText('鍵から読み込み')).toBeTruthy();
  });
});
