import { useCallback, useMemo, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';

import { space } from '@/theme';

import { PAD, PAD_MIN } from './NumberPad';
import { SCREEN_GAP } from './Screen';

/** The room between the parts when there is less than all of them would like. */
const TIGHT_GAP = 8;

/**
 * The room a number pad has on a screen that asks for an amount (②, トークンの追加 ④), so that nothing above it is drawn
 * over or squeezed away on a short phone or with large text (audit A4, C268). What stands above the pad is measured and
 * gets its height first; the pad takes what is left, its keys down to 44 px. Where even that is not enough the page
 * scrolls (`scrolls`). On a phone with room for all of it nothing changes.
 *
 * `page` goes on the ScrollView (from the heading to the main button), `part` on each part above the pad, its own height
 * and not a stretched one. `view` is the height of the page itself. A part keeps the tallest height it had: keys that change size while an amount is typed (its
 * digits get smaller as it gets longer) would be missed by the finger.
 */
export function usePadRoom(parts: number) {
  const [view, setView] = useState(0);
  const [tall, setTall] = useState<Record<string, number>>({});
  const part = useCallback(
    (name: string) => (e: LayoutChangeEvent) => {
      const h = Math.ceil(e.nativeEvent.layout.height);
      setTall((was) => (h > (was[name] ?? 0) ? { ...was, [name]: h } : was));
    },
    [],
  );
  const above = Object.values(tall).reduce((sum, h) => sum + h, 0);
  const known = view > 0 && Object.keys(tall).length >= parts;
  const roomy = !known || view - above - parts * SCREEN_GAP >= PAD;
  const gap = roomy ? SCREEN_GAP : TIGHT_GAP;
  const left = roomy ? PAD : Math.floor(view - above - parts * gap);
  const scrolls = left < PAD_MIN;
  const page = useMemo(
    () => ({
      // The page runs to the edges of the screen and down to the button, its content where it was: a ScrollView cuts off
      // what is drawn outside it, the keys' soft shadows too.
      style: { flex: 1, marginHorizontal: -space.screen, marginBottom: -SCREEN_GAP },
      contentContainerStyle: { flexGrow: 1, gap, paddingHorizontal: space.screen, paddingBottom: SCREEN_GAP },
      onLayout: (e: LayoutChangeEvent) => setView(Math.floor(e.nativeEvent.layout.height) - SCREEN_GAP),
      scrollEnabled: scrolls,
      showsVerticalScrollIndicator: scrolls,
      keyboardShouldPersistTaps: 'handled' as const,
    }),
    [gap, scrolls],
  );
  return { page, part, gap, scrolls, view, pad: Math.max(PAD_MIN, Math.min(PAD, left)) };
}
