import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { BookmarkGrid, ROW_GAP } from '@/components/browser/BookmarkGrid';
import { appNote, shownTitle } from '@/components/browser/bookmarkNote';
import { BookmarkSheet } from '@/components/browser/BookmarkSheet';
import { DoneArranging, StartArranging } from '@/components/browser/BookmarkShelf';
import { BrowserNotice } from '@/components/browser/BrowserNotice';
import { OldWebViewNotice } from '@/components/browser/OldWebViewNotice';
import { RecentSheet } from '@/components/browser/RecentSheet';
import { useSearchGuard } from '@/components/browser/SearchGuard';
import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { Icon, Screen } from '@/components/ui';
import { GemBackdrop } from '@/components/ui/GemBackdrop';
import { withTakenBack } from '@/core/activity/activity';
import { opensOutside } from '@/core/browser/bookmarks';
import { isOpenable, refusalText } from '@/core/browser/navPolicy';
import { ownPage } from '@/core/contact';
import { disconnectSite, hostOf } from '@/core/provider/sites';
import { useJsonStore } from '@/store/jsonStore';
import { t as tl } from '@/i18n';
import { fonts, space, useTheme } from '@/theme';
import { useBrowserNoticeAgreed } from '@/wallet/browserNotice';
import { toBrowser } from '@/wallet/browserScreen';
import { getBrowserStore, getSitesStore, moveFavorite, removeFavorite, saveFavorite, type SiteLink } from '@/wallet/browserState';
import { useBrowserTabs, webParams } from '@/wallet/browserTabs';
import { openOutside } from '@/wallet/openOutside';
import { retrySiteIcons } from '@/wallet/siteIconTries';
import { saveErrorText, trySave } from '@/wallet/trySave';
import { cancelWaitingWhere } from '@/wallet/txActivity';

/**
 * 7-4 ブラウザの入口. Until its owner has agreed once to the notice about
 * the Web apps (BrowserNotice), the notice stands here alone: nothing of
 * the home is drawn behind it.
 */
export default function BrowserHomeScreen() {
  const agreed = useBrowserNoticeAgreed();
  if (!agreed) {
    return (
      <Screen title={tl('ブラウザ')} withTabBar scroll backdrop={<GemBackdrop />}>
        <BrowserNotice />
      </Screen>
    );
  }
  return <BrowserHome />;
}

/**
 * The home itself (2026-12-17, the owner's redesign): one field for a
 * search or URL with, under its right end, the small way to the sites
 * seen lately (a sheet: RecentSheet); the way back to the tabs that are
 * open (when there are any); the bookmarks, each as a card that says what
 * the site is (its icon, its name, and under it a short description); and
 * the sites allowed to see your address (with 外す to take that back,
 * M3-3). The gem of the app icon sits large and faint in the top right.
 *
 * The bookmarks are the same part as on the shelf of the panel of open
 * tabs (BookmarkGrid), here as rows under the heading 「Webアプリ」 (the
 * owner's word for them, 2026-12-17; the code keeps "bookmark"). Holding
 * one makes them loose, to take out, drag to another place, or press to
 * change the name and the description (BookmarkSheet). 「編集」 at the
 * right end of the heading does the same without holding one (taken out
 * and brought back by the owner, 2026-12-17), and 「完了」 in its place
 * ends it.
 *
 * Above it all, on Android, the card 「WebView が古くなっています」 when the phone's WebView is too old for today's
 * sites (OldWebViewNotice; the owner, 2026-12-17).
 */
