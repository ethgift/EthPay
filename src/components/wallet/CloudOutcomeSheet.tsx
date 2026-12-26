import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button } from '@/components/ui';
import { t as tl } from '@/i18n';
import { gemFlow, useTheme } from '@/theme';
import { useActiveNotice } from '@/wallet/activeNotice';
import { CLOUD_STOPPED } from '@/wallet/cloudBackup';
import { cloudOutcome, useCloudOutcome, type CloudOutcome } from '@/wallet/cloudOutcome';
import { useAutoLockSeconds } from '@/wallet/lockSettings';
import { useWallet } from '@/wallet/WalletProvider';
import { useWeakPinNotice } from '@/wallet/weakPinNotice';

import { useA11yFresh } from './A11yNotice';
import { useBioChangedDue } from './BioChangedSheet';
import { CloudDoneNotes } from './CloudDoneNotes';

/**
 * Once after an unlock: how a save to the cloud ended whose screen the lock took away (audit A4-L24). With auto-lock
 * set to 「すぐ」 that is every first save, as Google's own sheet puts the app behind it. Or that an account picked there
 * was not used (J10). Only while the home screen is
 * the one in view, and after its other one-time sheets.
 */
export function CloudOutcomeSheet() {
  const outcome = useCloudOutcome();
  // Kept while the sheet goes down.
  const [shown, setShown] = useState(outcome);
  if (outcome && outcome !== shown) setShown(outcome);
  return shown ? <Sheet shown={shown} due={outcome !== null} /> : null;
}

function Sheet({ shown, due }: { shown: CloudOutcome; due: boolean }) {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const weakPinDue = useWeakPinNotice();
  const bioChanged = useBioChangedDue();
  const a11yFresh = useA11yFresh();
  const activeDue = useActiveNotice();
  const [here, setHere] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setHere(true);
      return () => setHere(false);
    }, []),
  );
  const saved = shown.kind === 'saved';
  const title = saved ? tl('バックアップ完了') : shown.kind === 'not-picked' ? tl(shown.title) : tl('クラウドに保存');
  const atOnce = useAutoLockSeconds() === 0;
  return (
    <BottomSheet
      outline={gemFlow}
      visible={due && here && !weakPinDue && !bioChanged && !a11yFresh && !activeDue}
      onClose={cloudOutcome.answered}
      accessibilityLabel={title}
    >
      <View testID="cloud-outcome" style={{ gap: 18 }}>
        <Text style={[t.type.h1, { color: t.colors.ink, fontSize: 26, textAlign: 'center' }]} accessibilityRole="header">
          {title}
        </Text>
        {saved ? (
          <CloudDoneNotes cloud={shown.cloud} where={shown.where} oldLeft={shown.oldLeft} />
        ) : (
          <Text style={[t.type.body, { color: t.colors.ink }]}>
            {shown.kind === 'not-saved'
              ? tl(shown.line.text, shown.line.values)
              : atOnce
                ? tl('アカウントを選ぶ間にロックされたので、使っていません。設定の自動ロックを「1分」にしてから、もう一度選んでください。')
                : tl(CLOUD_STOPPED)}
          </Text>
        )}
        {shown.kind !== 'not-saved' ? null : (
          <Button
            label={tl('もう一度ためす')}
            onPress={() => {
              cloudOutcome.answered();
              wallet.startBackup(shown.walletId);
              router.push('/cloud-backup');
            }}
          />
        )}
        <Button label={shown.kind === 'not-saved' ? tl('あとで') : tl('わかりました')} variant={shown.kind === 'not-saved' ? 'secondary' : 'primary'} onPress={cloudOutcome.answered} />
      </View>
    </BottomSheet>
  );
}
