import { useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { WebViewProps } from 'react-native-webview';

import { PageMissing } from '@/components/browser/PageMissing';
import { SiteName } from '@/components/browser/SiteName';
import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button, Icon } from '@/components/ui';
import { approved, mayAsk, refused, type Gate } from '@/core/browser/askThrottle';
import { NO_PAGE_DIALOGS, pageDialogsFor } from '@/core/browser/pageDialogs';
import { parseWebUrl } from '@/core/browser/siteUrl';
import { decideGuideNav, isGuideHost } from '@/core/guide/guideNav';
import type { GuideStep } from '@/core/guide/rpcGuides';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useSiteNoticesHeld } from '@/wallet/siteNotice';

type WebViewComponent = React.ComponentType<WebViewProps>;
function loadWebView(): WebViewComponent | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- guarded: builds without the module still start
    return require('react-native-webview').default as WebViewComponent;
  } catch {
    return null;
  }
}
const WebView = loadWebView();

const originOf = (url: string) => {
  const p = parseWebUrl(url);
  return p.ok ? p.url.origin : null;
};

export const OUTSIDE_BAND = msg('ここは手順のサイトの外です。ここで見た URL やキーは使わないでください。');
export const BACK_FIRST = msg('手順のサイトに戻ってから登録してください。');
export const ASK_OUTSIDE = msg('このページは手順の外です。ふだんのブラウザで開きますか？');

type Props = {
  /** The provider's page the guide starts on. */
  url: string;
  /** The provider's own hosts, bundled with the guide (a file from elsewhere cannot change them). */
  hosts: readonly string[];
  steps: readonly GuideStep[];
  onClose: () => void;
  /** The last step: on to the screen where the key is pasted. */
  onDone: () => void;
};

/**
 * A provider's own site with a step sheet (docs/SCREENS.md 3-2): nothing injected, nothing read from the page.
 * Audit R2-L2: the top frame stays on the provider's hosts; a link elsewhere is offered to the phone's ordinary
 * browser after a question (D73), another app is refused. The name in the bar is the page that has loaded (as in
 * the dApp browser, M5): on a page outside the hosts it turns red with a band, and the last step waits until the
 * guide is back. R2-I1 (D75): no sign-in is kept; the next guide signs in again.
 */
