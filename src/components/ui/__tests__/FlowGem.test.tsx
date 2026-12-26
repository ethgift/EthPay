import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { renderWithTheme } from '@/test/render';
import { flowWave, gemFlow } from '@/theme';

import { FlowGem, FlowStar } from '../FlowGem';
import { GEM_BOX, GEM_PATHS, GEM_RUN } from '../gemShape';
import { STAR_BOX, STAR_RUN } from '../starShape';

describe('FlowGem', () => {
  it('is the outline of the icon, as wide as its height asks, and nothing a screen reader stops at', async () => {
    await renderWithTheme(<FlowGem testID="gem" height={100} />);
    expect(screen.queryByTestId('gem')).toBeNull();
    const box = StyleSheet.flatten(screen.getByTestId('gem', { includeHiddenElements: true }).props.style) as { width: number; height: number };
    expect(box.height).toBe(100);
    expect(box.width).toBeCloseTo((100 * GEM_BOX.width) / GEM_BOX.height, 5);
    expect(GEM_PATHS).toHaveLength(2);
  });

  it("carries one half wave of the icon's colours from one edge of the gem to the other", () => {
    // Along the diagonal the outline runs from GEM_RUN.start for GEM_RUN.length: no more than the box's own diagonal.
    expect(GEM_RUN.start).toBeGreaterThan(0);
    expect(GEM_RUN.start + GEM_RUN.length).toBeLessThanOrEqual((GEM_BOX.width + GEM_BOX.height) / Math.SQRT2 + 0.1);
    // The fill is laid three half waves long: sky, violet, sky, violet, so that sliding it by two loops without a seam.
    const stops = flowWave(gemFlow, 3);
    const at = (offset: number) => stops.find((s) => Math.abs(s.offset - offset) < 1e-9)?.color;
    expect(at(0)).toBe(gemFlow.stops[0]);
    expect(at(1 / 3)).toBe(gemFlow.stops[2]);
    expect(at(2 / 3)).toBe(gemFlow.stops[0]);
    expect(at(1)).toBe(gemFlow.stops[2]);
  });

  it("draws a bookmark's star the size of an icon, the gem's half wave from its upper left to its lower right", async () => {
    await renderWithTheme(<FlowStar testID="star" size={21} />);
    expect(screen.queryByTestId('star')).toBeNull();
    const box = StyleSheet.flatten(screen.getByTestId('star', { includeHiddenElements: true }).props.style) as { width: number; height: number };
    expect(box).toMatchObject({ width: 21, height: 21 });
    // The run lies inside the icon's box along its diagonal.
    expect(STAR_RUN.start).toBeGreaterThan(0);
    expect(STAR_RUN.start + STAR_RUN.length).toBeLessThanOrEqual((STAR_BOX.width + STAR_BOX.height) / Math.SQRT2);
  });
});
