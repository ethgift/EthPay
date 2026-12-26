import { useLocalSearchParams, useRouter } from 'expo-router';
import { Platform, Text, View } from 'react-native';

import { warningText } from '@/components/browser/AddressSheet';
import { Button, Screen } from '@/components/ui';
import { parseWebUrl } from '@/core/browser/siteUrl';
import { siteWarnings } from '@/core/provider/phishing';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { toBrowser } from '@/wallet/browserScreen';
import { webParams } from '@/wallet/browserTabs';

/**
 * A web link that came from outside EthPay (core/links/incoming, audit L28). It is never opened straight away:
 * the site's name is shown first, its registrable domain large, and the owner chooses. Release builds take no
 * such links (D62); dev builds use this to open the test page.
 */
export default function LinkCheck() {
  const t = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ url?: string }>();
  const url = typeof params.url === 'string' ? params.url : '';
  // Read again here: this screen trusts no route that brought it the address.
  const p = parseWebUrl(url);
  const leave = () => router.replace('/');
  if (!p.ok) {
    return (
      <Screen title={tl('外から来たリンク')} back="close" onBack={leave} footer={<Button label={tl('閉じる')} onPress={leave} />}>
        <Text style={[t.type.body, { color: t.colors.danger }]}>{tl('このリンクは開けません。')}</Text>
      </Screen>
    );
  }
  const warnings = siteWarnings(url);
  return (
    <Screen
      title={tl('外から来たリンク')}
      back="close"
      onBack={leave}
      footer={
        <>
          <Button label={tl('やめる')} onPress={leave} />
          <Button label={tl('開く')} variant="secondary" onPress={() => toBrowser(router, webParams(url), 'replace')} />
        </>
      }
    >
      <View style={{ gap: 16 }}>
        <Text style={[t.type.h1, { color: t.colors.ink }]} accessibilityRole="header">
          {tl('EthPay の外から来たリンクです')}
        </Text>
        <Text style={[t.type.body, { color: t.colors.sub }]}>
          {tl('開く前に、下の名前があなたの使っているサイトか確かめてください。EthPay がリンクでひみつの言葉や鍵を求めることはありません。')}
        </Text>
        <View accessible accessibilityLabel={tl('サイト {site}', { site: p.url.host })}>
          {p.url.sub ? <Text style={[t.type.body, { color: t.colors.sub }]}>{p.url.sub}</Text> : null}
          <Text style={[t.type.h1, { color: warnings.length ? t.colors.danger : t.colors.ink, fontSize: 30 }]}>
            {p.url.registrable}
            {p.url.port ? `:${p.url.port}` : ''}
          </Text>
        </View>
        {warnings.map((w) => (
          <Text key={warningText(w)} style={[t.type.body, { color: t.colors.danger }]}>
            {warningText(w)}
          </Text>
        ))}
        <Text selectable style={{ color: t.colors.sub, fontSize: 13, fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) }}>
          {url}
        </Text>
      </View>
    </Screen>
  );
}
