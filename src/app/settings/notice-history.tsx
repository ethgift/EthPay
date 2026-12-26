import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DomainMark } from '@/components/browser/DomainMark';
import { BottomSheet } from '@/components/motion/BottomSheet';
import { useToast } from '@/components/motion/Toast';
import { Button, Screen } from '@/components/ui';
import { monthDayTime } from '@/core/format/time';
import { hostOf } from '@/core/provider/sites';
import { useJsonStore } from '@/store/jsonStore';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { openSite } from '@/wallet/siteNotice';
import { LOG_DAYS, clearNoticeLog, getNoticeLogStore } from '@/wallet/siteNoticeLog';
import { mayOpenFromNotice } from '@/wallet/siteNotifyState';
import { trySave } from '@/wallet/trySave';

const KEEP_MS = LOG_DAYS * 86_400_000;

/**
 * 設定 › 通知を許可したサイト › お知らせの履歴 (audit L27): the notices sites put on the app's screen, kept on
 * this phone only, newest first (siteNoticeLog). Each row is the site speaking: its address and the initial of its
 * domain first, then what it wrote, as plain text. Tapping a row opens its page, as tapping the notice did, while
 * the site may still notify (a site whose leave was taken back opens nothing: audit L24). 「すべて消す」 asks first.
 */
export default function NoticeHistoryScreen() {
  const t = useTheme();
  const toast = useToast();
  const log = useJsonStore(getNoticeLogStore());
  const [asking, setAsking] = useState(false);
  // As of opening the screen: no older than the days kept, even before the list is next written.
  const [now] = useState(() => Date.now());
  const list = log.filter((n) => n.at > now - KEEP_MS);

  return (
    <Screen
      title={tl('お知らせの履歴')}
      back
      scroll
      footer={list.length ? <Button label={tl('すべて消す')} variant="danger" onPress={() => setAsking(true)} /> : undefined}
    >
      {!list.length ? <Text style={[styles.none, { color: t.colors.sub }]}>{tl('お知らせはまだありません')}</Text> : null}
      {list.map((n) => {
        const host = hostOf(n.origin);
        const opens = mayOpenFromNotice(n.url);
        return (
          <Pressable
            key={n.id}
            testID={`notice-log-${n.id}`}
            accessibilityRole={opens ? 'button' : undefined}
            accessibilityLabel={rowLabel(host, n.title, n.body, monthDayTime(n.at), opens)}
            disabled={!opens}
            onPress={() => openSite({ url: n.url, tab: n.tab })}
            style={({ pressed }) => [styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft, opacity: pressed ? 0.7 : 1 }]}
          >
            <DomainMark url={n.origin} size={40} />
            <View style={styles.words}>
              <View style={styles.top}>
                <Text style={[styles.from, { color: t.colors.sub }]} numberOfLines={1} ellipsizeMode="head">
                  {host}
                </Text>
                <Text style={[styles.when, { color: t.colors.sub }]}>{monthDayTime(n.at)}</Text>
              </View>
              <Text style={[styles.title, { color: t.colors.ink }]} numberOfLines={2}>
                {n.title}
              </Text>
              {n.body ? (
                <Text style={[styles.body, { color: t.colors.sub }]} numberOfLines={3}>
                  {n.body}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}

      <BottomSheet visible={asking} onClose={() => setAsking(false)} accessibilityLabel={tl('お知らせの履歴を消す')}>
        <View style={{ gap: 14 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('お知らせの履歴をすべて消しますか？')}</Text>
          <Text style={[styles.sheetSub, { color: t.colors.sub }]}>{tl('元にはもどせません。')}</Text>
          <Button
            label={tl('消す')}
            variant="danger"
            onPress={async () => {
              const gone = await trySave(toast, clearNoticeLog);
              setAsking(false);
              if (gone) toast.show(tl('履歴を消しました'));
            }}
          />
          <Button label={tl('キャンセル')} variant="secondary" onPress={() => setAsking(false)} />
        </View>
      </BottomSheet>
    </Screen>
  );
}

/** What a screen reader hears for a row: who wrote, what, when, and whether tapping opens the page. */
function rowLabel(site: string, title: string, body: string | undefined, date: string, opens: boolean): string {
  if (body) {
    return opens
      ? tl('{site} から。{title}。{body}。{date}。ページを開く', { site, title, body, date })
      : tl('{site} から。{title}。{body}。{date}', { site, title, body, date });
  }
  return opens ? tl('{site} から。{title}。{date}。ページを開く', { site, title, date }) : tl('{site} から。{title}。{date}', { site, title, date });
}

const styles = StyleSheet.create({
  none: { fontSize: 16, fontWeight: '700', textAlign: 'center', marginTop: 24 },
  row: { borderRadius: 24, padding: 14, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  words: { flex: 1, minWidth: 0, gap: 2 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  from: { flex: 1, fontSize: 13, fontWeight: '700' },
  when: { fontSize: 13, fontWeight: '700' },
  title: { fontSize: 16, fontWeight: '800', lineHeight: 22 },
  body: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
  sheetSub: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
});
