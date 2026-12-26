/**
 * A2-L18, round 4: a balance comes from an RPC with no limit on its length (viem's getBalance reads the node's hex
 * whole), and the card formats it twice, for its label and its number. The thousands were grouped by a pattern whose
 * time grew with the square of the digit count: a balance 80,000 digits long took about 8 s to draw here, so a lying
 * RPC could hold the home screen. The grouping now takes time in step with the length, and comes out the same.
 */
import { screen } from '@testing-library/react-native';

import { findToken } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';

import { BalanceCard } from '../BalanceCard';

describe('A2-L18 round 4: a balance an RPC made very long does not hold the card', () => {
  const eth = findToken('ethereum:ETH')!;

  it('80,000 digits are drawn at once, grouped as before (before, about 8 s)', async () => {
    const t0 = performance.now();
    await renderWithTheme(<BalanceCard token={eth} balance={BigInt('7'.repeat(80_018))} />);
    const took = performance.now() - t0;
    expect(screen.getByLabelText(`ETH 77${',777'.repeat(26_666)}.7777`)).toBeTruthy();
    // About 50 ms here.
    expect(took).toBeLessThan(2000);
  });

  it('an ordinary balance is drawn as before', async () => {
    await renderWithTheme(<BalanceCard token={eth} balance={12_345_678n * 10n ** 14n} />);
    expect(screen.getByLabelText('ETH 1,234.5678')).toBeTruthy();
    expect(screen.getByText('1,234.5678')).toBeTruthy();
  });
});
