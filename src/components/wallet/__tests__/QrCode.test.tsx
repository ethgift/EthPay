import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { renderWithTheme } from '@/test/render';
import { tokenColor } from '@/theme';

import { QrCode } from '../QrCode';

/** A token the owner added: it shows its letter. */
const TOKEN = { id: 'test', symbol: 'TEST', mark: 'T' };

const style = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style) as Record<string, number | string>;

describe('QrCode', () => {
  it("has the app's gem in the middle when it asks for no currency", async () => {
    await renderWithTheme(<QrCode value="ethpay:till?v=1&a=0x70997970C51812dc3A010C7d01b50e0d17dc79C8&k=0123456789abcdef" />);
    expect(screen.getByTestId('qr-gem', { includeHiddenElements: true })).toBeTruthy();
    expect(style('qr-middle').backgroundColor).toBe('#FFFFFF');
    expect(screen.queryByTestId('qr-mark')).toBeNull();
  });

  it("has the currency's mark in the middle, and no gem, when it asks for a currency", async () => {
    const c = tokenColor(TOKEN);
    await renderWithTheme(<QrCode value="0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" token={TOKEN} color={c} />);
    expect(screen.getByText('T')).toBeTruthy();
    expect(style('qr-mark').backgroundColor).toBe(c.main);
    // A currency's QR must not look like another currency's: nothing of the app's own stands beside the mark.
    expect(screen.queryByTestId('qr-gem', { includeHiddenElements: true })).toBeNull();
  });

  it('shows the first letter of the symbol for a currency with no mark of its own', async () => {
    await renderWithTheme(<QrCode value="0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" token={{ id: 'other', symbol: 'abc' }} />);
    expect(screen.getByText('A')).toBeTruthy();
  });

  it("clears no wider a middle for the gem than for a currency's mark", async () => {
    await renderWithTheme(
      <>
        <QrCode value="ethpay:till?v=1&a=0x70997970C51812dc3A010C7d01b50e0d17dc79C8&k=0123456789abcdef" />
        <QrCode value="0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" token={TOKEN} />
      </>,
    );
    const disc = style('qr-middle');
    const tile = style('qr-mark');
    expect(disc.width).toBe(tile.width);
    expect(disc.height).toBe(tile.height);
  });
});
