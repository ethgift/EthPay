// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme';

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[t.type.label, { color: t.colors.sub }]}>
        {title}
      </Text>
      {children}
    </View>
  );
}

type CellProps = {
  n: string;
  title: string;
  use: string;
  children: ReactNode;
  /** Tap the stage to play the demo again. */
  onReplay?: () => void;
  wide?: boolean;
  stageHeight?: number;
};

/** One motion demo, laid out like the cells in docs/mockups/Motion.dc.html. */
export function MotionCell({ n, title, use, children, onReplay, wide, stageHeight = 104 }: CellProps) {
  const t = useTheme();
  const stageStyle = [styles.stage, { height: stageHeight, backgroundColor: t.colors.bg }];
  return (
    <View
      style={[
        styles.cell,
        wide ? styles.wide : styles.half,
        { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft },
      ]}
    >
      {onReplay ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${title}をもう一度`} onPress={onReplay} style={stageStyle}>
          {children}
        </Pressable>
      ) : (
        <View style={stageStyle}>{children}</View>
      )}
      <Text style={[styles.n, { color: t.colors.accent }]}>{n}</Text>
      <Text style={[styles.title, { color: t.colors.ink }]}>{title}</Text>
      <Text style={[styles.use, { color: t.colors.sub }]}>{use}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 14 },
  cell: { borderRadius: 24, padding: 16, gap: 8 },
  half: { width: '47.5%', flexGrow: 1 },
  wide: { width: '100%' },
  stage: { borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  n: { fontSize: 12, fontWeight: '800' },
  title: { fontSize: 16, fontWeight: '800' },
  use: { fontSize: 13, lineHeight: 19, fontWeight: '600' },
});
