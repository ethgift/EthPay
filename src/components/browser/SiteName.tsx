import { Text, View, type TextStyle } from 'react-native';

import { parseWebUrl } from '@/core/browser/siteUrl';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/** A page address, or a host as hostOf gives it ("app.uniswap.org:8443"), read the one way (core/browser/siteUrl). */
function read(site: string, page: boolean) {
  // A page's whole address is read as it is: one that is no web address names no site, though it would read as one
  // with "https://" before it ("app.uniswap.org:443", audit A2-M9).
  if (page) return parseWebUrl(site);
  return parseWebUrl(/^https?:\/\//i.test(site) ? site : `https://${site}`);
}

/**
 * The site's name as the wallet shows it everywhere (audit M4, D69): its registrable domain large, what is before
 * it small above, each on one line and cut from the head: its end is never cut, but where there is little room a long
 * domain loses its beginning. A port other than the default one is red. An address that names no site says so in red.
 * `page`: `site` is a page's whole address (a tab's), read as it is. `whole`: the domain is never cut (audit A4-C270: a
 * lookalike's "app-" was, on the connect sheet): what does not fit on one line goes on to the next, never broken at a
 * hyphen, where the rest would read as the real site's name.
 */
export function SiteName({ site, page = false, size = 22, color, align = 'left', whole = false }: { site: string; page?: boolean; size?: number; color?: string; align?: TextStyle['textAlign']; whole?: boolean }) {
  const t = useTheme();
  const p = read(site, page);
  if (!p.ok) {
    return (
      <Text style={{ fontSize: size * 0.75, fontWeight: '800', color: t.colors.danger, textAlign: align }} numberOfLines={1}>
        {p.reason === 'userinfo' ? tl('ユーザー名の入ったアドレス') : tl('読めないアドレス')}
      </Text>
    );
  }
  const { sub, registrable, port } = p.url;
  return (
    <View accessible accessibilityLabel={`${sub}${registrable}${port ? `:${port}` : ''}`} style={{ minWidth: 0, flexShrink: 1 }}>
      {sub ? (
        <Text testID="site-sub" numberOfLines={1} ellipsizeMode="head" style={{ fontSize: Math.round(size * 0.6), color: t.colors.sub, textAlign: align }}>
          {sub}
        </Text>
      ) : null}
      <Text testID="site-registrable" {...(whole ? null : { numberOfLines: 1, ellipsizeMode: 'head' as const })} style={{ fontSize: size, lineHeight: Math.round(size * 1.25), fontWeight: '800', color: color ?? t.colors.ink, textAlign: align }}>
        {/* (A word joiner, which is not seen, after each hyphen: no line ends there.) */}
        {whole ? registrable.replaceAll('-', '-\u2060') : registrable}
        {port ? <Text style={{ color: t.colors.danger }}>:{port}</Text> : null}
      </Text>
    </View>
  );
}
