import { useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button, Icon } from '@/components/ui';
import { getSettingsStore, useSetting } from '@/store/settings';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { isStrict, openAccessibilitySettings, serviceNames, useA11yGuard, type A11yService } from '@/wallet/a11yGuard';
import { useWeakPinNotice } from '@/wallet/weakPinNotice';

import { useBioChangedDue } from './BioChangedSheet';

/** Said on the request sheets and the send confirmation while the strict guard is on. */
export const STRICT_LINE = msg('画面を読めるアプリが有効なので、毎回確かめます');

/**
 * The red band while an accessibility service the app does not know is on (audit R2-H1, R2-M1, R2-M4;
 * accessibility-secrets.md §2): on the home screen and the lock screen. On the home, not while the one-time sheet below
 * says it in full over it: never the same thing twice on a screen (the owner, 2026-12-23).
 */
export function A11yBand({ home }: { home?: boolean }) {
  const t = useTheme();
  const guard = useA11yGuard();
  const said = useA11ySheetUp();
  if (!isStrict(guard) || (home && said)) return null;
  const names = serviceNames(guard.untrusted);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={tl('ユーザー補助の設定を開きます')}
      onPress={() => void openAccessibilitySettings()}
      style={[styles.band, { backgroundColor: t.colors.dangerSoft }]}
    >
      <Icon name="warning" size={22} color={t.colors.danger} strokeWidth={2.6} />
      <Text style={[t.type.bodyBold, styles.bandText, { color: t.colors.danger }]}>
        {names
          ? tl('画面を読めるアプリ{names}が有効です。入れた覚えがなければ、すぐにオフにしてください。', { names })
          : tl('画面を読めるアプリが有効です。入れた覚えがなければ、すぐにオフにしてください。')}
      </Text>
      <Text style={[t.type.label, { color: t.colors.danger }]}>{tl('設定を開く')}</Text>
    </Pressable>
  );
}

/** Those told of while the phone was too full to keep that: not again in this run of the app, only at the next start (audit A4-J183). */
let told: readonly string[] = [];
const listeners = new Set<() => void>();
const onTold = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The services the owner was not yet told of (the one-time sheet is due while any). */
function useFresh(): A11yService[] {
  const guard = useA11yGuard();
  const [seen] = useSetting('a11ySeen');
  const now = useSyncExternalStore(onTold, () => told);
  return isStrict(guard) ? guard.untrusted.filter((s) => !seen.includes(s.id) && !now.includes(s.id)) : [];
}

/** Whether the one-time sheet about a service is due (the other one-time sheets wait for it). */
export function useA11yFresh(): boolean {
  return useFresh().length > 0;
}

/** Whether that sheet is up: not on top of the earlier one-time sheets. While it waits for one of them, the band speaks (audit A4-J225). */
function useA11ySheetUp(): boolean {
  const fresh = useA11yFresh();
  const weakPinDue = useWeakPinNotice();
  const bioChanged = useBioChangedDue();
  return fresh && !weakPinDue && !bioChanged;
}

/** Once for each service the app does not know, after unlocking: what it can do, and what the app does meanwhile. */
export function A11ySheet() {
  const t = useTheme();
  const guard = useA11yGuard();
  const fresh = useFresh();
  const up = useA11ySheetUp();
  const answered = () => {
    const ids = guard.untrusted.map((s) => s.id);
    try {
      getSettingsStore().set('a11ySeen', [...new Set([...getSettingsStore().get('a11ySeen'), ...ids])].slice(-64));
    } catch {
      told = [...new Set([...told, ...ids])];
      listeners.forEach((l) => l());
    }
  };
  return (
    <BottomSheet visible={up} onClose={answered} accessibilityLabel={tl('画面を読めるアプリがあります')}>
      <View style={{ gap: 18 }}>
        <Text style={[t.type.h1, styles.center, { color: t.colors.ink, fontSize: 26 }]} accessibilityRole="header">
          {tl('画面を読めるアプリがあります')}
        </Text>
        <Text style={[t.type.body, styles.center, { color: t.colors.sub }]}>
          {tl('{names}は、EthPay の画面を読んだり、ボタンを押したりできます。この間、送金と署名のたびに確かめます。大事な確認は指紋か顔だけになり、パスコードは使えません。指紋や顔を使っていない時は、そのアプリを止めるまで、送金できないことがあります。', { names: serviceNames(fresh) })}
        </Text>
        <Button
          label={tl('ユーザー補助の設定を開く')}
          onPress={() => {
            answered();
            void openAccessibilitySettings();
          }}
        />
        <Button label={tl('わかった')} variant="secondary" onPress={answered} />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  band: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14 },
  bandText: { flex: 1 },
  center: { textAlign: 'center' },
});