function BrowserHome() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const data = useJsonStore(getBrowserStore());
  const sites = useJsonStore(getSitesStore());
  const [text, setText] = useState('');
  const openTabs = useBrowserTabs().tabs.length;
  const { width: screen, fontScale } = useWindowDimensions();
  // The bookmarks are loose: being arranged.
  const [arranging, setArranging] = useState(false);
  const [recent, setRecent] = useState(false);
  // The bookmark whose sheet is up. Kept while the sheet slides away, so that it does not go empty on the way out.
  const [marking, setMarking] = useState<SiteLink | null>(null);
  const [marks, setMarks] = useState(false);
  // How many moves of a bookmark could not be written: the cards are drawn anew after each, where they really stand.
  const [unmoved, setUnmoved] = useState(0);
  // Leaving the screen puts them back to rest.
  useFocusEffect(useCallback(() => () => setArranging(false), []));
  // A bookmark whose icon could not be looked for (the phone was offline) looks again when the screen comes into
  // view, when the app comes back to the front on it (after Wi-Fi was turned on, say), and every little while in view:
  // the connection may come back meanwhile. Which of them really ask, and how seldom, is siteMetaState's to say.
  useFocusEffect(
    useCallback(() => {
      retrySiteIcons();
      const sub = AppState.addEventListener('change', (s) => {
        if (s === 'active') retrySiteIcons();
      });
      const again = setInterval(retrySiteIcons, ICONS_AGAIN_MS);
      return () => {
        sub.remove();
        clearInterval(again);
      };
    }, []),
  );

  // A card holds its icon, or a name and two lines of description at the size of text the phone is set to.
  const row = Math.max(ROW, Math.round(20 + (23 + 2 + 34) * fontScale));
  const marked = marking ? (data.favorites.find((f) => f.url === marking.url) ?? marking) : null;

  const open = (url: string) => toBrowser(router, webParams(url));
  // What was typed is looked at first: a secret phrase or a private key is not searched for (audit A4-I1).
  const guard = useSearchGuard(text, setText, (url) => {
    // It stays here, with its words as typed: in the browser the page from before would come up in its place, and be
    // taken for the one typed (audit A4-I3).
    if (!isOpenable(url)) return toast.show(tl(refusalText(url)));
    setText('');
    open(url);
  });

  return (
    <>
      <Screen title={tl('ブラウザ')} withTabBar scroll backdrop={<GemBackdrop />}>
        {/* Android, when the phone's WebView is too old for today's sites: once a day at most (core/browser/webViewAge). */}
        <OldWebViewNotice />
        <View style={{ gap: 4 }}>
          <View style={[styles.field, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
            <Icon name="globe" color={t.colors.sub} />
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={tl('検索 / URL入力')}
              placeholderTextColor={t.colors.sub}
              accessibilityLabel={tl('検索 / URL入力')}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={guard.go}
              style={[styles.input, { color: t.colors.ink }]}
            />
          </View>
          {guard.note}
          {/* Under the field's right end: the sites seen lately are a sheet away, and take no room here. */}
          <PressableScale accessibilityRole="button" accessibilityLabel={tl('さいきん見たサイト')} hitSlop={6} onPress={() => setRecent(true)} wrapStyle={styles.recentAt} style={styles.recent}>
            <Text style={[styles.recentText, { color: t.colors.sub }]}>{tl('さいきん見たサイト')}</Text>
            <Icon name="chevronRight" size={15} color={t.colors.sub} strokeWidth={2.6} />
          </PressableScale>
        </View>

        {openTabs ? (
          // Pages opened earlier are still there: this goes back to them, with their tree showing.
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={tl('開いているタブ。{n}こ', { n: openTabs })}
            onPress={() => toBrowser(router, { tree: '1' })}
            style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
          >
            <View style={[styles.tabsIcon, { backgroundColor: t.colors.accentSoft }]}>
              <Icon name="tree" color={t.colors.accent} />
            </View>
            <Text style={[styles.rowText, { color: t.colors.ink, flex: 1 }]} numberOfLines={1}>
              {tl('開いているタブ')}
            </Text>
            <View style={[styles.count, { backgroundColor: t.colors.action }]}>
              <Text style={[styles.countText, { color: t.colors.onAction }]}>{openTabs}</Text>
            </View>
            <Icon name="chevronRight" color={t.colors.sub} />
          </PressableScale>
        ) : null}

        <View style={{ gap: 10 }}>
          <View style={styles.head}>
            <Text accessibilityRole="header" style={[styles.section, { color: t.colors.sub }]}>
              {tl('Webアプリ')}
            </Text>
            {/* At the heading's right end: 「編集」 makes the cards loose, as holding one does; 「完了」 then stands there. */}
            {data.favorites.length ? arranging ? <DoneArranging onPress={() => setArranging(false)} /> : <StartArranging onPress={() => setArranging(true)} /> : null}
          </View>
          {data.favorites.length ? (
            // Each card's place ends with the space to the next one: the last one's is taken off again.
            <View style={{ height: data.favorites.length * (row + ROW_GAP), marginBottom: -ROW_GAP }}>
              <BookmarkGrid
                key={unmoved}
                variant="rows"
                rowHeight={row}
                marks={data.favorites}
                width={screen - PAGE * 2}
                icon={MARK_ICON}
                editing={arranging}
                onEditing={setArranging}
                // EthPay's own site is opened in the phone's browser (opensOutside).
                onOpen={(url) => (opensOutside(url) ? void openOutside(toast, ownPage('/')) : open(url))}
                onEdit={(link) => {
                  setMarking(link);
                  setMarks(true);
                }}
                onRemove={(url) => void trySave(toast, () => getBrowserStore().update((d) => removeFavorite(d, url)))}
                onMove={async (url, to) => {
                  if (!(await trySave(toast, () => getBrowserStore().update((d) => moveFavorite(d, url, to))))) setUnmoved((n) => n + 1);
                }}
                ground={t.colors.surface}
              />
            </View>
          ) : (
            <View style={[styles.empty, { backgroundColor: t.colors.raise }]}>
              <Icon name="starLine" size={22} color={t.colors.sub} />
              <Text style={[styles.sub, { color: t.colors.sub, flexShrink: 1 }]}>{tl('タブの ☆ を押すと、ここに並びます')}</Text>
            </View>
          )}
        </View>

        {sites.length ? (
          <View style={{ gap: 10 }}>
            <Text style={[styles.section, { color: t.colors.sub }]}>{tl('つないでいるサイト')}</Text>
            {sites.map((s) => (
              <View key={s.origin} style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
                <Icon name="link" color={t.colors.ok} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.siteName, { color: t.colors.ink }]} numberOfLines={1} ellipsizeMode="head">
                    {hostOf(s.origin)}
                  </Text>
                  <Text style={[styles.sub, { color: t.colors.sub }]}>
                    {tl('{address} が見えます', { address: tl('{start} ・・ {end}', { start: s.address.slice(0, 6), end: s.address.slice(-4) }) })}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={tl('{site} との接続を外す', { site: hostOf(s.origin) })}
                  onPress={() => {
                    // What waits of it would still go out later (audit C287). First, and also when the rest cannot be
                    // written: then the site stays connected, and why is said (audit A4-J208).
                    const takenBack = cancelWaitingWhere((w) => w.origin === s.origin);
                    let failed: string | null = null;
                    try {
                      getSitesStore().update((l) => disconnectSite(l, s.origin));
                    } catch (e) {
                      failed = saveErrorText(e);
                    }
                    const said = withTakenBack(failed, takenBack);
                    if (said) toast.show(said);
                  }}
                  style={[styles.chip, { backgroundColor: t.colors.dangerSoft }]}
                >
                  <Text style={[styles.chipText, { color: t.colors.danger }]}>{tl('外す')}</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
      </Screen>

      <RecentSheet
        visible={recent}
        onClose={() => setRecent(false)}
        recent={data.recent}
        onOpen={(url) => {
          setRecent(false);
          open(url);
        }}
      />
      {marked ? (
        <BookmarkSheet
          visible={marks}
          onClose={() => setMarks(false)}
          url={marked.url}
          host={hostOf(marked.url)}
          name={shownTitle(marked)}
          note={marked.note ?? appNote(marked.url)}
          appNote={appNote(marked.url)}
          saved
          marks={data.favorites}
          // Not written: its sheet stays, with what was typed.
          onSave={async (name, note) => {
            if (await trySave(toast, () => getBrowserStore().update((d) => saveFavorite(d, { url: marked.url, title: name, at: marked.at, note })))) setMarks(false);
          }}
          onRemove={async () => {
            if (await trySave(toast, () => getBrowserStore().update((d) => removeFavorite(d, marked.url)))) setMarks(false);
          }}
        />
      ) : null}
    </>
  );
}

/** The screen's own margin at each side (the same as every screen's: 14 since 2026-12-17). */
const PAGE = space.screen;
const MARK_ICON = 52;
/** How often the bookmarks still without an icon are seen to while the home is in view. */
const ICONS_AGAIN_MS = 20_000;
/** A bookmark's card at the usual size of text. */
const ROW = 76;

const styles = StyleSheet.create({
  field: { height: 72, borderRadius: 24, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 12 },
  input: { flex: 1, fontSize: 19, fontWeight: '700', height: 72 },
  recentAt: { alignSelf: 'flex-end' },
  recent: { minHeight: 36, paddingLeft: 12, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 2 },
  recentText: { fontSize: 14, fontWeight: '800' },
  head: { minHeight: 30, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  section: { fontSize: 15, fontWeight: '800' },
  empty: { minHeight: 64, borderRadius: 22, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 10 },
  row: { minHeight: 68, borderRadius: 22, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
  rowText: { fontSize: 17, fontWeight: '800' },
  siteName: { fontSize: 17, fontWeight: '800' },
  sub: { fontSize: 13, fontWeight: '700' },
  tabsIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  count: { minWidth: 28, height: 28, borderRadius: 14, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  countText: { fontSize: 15, lineHeight: 19, fontFamily: fonts.numeric },
  chip: { height: 40, paddingHorizontal: 16, borderRadius: 20, justifyContent: 'center' },
  chipText: { fontSize: 15, fontWeight: '800' },
});
