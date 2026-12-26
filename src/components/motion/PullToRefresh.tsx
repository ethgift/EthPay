import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, type ScrollViewProps } from 'react-native';

import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

type Props = Omit<ScrollViewProps, 'refreshControl'> & {
  refreshing: boolean;
  onRefresh: () => void;
  children: ReactNode;
};

/**
 * 14 Pull to refresh. Uses the platform's own control (it already follows the
 * system motion setting) tinted with the accent color.
 */
export function PullToRefresh({ refreshing, onRefresh, children, ...rest }: Props) {
  const t = useTheme();
  return (
    <ScrollView
      {...rest}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={t.colors.accent}
          colors={[t.colors.accent]}
          progressBackgroundColor={t.colors.surface}
          title={tl('更新しています')}
          titleColor={t.colors.sub}
        />
      }
    >
      {children}
    </ScrollView>
  );
}
