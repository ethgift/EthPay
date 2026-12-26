import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { GuideStepCard } from '@/components/guide/GuideStepCard';
import { useToast } from '@/components/motion/Toast';
import { Button, Screen, useScreenScroll, type ScreenHandle } from '@/components/ui';
import { RPC_GUIDES } from '@/core/guide/rpcGuides';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useNetwork } from '@/wallet/chainState';
import { openOutside } from '@/wallet/openOutside';

/** Where the steps were being read as their screen was last left: the app's lock takes it away while the browser is used. */
let left = { guide: '', y: 0 };

/** Remembers how far the steps were read; `again`, after the lock, goes there once they are laid out. The last part of the screen. */
function KeepPlace({ guide, again, screen, children }: { guide: string; again: boolean; screen: RefObject<ScreenHandle | null>; children: ReactNode }) {
  const y = useScreenScroll();
  const back = useRef(again && left.guide === guide ? left.y : 0);
  useEffect(
    () => () => {
      left = { guide, y: y?.get() ?? 0 };
    },
    [guide, y],
  );
  return (
    <View
      testID="guide-end"
      onLayout={() => {
        if (back.current) screen.current?.goTo(back.current);
        back.current = 0;
      }}
    >
      {children}
    </View>
  );
}

/**
 * 3-2: how to get an API key, to read (the owner, 2026-12-26). The provider's site opens in the phone's own browser,
 * where the owner may be signed in already; EthPay shows nothing of it and reads nothing from it. The two buttons are
 * parts of the steps: that page in the first, 7-6 to paste in the last.
 */
export default function RpcStepsScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const [network] = useNetwork();
  const { guide: id, again } = useLocalSearchParams<{ guide?: string; again?: string }>();
  const screen = useRef<ScreenHandle>(null);
  const guide = RPC_GUIDES.find((g) => g.id === id);
  if (!guide) return <Redirect href="/settings/rpc-guide" />;

  const buttons = {
    // Only the address in the app (D74).
    open: (
      <Button
        label={tl('{name} を開く', { name: guide.name })}
        icon="external"
        accessibilityHint={tl('外部ブラウザで開きます')}
        onPress={() => void openOutside(toast, guide.url)}
      />
    ),
    paste: <Button label={tl('APIキーを登録する')} icon="paste" onPress={() => router.push('/settings/rpc-paste')} />,
  };
  return (
    <Screen title={tl('{name} で作る', { name: guide.name })} back scroll handle={screen}>
      {guide.steps.map((s, i) => (
        <GuideStepCard key={i} step={s} n={i + 1} name={guide.name} network={network} button={s.button && buttons[s.button]} />
      ))}
      <KeepPlace guide={guide.id} again={!!again} screen={screen}>
        <Text style={[styles.note, { color: t.colors.sub }]}>{tl('サイトの画面やボタンの名前は、変わることがあります。')}</Text>
      </KeepPlace>
    </Screen>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 14, lineHeight: 21, fontWeight: '700' },
});
