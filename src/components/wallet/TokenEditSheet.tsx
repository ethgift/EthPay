import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import { useToast } from '@/components/motion/Toast';
import { Button, Segmented } from '@/components/ui';
import { setLimit } from '@/core/limits/limits';
import { majorTokens } from '@/core/tokens/majorList';
import { findToken, withExtras, withLook, type Token } from '@/core/tokens/registry';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { getLimitsStore } from '@/wallet/protectedStores';
import { useTokenSite } from '@/wallet/tokenSiteState';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { changesTokenNotes, removeToken, saveTokenOwn } from '@/wallet/tokenState';
import { saveErrorText, trySave } from '@/wallet/trySave';

import { lookOf, lookToSave, TokenLookEditor, type LookDraft } from './TokenLookEditor';
import { extrasOf, extrasOk, TokenOptionsEditor, type ExtrasDraft } from './TokenOptionsEditor';

type Page = 'look' | 'options';
const PAGES: { value: Page; label: string }[] = [
  { value: 'look', label: msg('アイコンと色') },
  { value: 'options', label: msg('URL とメモ') },
];

/** Whether 「トークンを追加」 offers it again: told by its contract, never by its symbol, which a fake shares (audit A4-I81). */
const onMajorList = (token: Token) => majorTokens(token.network).some((m) => m.address.toLowerCase() === token.address?.toLowerCase());

/**
 * 7-9 編集: everything the owner can change about a token, in one sheet.
 * Two pages side by side, swiped left and right (the two words on top
 * say which is showing, and switch too): how it looks, and the address
 * and note written down for it. Nothing changes until 保存する. At the
 * bottom, taking the token off the list, asked once more before it is
 * done.
 *
 * The note starts as the token's name. A token without an address gets
 * the one the public list gives for it put into the field
 * (wallet/tokenSiteState). That address is kept only if the owner has
 * had the second page in front of them, or typed in the field: saving
 * another colour never slips in an address they have not seen.
 *
 * For a token the owner added and for a listed currency (JPYC, COINU),
 * not for a network's own currency.
 */
