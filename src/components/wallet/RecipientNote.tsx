import { useEffect } from 'react';
import { StyleSheet, Text, View, type TextStyle } from 'react-native';
import type { Address } from 'viem';

import { Icon } from '@/components/ui';
import { alikeEnds, groupedLines, recipientKind, type KnownAddress } from '@/core/contacts/lookalike';
import { t as tl, tr, msg } from '@/i18n';
import { useTheme } from '@/theme';
import { rememberPair } from '@/wallet/lookalikeMemory';

/**
 * How the other address of a look-alike pair is called (audit A2-L2, D126): by what it is to the owner, never as the
 * real one. Of two such addresses the app cannot tell which is real (one paid once may be the swap).
 */
export function likeLabel(k: KnownAddress): string {
  if (k.kind === 'contact') return tl('アドレス帳の「{name}」', { name: k.name ?? '' });
  if (k.kind === 'own') return k.name ? tl('あなたのアカウント「{name}」', { name: k.name }) : tl('あなたのアカウント');
  if (k.kind === 'sent' || k.kind === 'paid') return tl('前に送ったアドレス');
  if (k.kind === 'permit2') return tl('Permit2（トークンの許可をあずかる仕組み）');
  return tl('もう一つのアドレス');
}

/** The sentence of the look-alike warning (D126): it takes neither side. */
export const LOOKALIKE_LINE = msg('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。');

/**
 * The look-alike warning (audit M16; worded so since A2-L2, D126): that another address shares this one's head and
 * tail, or one of the two, and the other one whole, by fours, to be compared; with `showOwn`, this one too (where the
 * screen does not show it whole already). `named`: the other one stands whole on the screen already, by the same name, and
 * has only that here (nothing twice on one screen). `address` is the one the warning is about: the pair is remembered
 * while the app is open, so whichever of the two is sent to next is warned about too. (Permit2 is nobody to send to.)
 */
export function LookalikeText({ like, address, showOwn, named, style }: { like: KnownAddress; address: Address; showOwn?: boolean; named?: boolean; style: TextStyle | TextStyle[] }) {
  const t = useTheme();
  const isPair = like.kind !== 'permit2';
  useEffect(() => {
    if (isPair) rememberPair(address, like.address);
  }, [address, like.address, isPair]);
  const color = StyleSheet.flatten(style)?.color;
  const whole = (label: string, a: Address) => (
    <View style={styles.whole} accessible accessibilityLabel={`${label} ${a}`}>
      <Text style={[styles.label, { color }]}>{label}</Text>
      {groupedLines(a).map((line) => (
        // One line each, made smaller where it is narrow: a line that wraps breaks the fours.
        <Text key={line} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[t.type.num, styles.line, { color: t.colors.ink }]}>
          {line}
        </Text>
      ))}
    </View>
  );
  const ends = alikeEnds(address, like.address);
  return (
    <View style={styles.box}>
      <Text style={style}>
        {ends === 'both'
          ? tr('頭と尻尾が同じで、{other}がもう一つあります。相手が見せているアドレスと、全体を見比べてください。', {
              other: <Text style={{ fontWeight: '900' }}>{tl('中身の違うアドレス')}</Text>,
            })
          : ends === 'head'
            ? tl('頭が同じ、別のアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')
            : tl('尻尾が同じ、別のアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')}
      </Text>
      {showOwn ? whole(tl('このアドレス'), address) : null}
      {named ? <Text style={[styles.label, { color }]}>{likeLabel(like)}</Text> : whole(likeLabel(like), like.address)}
    </View>
  );
}

/**
 * Under a recipient field, once the address is a valid one (audit M16). A valid address is not called correct: the
 * green check and a name only for someone in the address book; red when it looks like an address the owner knows
 * without being it (an address swap); otherwise, in grey, that it is not in the address book.
 */
export function RecipientNote({ address, known }: { address: Address; known: readonly KnownAddress[] }) {
  const t = useTheme();
  const a = address.toLowerCase();
  const contact = known.find((k) => k.kind === 'contact' && k.address.toLowerCase() === a);
  const r = recipientKind(address, known);
  // A contact that looks like another known address is not named in green: it is red, as any look-alike (audit A2-M5).
  if (contact && r.kind !== 'lookalike') {
    return (
      <View style={styles.row}>
        <View style={[styles.icon, { backgroundColor: t.colors.okSoft }]}>
          <Icon name="check" size={20} color={t.colors.ok} />
        </View>
        <Text style={[styles.name, { color: t.colors.ok }]}>{contact.name}</Text>
      </View>
    );
  }
  if (r.kind === 'lookalike' && r.like) {
    return (
      <View style={[styles.row, styles.top]} accessibilityLiveRegion="polite">
        <View style={[styles.icon, { backgroundColor: t.colors.dangerSoft }]}>
          <Icon name="warning" size={20} color={t.colors.danger} />
        </View>
        <LookalikeText like={r.like} address={address} showOwn style={[styles.text, { color: t.colors.danger }]} />
      </View>
    );
  }
  return <Text style={[styles.plain, { color: t.colors.sub }]}>{tl('アドレス帳にないアドレスです。')}</Text>;
}

const styles = StyleSheet.create({
  box: { flex: 1, gap: 8 },
  whole: { gap: 0 },
  label: { fontSize: 13, fontWeight: '800' },
  line: { fontSize: 16, lineHeight: 22, letterSpacing: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: -6 },
  top: { alignItems: 'flex-start' },
  icon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 17, fontWeight: '800' },
  text: { fontSize: 16, fontWeight: '700', lineHeight: 23 },
  plain: { fontSize: 16, fontWeight: '700', marginTop: -6 },
});
