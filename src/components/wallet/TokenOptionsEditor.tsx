import { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';

import { SiteViewer } from '@/components/browser/SiteViewer';
import { haptic } from '@/components/motion/haptics';
import { Button, Icon, TextField } from '@/components/ui';
import { cleanTokenUrl, defaultMemo, TOKEN_MEMO_MAX, tokenUrlOk } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/** What is typed for a token's address and note, as typed. */
export type ExtrasDraft = { url: string; memo: string };

/**
 * The editor's starting point for a token: its address, and its note.
 * Without a note of the owner's, the field starts with what stands there
 * anyway, the token's name, for the owner to keep or write over.
 */
export function extrasOf(token: { symbol: string; name?: string; note: string; url?: string; memo?: string }): ExtrasDraft {
  return { url: token.url ?? '', memo: token.memo ?? defaultMemo(token) };
}

/** Whether what is typed can be kept: the address is empty or a real https address. */
export function extrasOk(extras: ExtrasDraft): boolean {
  return tokenUrlOk(extras.url);
}

type Props = {
  extras: ExtrasDraft;
  onChange: (extras: ExtrasDraft) => void;
  /** The address in the field is the one found on the public list, not yet the owner's own: say where it is from. */
  found?: boolean;
  /** Puts away the sheet the fields stand in, if they stand in one: for the viewer over it (SiteViewer). */
  closeSheet?: () => void;
};

/**
 * 7-8 ③ / 7-9 編集 (オプション): two things the owner may write down about
 * a token for themself, both optional: a web address (its official site,
 * where they looked it up) and a short note. Neither changes what the
 * token is or how it is sent; the app never opens the address by itself.
 *
 * Both fields may start filled in: the note with the token's name, the
 * address with the site the public list gives for the token
 * (wallet/tokenSiteState). The note is shown with the token on 7-9.
 *
 * The owner's decision D10 of 2026-12-24 (audit A4-L5): the address found
 * stays in the field, but the × at the field's end empties it at once, and
 * while the app says where the address is from, a button under those words
 * opens it to be looked at. That is a window of its own which never meets
 * the wallet (SiteViewer), drawn over this: closed, everything typed here
 * is as it was.
 */
export function TokenOptionsEditor({ extras, onChange, found, closeSheet }: Props) {
  const t = useTheme();
  const ok = tokenUrlOk(extras.url);
  /** The site being looked at: what stood in the field as the button was pressed. */
  const [viewing, setViewing] = useState<string | null>(null);
  const look = () => {
    // A field that still has the keyboard lets go of it: it would stay over the page.
    Keyboard.dismiss();
    setViewing(cleanTokenUrl(extras.url) ?? null);
  };
  return (
    <View style={{ gap: 14 }}>
      <Text style={[styles.says, { color: t.colors.sub }]}>{tl('自分のための覚え書きです。\n入れなくてもかまいません。')}</Text>
      <TextField
        label={tl('URL（公式サイトなど）')}
        value={extras.url}
        invalid={!ok}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        maxLength={300}
        onChangeText={(url) => onChange({ ...extras, url })}
        trailing={
          extras.url ? (
            // As in the browser's address sheet. The keyboard stays as it is: up to type another address, or away.
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tl('URL を消す')}
              onPress={() => {
                haptic.select();
                onChange({ ...extras, url: '' });
              }}
              style={styles.clear}
            >
              <View style={[styles.clearMark, { backgroundColor: t.colors.mute }]}>
                <Icon name="close" size={16} color={t.colors.ink} strokeWidth={2.8} />
              </View>
            </Pressable>
          ) : undefined
        }
      />
      {ok ? null : <Text style={[styles.err, { color: t.colors.danger }]}>{tl('https:// で始まるアドレスを入れてください')}</Text>}
      {ok && found ? (
        <>
          <Text style={[styles.from, { color: t.colors.sub }]}>{tl('公開リスト（Trust Wallet）で見つかった URL です。本物かどうかは、ご自分でも確かめてください。使わないときは消してください。')}</Text>
          <Button label={tl('URLを開いて確認する')} variant="secondary" icon="globe" onPress={look} />
        </>
      ) : null}
      <TextField label={tl('メモ')} value={extras.memo} maxLength={TOKEN_MEMO_MAX} onChangeText={(memo) => onChange({ ...extras, memo })} />
      {viewing ? <SiteViewer url={viewing} onClose={() => setViewing(null)} closeSheet={closeSheet} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  says: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  err: { fontSize: 14, fontWeight: '800' },
  from: { fontSize: 13, fontWeight: '700', lineHeight: 19 },
  // A touch area of 48 round the mark.
  clear: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  clearMark: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
