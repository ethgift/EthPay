import { reloadAppAsync } from 'expo';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button, Screen } from '@/components/ui';
import { FlowGem } from '@/components/ui/FlowGem';
import { FormerWallets } from '@/components/wallet/FormerWallets';
import type { FormerWallet } from '@/core/accounts/former';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { walletsBefore } from '../protectedStores';
import { useWallet } from '../WalletProvider';

/**
 * Shown at start instead of the welcome or the lock screen when the phone could not give the wallet's key (audit
 * A4-M9). It says that nothing was erased and what to try, in the order that loses nothing: again, the phone restarted,
 * and only then the backup. 「はじめからやり直す」 is there only when the key is gone for good; before anything is erased
 * its sheet names the wallets there were, which no screen can after it (audit A4-I166). The same screen when the app's
 * data could not be opened or read (audit A4-L28): the keys are still there, and nothing is made or read in until it can
 * be. 'lost': the phone erased the key with its screen lock, and no other key is left (docs/DEVICE_LOCK.md 5.5).
 */
export function StartProblemScreen() {
  const t = useTheme();
  const { startProblem, retryStart, startOver } = useWallet();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  // As they were when the sheet came up: still in it as it goes away over a list that is being erased.
  const [former, setFormer] = useState<FormerWallet[]>([]);
  const ask = () => {
    setFormer(walletsBefore());
    setAsking(true);
  };
  const run = async (what: () => Promise<void>) => {
    setBusy(true);
    await what().catch(() => {});
    setBusy(false);
  };
  const moved = startProblem === 'moved';
  const lost = startProblem === 'lost';
  const gone = startProblem === 'gone' || moved || lost;
  const data = startProblem === 'data' || startProblem === 'no-data';
  // What the app has read so far came from an empty stand-in for the database: only a fresh start reads the real one.
  const again = data ? () => reloadAppAsync('The saved data could not be read.') : retryStart;
  const title = lost ? tl('ウォレットの鍵がなくなりました') : gone ? tl('ウォレットの鍵を開けません') : data ? tl('データを読めませんでした') : startProblem === 'full' ? tl('スマホの空きが足りません') : tl('鍵を読めませんでした');
  // The keys never leave the iPhone they were made in, while its backup carries the list of addresses to a new one: a
  // restart does not help there (audit A4-M9).
  const lines = lost
    ? [
        tl('スマホの画面ロックがなしになったため、スマホが鍵を消しました。'),
        tl('ひみつの言葉かバックアップがあれば、「はじめからやり直す」を押して戻せます。'),
      ]
    : moved
    ? [
        tl('iPhone を替えた時、ウォレットは iPhone のバックアップでは移りません。「はじめからやり直す」を押して、ひみつの言葉か、クラウドのバックアップで戻してください。'),
        // The key is in the old iPhone alone: whoever has no backup loses the wallet by wiping it (audit A4, C259).
        tl('前の iPhone がまだあれば、そこでウォレットを開けます。バックアップがない時は、前の iPhone を消さないでください。'),
        tl('替えていない時は、まず iPhone を再起動してから、もう一度ためしてください。'),
      ]
    : gone
    ? [
        tl('このスマホに保存した鍵が、なくなったか、こわれています。まず、スマホを再起動してから、もう一度ためしてください。'),
        tl('それでも同じなら、「はじめからやり直す」を押して、ひみつの言葉かバックアップで戻してください。'),
      ]
    : startProblem === 'full'
      ? // The heading says that there is no room; below it only what to do (J22).
        [tl('スマホの空きを作ってから、もう一度ためしてください。')]
      : data
        ? [
            ...(startProblem === 'data' ? [tl('ウォレットの鍵は、スマホに残っています。アプリを消さないでください。')] : []),
            tl('スマホの空きを作るか、スマホを再起動してから、もう一度ためしてください。'),
            ...(startProblem === 'data' ? [tl('何度ためしても同じで、ひみつの言葉かバックアップがある時だけ、アプリを入れ直して戻してください。')] : []),
          ]
      : [
          tl('スマホの中の鍵の保管場所から、返事がありません。ウォレットは消していません。もう一度ためすか、スマホを再起動してから開いてください。'),
          tl('ひみつの言葉やバックアップがない時は、アプリを消さないでください。消すと、ウォレットも消えます。'),
          // The file itself may be broken for good (audit A4, C274).
          tl('何度ためしても同じで、ひみつの言葉かバックアップがある時だけ、アプリを入れ直して戻してください。'),
        ];

  return (
    <Screen
      scroll
      footer={
        <View style={{ gap: 12 }}>
          <Button label={tl('もう一度ためす')} disabled={busy} onPress={() => void run(again)} />
          {gone ? <Button label={tl('はじめからやり直す')} variant="secondary" disabled={busy} onPress={ask} /> : null}
        </View>
      }
    >
      <View testID="start-problem" style={{ alignItems: 'center', gap: 22, paddingTop: 48 }}>
        <FlowGem height={92} />
        <Text accessibilityRole="header" style={[t.type.h1, { color: t.colors.ink, textAlign: 'center' }]}>
          {title}
        </Text>
        {lines.map((line) => (
          <Text key={line} style={[t.type.body, { color: t.colors.ink, textAlign: 'center' }]}>
            {line}
          </Text>
        ))}
      </View>
      <BottomSheet visible={asking} onClose={() => setAsking(false)} accessibilityLabel={tl('はじめからやり直す')}>
        <View style={{ gap: 18 }}>
          <Text style={[t.type.title, { color: t.colors.ink, textAlign: 'center' }]} accessibilityRole="header">
            {tl('はじめからやり直しますか？')}
          </Text>
          <Text style={[t.type.body, { color: t.colors.sub, textAlign: 'center' }]}>
            {tl('このスマホに残っている EthPay のデータを消して、はじめの画面にもどります。アドレス帳や履歴も消えることがあります。ウォレットを戻すには、ひみつの言葉か秘密鍵、またはバックアップが要ります。')}
          </Text>
          <FormerWallets wallets={former} />
          <Button
            label={tl('消してやり直す')}
            variant="danger"
            onPress={() => {
              setAsking(false);
              void run(startOver);
            }}
          />
          <Button label={tl('もどる')} variant="secondary" onPress={() => setAsking(false)} />
        </View>
      </BottomSheet>
    </Screen>
  );
}
