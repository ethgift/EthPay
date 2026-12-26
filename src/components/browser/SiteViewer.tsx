import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { WebViewProps } from 'react-native-webview';

import { FlowFill } from '@/components/motion/FlowFill';
import { useSheetUp } from '@/components/motion/sheetsUp';
import { SurfaceContext } from '@/components/motion/surface';
import { Icon } from '@/components/ui';
import { OfflineBand } from '@/components/ui/OfflineBand';
import { decideNav, isOpenable, refusalText } from '@/core/browser/navPolicy';
import { NO_PAGE_DIALOGS } from '@/core/browser/pageDialogs';
import { COVER_LIMIT } from '@/core/browser/pageShown';
import { parseWebUrl } from '@/core/browser/siteUrl';
import { siteWarnings } from '@/core/provider/phishing';
import { t as tl } from '@/i18n';
import { loadingFlow, useTheme } from '@/theme';
import { whenLocked } from '@/wallet/lockSignal';
import { useHoldSiteNotices } from '@/wallet/siteNotice';

import { warningText } from './AddressSheet';
import { OldWebViewNotice } from './OldWebViewNotice';
import { SiteName } from './SiteName';
import { TxNoticeLayer } from './TxNoticeLayer';

type WebViewHandle = { goBack(): void };
type WebViewComponent = React.ComponentType<WebViewProps & { ref?: React.Ref<WebViewHandle> }>;
function loadWebView(): WebViewComponent | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- guarded: builds without the module still start
    return require('react-native-webview').default as WebViewComponent;
  } catch {
    return null;
  }
}
const WebView = loadWebView();

/**
 * 「URLを開いて確認する」 (7-8 ③, 7-9 編集): a site to look at only (the owner's decision D10 of 2026-12-24, audit A4-L5).
 * It is opened to see whose it is, so it is a site nobody has trusted yet, and it never meets the wallet: this is not
 * the dApp browser (/web). Nothing is put into the page and nothing it says is listened to, as in the key guide's
 * browser (GuideBrowser). Looking at a site here never signs the owner out of one in the dApp browser.
 *
 * A window of its own over everything: the token's edit sheet is one too, and a page drawn in the screen would lie
 * under it. × puts it away at once, and what is under it is as it was left. The phone's Back goes one page back while
 * there is one.
 *
 * Links are followed in the same view, to other sites too, so the bar says where one is: the page that has come, never
 * the one being asked for (audits M5, D115). No lock and nothing green: the app does not vouch for a site. Web pages
 * only: any other address (another app's, a script, a file) is refused without a word, unless no page has come yet:
 * then none will, and that is said.
 *
 * `closeSheet` puts away the sheet it was opened from, if it was opened from one: a tapped notice of a transaction leads
 * to the history, which would come up under that sheet.
 */
