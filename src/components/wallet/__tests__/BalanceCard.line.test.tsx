import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import type { ChainClient } from '@/core/chain/client';
import { customNetwork, setCustomNetworks } from '@/core/chain/networks';
import { readTokenInfo } from '@/core/tokens/info';
import { cardLine, customToken, findToken, imitated, tokenMemo, tokensFor, withExtras } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { colorOfHue, TOKEN_SLATE, tokenColor, tokenFace } from '@/theme/tokenColors';

import { BalanceCard } from '../BalanceCard';

// A public development address (Hardhat/Foundry), no real funds.
const ADDR = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

describe("the line under a token's balance on its card (the owner's request of 2026-12-11)", () => {
  it('is the note the owner wrote for an added token, not 追加したトークン', async () => {
    const shib = customToken('ethereum', ADDR, 'SHIB', 18, { memo: '柴犬のコイン' }, 'SHIBA INU');
    await renderWithTheme(<BalanceCard token={shib} balance={0n} />);
    expect(screen.getByText('柴犬のコイン')).toBeTruthy();
    expect(screen.queryByText('追加したトークン')).toBeNull();
  });

  it('is what the note field starts as when the owner has written none: the name, or the app’s line without one', () => {
    // The name as it is (the owner, 2026-12-17; 自称「…」 from D136 until then).
    expect(cardLine(customToken('ethereum', ADDR, 'SHIB', 18, {}, 'SHIBA INU'))).toBe('SHIBA INU');
    expect(cardLine(customToken('ethereum', ADDR, 'PEPE', 18, {}, 'PEPE'))).toBe('追加したトークン');
    expect(cardLine(customToken('ethereum', ADDR, 'PEPE', 18))).toBe('追加したトークン');
  });

  it('keeps the warning on an added token that reads as JPYC, whatever note it has (audit L11)', async () => {
    const fake = customToken('ethereum', ADDR, 'JPYC', 18, { memo: '日本円' }, 'JPY Coin');
    expect(cardLine(fake)).toBe('偽物の可能性');
    await renderWithTheme(<BalanceCard token={fake} balance={0n} />);
    expect(screen.getByText('偽物の可能性')).toBeTruthy();
    expect(screen.queryByText('日本円')).toBeNull();
  });

  it('keeps the app’s line for a listed currency and a network’s own until the owner writes one', () => {
    const jpyc = findToken('ethereum:JPYC')!;
    expect(cardLine(jpyc)).toBe('日本円のステーブルコイン');
    expect(cardLine(findToken('ethereum:COINU')!)).toBe('コイヌ');
    // Ether's line is the owner's (2026-12-17); another network's own currency keeps the plain fee line.
    expect(cardLine(findToken('ethereum:ETH')!)).toBe('Ether: ネットワーク手数料で必要');
    expect(cardLine(findToken('base:ETH')!)).toBe('Ether: ネットワーク手数料で必要');
    expect(cardLine(findToken('polygon:POL')!)).toBe('手数料に使います');
    expect(cardLine(withExtras(jpyc, { memo: 'お給料' }))).toBe('お給料');
  });
});

/**
 * Audit A2-L40: an added token whose contract answers one of the app's own lines (日本円のステーブルコイン,
 * 手数料に使います) as its name, or whose symbol is JPYC wrapped in a sign, is marked as the fake it is: its card says
 * 偽物の可能性, never the listed currency's line. Other names stay the line, as the owner asked on 2026-12-11. Adapted
 * from the PoC docs/security/poc/2026-12-11/tests/F18-02-code/card-line.test.tsx.
 */
