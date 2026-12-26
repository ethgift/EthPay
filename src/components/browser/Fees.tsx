import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { feeSaid, feesTitle } from '@/components/wallet/FeeRow';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/** Said in red under the site's row, on a sheet that is red for it (the owner's words, D22). */
export const FEE_OVER = msg('サイトの手数料が1%を超えています。');

/**
 * What a site's transaction costs besides what it moves (the owner's decision D22 of 2026-12-25): under one heading what
 * the network takes (`children`, its row) and what the site takes, always both. `site`: siteFeeWords of amountWords.ts.
 */
export function Fees({ children, site }: { children: ReactNode; site: { text: string; over: boolean } }) {
  const t = useTheme();
  return (
    <View>
      {/* (Each row says it with the heading.) */}
      <Text style={[styles.title, { color: t.colors.sub }]} accessibilityElementsHidden importantForAccessibility="no">
        {feesTitle()}
      </Text>
      <View style={styles.under}>
        {children}
        <View testID="site-fee" style={styles.row} accessible accessibilityLabel={feeSaid(tl('Webサイト'), site.text)}>
          <Text style={[styles.label, { color: site.over ? t.colors.danger : t.colors.sub }]}>{tl('Webサイト')}</Text>
          <Text style={[t.type.num, styles.value, { color: site.over ? t.colors.danger : t.colors.ink }]}>{site.text}</Text>
        </View>
        {site.over ? (
          <View style={[styles.over, { backgroundColor: t.colors.dangerSoft }]}>
            <Text style={[styles.overText, { color: t.colors.danger }]}>{tl(FEE_OVER)}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { paddingHorizontal: 6, fontSize: 15, fontWeight: '700', lineHeight: 22 },
  under: { paddingLeft: 12 },
  // As FeeRow's: what does not fit beside its label stands below it, whole.
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 6, minHeight: 32, columnGap: 12 },
  label: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
  value: { flexShrink: 1, fontSize: 15, lineHeight: 21 },
  over: { marginTop: 8, borderRadius: 18, padding: 14 },
  overText: { fontSize: 15, fontWeight: '800', lineHeight: 22 },
});
