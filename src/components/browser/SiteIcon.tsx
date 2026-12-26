import { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { BrandMark } from '@/components/wallet/BrandMark';
import { originOf } from '@/core/provider/sites';
import { fonts, useTheme } from '@/theme';
import { siteMark } from '@/wallet/siteMark';
import { officialSize } from '@/wallet/tokenPicture';
import { useSiteIconTries } from '@/wallet/siteIconTries';
import { refreshSiteIcon, useSiteMeta } from '@/wallet/siteMetaState';

type Props = {
  /** Any address of the site. */
  url: string;
  /** Its name, for the letter shown until the icon is known. */
  label: string;
  size?: number;
  /**
   * A bookmark the owner saved: a site never looked for is looked for once. Any other tile only shows what is kept;
   * the app asks a site for its icon while its page is open (audit R2-L11). A look that reached no site (the phone
   * offline) is made again when the browser's home comes back into view (retrySiteIcons).
   */
  lookUp?: boolean;
  /**
   * The free space the layout leaves round the tile on its tightest side. Only an official logo uses it (JPYC's
   * site): its symbol stands on the tile's white, whose white is part of its clear space, and is drawn as large as
   * that clear space allows with this room beyond the tile (officialSize), never under 28 high.
   */
  room?: number;
};

/**
 * A site's own icon (favicon) as a rounded square, like an app on a home
 * screen. An icon that fills its square is shown edge to edge; a shape on
 * a clear ground sits on a white plate with room around it, so it reads
 * in the dark theme too. Until the icon is known (or when the site has
 * none) the first letter of the name stands in.
 *
 * COINU, JPYC and EthPay, of the built-in bookmarks, have a mark the app
 * carries (wallet/siteMark.ts): it is shown at once, in place of whatever
 * the site serves, and nothing is asked of the site from here. Uniswap and
 * Aave have none: their sites are asked for theirs once, the first time
 * the browser's home shows them (`lookUp`).
 */
export function SiteIcon({ url, label, size = 64, lookUp = false, room = 0 }: Props) {
  const t = useTheme();
  const meta = useSiteMeta(url);
  const origin = originOf(url);
  const [broken, setBroken] = useState<string | null>(null);
  const own = siteMark(url);
  const tries = useSiteIconTries();

  // A bookmark of a site never looked for: look for its icon once (kept on the device afterwards). Asked again each
  // time the browser's home comes into view (`tries`): only a look that reached no site is made again.
  useEffect(() => {
    if (origin && lookUp && !own) void refreshSiteIcon(origin);
  }, [origin, lookUp, own, tries]);

  const radius = size * 0.28;
  if (own?.kind === 'brand') return <BrandMark size={size} />;
  if (own?.official) {
    const side = officialSize(size, room);
    return (
      <View
        aria-hidden
        testID="site-mark"
        style={{ width: size, height: size, borderRadius: radius, backgroundColor: own.ground, boxShadow: t.shadows.soft, alignItems: 'center', justifyContent: 'center' }}
      >
        <Image testID="official-logo" source={own.source} resizeMode="contain" fadeDuration={0} style={{ width: side, height: side }} />
      </View>
    );
  }
  if (own) {
    return (
      <View aria-hidden testID="site-mark" style={{ width: size, height: size, borderRadius: radius, backgroundColor: own.ground, boxShadow: t.shadows.soft }}>
        <View style={{ flex: 1, borderRadius: radius, overflow: 'hidden', padding: size * own.inset }}>
          <Image source={own.source} resizeMode="contain" fadeDuration={0} style={{ width: '100%', height: '100%' }} />
        </View>
      </View>
    );
  }

  const icon = meta?.icon && meta.icon !== broken ? meta.icon : null;
  const bleed = !!icon && !!meta?.bleed;
  const inset = icon && !bleed ? size * 0.14 : 0;

  return (
    <View
      aria-hidden
      style={{ width: size, height: size, borderRadius: radius, backgroundColor: icon ? '#FFFFFF' : t.colors.accentSoft, boxShadow: t.shadows.soft }}
    >
      <View style={{ flex: 1, borderRadius: radius, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', padding: inset }}>
        {icon ? (
          <Animated.View key={icon} entering={FadeIn.duration(220)} style={{ width: '100%', height: '100%' }}>
            <Image
              source={{ uri: icon }}
              resizeMode={bleed ? 'cover' : 'contain'}
              fadeDuration={0}
              onError={() => setBroken(icon)}
              style={{ width: '100%', height: '100%' }}
            />
          </Animated.View>
        ) : (
          <Text style={{ color: t.colors.accent, fontSize: size * 0.44, fontFamily: fonts.numeric }}>{Array.from(label.trim())[0]?.toUpperCase() ?? ''}</Text>
        )}
      </View>
    </View>
  );
}
