// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { StyleSheet, Text, View } from 'react-native';

import type { SimulationView } from '@/core/extensions/describe';
import { useTheme } from '@/theme';

type Props = {
  /** null while it is being tried. */
  simulation: SimulationView | null;
  /** The heading over what leaves and arrives. */
  heading?: string;
  /** The surface it sits on: the box takes the other colour, to stand out from it. */
  on?: 'sheet' | 'screen';
  /**
   * Whether what the contract said when it would fail is shown (outside the red box, named as not the app's). The
   * review screen before registering shows only the kind of error (decision D149).
   */
  contractWords?: boolean;
};

/**
 * What trying a transaction on the node showed (docs/AI_EXTENSIONS.md:
 * 「出ていくもの、入ってくるもの」): what leaves and what arrives, that it
 * would fail, or, said plainly, that it could not be tried.
 */
export function SimulationBox({ simulation, heading = 'ためした結果', on = 'sheet', contractWords = true }: Props) {
  const t = useTheme();
  const ground = on === 'sheet' ? t.colors.bg : t.colors.surface;
  // On a screen it is a card among the screen's cards; on a sheet, a quieter box.
  const lift = on === 'screen' ? { boxShadow: t.shadows.soft, borderRadius: 28, padding: 20 } : null;
  if (!simulation) {
    return (
      <View style={[styles.note, { backgroundColor: ground }, lift]}>
        <Text style={[styles.noteText, { color: t.colors.sub }]}>ためしています…</Text>
      </View>
    );
  }
  if (simulation.kind === 'fails') {
    // The red box holds only the app's own words (decision D149). What the contract said, written by whoever wrote it,
    // comes under it in the usual colour, named as not the app's; before registering, only the kind of error.
    const inside = !contractWords ? (simulation.code ? `\nエラーの種類：${simulation.code}` : '') : simulation.reason && !simulation.said ? `\n理由：${simulation.reason}` : '';
    const said = contractWords && simulation.said ? simulation.reason : null;
    return (
      <View style={{ gap: 8 }}>
        <View style={[styles.note, { backgroundColor: t.colors.dangerSoft }, on === 'screen' && styles.wide]} accessibilityLiveRegion="polite">
          <Text style={[styles.noteText, { color: t.colors.danger }]}>
            {simulation.step
              ? `ためしたところ、いまの状態では、手順 ${simulation.step + 1} が失敗します。前の手順が済んだあとに、もう一度ためします。`
              : 'ためしたところ、このままでは失敗します。'}
            {inside}
          </Text>
        </View>
        {said ? <Text style={[styles.said, { color: t.colors.ink }]}>コントラクトが返した文（アプリの言葉ではありません）：{said}</Text> : null}
      </View>
    );
  }
  if (simulation.kind !== 'moves') {
    return (
      <View style={[styles.note, { backgroundColor: t.colors.accentSoft }, on === 'screen' && styles.wide]} accessibilityLiveRegion="polite">
        <Text style={[styles.noteText, { color: t.colors.accent }]}>
          {simulation.kind === 'untried'
            ? 'この接続先では、前もってためせませんでした。何が出ていき、何が入ってくるかは、確かめられていません。'
            : simulation.firstOnly
              ? '手順 1 は、失敗しない見込みです。そのあとの手順と、何が出ていき、何が入ってくるかは、この接続先では確かめられませんでした。'
              : '失敗はしない見込みです。ただ、この接続先では、何が出ていき、何が入ってくるかを確かめられませんでした。'}
        </Text>
      </View>
    );
  }
  const still = !simulation.out.length && !simulation.in.length;
  return (
    <View style={[styles.box, { backgroundColor: ground }, lift]} accessibilityLiveRegion="polite">
      <Text style={[styles.head, { color: t.colors.sub }]}>{heading}</Text>
      {still ? <Text style={[styles.still, { color: t.colors.ink }]}>あなたのトークンの残高に、変化は見つかりませんでした</Text> : null}
      {simulation.out.map((c, i) => (
        <View key={`o${i}`} style={styles.row}>
          <Text style={[styles.head, styles.side, { color: t.colors.danger }]}>出ていく</Text>
          <Text style={[t.type.num, styles.amount, { color: t.colors.ink }]}>− {c.text}</Text>
        </View>
      ))}
      {simulation.in.map((c, i) => (
        <View key={`i${i}`} style={styles.row}>
          <Text style={[styles.head, styles.side, { color: t.colors.ok }]}>入ってくる</Text>
          <Text style={[t.type.num, styles.amount, { color: t.colors.ink }]}>+ {c.text}</Text>
        </View>
      ))}
      {/* What a trial can see is the owner's own token balances, and not all of those. It is not said that nothing else happens. */}
      <Text style={[styles.unknown, { color: t.colors.sub }]}>
        ためしで分かるのは、あなたのアドレスのトークン残高の変化だけです。NFT や、預けてあるもの、ほかの人に渡る権利などは、ここには出ません。
      </Text>
      {/* A token can call itself anything: one the wallet does not list is only as good as its address. */}
      {[...simulation.out, ...simulation.in].some((c) => !c.known) ? (
        <Text style={[styles.unknown, { color: t.colors.sub }]}>
          アドレスで出しているものは、ウォレットにないトークンです。「自称」は、そのトークンが自分で名のっている名前で、同じ名前の別物かもしれません。
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  note: { borderRadius: 18, padding: 14 },
  wide: { borderRadius: 20, padding: 16 },
  noteText: { fontSize: 15, fontWeight: '800', lineHeight: 22 },
  said: { fontSize: 14, fontWeight: '600', lineHeight: 21, paddingHorizontal: 4 },
  box: { borderRadius: 18, padding: 14, gap: 10 },
  head: { fontSize: 13, fontWeight: '800' },
  still: { fontSize: 15, fontWeight: '800', lineHeight: 22 },
  unknown: { fontSize: 12, fontWeight: '700', lineHeight: 18 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  side: { width: 96, lineHeight: 22 },
  amount: { flex: 1, fontSize: 17, lineHeight: 22, textAlign: 'right' },
});