export function TokenEditSheet({ token, onClose }: { token: Token; onClose: () => void }) {
  const t = useTheme();
  const toast = useToast();
  const authorize = useAuthorize();
  const window = useWindowDimensions();
  // A listed currency as the app has it: its own sign is what an empty letter goes back to.
  const listed = findToken(token.id);
  const ownMark = listed?.mark;
  const [look, setLook] = useState<LookDraft>(() => lookOf(token, ownMark));
  const [extras, setExtras] = useState<ExtrasDraft>(() => extrasOf(token));
  // The address found on the public list, offered while the token has none and the owner has typed none.
  const site = useTokenSite(token);
  const [typedUrl, setTypedUrl] = useState(false);
  const [seenOptions, setSeenOptions] = useState(false);
  const offered = !typedUrl && !token.url && !!site;
  const shown: ExtrasDraft = offered ? { ...extras, url: site } : extras;
  const kept = offered && !seenOptions ? extras : shown;
  const [page, setPage] = useState<Page>('look');
  const [asking, setAsking] = useState(false);
  // Until the sheet has been laid out: the screen less the sheet's own padding.
  const [width, setWidth] = useState(Math.max(0, window.width - 48));
  const pager = useRef<ScrollViewInstance>(null);

  const next = withExtras(withLook(token, lookToSave(look), ownMark), kept);
  const changed =
    next.mark !== token.mark || next.hue !== token.hue || next.noImage !== token.noImage || next.url !== token.url || next.memo !== token.memo;
  const ok = extrasOk(kept);

  /**
   * 保存する. A change of the URL or the note is confirmed first (D137, audit A2-L41), as an address's name is: the
   * sheet goes first, so the confirmation draws up in its place. The letter, colour or picture alone, or the URL the
   * public list gave taken as it was, are saved at once, as before.
   */
  const save = async () => {
    const own = { ...lookToSave(look), url: kept.url, memo: kept.memo };
    if (changesTokenNotes(token.id, own)) {
      onClose();
      if (!(await authorize(authPrompts.tokenNote(token, next), 'token.note'))) return;
    }
    try {
      saveTokenOwn(token.id, own);
      toast.show(tl('保存しました'));
    } catch (e) {
      toast.show(saveErrorText(e));
    }
    onClose();
  };

  const turned = (p: Page) => {
    setPage(p);
    if (p === 'options') setSeenOptions(true);
  };
  const show = (p: Page) => {
    turned(p);
    pager.current?.scrollTo({ x: p === 'look' ? 0 : width, animated: true });
  };

  return (
    <View style={{ gap: 16 }}>
      <Segmented options={PAGES.map((p) => ({ ...p, label: tl(p.label) }))} value={page} onChange={show} accessibilityLabel={tl('編集するところ')} />
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <ScrollView
          ref={pager}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onMomentumScrollEnd={(e) => turned(e.nativeEvent.contentOffset.x > width / 2 ? 'options' : 'look')}
        >
          {/* Room inside each page, so the ring round the chosen colour is not cut off at the edge. */}
          <View style={[styles.page, { width }]}>
            <TokenLookEditor token={token} look={look} onChange={setLook} ownMark={ownMark} />
          </View>
          <View style={[styles.page, { width }]}>
            <TokenOptionsEditor
              extras={shown}
              found={offered}
              closeSheet={onClose}
              onChange={(typed) => {
                if (typed.url !== shown.url) setTypedUrl(true);
                setExtras(typed);
              }}
            />
          </View>
        </ScrollView>
      </View>
      <View style={styles.buttons}>
        <Button label={tl('キャンセル')} variant="secondary" style={{ flex: 1 }} onPress={onClose} />
        <Button
          label={tl('保存する')}
          style={{ flex: 1 }}
          disabled={!changed || !ok}
          onPress={() => void save()}
        />
      </View>
      {asking ? (
        <View style={[styles.ask, { backgroundColor: t.colors.bg }]}>
          <Text style={[styles.askTitle, { color: t.colors.ink }]}>{tl('{symbol} を一覧から消しますか？', { symbol: token.symbol })}</Text>
          <Text style={[styles.askText, { color: t.colors.sub }]}>
            {listed
              ? tl('持っている残高は、なくなりません。「トークンを追加」から、いつでも戻せます。')
              : onMajorList(token)
                ? tl('持っている残高は、なくなりません。「トークンを追加」の一覧から、もう一度足せます。')
                : tl('持っている残高は、なくなりません。もう一度使うには、アドレスを入れて追加し直します。')}
          </Text>
          <View style={styles.buttons}>
            <Button label={tl('やめる')} variant="secondary" style={{ flex: 1 }} onPress={() => setAsking(false)} />
            <Button
              label={tl('消す')}
              variant="danger"
              style={{ flex: 1 }}
              onPress={async () => {
                const gone = await trySave(toast, () => {
                  removeToken(token.id);
                  // Its 送金認証の設定 goes with it (back to 0): a token that is not listed is always confirmed.
                  getLimitsStore().update((l) => setLimit(l, token.id, 0n));
                });
                if (!gone) return;
                toast.show(tl('{symbol} を一覧から消しました', { symbol: token.symbol }));
                onClose();
              }}
            />
          </View>
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setAsking(true)} style={styles.remove}>
          <Text style={[styles.removeText, { color: t.colors.danger }]}>{tl('一覧から消す')}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 6, paddingVertical: 6 },
  buttons: { flexDirection: 'row', gap: 12 },
  remove: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  removeText: { fontSize: 15, fontWeight: '800' },
  ask: { borderRadius: 24, padding: 16, gap: 10 },
  askTitle: { fontSize: 17, fontWeight: '800' },
  askText: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
});
