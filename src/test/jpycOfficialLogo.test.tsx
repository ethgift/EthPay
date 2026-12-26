/**
 * JPYC's official symbol in the app (the owner's request of 2026-12-17), under JPYC Inc.'s rules for it (its
 * guideline page and logo guideline v1.1): shown whole and as provided, never faded, tinted or drawn under other
 * things, and the app says it is not official.
 */
import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import AboutScreen from '@/app/settings/about';
import { CoinWatermark } from '@/components/ui/CoinWatermark';
import { BalanceCard } from '@/components/wallet/BalanceCard';
import { QrCode } from '@/components/wallet/QrCode';
import { findToken } from '@/core/tokens/registry';
import { setLanguage } from '@/i18n';
import { renderWithTheme } from '@/test/render';
import { tokenColor } from '@/theme';
import { OFFICIAL_FILL, officialLogo } from '@/wallet/tokenPicture';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));

function jpyc() {
  const token = findToken('ethereum:JPYC');
  if (!token) throw new Error('JPYC is not listed');
  return token;
}

const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;

afterEach(() => setLanguage('ja'));

describe("JPYC's official symbol", () => {
  it('is never the watermark: the faint sign behind the amount and on the send button stays the letter', async () => {
    await renderWithTheme(
      <>
        <CoinWatermark token={jpyc()} size={248} />
        <CoinWatermark token={jpyc()} size={66} bare />
      </>,
    );
    expect(screen.getAllByText('¥', { includeHiddenElements: true })).toHaveLength(2);
    expect(screen.queryByTestId('official-logo', { includeHiddenElements: true })).toBeNull();
  });

  it('stands on its card in the colour version, whole, with no circle behind it', async () => {
    const logo = officialLogo(jpyc());
    await renderWithTheme(<BalanceCard token={jpyc()} balance={3000n * 10n ** 18n} />);
    const shown = screen.getByTestId('official-logo', { includeHiddenElements: true });
    // Never the set's reversed version: on the card it reads as the logo with its colours turned round.
    expect(shown.props.source).toBe(logo?.source);
    const style = flat(shown.props.style);
    expect(style.backgroundColor).toBeUndefined();
    expect(style.opacity).toBeUndefined();
    // At least 28 high, as the guideline asks (its disc: the file has a thin clear edge).
    expect((style.height as number) * OFFICIAL_FILL).toBeGreaterThanOrEqual(28);
    // Clear of the name by half its height (§4): the card's padding (24) is more than that, and so is the gap.
    const head = flat(shown.parent?.props.style);
    expect((head.gap as number) + ((style.height as number) * (1 - OFFICIAL_FILL)) / 2).toBeGreaterThanOrEqual(((style.height as number) * OFFICIAL_FILL) / 2);
  });

  it('stands in the middle of a QR in the colour version, on white', async () => {
    const logo = officialLogo(jpyc());
    await renderWithTheme(<QrCode value="0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" token={jpyc()} color={tokenColor(jpyc())} />);
    const tile = flat(screen.getByTestId('qr-mark').props.style);
    expect(tile.backgroundColor).toBe('#FFFFFF');
    const shown = screen.getByTestId('official-logo', { includeHiddenElements: true });
    expect(shown.props.source).toBe(logo?.source);
    // 28 high in the same 60 tile, with its clear space in the tile's white: the corners rounded too little to cut it.
    const height = flat(shown.props.style).height as number;
    expect(height * OFFICIAL_FILL).toBeGreaterThanOrEqual(28);
    expect(tile.width).toBe(60);
    expect((60 - height * OFFICIAL_FILL) / 2).toBeGreaterThanOrEqual((height * OFFICIAL_FILL) / 2);
    expect(tile.borderRadius as number).toBeLessThanOrEqual(6);
  });

  it("the QR middle of the other currencies keeps its look", async () => {
    const eth = findToken('ethereum:ETH');
    if (!eth) throw new Error('ETH is not listed');
    await renderWithTheme(<QrCode value="0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" token={eth} color={tokenColor(eth)} />);
    expect(flat(screen.getByTestId('qr-mark').props.style)).toMatchObject({ width: 60, height: 60, borderRadius: 20 });
  });
});

describe('設定 › アプリについて', () => {
  it('says that EthPay is not official, whose coin JPYC is and whose trademark', async () => {
    await renderWithTheme(<AboutScreen />);
    expect(screen.getByText('EthPay は、JPYC株式会社による公式のサービス・コンテンツではありません。')).toBeTruthy();
    expect(screen.getByText('「JPYC」は、JPYC株式会社の提供するステーブルコインです。')).toBeTruthy();
    expect(screen.getByText('JPYC および JPYC ロゴは、JPYC株式会社の登録商標です。')).toBeTruthy();
  });

  it('says so in the other languages too', async () => {
    setLanguage('en');
    await renderWithTheme(<AboutScreen />);
    expect(screen.getByText('EthPay is not an official service or content of JPYC Inc.')).toBeTruthy();
    expect(screen.getByText('JPYC and the JPYC logo are registered trademarks of JPYC Inc.')).toBeTruthy();
  });

  it('says whose the names and logos of Uniswap and Aave are, and that EthPay is no partner of theirs', async () => {
    await renderWithTheme(<AboutScreen />);
    expect(screen.getByText('Uniswap と Aave の名称とロゴは、それぞれの権利者のものです。EthPay は、どちらとも提携していません。')).toBeTruthy();
  });
});
