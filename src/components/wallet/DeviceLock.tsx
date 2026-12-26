import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui';
import { FlowGem } from '@/components/ui/FlowGem';
import { STORAGE_FULL_CHECK_TEXT } from '@/core/vault/storageFull';
import { t as tl } from '@/i18n';
import { space, useTheme } from '@/theme';

type Props = {
  /** Why it is locked, when that needs saying (the phone's clock was set, D83). */
  note?: string;
  /** The key did not open though nobody closed the prompt: say so, and offer the other way (docs/DEVICE_LOCK.md 1.5). 'full': no free space for a new key. */
  trouble: 'none' | 'again' | 'stuck' | 'full';
  /** The phone's prompt, once. */
  onUnlock: () => Promise<void>;
  /** The phone's own question, and the spare key. */
  onStuck: () => Promise<void>;
};

/**
 * The lock screen while the phone's own lock opens EthPay (docs/DEVICE_LOCK.md 4.3): the gem and one button. The phone's
 * prompt comes by itself once, as the screen opens; closed, it waits for the button.
 */
export function DeviceLock({ note, trouble, onUnlock, onStuck }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const run = (what: () => Promise<void>) => {
    setBusy(true);
    void what()
      .catch(() => {})
      .finally(() => setBusy(false));
  };
  const says = trouble === 'none' ? note : trouble === 'full' ? tl(STORAGE_FULL_CHECK_TEXT) : tl('ウォレットの鍵が開きませんでした。');
  return (
    <View testID="device-lock" style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom + 40 }]}>
      <View style={styles.top}>
        <FlowGem height={92} enter />
        {says ? (
          <Text style={[t.type.body, styles.says, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            {says}
          </Text>
        ) : null}
      </View>
      <View style={styles.buttons}>
        <Button label={trouble === 'none' ? tl('ロックを解除') : tl('もう一度ためす')} disabled={busy} onPress={() => run(onUnlock)} />
        {trouble === 'stuck' ? <Button label={tl('スマホの認証で開く')} variant="secondary" disabled={busy} onPress={() => run(onStuck)} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: space.screen },
  top: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 26 },
  says: { textAlign: 'center' },
  buttons: { gap: 12 },
});
