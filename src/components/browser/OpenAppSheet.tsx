import { Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useHoldSiteNotices } from '@/wallet/siteNotice';

import { browserLook } from './sheetLook';

/** What a page asked to open: mail or phone (core/browser/navPolicy ASKABLE_APPS). */
export type OpenAppAsk = { site: string; host: string; app: string; url: string };

/**
 * A page asked to open another app (mailto:, tel:). It is opened only after the owner says yes here (audit L6,
 * D61); every other app is refused without a question.
 */
export function OpenAppSheet({ ask, connected, onOpen, onRefuse }: { ask: OpenAppAsk | null; /** The site in front can see an address. */ connected: boolean; onOpen: () => void; onRefuse: () => void }) {
  const t = useTheme();
  // A site's question too: no site's notice over it (audit A2-L44, as over a request: L27). They wait until it has gone.
  useHoldSiteNotices(ask !== null);
  return (
    <BottomSheet {...browserLook(t.scheme, connected)} visible={ask !== null} onClose={onRefuse} accessibilityLabel={tl('ほかのアプリを開く')}>
      <View style={{ gap: 18 }}>
        <Text style={[t.type.h1, { color: t.colors.ink, fontSize: 24, textAlign: 'center' }]} accessibilityRole="header">
          {ask
            ? ask.host
              ? tl('{site} が、ほかのアプリ（{app}）を開こうとしています', { site: ask.host, app: tl(ask.app) })
              : tl('このページ が、ほかのアプリ（{app}）を開こうとしています', { app: tl(ask.app) })
            : ''}
        </Text>
        <Button label={tl('やめる')} onPress={onRefuse} />
        <Button label={tl('開く')} variant="secondary" onPress={onOpen} />
      </View>
    </BottomSheet>
  );
}
