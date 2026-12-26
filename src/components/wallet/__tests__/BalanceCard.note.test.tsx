import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Pressable } from 'react-native';

import { customToken, findToken, withExtras } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';

import { BalanceCard } from '../BalanceCard';

// A public development address (Hardhat/Foundry), no real funds.
const ADDR = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const LINE = 'Ether: ネットワーク手数料で必要';
const eth = findToken('ethereum:ETH')!;

/** The two copies out of sight report their heights: one held to a line, and the whole text at the card's width. */
const laidOut = async (lines: number) => {
  const layout = (height: number) => ({
    nativeEvent: { layout: { x: 0, y: 0, width: 316, height } },
  });
  await act(async () => {
    fireEvent(screen.getByTestId('card-note-one-line', { includeHiddenElements: true }), 'layout', layout(22));
    fireEvent(screen.getByTestId('card-note-whole', { includeHiddenElements: true }), 'layout', layout(22 * lines));
  });
};
const shown = () => screen.getByText(LINE);

// The owner, 2026-12-17: the line under the amount shows on one line in every language, ending in … when it does not
// fit, and a tap opens it whole, on as many lines as it takes.
describe("the line under the amount on a token's card", () => {
  it('is the owner’s new wording for Ether', async () => {
    await renderWithTheme(<BalanceCard token={eth} balance={0n} />);
    expect(shown()).toBeTruthy();
    expect(screen.queryByText('Ether: ネットワーク手数料として必要')).toBeNull();
  });

  it('is held to one line, ending in … at the tail', async () => {
    await renderWithTheme(<BalanceCard token={eth} balance={0n} />);
    expect(shown().props.numberOfLines).toBe(1);
    expect(shown().props.ellipsizeMode).toBe('tail');
  });

  it('is plain text, not a button, while it fits', async () => {
    await renderWithTheme(<BalanceCard token={eth} balance={0n} />);
    await laidOut(1);
    expect(screen.queryByRole('button')).toBeNull();
    fireEvent.press(shown());
    expect(shown().props.numberOfLines).toBe(1);
  });

  it('opens whole when tapped while cut short, and folds again on a second tap', async () => {
    await renderWithTheme(<BalanceCard token={eth} balance={0n} />);
    await laidOut(2);
    await act(async () => fireEvent.press(screen.getByRole('button', { name: LINE, expanded: false })));
    // 0: no limit, as many lines as the text takes.
    expect(shown().props.numberOfLines).toBe(0);
    expect(screen.getByRole('button', { name: LINE, expanded: true })).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByRole('button', { name: LINE })));
    expect(shown().props.numberOfLines).toBe(1);
    expect(screen.getByRole('button', { name: LINE, expanded: false })).toBeTruthy();
  });

  it('does the same for an added token’s note', async () => {
    const memo = '友だちと割り勘に使う、長めのメモをここに書いておくトークン';
    const shib = customToken('ethereum', ADDR, 'SHIB', 18, { memo }, 'SHIBA INU');
    await renderWithTheme(<BalanceCard token={shib} balance={0n} />);
    expect(screen.getByText(memo).props.numberOfLines).toBe(1);
    await laidOut(3);
    await act(async () => fireEvent.press(screen.getByRole('button', { name: memo })));
    expect(screen.getByText(memo).props.numberOfLines).toBe(0);
  });

  it('starts folded again when the line changes', async () => {
    const memo = 'ガス代のためのイーサ、少しは残しておくこと';
    function Changing() {
      const [token, setToken] = useState(eth);
      return (
        <>
          <BalanceCard token={token} balance={0n} />
          <Pressable testID="write-note" onPress={() => setToken(withExtras(eth, { memo }))} />
        </>
      );
    }
    await renderWithTheme(<Changing />);
    await laidOut(2);
    await act(async () => fireEvent.press(screen.getByRole('button', { name: LINE })));
    expect(shown().props.numberOfLines).toBe(0);
    await act(async () => fireEvent.press(screen.getByTestId('write-note')));
    expect(screen.getByText(memo).props.numberOfLines).toBe(1);
  });

  it('keeps its out-of-sight copy away from a screen reader, and the card says its symbol and amount on its own', async () => {
    await renderWithTheme(<BalanceCard token={eth} balance={10n ** 18n} />);
    expect(screen.getAllByText(LINE)).toHaveLength(1);
    expect(screen.getAllByText(LINE, { includeHiddenElements: true })).toHaveLength(3);
    expect(screen.getByLabelText('ETH 1')).toBeTruthy();
  });

  it('gives way to the red 手数料が足りません while a little is left', async () => {
    await renderWithTheme(<BalanceCard token={eth} balance={1_000n} lowFee />);
    expect(screen.queryByText(LINE)).toBeNull();
    expect(
      screen.queryByTestId('card-note-measure', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
    expect(screen.getByText('手数料が足りません')).toBeTruthy();
  });
});
