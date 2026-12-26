import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button, TextField } from '@/components/ui';
import { cleanNote, keptSiteOf, MAX_NOTE, mustStay, type SiteLink } from '@/core/browser/bookmarks';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { appNote, firstName, keptTitle, shownTitle } from './bookmarkNote';
import { browserLook } from './sheetLook';
import { SiteIcon } from './SiteIcon';

type Props = {
  visible: boolean;
  onClose: () => void;
  url: string;
  host: string;
  /** The name to start from: the bookmark's own name as shown (shownTitle), or the page's title for a new one. */
  name: string;
  /**
   * The description to start from: the one its owner typed, else the app's own for a built-in page, else none
   * (bookmarkNote). Never anything the page says about itself.
   */
  note: string;
  /** The app's own description of this page ('' for none): saving it unchanged keeps the bookmark described by the app. */
  appNote: string;
  /** This page is already bookmarked: the sheet changes or removes it. */
  saved: boolean;
  /** All the bookmarks: whether this one may be taken out depends on the others (mustStay). */
  marks: readonly SiteLink[];
  /** `note` undefined: no description of the owner's own (the app describes the bookmark). */
  onSave: (name: string, note: string | undefined) => void;
  onRemove: () => void;
  /**
   * Over a page (the tab panel): whether the site in front can see an address, and the line round the sheet flows
   * (sheetLook). Left out on the browser's home, where the sheet is an ordinary one of the app.
   */
  connected?: boolean;
};

/**
 * 3-1 ブラウザのブックマーク: opened from a row's star in the tab tree
 * (TabTreePanel), for that row's page, and from a loose row of the
 * browser's home (7-4), for a bookmark already kept.
 * Two fields (2026-12-17): the name of the bookmark, which starts as the
 * page's title, and a short description of what the site is, which starts
 * empty (or as the app's own for a built-in page) and may stay so. Both
 * are their owner's words; the site's icon beside its address shows what
 * is being kept.
 *
 * A new page: 「登録する」. A page already kept: 「キャンセル」 and a red
 * 「外す」; only once the name or the description has been changed does the
 * red button give way to 「保存する」, so there is never a button whose
 * meaning is unclear. EthPay's own site, and the last page of COINU's or
 * JPYC's site, cannot be taken out (mustStay; the owner, 2026-12-17):
 * theirs has no 「外す」, and 「保存する」 waits there until something has
 * been changed. For COINU and JPYC a grey line under the buttons says
 * why, and how to make it possible: another page of the same site
 * bookmarked, this one can go.
 */
export function BookmarkSheet({ visible, onClose, url, host, name, note, appNote, saved, marks, onSave, onRemove, connected }: Props) {
  const t = useTheme();
  const [text, setText] = useState(name);
  const [about, setAbout] = useState(note);
  const [shown, setShown] = useState(false);
  // Start from the given name and description each time the sheet opens.
  if (visible !== shown) {
    setShown(visible);
    if (visible) {
      setText(name);
      setAbout(note);
    }
  }
  const clean = text.trim();
  const cleanAbout = cleanNote(about);
  const changed = saved && (clean !== name.trim() || cleanAbout !== cleanNote(note));
  // The app's own words (or, for a page the app has none for, nothing): the bookmark is described by the app, in
  // whatever language is in use. A built-in page's description cleared is kept as cleared.
  const save = () => onSave(keptTitle(url, clean), cleanAbout === appNote ? undefined : cleanAbout);
  const look = connected === undefined ? null : browserLook(t.scheme, connected);
  const stays = saved && mustStay(marks, url);
  // The last page of a kept site: said why there is no 「外す」 (EthPay's own site needs no word: it is the app's).
  const lastOf = stays ? keptSiteOf(url) : null;
  return (
    <BottomSheet {...look} visible={visible} onClose={onClose} accessibilityLabel={tl('Webアプリ')}>
      <View style={{ gap: 16 }}>
        <View style={styles.head}>
          <SiteIcon url={url} label={clean || host} size={56} room={14} />
          {/* Its end, which says whose site it is, is never cut (audit M4, A4-L13). */}
          <Text style={[styles.host, { color: t.colors.sub }]} numberOfLines={1} ellipsizeMode="head">
            {host}
          </Text>
        </View>
        <TextField label={tl('Webアプリの名前')} value={text} maxLength={40} onChangeText={setText} autoCorrect={false} returnKeyType="next" />
        <TextField
          label={tl('説明（なくてもよい）')}
          value={about}
          maxLength={MAX_NOTE}
          onChangeText={setAbout}
          returnKeyType="done"
          onSubmitEditing={() => clean && (!saved || changed) && save()}
        />
        {saved ? (
          <View style={styles.buttons}>
            <Button label={tl('キャンセル')} variant="secondary" style={{ flex: 1 }} onPress={onClose} />
            {changed || stays ? (
              <Button label={tl('保存する')} style={{ flex: 1 }} disabled={!clean || !changed} onPress={save} />
            ) : (
              <Button label={tl('外す')} variant="danger" style={{ flex: 1 }} onPress={onRemove} />
            )}
          </View>
        ) : (
          <Button label={tl('登録する')} disabled={!clean} onPress={save} />
        )}
        {lastOf ? (
          <Text testID="mark-stays" style={[styles.why, { color: t.colors.sub }]}>
            {tl('{site} のページは、1つは残します。同じサイトのほかのページを登録すると、これを外せます。', { site: lastOf })}
          </Text>
        ) : null}
      </View>
    </BottomSheet>
  );
}

/** A page that has, or may get, a bookmark: its address, its site, and the name it goes by (its title, or its site). */
export type BookmarkPage = { url: string; host: string; name: string };

/**
 * The bookmark's sheet for a page open in the browser, from its star (BookmarkStar): in the tab tree
 * and in the address sheet alike. It starts from the bookmark the page has, if it has one; else from
 * the page's name (its site's domain where its address is warned of: firstName), and the app's own
 * description for a built-in page.
 */
export function PageBookmarkSheet({
  visible,
  onClose,
  page,
  kept,
  marks,
  onSave,
  onRemove,
  connected,
}: {
  visible: boolean;
  onClose: () => void;
  page: BookmarkPage;
  /** The page's bookmark, if it has one. */
  kept: SiteLink | null;
  /** All the bookmarks (mustStay). */
  marks: readonly SiteLink[];
  onSave: (name: string, note: string | undefined) => void;
  onRemove: () => void;
  connected: boolean;
}) {
  const own = appNote(page.url);
  return (
    <BookmarkSheet
      visible={visible}
      onClose={onClose}
      url={page.url}
      host={page.host}
      name={kept ? shownTitle(kept) : firstName(page.url, page.name)}
      note={kept?.note ?? own}
      appNote={own}
      saved={!!kept}
      marks={marks}
      onSave={onSave}
      onRemove={onRemove}
      connected={connected}
    />
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  host: { flex: 1, fontSize: 16, fontWeight: '800' },
  buttons: { flexDirection: 'row', gap: 12 },
  why: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
});
