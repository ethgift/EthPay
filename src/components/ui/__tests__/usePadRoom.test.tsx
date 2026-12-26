/** The room a number pad gets on ② and on トークンの追加 ④ (audit A4, C268): what stands above it is never squeezed. */
import { act, renderHook } from '@testing-library/react-native';

import { size } from '@/theme';

import { PAD, PAD_MIN } from '../NumberPad';
import { SCREEN_GAP } from '../Screen';
import { usePadRoom } from '../usePadRoom';

const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } }) as never;

/** ②: the page from the heading to つぎへ, the amount with its currency and what is held, and the slider. */
async function at(page: number, top: number, slider = 52) {
  const { result } = await renderHook(() => usePadRoom(2));
  await act(async () => {
    // The page runs to the button, SCREEN_GAP more than its content has.
    result.current.page.onLayout(layout(page + SCREEN_GAP));
    result.current.part('top')(layout(top));
    result.current.part('slider')(layout(slider));
  });
  return result;
}

describe('usePadRoom', () => {
  it('is as it always was before anything is measured, and with room for all of it', async () => {
    const { result } = await renderHook(() => usePadRoom(2));
    expect(result.current).toMatchObject({ pad: PAD, gap: SCREEN_GAP, scrolls: false });
    // iPhone 14 (390 × 844), text at 100 %.
    expect((await at(540, 158)).current).toMatchObject({ pad: PAD, gap: SCREEN_GAP, scrolls: false });
  });

  it.each([
    ['iPhone SE (375 × 667)', 423, 158],
    ['360 × 720 with three buttons', 424, 162],
    ['iPhone 13 mini (375 × 812)', 504, 158],
  ])('%s: the keys get lower, no less than 44, and nothing scrolls', async (_name, page, top) => {
    const { pad, gap, scrolls } = (await at(page, top)).current;
    expect(scrolls).toBe(false);
    expect(top + gap + 52 + gap + pad).toBeLessThanOrEqual(page);
    expect(pad).toBeGreaterThanOrEqual(PAD_MIN);
    expect(PAD_MIN).toBeGreaterThanOrEqual(4 * size.touch);
  });

  it('too little even for that: the page scrolls, with keys of 44', async () => {
    const { pad, scrolls, page } = (await at(344, 162)).current;
    expect(scrolls).toBe(true);
    expect(page.scrollEnabled).toBe(true);
    expect(pad).toBe(PAD_MIN);
  });

  it('the keys keep their size while the digits above them get smaller', async () => {
    const result = await at(424, 162);
    const before = result.current.pad;
    await act(async () => result.current.part('top')(layout(146)));
    expect(result.current.pad).toBe(before);
  });
});