export function SiteViewer({ url, onClose, closeSheet }: { url: string; onClose: () => void; closeSheet?: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const web = useRef<WebViewHandle>(null);
  /** The page that has come last; null before the first. */
  const [page, setPage] = useState<string | null>(null);
  /** Whether one has: read by the library's handlers, which may be the ones made before it came. */
  const came = useRef(false);
  /** The address of the load that failed last, until another starts. '' for a first one that ends in no page at all. */
  const [failed, setFailed] = useState<string | null>(null);
  /** The page's own process has ended (it crashed, or took too much memory): nothing is left to look at or go back to. */
  const [ended, setEnded] = useState(false);
  /** The first page has been waited for long enough. */
  const [late, setLate] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);

  // An iPhone shows one window at a time: a sheet that is to come up waits until this one has gone.
  useSheetUp(true);
  useHoldSiteNotices(true);
  // Never over the lock screen, and not back by itself after it. (The lock drops the screen this belongs to as well.)
  useEffect(() => whenLocked(onClose), [onClose]);
  // Nor over another of the wallet's screens: one a link opens from outside comes up under this window.
  const inFront = useIsFocused();
  useEffect(() => {
    if (!inFront) onClose();
  }, [inFront, onClose]);

  // No page to look at: the first one did not come, its process ended, or, on Android, the phone's own error page took
  // the place of the one before. An iPhone leaves the page before where it was.
  const blank = ended || (failed !== null && (page === null || (Platform.OS === 'android' && page === failed)));
  const at = blank ? null : page;
  // An address that names no site says so itself (SiteName).
  const warnings = at !== null && parseWebUrl(at).ok ? siteWarnings(at) : [];
  const openable = isOpenable(url);
  /** What stands in the page's place where there is none to show. */
  const instead = !WebView ? tl('このビルドでは、まだブラウザを使えません') : !openable ? tl(refusalText(url)) : blank ? tl('ページを開けませんでした') : null;

  /** The first page is still on its way, as far as anyone has told. */
  const waiting = at === null && instead === null;
  // Not every load tells how it ends, or ends at all: a server that does not answer, one that answers with nothing (204),
  // and an iPhone's own warning of a fraudulent site, which WebKit draws in the web view and waits on. So the cover goes
  // after a while, as in the browser. What is said then stands in the line above, and nothing lies on the web view: that
  // warning is what the owner is to see. A page that comes after all is shown as any other.
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setLate(true), COVER_LIMIT);
    return () => clearTimeout(timer);
  }, [waiting]);
  const unopened = waiting ? late : failed !== null && !blank;
  const red = [...warnings.map(warningText), ...(unopened ? [tl('ページを開けませんでした')] : [])];

  /**
   * The first load has ended, and what it led to is no page: another app's address, a file. Not told as `url` having
   * failed: on Android a page that is there under that address after all (it was told of a moment later) would be taken
   * for the phone's error page.
   */
  const noPage = () => {
    if (!came.current) setFailed('');
  };
  const gone = () => {
    setEnded(true);
    setCanGoBack(false);
  };

  return (
    <Modal transparent visible animationType="none" onRequestClose={() => (canGoBack ? web.current?.goBack() : onClose())} statusBarTranslucent navigationBarTranslucent>
      <SurfaceContext.Provider value="screen">
        <Animated.View
          testID="site-viewer"
          entering={FadeIn.duration(140)}
          accessibilityViewIsModal
          // The focus of a field in the page is this window's own: it would reach the sheet this was opened from through
          // React's tree, and lift it for a keyboard it is not under.
          onFocus={(e) => e.stopPropagation()}
          onBlur={(e) => e.stopPropagation()}
          style={[styles.root, { backgroundColor: t.colors.bg, paddingBottom: insets.bottom }]}
        >
          <View style={[styles.bar, { paddingTop: insets.top + 12 }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tl('ブラウザを閉じる')}
              onPress={onClose}
              style={[styles.round, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
            >
              <Icon name="close" color={t.colors.ink} />
            </Pressable>
            {at !== null ? (
              <View testID="viewer-site" style={[styles.pill, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
                {/* Red when it is warned of for anything but plain http, as in the browser's address sheet. Never cut: this
                    is what the owner opened the view for, and it is written in full nowhere else in it. */}
                <SiteName site={at} page whole size={15} color={warnings.some((w) => w.kind !== 'http') ? t.colors.danger : t.colors.ink} />
              </View>
            ) : null}
          </View>
          <View style={styles.says}>
            <Text style={[styles.only, { color: t.colors.sub }]}>{tl('見るだけの画面です。ウォレットにはつながりません。')}</Text>
            {/* The look and the words of the browser's address sheet (the owner's decision D4 for plain http). */}
            {red.length ? (
              <Text testID="viewer-red" accessibilityLiveRegion="polite" style={[styles.red, { color: t.colors.danger }]}>
                {red.join('\n')}
              </Text>
            ) : null}
          </View>
          <OldWebViewNotice style={styles.oldWebView} />
          <View style={styles.page}>
            {/* The first address is not asked about on Android: one the app does not open is never given to the web view.
                One whose page's process has ended is of no more use, and is to be taken out (Android's documents:
                WebViewClient.onRenderProcessGone). */}
            {WebView && openable && !ended ? (
              <View style={styles.page} aria-hidden={instead !== null}>
                <WebView
                  ref={web}
                  source={{ uri: url }}
                  style={{ flex: 1, backgroundColor: t.colors.bg }}
                  // iPhone: a store of this view's own, and nothing in it is kept. Not on Android, which has one cookie
                  // store for the whole app: incognito empties it as the view opens and again as it goes, and the owner
                  // would be signed out of the dApp browser's sites. There the store is shared. A site only ever sees
                  // its own cookies, and what other companies put into its page gets none (this view's own setting).
                  incognito={Platform.OS === 'ios'}
                  thirdPartyCookiesEnabled={false}
                  // A link that asks for a new window opens in this one.
                  setSupportMultipleWindows={false}
                  // Every navigation is decided here; the library hands nothing to Linking on its own (audit L6).
                  originWhitelist={['*']}
                  onShouldStartLoadWithRequest={(r) => {
                    const { load } = decideNav(r);
                    if (!load) noPage();
                    return load;
                  }}
                  onLoadStart={(e) => {
                    const { url: now, mainDocumentURL } = e.nativeEvent;
                    // An iPhone tells of a load twice: as it is asked for, and, with mainDocumentURL, once its page has
                    // come (D115). Android tells only of a page that has come, its own error page among them: that one
                    // under the address that failed.
                    if (Platform.OS === 'ios' && !mainDocumentURL) return setFailed(null);
                    came.current = true;
                    setPage(now);
                    setFailed((f) => (f === now ? f : null));
                  }}
                  onNavigationStateChange={(n) => setCanGoBack(n.canGoBack)}
                  onError={(e) => {
                    // The library's own page of the error, in English, stays away.
                    e.preventDefault();
                    setFailed(e.nativeEvent.url);
                  }}
                  onRenderProcessGone={gone}
                  onContentProcessDidTerminate={gone}
                  // An iPhone has no Back: a swipe from the edge.
                  allowsBackForwardNavigationGestures
                  mediaPlaybackRequiresUserAction
                  // No camera or microphone for pages (audit R2-M2).
                  mediaCapturePermissionGrantType="deny"
                  // No alert, confirm or prompt of the page's: one after another would keep × out of reach.
                  pageDialogs={NO_PAGE_DIALOGS}
                  // A download is refused without a word (audit R2-L1).
                  onFileDownload={noPage}
                />
              </View>
            ) : null}
            {instead ? (
              <View style={[StyleSheet.absoluteFill, styles.instead, { backgroundColor: t.colors.bg }]}>
                <Text accessibilityLiveRegion="polite" style={[styles.insteadText, { color: t.colors.sub }]}>
                  {instead}
                </Text>
              </View>
            ) : waiting && !late ? (
              // Until the first page comes: greys drifting in place of the white of an empty page, as in the browser.
              // It takes the touches: what lies under it unseen may be the buttons of the phone's own warning.
              <Animated.View
                testID="viewer-cover"
                accessible
                accessibilityLabel={tl('読み込み中')}
                exiting={FadeOut.duration(260)}
                style={StyleSheet.absoluteFill}
              >
                <FlowFill flow={loadingFlow(t.scheme)} period={5200} />
              </Animated.View>
            ) : null}
          </View>
        </Animated.View>
      </SurfaceContext.Provider>
      {/* This window covers the app's own layer of notices: it draws them itself. */}
      <TxNoticeLayer
        closeSheet={() => {
          onClose();
          closeSheet?.();
        }}
      />
      {/* This window covers the app's offline strip too: it draws it itself. The bar stands under it (OfflineArea). */}
      <OfflineBand />
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  bar: { paddingHorizontal: 16, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  round: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  pill: { flex: 1, minWidth: 0, minHeight: 48, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 4, justifyContent: 'center' },
  says: { paddingHorizontal: 20, paddingBottom: 10 },
  only: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  red: { marginTop: 2, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  oldWebView: { marginHorizontal: 12, marginBottom: 10 },
  page: { flex: 1, overflow: 'hidden' },
  instead: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  insteadText: { fontSize: 14, lineHeight: 21, fontWeight: '700', textAlign: 'center' },
});
