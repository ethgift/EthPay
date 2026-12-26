import * as Clipboard from 'expo-clipboard';
import { useRef, useState, type ComponentRef } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { haptic } from '@/components/motion/haptics';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon } from '@/components/ui';
import { toUrl, type SiteLink } from '@/core/browser/bookmarks';
import { parseWebUrl, siteInAddress, siteKey } from '@/core/browser/siteUrl';
import type { SiteWarning } from '@/core/provider/phishing';
import { hostOf } from '@/core/provider/sites';
import { t as tl } from '@/i18n';
import { fonts, useTheme } from '@/theme';

import { firstName } from './bookmarkNote';
import { PageBookmarkSheet, type BookmarkPage } from './BookmarkSheet';
import { BookmarkStar } from './BookmarkStar';
import { useSearchGuard } from './SearchGuard';
import { browserLook } from './sheetLook';
import { SiteName } from './SiteName';

type Props = {
  visible: boolean;
  onClose: () => void;
  /** The page showing now: the one that was loaded (audit M5). */
  url: string;
  /** Where the tab is going on another site, while that page has not loaded. */
  pending?: string;
  warnings: SiteWarning[];
  /** Another address (or words to search for) was typed: open it. */
  onGo: (url: string) => void;
  /** This site can see an address: the line round the sheet flows (sheetLook). */
  connected: boolean;
  /**
   * The name the page goes by, as the tab tree shows it (tabName): the sheet's heading, and the name its bookmark
   * starts with. Left out, or no more than the host: the site's domain is the heading, as before.
   */
  name?: string;
  /** The page's star (BookmarkStar): its bookmark kept or changed as from the tab tree. Left out: no star. */
  bookmark?: {
    /** The bookmark of a page, if it has one. */
    of: (url: string) => SiteLink | null;
    /** All the bookmarks: whether this one may be taken out depends on the others (mustStay). */
    marks: readonly SiteLink[];
    /** Both give false when it could not be written: the bookmark's own sheet stays then (audit A4-J208). */
    onSave: (url: string, name: string, note: string | undefined) => void | Promise<boolean>;
    onRemove: (url: string) => void | Promise<boolean>;
  };
};

export function warningText(w: SiteWarning): string {
  switch (w.kind) {
    case 'http':
      return tl('通信が安全ではないサイトです。');
    case 'punycode':
      return tl('見た目のよく似た文字が使われたアドレスです');
    case 'lookalike':
      return tl('{site} に似せたサイトかもしれません', { site: w.of });
    case 'userinfo':
      return tl('ユーザー名の入ったアドレスです。開きません');
    case 'bad-url':
      return tl('読めないアドレスです。開きません');
    case 'long':
      return tl('長いアドレスです。最後の部分（{site}）を確かめてください', { site: w.reg });
    case 'port':
      return tl('ふだんと違う入り口（:{port}）です', { port: w.port });
  }
}

/** How much of what follows a site's name is drawn at all: more than the lines ever hold (a page can make its address millions long). */
const MAX_AFTER = 1000;

/**
 * The page's address until it is touched: words, not a field, drawn from its start, the name of its site (the
 * registrable domain) standing out from the rest (the owner, 2026-12-23; audit A4-M6). Android shows a field that is
 * longer than its box from its end, and the end of an address is whatever the page writes there
 * ("…#/https://app.uniswap.org/swap").
 *
 * It is cut at its end, after the four lines the field has room for: more of them where the phone's letters are
 * bigger, and a fifth for a long name, so that the name of a site there is no warning about (40 letters at most,
 * siteWarnings) always ends above the cut, with the widest letters too (counted from the fonts of both systems, on a
 * screen 320 wide).
 */
function DrawnAddress({ url, onPress }: { url: string; onPress: () => void }) {
  const t = useTheme();
  const { fontScale } = useWindowDimensions();
  const at = siteInAddress(url);
  const head = at ? at.before + at.site : '';
  const rest = (at ? at.after : url).slice(0, MAX_AFTER);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={tl('アドレス')} accessibilityValue={{ text: head + rest }} onPress={onPress} style={styles.drawn}>
      <Text
        testID="page-address"
        numberOfLines={Math.ceil((head.length > 36 ? 5 : 4) * Math.max(1, fontScale))}
        ellipsizeMode="tail"
        // Broken into lines as a field's text is on Android: each line as full as it gets.
        textBreakStrategy="simple"
        style={[styles.words, { color: t.colors.sub }]}
      >
        {at?.before}
        {at ? <Text style={[styles.site, { color: t.colors.ink }]}>{at.site}</Text> : null}
        {rest}
      </Text>
    </Pressable>
  );
}

