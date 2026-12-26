import { StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { PressableScale } from '@/components/motion/PressableScale';
import { Icon } from '@/components/ui';
import type { SiteLink } from '@/core/browser/bookmarks';
import { hostOf } from '@/core/provider/sites';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { domainOf } from './bookmarkNote';
import { DomainMark } from './DomainMark';

type Props = {
  visible: boolean;
  onClose: () => void;
  /** The sites, the one last seen first. */
  recent: SiteLink[];
  /** Open a site's front page. The screen closes the sheet. */
  onOpen: (url: string) => void;
};

/**
 * 7-4 さいきん見たサイト: the sites visited lately, in a sheet that the
 * small link under the search field opens (2026-12-17: they no longer
 * take room on the browser's home).
 *
 * A site goes by its registrable domain and the host it was on; the name
 * and the icon a page gives itself are not used here (audit L7): a page
 * visited once could call itself anything, and leave a trusted-looking
 * way back. Only a bookmark the owner saved carries a site's own name and
 * icon.
 */
export function RecentSheet({ visible, onClose, recent, onOpen }: Props) {
  const t = useTheme();
  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel={tl('さいきん見たサイト')}>
      <View style={{ gap: 10 }}>
        <Text accessibilityRole="header" style={[styles.title, { color: t.colors.ink }]}>
          {tl('さいきん見たサイト')}
        </Text>
        {recent.length ? (
          recent.map((link) => {
            const site = domainOf(link.url);
            const host = hostOf(link.url);
            return (
              <PressableScale
                key={link.url}
                accessibilityRole="link"
                accessibilityLabel={host || site}
                onPress={() => onOpen(link.url)}
                style={[styles.row, { backgroundColor: t.colors.bg }]}
              >
                <DomainMark url={link.url} size={40} />
                <View style={{ flex: 1, gap: 1 }}>
                  <Text style={[styles.site, { color: t.colors.ink }]} numberOfLines={1} ellipsizeMode="head">
                    {site}
                  </Text>
                  {host && host !== site ? (
                    <Text style={[styles.host, { color: t.colors.sub }]} numberOfLines={1} ellipsizeMode="head">
                      {host}
                    </Text>
                  ) : null}
                </View>
                <Icon name="chevronRight" color={t.colors.sub} />
              </PressableScale>
            );
          })
        ) : (
          <Text style={[styles.none, { color: t.colors.sub }]}>{tl('まだありません。サイトを開くと、ここに並びます。')}</Text>
        )}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 20, fontWeight: '800', marginBottom: 4 },
  row: { minHeight: 64, borderRadius: 20, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 14 },
  site: { fontSize: 17, fontWeight: '800' },
  host: { fontSize: 13, fontWeight: '700' },
  none: { fontSize: 15, lineHeight: 22, fontWeight: '700', paddingVertical: 18, textAlign: 'center' },
});