export function GuideBrowser({ url, hosts, steps, onClose, onDone }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState(url);
  // How often the web view was made anew, and the one whose page's process has ended (as in the browser, app/web.tsx).
  const [made, setMade] = useState(0);
  const [endedIn, setEndedIn] = useState<number | null>(null);
  const [step, setStep] = useState(0);
  const [sheet, setSheet] = useState(true);
  const [ask, setAsk] = useState<string | null>(null);
  // A sheet of the app is up, this screen's own among them: none of the page's own windows then (audit A4-M5).
  const held = useSiteNoticesHeld();
  const asking = useRef(false);
  const gate = useRef<Gate | undefined>(undefined);
  const inside = isGuideHost(shown, hosts);
  const at = parseWebUrl(shown);
  const s = steps[step];
  const last = step === steps.length - 1;

  const askOutside = (to: string) => {
    if (asking.current || !mayAsk(gate.current, Date.now())) return;
    asking.current = true;
    setSheet(false);
    setAsk(to);
  };
  const answer = (open: boolean) => {
    if (!asking.current) return;
    if (open && ask) {
      gate.current = approved(gate.current);
      Linking.openURL(ask).catch(() => {});
    } else {
      gate.current = refused(gate.current, Date.now());
    }
    asking.current = false;
    setAsk(null);
  };

  return (
    <View style={[styles.root, { backgroundColor: t.colors.bg }]}>
      <View style={[styles.bar, { paddingTop: insets.top + 12 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tl('ブラウザを閉じる')}
          onPress={onClose}
          style={[styles.round, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
        >
          <Icon name="close" color={t.colors.ink} />
        </Pressable>
        <View
          testID="guide-pill"
          accessible
          accessibilityLabel={
            inside
              ? tl('手順のサイトです：{site}', { site: at.ok ? at.url.host : tl('読めないアドレス') })
              : tl('手順のサイトの外です：{site}', { site: at.ok ? at.url.host : tl('読めないアドレス') })
          }
          style={[styles.pill, { backgroundColor: inside ? t.colors.surface : t.colors.dangerSoft, boxShadow: t.shadows.soft }]}
        >
          <Icon name={inside ? 'lock' : 'warning'} size={18} color={inside ? t.colors.ok : t.colors.danger} />
          <SiteName site={shown} size={15} color={inside ? t.colors.ink : t.colors.danger} />
        </View>
        <Pressable accessibilityRole="button" onPress={() => setSheet(true)} style={[styles.stepsBtn, { backgroundColor: t.colors.action }]}>
          <Text style={[styles.stepsText, { color: t.colors.onAction }]}>{tl('手順')}</Text>
        </Pressable>
      </View>
      {!inside ? (
        <View testID="guide-band" style={[styles.band, { backgroundColor: t.colors.dangerSoft }]}>
          <Text style={[styles.bandText, { color: t.colors.danger }]}>{tl(OUTSIDE_BAND)}</Text>
        </View>
      ) : null}
      {WebView && endedIn === made ? (
        <View style={styles.missing}>
          <PageMissing
            over="page"
            // No sign-in is kept (below): the guide starts again where it started, its steps too.
            onRetry={() => {
              setShown(url);
              setMade((n) => n + 1);
              setStep(0);
              setSheet(true);
            }}
          />
        </View>
      ) : WebView ? (
        <WebView
          key={made}
          source={{ uri: url }}
          style={{ flex: 1 }}
          // No sign-in kept, and none shared with the dApp browser (audit R2-I1, D75).
          incognito
          setSupportMultipleWindows={false}
          // Every navigation is decided here; the library hands nothing to Linking on its own (audit L6).
          originWhitelist={['*']}
          onShouldStartLoadWithRequest={(r: { url: string; isTopFrame?: boolean }) => {
            const d = decideGuideNav(r, hosts);
            if (!d.load && d.outside) askOutside(d.outside);
            return d.load;
          }}
          // The page that has loaded names the bar; a page of the same site moves it at once (pushState).
          onLoad={(e: { nativeEvent: { url: string } }) => setShown(e.nativeEvent.url)}
          onNavigationStateChange={(n: { url: string }) => setShown((at) => (originOf(n.url) !== null && originOf(n.url) === originOf(at) ? n.url : at))}
          // No camera or microphone for pages (audit R2-M2).
          mediaCapturePermissionGrantType="deny"
          // The page's own alert and confirm: with the provider's name, never over a sheet; no prompt (audit A4-M5).
          pageDialogs={inside && !held && !sheet && ask === null ? pageDialogsFor(shown) : NO_PAGE_DIALOGS}
          // A download is refused without a word (audit R2-L1; Android saves nothing in the patched library).
          onFileDownload={() => {}}
          // Android, and the iPhone.
          onRenderProcessGone={() => setEndedIn(made)}
          onContentProcessDidTerminate={() => setEndedIn(made)}
        />
      ) : (
        <View style={styles.missing}>
          <Text style={[styles.label, { color: t.colors.sub }]}>{tl('このビルドでは、まだブラウザを使えません')}</Text>
        </View>
      )}

      <BottomSheet visible={ask !== null} onClose={() => answer(false)} accessibilityLabel={tl('手順の外のページ')}>
        <View style={{ gap: 18 }}>
          <Text style={[t.type.h1, { color: t.colors.ink, fontSize: 24, textAlign: 'center' }]} accessibilityRole="header">
            {ask ? tl(ASK_OUTSIDE) : ''}
          </Text>
          {ask ? <SiteName site={ask} size={17} align="center" /> : null}
          <Button label={tl('開く')} onPress={() => answer(true)} />
          <Button label={tl('やめる')} variant="secondary" onPress={() => answer(false)} />
        </View>
      </BottomSheet>

      <BottomSheet visible={sheet} onClose={() => setSheet(false)} accessibilityLabel={tl('手順')}>
        <View style={{ gap: 16 }}>
          <View style={styles.stepHead}>
            <View style={[styles.num, { backgroundColor: t.colors.action }]}>
              <Text style={[t.type.num, styles.numText, { color: t.colors.onAction }]}>{step + 1}</Text>
            </View>
            <Text style={[t.type.h1, { color: t.colors.ink, fontSize: 24, flex: 1 }]}>{s.title}</Text>
          </View>
          <Text style={[styles.stepText, { color: t.colors.ink }]}>{s.text}</Text>
          <View style={styles.dots}>
            {steps.map((_, i) => (
              <View key={i} style={[styles.dot, i === step && styles.dotOn, { backgroundColor: i === step ? t.colors.accent : t.colors.mute }]} />
            ))}
          </View>
          <View style={styles.nav}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tl('前の手順')}
              disabled={step === 0}
              onPress={() => setStep((x) => x - 1)}
              style={[styles.prev, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft, opacity: step === 0 ? 0.4 : 1 }]}
            >
              <Icon name="back" color={t.colors.ink} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Button
                label={last ? tl('APIキーを登録する') : tl('つぎへ')}
                disabled={last && !inside}
                onPress={() => {
                  if (!last) return setStep((x) => x + 1);
                  if (!inside) return;
                  setSheet(false);
                  onDone();
                }}
              />
            </View>
          </View>
          {last && !inside ? <Text style={[styles.label, { color: t.colors.danger }]}>{tl(BACK_FIRST)}</Text> : null}
          <Text style={[styles.label, { color: t.colors.sub }]}>{tl('サイトの画面やボタンの名前は、変わることがあります。')}</Text>
        </View>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: '700' },
  root: { flex: 1 },
  bar: { paddingHorizontal: 16, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  round: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  pill: { flex: 1, minWidth: 0, height: 48, borderRadius: 24, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepsBtn: { height: 48, paddingHorizontal: 18, borderRadius: 24, justifyContent: 'center' },
  stepsText: { fontSize: 15, fontWeight: '800' },
  band: { marginHorizontal: 16, marginBottom: 10, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  bandText: { fontSize: 14, fontWeight: '800', lineHeight: 21 },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  num: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  numText: { fontSize: 26 },
  stepText: { fontSize: 17, fontWeight: '700', lineHeight: 27 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotOn: { width: 26 },
  nav: { flexDirection: 'row', gap: 12 },
  prev: { width: 76, height: 64, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
});
