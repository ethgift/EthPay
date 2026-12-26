import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, Icon } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/** A read shorter than this shows nothing (D129). */
export const READING_SHOWN_AFTER_MS = 300;

/**
 * Whether to show that a payment request's token is still being read (audit A2-L38, D129): `set(true)` when the read
 * begins, `set(false)` when it ends or is given up. Shown only once it has taken READING_SHOWN_AFTER_MS.
 */
export function useReading(): [boolean, (on: boolean) => void] {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const set = useCallback((on: boolean) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (on) timer.current = setTimeout(() => setShown(true), READING_SHOWN_AFTER_MS);
    else setShown(false);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return [shown, set];
}

/**
 * 「読んでいます…」 and 「やめる」, while a payment request's token is read from its contract (audit A2-L38, D129): the
 * owner sees the wait, and can stop it plainly. `onCamera`: drawn over the scanner's dark camera.
 */
export function ReadingNote({ onCancel, onCamera }: { onCancel: () => void; onCamera?: boolean }) {
  const t = useTheme();
  const ink = onCamera ? '#F3F7FF' : t.colors.ink;
  return (
    <View testID="reading-note" style={[styles.box, { backgroundColor: onCamera ? 'rgba(2,5,12,0.86)' : t.colors.surface, boxShadow: onCamera ? 'none' : t.shadows.soft }]}>
      <View style={styles.row} accessibilityLiveRegion="polite">
        <Icon name="hourglass" color={ink} />
        <Text style={[styles.text, { color: ink }]}>{tl('読んでいます…')}</Text>
      </View>
      <Button label={tl('やめる')} variant="secondary" onPress={onCancel} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 24, padding: 16, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  text: { fontSize: 17, fontWeight: '800' },
});
