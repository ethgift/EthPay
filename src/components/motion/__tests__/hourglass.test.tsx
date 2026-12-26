import { screen } from '@testing-library/react-native';

import { InProgressCard } from '@/components/wallet/InProgressCard';
import { renderWithTheme } from '@/test/render';

import { HOURGLASS_RUN, HOURGLASS_TURN, hourglassAt } from '../Hourglass';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));

const RUN = HOURGLASS_RUN / (HOURGLASS_RUN + HOURGLASS_TURN);

describe('the hourglass of the in-progress card', () => {
  it('starts with the sand above, upright', () => {
    expect(hourglassAt(0)).toEqual({ surface: 5.6, pile: 0, falling: false, turn: 0 });
  });

  it('runs the sand down, a thread falling while it runs', () => {
    const half = hourglassAt(RUN / 2);
    expect(half.surface).toBeCloseTo(8.1);
    expect(half.pile).toBeCloseTo(2.5);
    expect(half.falling).toBe(true);
    expect(half.turn).toBe(0);
  });

  it('then turns over with all the sand below, ending half a turn round: the picture it starts from', () => {
    const run = hourglassAt(RUN);
    expect(run.pile).toBeCloseTo(5);
    expect(run.falling).toBe(false);
    expect(run.turn).toBe(0);
    expect(hourglassAt((RUN + 1) / 2).turn).toBeCloseTo(90);
    const end = hourglassAt(1);
    expect(end.turn).toBeCloseTo(180);
    // Turned over, the full bottom bulb is a full top bulb and the empty top an empty bottom: the start again.
    expect(end.pile).toBeCloseTo(5.6 + 5 - hourglassAt(0).surface);
  });

  it('is on the card, in place of the still icon', async () => {
    await renderWithTheme(<InProgressCard count={1} onPress={() => {}} />);
    // Hidden from screen readers: the card's own label says what is under way.
    expect(screen.getByTestId('hourglass', { includeHiddenElements: true })).toBeTruthy();
  });
});
