import { Link, type Href } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BackButton } from '@/components/ui/BackButton';
import { space, useTheme } from '@/theme';

export type StubLink = { href: Href; label: string };

type Props = {
  title: string;
  /** Mockup screen id from docs/SCREENS.md, e.g. "2-1". */
  screenId?: string;
  links?: StubLink[];
  /** Round back button before the title. Tab roots pass false. */
  back?: boolean;
  children?: React.ReactNode;
};

/**
 * Temporary placeholder used by the M0 route skeleton. Each real screen
 * replaces it in M1 and later.
 */
export function ScreenStub({ title, screenId, links = [], back = true, children }: Props) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: t.colors.bg, backgroundImage: t.gradients.screen }}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 16 }]}
    >
      <View style={styles.header}>
        {back ? <BackButton /> : null}
        <Text style={[t.type.h1, styles.title, { color: t.colors.ink }]} accessibilityRole="header">
          {title}
        </Text>
      </View>
      {screenId ? <Text style={[t.type.small, { color: t.colors.sub }]}>{screenId}</Text> : null}
      {children}
      <View style={styles.links}>
        {links.map((l) => (
          <Link
            key={String(l.href)}
            href={l.href}
            style={[
              styles.link,
              t.type.bodyBold,
              { backgroundColor: t.colors.surface, color: t.colors.accent, boxShadow: t.shadows.soft },
            ]}
          >
            {l.label}
          </Link>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.screen, paddingBottom: 140, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 48 },
  title: { flexShrink: 1 },
  links: { marginTop: 12, gap: 10 },
  link: {
    minHeight: 56,
    paddingHorizontal: 20,
    paddingVertical: 17,
    borderRadius: 20,
    overflow: 'hidden',
  },
});
