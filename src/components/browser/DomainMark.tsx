import { Text, View } from 'react-native';

import { parseWebUrl } from '@/core/browser/siteUrl';
import { fonts, useTheme } from '@/theme';

/** The first letter of a site's registrable domain ("u" for app.uniswap.org), upper case; "" when the address names no site. */
export function domainInitial(url: string): string {
  const p = parseWebUrl(/^https?:\/\//i.test(url) ? url : `https://${url}`);
  return p.ok ? p.url.registrable.charAt(0).toUpperCase() : '';
}

/**
 * A site's mark where the wallet names it and the site has no say: the
 * first letter of its registrable domain on a soft square. Used in place
 * of the site's own icon wherever the site's choice could pass for the
 * wallet's own (the browser's recent sites, the notification sheet, the
 * notices on the app's screen; audit L7, R2-L7). Only a bookmark the
 * owner saved shows the site's own icon (SiteIcon).
 */
export function DomainMark({ url, size = 40 }: { url: string; size?: number }) {
  const t = useTheme();
  return (
    <View
      aria-hidden
      testID="domain-mark"
      style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={{ color: t.colors.accent, fontSize: size * 0.44, fontFamily: fonts.numeric }}>{domainInitial(url)}</Text>
    </View>
  );
}