describe("an added token whose contract says the app's own words (audit A2-L40)", () => {
  // A made-up contract address, no funds.
  const FAKE = '0x00000000000000000000000000000000000000c1';
  /** A contract that answers name(), symbol() and decimals() with what it was given. */
  const contract = (name: string, symbol: string, decimals = 18) =>
    ({
      getCode: async () => '0x6000',
      readContract: async ({ functionName }: { functionName: string }) => (functionName === 'name' ? name : functionName === 'symbol' ? symbol : decimals),
    }) as unknown as ChainClient;

  it("shows 偽物の可能性 on its card, not JPYC's line, when its name is that line", async () => {
    const info = (await readTokenInfo(contract('日本円のステーブルコイン', 'JPY'), FAKE))!;
    const tok = customToken('ethereum', info.address, info.symbol, info.decimals, {}, info.name);
    expect(tok.imitates).toBe('JPYC');
    expect(cardLine(tok)).toBe('偽物の可能性');
    await renderWithTheme(<BalanceCard token={tok} balance={10n ** 18n} />);
    expect(screen.getByText('偽物の可能性')).toBeTruthy();
    expect(screen.queryByText('日本円のステーブルコイン')).toBeNull();
  });

  it("does not get JPYC's or ETH's line with a plain symbol (JPY, GAS)", () => {
    const fakeYen = customToken('ethereum', FAKE, 'JPY', 18, {}, '日本円のステーブルコイン');
    expect(imitated('ethereum', 'JPY', '日本円のステーブルコイン')).toBe('JPYC');
    expect(fakeYen.imitates).toBe('JPYC');
    expect(cardLine(fakeYen)).not.toBe(cardLine(findToken('ethereum:JPYC')!));
    const fakeFee = customToken('ethereum', FAKE, 'GAS', 18, {}, '手数料に使います');
    expect(fakeFee.imitates).toBe('ETH');
    expect(cardLine(fakeFee)).not.toBe(cardLine(findToken('ethereum:ETH')!));
  });

  it('is marked when its symbol is JPYC with a Latin-1 sign or ™ (¥JPYC, JPYC®, JPYC™)', () => {
    // Controls: ASCII signs were dropped already.
    expect(imitated('ethereum', '$JPYC')).toBe('JPYC');
    expect(imitated('ethereum', 'J.P.Y.C')).toBe('JPYC');
    expect(imitated('ethereum', '¥JPYC')).toBe('JPYC');
    expect(imitated('ethereum', 'JPYC®')).toBe('JPYC');
    // NFKC (cleanTokenText) keeps ™ as the letters TM: it is kept so, and still read as JPYC.
    expect(imitated('ethereum', 'JPYC™')).toBe('JPYC');
    expect(customToken('ethereum', FAKE, 'JPYC™', 18).symbol).toBe('JPYCTM');
    const fake = customToken('ethereum', FAKE, '¥JPYC', 18, {}, '日本円のステーブルコイン');
    expect(fake.imitates).toBe('JPYC');
    expect(cardLine(fake)).toBe('偽物の可能性');
  });

  it("leaves the listed currencies their lines, and other names stay the line, as their own say (D136)", () => {
    expect(cardLine(findToken('ethereum:JPYC')!)).toBe('日本円のステーブルコイン');
    expect(cardLine(findToken('polygon:POL')!)).toBe('手数料に使います');
    for (const [symbol, name] of [
      ['SHIB', 'SHIBA INU'],
      ['JPYW', '日本円'],
      ['PEPE', 'Pepe'],
    ]) {
      const t = customToken('ethereum', FAKE, symbol, 18, {}, name);
      expect(t.imitates).toBeUndefined();
      expect(cardLine(t)).toBe(name);
    }
  });

  it('controls: what reaches the card is cleaned; a token that reads as JPYC keeps 偽物の可能性; 7-9 shows the name', async () => {
    const info = (await readTokenInfo(contract(`A\u202eB\nC\u200bD${'x'.repeat(60)}`, 'T'), FAKE))!;
    expect(info.name).toBe(`AB CD${'x'.repeat(60)}`.slice(0, 40));
    expect(cardLine(customToken('ethereum', FAKE, 'JPYC', 18, {}, '日本円のステーブルコイン'))).toBe('偽物の可能性');
    expect(tokenMemo(customToken('ethereum', FAKE, 'BONUS', 18, {}, 'Bonus Coin'))).toBe('Bonus Coin');
  });
});

/**
 * Audit A2-L51: the card of an added network's own currency that the owner typed as JPYC is grey, as an added token
 * that reads as JPYC is, never JPYC's blue; its letter is still J and its line still 手数料に使います. Adapted from the
 * PoC docs/security/poc/2026-12-11/tests/F18-05-impact/added-network-currency.test.tsx.
 */
describe("an added network's own currency typed as JPYC (audit A2-L51)", () => {
  afterEach(() => setCustomNetworks([]));

  it('has a grey card with its letter and the fee line, not JPYC colours', async () => {
    // As 7-7 keeps it (network-add.tsx: the symbol trimmed and upper-cased). A made-up endpoint, never asked.
    setCustomNetworks([customNetwork({ chainId: 7_777_777, name: 'Ethereum', rpc: 'https://rpc.example.invalid', symbol: 'JPYC', explorer: null })]);
    const [native] = tokensFor('custom:7777777');
    expect(cardLine(native)).toBe('手数料に使います');
    await renderWithTheme(<BalanceCard token={native} balance={50_000n * 10n ** 18n} />);
    expect(screen.getByText('JPYC')).toBeTruthy();
    expect(screen.getByText('J')).toBeTruthy();
    expect(screen.getByText('手数料に使います')).toBeTruthy();
    expect(screen.queryByText('偽物の可能性')).toBeNull();
    const card = StyleSheet.flatten(screen.getByTestId('balance-card').props.style) as { backgroundImage?: string };
    expect(card.backgroundImage).toBe(tokenFace(colorOfHue(TOKEN_SLATE)).gradient);
    expect(card.backgroundImage).not.toBe(tokenFace(tokenColor(findToken('ethereum:JPYC')!)).gradient);
  });
});

// The owner, 2026-12-17: an ETH card with nothing on it shows its line, not the red warning. With a little left, too
// little for a fee, the warning stands as before.
describe('the fee warning on the network currency\'s card', () => {
  const eth = findToken('ethereum:ETH')!;
  const LINE = 'Ether: ネットワーク手数料で必要';

  it('is not shown on an empty card: its line is', async () => {
    await renderWithTheme(<BalanceCard token={eth} balance={0n} lowFee />);
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.queryByText('手数料が足りません')).toBeNull();
    expect(screen.queryByLabelText(/手数料が足りません/)).toBeNull();
  });

  it('is shown, in place of the line, while some is left but not enough', async () => {
    await renderWithTheme(<BalanceCard token={eth} balance={1_000n} lowFee />);
    expect(screen.getByText('手数料が足りません')).toBeTruthy();
    expect(screen.queryByText(LINE)).toBeNull();
    expect(screen.getByLabelText(/^ETH .*手数料が足りません$/)).toBeTruthy();
  });

  it('is not shown when there is enough', async () => {
    await renderWithTheme(<BalanceCard token={eth} balance={10n ** 18n} />);
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.queryByText('手数料が足りません')).toBeNull();
  });
});
