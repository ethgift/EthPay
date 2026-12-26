import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DomainMark } from '@/components/browser/DomainMark';
import { SiteName } from '@/components/browser/SiteName';
import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Screen } from '@/components/ui';
import { monthDayTime } from '@/core/format/time';
import { hostOf } from '@/core/provider/sites';
import { useJsonStore } from '@/store/jsonStore';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { forbidAllSites, forbidSite, getNotifySitesStore, getSiteTimersStore } from '@/wallet/siteNotifyState';
import { trySave } from '@/wallet/trySave';

/**
 * 設定 › 通知を許可したサイト (audit L24): every site the owner let
 * notify (docs/SITE_NOTIFY.md), each with the notifications it has
 * waiting on this phone, and 「止める」 for each and 「すべて止める」 for
 * all. Stopping a site takes back its leave, its waiting notifications,
 * and those already shown in the phone's list, without going back to its
 * page. A site is named by its address (never the name it gives itself);
 * what it wrote is quoted, as its notifications quote it. At the top, the
 * way to the notices sites put on the screen (お知らせの履歴, audit L27).
 * Named 「通知を許可したサイト」 since 2026-12-17 (the owner); bitcoinu.org is
 * in the list from the start and stops like any other (siteNotifyState).
 */
export default function NotifySitesScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const sites = useJsonStore(getNotifySitesStore());
  const timers = useJsonStore(getSiteTimersStore());
  // What is still to come, as of opening the screen.
  const [now] = useState(() => Date.now());
  const waiting = (origin: string) => timers.filter((x) => x.origin === origin && x.at > now).sort((a, b) => a.at - b.at);

  return (
    <Screen
      title={tl('通知を許可したサイト')}
      back
      scroll
      footer={
        sites.length ? (
          <Button
            label={tl('すべて止める')}
            variant="danger"
            onPress={async () => {
              if (await trySave(toast, forbidAllSites)) toast.show(tl('すべてのサイトの通知を止めました'));
            }}
          />
        ) : undefined
      }
    >
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={tl('お知らせの履歴')}
        onPress={() => router.push('/settings/notice-history')}
        style={[styles.history, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
      >
        <View style={[styles.historyMark, { backgroundColor: t.colors.bg }]}>
          <Icon name="bell" size={22} color={t.colors.ink} />
        </View>
        <Text style={[styles.historyText, { color: t.colors.ink }]}>{tl('お知らせの履歴')}</Text>
        <Icon name="chevronRight" size={20} color={t.colors.sub} />
      </PressableScale>
      {!sites.length ? <Text style={[styles.none, { color: t.colors.sub }]}>{tl('通知を許可したサイトはありません')}</Text> : null}
      {sites.map((s) => {
        const list = waiting(s.origin);
        return (
          <View key={s.origin} style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
            <View style={styles.head}>
              <DomainMark url={s.origin} size={44} />
              <View style={styles.name}>
                <SiteName site={hostOf(s.origin)} size={18} />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tl('{site} の通知を止める', { site: hostOf(s.origin) })}
                hitSlop={8}
                onPress={async () => {
                  if (await trySave(toast, () => forbidSite(s.origin))) toast.show(tl('通知を止めました'));
                }}
                style={[styles.stop, { backgroundColor: t.colors.dangerSoft }]}
              >
                <Text style={[styles.stopText, { color: t.colors.danger }]}>{tl('止める')}</Text>
              </Pressable>
            </View>
            {list.length ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.label, { color: t.colors.sub }]}>{tl('これから出る通知 {n}件', { n: list.length })}</Text>
                {list.map((x) => (
                  <View key={x.id} style={styles.timer}>
                    <Text style={[styles.when, { color: t.colors.ink }]}>{monthDayTime(x.at)}</Text>
                    <Text style={[styles.what, { color: t.colors.sub }]} numberOfLines={1}>
                      {tl('「{title}」', { title: x.title })}
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={[styles.label, { color: t.colors.sub }]}>{tl('予定の通知はありません')}</Text>
            )}
          </View>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  history: { height: 64, borderRadius: 24, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  historyMark: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  historyText: { flex: 1, fontSize: 17, fontWeight: '800' },
  none: { fontSize: 16, fontWeight: '700', textAlign: 'center', marginTop: 24 },
  card: { borderRadius: 26, padding: 16, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { flex: 1, minWidth: 0 },
  stop: { height: 40, paddingHorizontal: 16, borderRadius: 20, justifyContent: 'center' },
  stopText: { fontSize: 15, fontWeight: '800' },
  label: { fontSize: 14, fontWeight: '700' },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  when: { fontSize: 15, fontWeight: '800' },
  what: { flex: 1, fontSize: 14, fontWeight: '700' },
});
