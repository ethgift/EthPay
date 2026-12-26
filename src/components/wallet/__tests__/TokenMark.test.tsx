import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { customToken, findToken } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';

import { OFFICIAL_FILL } from '@/wallet/tokenPicture';

import { TokenMark } from '../TokenMark';

describe('TokenMark', () => {
  it("shows COINU's own picture in place of its letter", async () => {
    const coinu = findToken('ethereum:COINU');
    if (!coinu) throw new Error('COINU is not listed');
    await renderWithTheme(<TokenMark token={coinu} />);
    expect(screen.queryByText('C', { includeHiddenElements: true })).toBeNull();
  });

  it("shows JPYC's official symbol whole, with no letter and no disc of the app's behind it", async () => {
    const jpyc = findToken('ethereum:JPYC');
    if (!jpyc) throw new Error('JPYC is not listed');
    await renderWithTheme(<TokenMark token={jpyc} size={44} room={12} />);
    expect(screen.queryByText('¥', { includeHiddenElements: true })).toBeNull();
    const logo = screen.getByTestId('official-logo', { includeHiddenElements: true });
    const style = StyleSheet.flatten(logo.props.style) as Record<string, unknown>;
    // As provided: its own size and nothing else (no colour behind, no tint, no fading, no turn, no frame). In a 44
    // place with 12 round it, as large as its clear space allows (officialSize): 35.4, its disc 33.9 high.
    expect(style).toEqual({ width: 35.4, height: 35.4 });
    expect(logo.props.tintColor).toBeUndefined();
  });

  it("draws JPYC's symbol at least 28 high even where the row leaves little room", async () => {
    const jpyc = findToken('ethereum:JPYC');
    if (!jpyc) throw new Error('JPYC is not listed');
    await renderWithTheme(<TokenMark token={jpyc} size={34} />);
    const style = StyleSheet.flatten(screen.getByTestId('official-logo', { includeHiddenElements: true }).props.style) as { height: number };
    expect(style.height * OFFICIAL_FILL).toBeGreaterThanOrEqual(28);
  });

  it('shows the letter for JPYC when the owner chose the letter', async () => {
    const jpyc = findToken('ethereum:JPYC');
    if (!jpyc) throw new Error('JPYC is not listed');
    await renderWithTheme(<TokenMark token={{ ...jpyc, noImage: true }} />);
    expect(screen.getByText('¥', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('official-logo', { includeHiddenElements: true })).toBeNull();
  });

  it("never puts JPYC's symbol on an added token that calls itself JPYC", async () => {
    // A public development address (Hardhat/Foundry), no real funds.
    const fake = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'JPYC', 18);
    await renderWithTheme(<TokenMark token={fake} />);
    expect(screen.queryByTestId('official-logo', { includeHiddenElements: true })).toBeNull();
  });

  it('shows the letter for an added token that calls itself COINU', async () => {
    // A public development address (Hardhat/Foundry), no real funds.
    const fake = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'COINU', 18);
    await renderWithTheme(<TokenMark token={fake} />);
    expect(screen.getByText('C', { includeHiddenElements: true })).toBeTruthy();
  });
});