/**
 * 3-1 ブラウザのアドレス: opened from the address button in the browser's
 * bar. The page's name as the tab tree shows it (the owner, 2026-12-17:
 * the domain only said again what the address below says), and nothing
 * beside it: a lock there looked as if EthPay vouched for the site (the
 * owner, 2026-12-23). A page over plain http has one small red line under
 * its name. While the page has no name, and always when its address is
 * warned of for anything else or is no web address, its site's domain, with the
 * warning sign and the red words (audit M4, D69, A2-M9). The whole address, the one line that is never
 * the page's own words, below it (audit M14), drawn from its start with the
 * site's name standing out until it is touched (DrawnAddress): then it is a field
 * to edit, and the × at its end empties it to type another. The one button
 * copies the address as long as it is the page's own; once it has been
 * changed, the button opens what was typed instead.
 *
 * The page may go on to another one while the sheet is open (a link that took
 * a while): the address goes with it, like the name over it, for as long as
 * the owner has typed nothing of their own (audit A4-L12). What they are
 * typing is theirs, and stays.
 *
 * At the right end of the site's row, the page's star (the owner,
 * 2026-12-17), as on its row in the tab tree: filled with the gem's
 * colours if the page is kept, the line only if not. It opens the same
 * bookmark's sheet, over this one; this one stays under it, its star
 * filled once the page is kept. That sheet stays with the page its star was
 * pressed for. Only for a web address.
 */
