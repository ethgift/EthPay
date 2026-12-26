import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { haptic } from '@/components/motion/haptics';
import { Button } from '@/components/ui';
import { toUrl, wordsSent } from '@/core/browser/bookmarks';
import { secretKind } from '@/core/extensions/secretLike';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/**
 * Looks at what was typed in an address field before it is opened (audit A4-I1): what is no address is sent to Google
 * as it is, and a secret phrase or a private key pasted there by mistake would stay in the search history.
 *
 * - A phrase (looksLikePhrase, by the standard's own word list): never sent. The field is emptied and a red line says
 *   why.
 * - A key's shape, 64 hex characters, is a transaction's number too, so it is only asked about: the field keeps it,
 *   the red line says what a search would do, and 「検索する」 under the line goes on. The keyboard's key and the
 *   sheet's 「開く」 do not (`asking`): pressing the same thing again is no answer.
 * - A mere piece of a phrase, eight or more of its words, may be an ordinary search ("best chicken soup recipe garlic
 *   onion lemon butter"): asked about in the same way (J01).
 *
 * `note` goes under the field; `go` opens what was typed (`open`), or shows the note. Another text takes the note
 * away.
 */
export function useSearchGuard(text: string, setText: (v: string) => void, open: (url: string) => void) {
  const t = useTheme();
  const [held, setHeld] = useState<{ kind: 'phrase' | 'key' | 'piece'; text: string } | null>(null);
  if (held && held.text !== text) setHeld(null);
  const now = held?.text === text ? held.kind : null;
  const asking = now === 'key' || now === 'piece';

  const go = () => {
    const url = toUrl(text);
    if (!url || now) return;
    const kind = secretKind(wordsSent(text));
    if (!kind) return open(url);
    haptic.error();
    if (kind === 'phrase') setText('');
    setHeld({ kind, text: kind === 'phrase' ? '' : text });
  };

  const note = now ? (
    <View style={styles.note} accessibilityLiveRegion="polite">
      <Text testID="search-guard" style={[styles.text, { color: t.colors.danger }]}>
        {now === 'phrase'
          ? tl('ひみつの言葉のようなので、検索せずに欄から消しました。ひみつの言葉や秘密鍵は、ここに入れないでください。')
          : now === 'piece'
            ? tl('ひみつの言葉に使われる単語が並んでいます。検索すると、そのまま Google に送られます。ひみつの言葉なら、検索しないでください。')
            : tl('秘密鍵と同じ形の文字です。検索すると、そのまま Google に送られます。秘密鍵なら、検索しないでください。')}
      </Text>
      {asking ? (
        <Button
          label={tl('検索する')}
          variant="secondary"
          onPress={() => {
            const url = toUrl(text);
            setHeld(null);
            if (url) open(url);
          }}
        />
      ) : null}
    </View>
  ) : null;

  return { go, note, asking };
}

const styles = StyleSheet.create({
  note: { gap: 10, paddingHorizontal: 4, paddingVertical: 6 },
  text: { fontSize: 15, fontWeight: '800', lineHeight: 22 },
});