export function AddressSheet({ visible, onClose, url, pending, warnings, onGo, connected, name, bookmark }: Props) {
  const t = useTheme();
  const toast = useToast();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // What the owner has typed over the page's address; null: nothing, and the field holds the address of the page shown.
  const [draft, setDraft] = useState<string | null>(null);
  // Touched: the address is a field to edit. Until then it is drawn (DrawnAddress).
  const [editing, setEditing] = useState(false);
  const [shown, setShown] = useState(false);
  // The page the star was pressed for. Kept while its sheet slides away, so the sheet does not go empty on the way out.
  const [marking, setMarking] = useState<BookmarkPage | null>(null);
  const [marks, setMarks] = useState(false);
  // Start from the page's address each time the sheet opens.
  if (visible !== shown) {
    setShown(visible);
    if (visible) {
      setDraft(null);
      setEditing(false);
    }
  }
  // Another site came under the sheet: its address is drawn from its start, its name standing out, also where the field
  // had been touched. In a field the end of it may be all there is to see (Android, audit A4-M6). A page moving within
  // its own site leaves the field, and the keyboard, alone.
  const [site, setSite] = useState(() => siteKey(url));
  if (site !== siteKey(url)) {
    setSite(siteKey(url));
    if (draft === null) setEditing(false);
  }
  if (!visible && marks) setMarks(false);
  const web = parseWebUrl(url).ok;
  // Plain http alone is one small line under the name, and the page is headed as any other (the owner, 2026-12-23).
  const off = warnings.some((w) => w.kind !== 'http');
  const insecure = !off && warnings.length > 0;
  // The sign too for an address that is no web address: siteWarnings says nothing of one ("app.uniswap.org:443", audit
  // A2-M9). Not for about:blank, where a page may go itself.
  const sign = off || (!web && url !== 'about:blank');
  const going = pending ? parseWebUrl(pending) : null;
  const host = hostOf(url);
  // What the star is called to a screen reader, and its bookmark at first: not by the page's own name where the heading
  // is not (audit A4-I2).
  const page = { url, host, name: firstName(url, name || host) };
  // A name of the page's own, not only its host: shown in place of the domain. Never for an address warned of or no
  // web address: there the domain is what to look at, and a page that only looks like a site may call itself by its
  // name (audit M4, A2-M9; a lookalike titled 「Uniswap」).
  const own = !!name && name !== host && !off && web;
  const text = draft ?? url;
  const typed = text.trim();
  const changed = typed !== url;
  const target = changed ? toUrl(typed) : null;

  /** Empties the field and makes sure the keyboard is up to type the next address. */
  const clear = () => {
    haptic.select();
    setDraft('');
    // Drawn until now: it comes as an empty field, which takes the focus and the keyboard itself.
    if (!editing) return setEditing(true);
    if (Keyboard.isVisible()) return;
    // A field that kept the focus after its keyboard was closed will not ask for it again: let go first.
    input.current?.blur();
    setTimeout(() => input.current?.focus(), 80);
  };

  // What was typed is looked at first: a secret phrase or a private key is not searched for (audit A4-I1).
  const guard = useSearchGuard(text, setDraft, (to) => {
    haptic.select();
    onGo(to);
  });
  const go = () => {
    if (target) guard.go();
  };

  return (
    <BottomSheet {...browserLook(t.scheme, connected)} visible={visible} onClose={onClose} accessibilityLabel={tl('このページのアドレス')}>
      <View style={{ gap: 14 }}>
        <View style={styles.head}>
          {sign ? (
            <View testID="page-sign" style={[styles.sign, { backgroundColor: t.colors.dangerSoft }]}>
              <Icon name="warning" size={24} color={t.colors.danger} />
            </View>
          ) : null}
          <View style={styles.host}>
            {own ? (
              // One line, cut at its end: it never runs under the star.
              <Text testID="page-name" style={[styles.name, { color: t.colors.ink }]} numberOfLines={1} ellipsizeMode="tail">
                {name}
              </Text>
            ) : (
              // The registrable domain large, what is before it small above (audit M4, D69).
              <SiteName site={url} page color={off ? t.colors.danger : t.colors.ink} />
            )}
            {insecure ? <Text style={[styles.insecure, { color: t.colors.danger }]}>{warnings.map(warningText).join('\n')}</Text> : null}
          </View>
          {bookmark && web ? (
            <BookmarkStar
              marked={!!bookmark.of(url)}
              name={page.name}
              color={t.colors.sub}
              flowing
              onPress={() => {
                setMarking(page);
                setMarks(true);
              }}
              style={styles.star}
            />
          ) : null}
        </View>
        {going ? (
          // Another site is on its way: named greyed until its page has loaded (audit M5).
          <Text style={[styles.warn, { color: t.colors.sub }]} numberOfLines={1} ellipsizeMode="head">
            {tl('読み込み中：{site}', { site: going.ok ? going.url.registrable : tl('読めないアドレス') })}
          </Text>
        ) : null}
        {off ? (
          <Text style={[styles.warn, { color: t.colors.danger }]}>{warnings.map(warningText).join('\n')}</Text>
        ) : null}
        <View style={[styles.box, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          {editing ? (
            <TextInput
              ref={input}
              autoFocus
              value={text}
              // The page's own address again: nothing of the owner's is left in it.
              onChangeText={(next) => setDraft(next.trim() === url ? null : next)}
              // Left as it was: drawn from its start again.
              onBlur={() => {
                if (changed) return;
                setDraft(null);
                setEditing(false);
              }}
              accessibilityLabel={tl('アドレス')}
              placeholder={tl('検索 / URL入力')}
              placeholderTextColor={t.colors.sub}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              // Long addresses wrap, and scroll within the field; the return key opens instead of adding a line.
              multiline
              submitBehavior="blurAndSubmit"
              onSubmitEditing={go}
              style={[styles.url, { color: t.colors.ink }]}
            />
          ) : (
            <DrawnAddress url={url} onPress={() => setEditing(true)} />
          )}
          {text ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tl('アドレスを消す')}
              hitSlop={8}
              onPress={clear}
              style={[styles.clear, { backgroundColor: t.colors.mute }]}
            >
              <Icon name="close" size={16} color={t.colors.ink} strokeWidth={2.8} />
            </Pressable>
          ) : null}
        </View>
        {guard.note}
        {changed ? (
          <Button label={tl('開く')} trailingIcon="arrowRight" disabled={!target || guard.asking} onPress={go} />
        ) : (
          <Button
            label={tl('コピー')}
            icon="copy"
            onPress={async () => {
              await Clipboard.setStringAsync(url);
              toast.show(tl('アドレスをコピーしました'));
              onClose();
            }}
          />
        )}
      </View>
      {/* Its own window, over this sheet's, on both platforms (as over the tab tree). Its fields' focus is kept to
          itself: it would reach this sheet through React's tree and lift this sheet for a keyboard it is not under. */}
      {bookmark && marking ? (
        <View onFocus={(e) => e.stopPropagation()} onBlur={(e) => e.stopPropagation()}>
          <PageBookmarkSheet
            visible={marks}
            onClose={() => setMarks(false)}
            page={marking}
            kept={bookmark.of(marking.url)}
            marks={bookmark.marks}
            onSave={async (name, note) => {
              if ((await bookmark.onSave(marking.url, name, note)) !== false) setMarks(false);
            }}
            onRemove={async () => {
              if ((await bookmark.onRemove(marking.url)) !== false) setMarks(false);
            }}
            connected={connected}
          />
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52 },
  sign: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  host: { flex: 1, minWidth: 0 },
  name: { fontSize: 22, lineHeight: 28, fontWeight: '800' },
  insecure: { marginTop: 2, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  // A touch target of 48 at the row's right end; the star in it lines up with the field's × below.
  star: { width: 48, height: 48, marginRight: -6, alignItems: 'center', justifyContent: 'center' },
  warn: { fontSize: 15, fontWeight: '800', lineHeight: 22 },
  box: { borderRadius: 22, paddingLeft: 18, paddingRight: 10, minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 8 },
  // As wide as the field, and in its lines: a touch hardly moves anything. In the system's letters, whose bold and plain
  // tell apart at a glance and which join none (Outfit draws "tt" and "fi" as one sign).
  drawn: { flex: 1, paddingVertical: 14 },
  words: { fontSize: 16, lineHeight: 23, fontWeight: '500' },
  site: { fontWeight: '800' },
  url: { flex: 1, fontSize: 16, lineHeight: 23, fontFamily: fonts.numeric, paddingVertical: 14, maxHeight: 124, textAlignVertical: 'center' },
  clear: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
