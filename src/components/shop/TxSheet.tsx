import { StyleSheet, Text, View } from 'react-native';
import type { Address } from 'viem';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { DoneRing } from '@/components/motion/DoneRing';
import { SwipeToConfirm } from '@/components/motion/SwipeToConfirm';
import { Button, Icon } from '@/components/ui';
import type { TxRequest } from '@/core/chain/fees';
import type { Network } from '@/core/chain/networks';
import { useProtectedSurface } from '@/core/guard/protect';
import { formatAmount } from '@/core/tokens/amount';
import { nativeToken } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { alpha, useTheme } from '@/theme';
import type { ConfirmProof } from '@/wallet/humanCheck';
import { txBusy, useFeeQuote, useShopTx, type TxResult } from '@/wallet/shopTx';

export type TxAction = {
  title: string;
  /** What will be written to the shop's contract, in the shop owner's words. */
  lines: { label: string; value: string }[];
  note?: string;
  /** Something that cannot be taken back (publishing, taking a phone out). */
  danger?: boolean;
  tx: TxRequest;
  /** What Face ID or the PIN is asked for with. A change to a shop is always confirmed. */
  ask: string;
  swipe: string;
  done: string;
  onDone?: (result: Extract<TxResult, { ok: true }>) => void;
};

type Props = { action: TxAction | null; network: Network; account: { id: string; address: Address }; onClose: () => void };

/**
 * One change to a shop's contract, confirmed in a sheet: what it is, the
 * network fee (which goes to the network, never to the operator), the
 * swipe, and how it went. Used for everything the owner sets
 * (docs/SHOP_CONTRACT.md お店が決められること).
 */
export function TxSheet({ action, network, account, onClose }: Props) {
  return (
    <BottomSheet visible={!!action} onClose={onClose} dismissOnScrim={false} keepClear accessibilityLabel={action?.title ?? tl('お店の変更')}>
      {action ? <Body key={`${action.tx.to}:${action.tx.data}`} action={action} network={network} account={account} onClose={onClose} /> : null}
    </BottomSheet>
  );
}

function Body({ action, network, account, onClose }: Props & { action: TxAction }) {
  const t = useTheme();
  // Other apps' windows kept off the swipe that confirms the change (audit L34, A4-L76).
  useProtectedSurface('confirm');
  const { phase, run } = useShopTx(network, account);
  const { fee, error } = useFeeQuote(network, phase.kind === 'idle' || phase.kind === 'failed' || phase.kind === 'unknown' ? action.tx : null);
  const coin = nativeToken(network.id);
  const busy = txBusy(phase);

  const go = async (proof: ConfirmProof) => {
    const result = await run(action.tx, action.ask, undefined, proof);
    if (result.ok) action.onDone?.(result);
  };

  if (phase.kind === 'done' || phase.kind === 'slow' || phase.kind === 'reverted') {
    const ok = phase.kind === 'done';
    return (
      <View style={styles.result}>
        {ok ? (
          <DoneRing state="done" size={84} color={t.colors.accent} onColor="#FFFFFF" accessibilityLabel={action.done} />
        ) : (
          <View style={[styles.mark, { backgroundColor: phase.kind === 'reverted' ? t.colors.dangerSoft : t.colors.accentSoft }]}>
            <Icon name={phase.kind === 'reverted' ? 'close' : 'check'} size={40} color={phase.kind === 'reverted' ? t.colors.danger : t.colors.accent} />
          </View>
        )}
        <Text style={[t.type.title, { color: t.colors.ink, textAlign: 'center' }]} accessibilityLiveRegion="polite">
          {ok ? action.done : phase.kind === 'slow' ? tl('送りました') : tl('できませんでした')}
        </Text>
        {phase.kind === 'done' && phase.earlier ? (
          <Text style={[styles.sub, { color: t.colors.sub }]}>{tl('前に送った同じ変更が、もう通っていました。いまは、新しく送っていません。同じことをもう一度したい時は、とじてから、やり直してください。')}</Text>
        ) : null}
        {phase.kind === 'slow' ? <Text style={[styles.sub, { color: t.colors.sub }]}>{tl('完了まで少し時間がかかっています。しばらくしてから、画面を引っぱって読み直してください。')}</Text> : null}
        {phase.kind === 'reverted' ? <Text style={[styles.sub, { color: t.colors.sub }]}>{tl('コントラクトが、この変更を受けつけませんでした。手数料だけかかっています。')}</Text> : null}
        <Button label={tl('とじる')} onPress={onClose} style={{ alignSelf: 'stretch' }} />
      </View>
    );
  }

  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]}>{action.title}</Text>
      <View style={[styles.box, { backgroundColor: t.colors.bg }]}>
        {action.lines.map((l) => (
          <View key={l.label} style={styles.line}>
            <Text style={[styles.label, { color: t.colors.sub }]}>{l.label}</Text>
            <Text style={[styles.value, { color: t.colors.ink }]}>{l.value}</Text>
          </View>
        ))}
        <View style={styles.line}>
          <Text style={[styles.label, { color: t.colors.sub }]}>{tl('ネットワーク手数料\n（運営は受け取りません）')}</Text>
          <Text style={[t.type.num, styles.value, { color: error ? t.colors.danger : t.colors.ink }]}>{fee ? tl('約 {amount} {symbol}', { amount: formatAmount(fee.likelyFee, 18, 6), symbol: coin.symbol }) : error ? tl('見積もれません') : '…'}</Text>
        </View>
      </View>
      {action.note ? <Text style={[styles.sub, { color: action.danger ? t.colors.danger : t.colors.sub }]}>{action.note}</Text> : null}
      {error && phase.kind === 'idle' ? (
        <Text style={[styles.sub, { color: t.colors.danger }]} accessibilityLiveRegion="polite">
          {tl('いまのままでは、コントラクトがこの変更を受けつけません。持ち主のアカウントになっているか、手数料のための残高があるかを確かめてください。')}
        </Text>
      ) : null}
      {phase.kind === 'unknown' ? (
        // No RPC answered: it may be out (audit A4 C286). The swipe sends the same bytes again.
        <Text style={[styles.sub, { color: t.colors.sub }]} accessibilityLiveRegion="polite">
          {tl('送れたか、まだ確かめられません。もう一度ためしてください（二重にはなりません）。')}
        </Text>
      ) : null}
      {phase.kind === 'failed' ? (
        // `turn`: kept, and goes in after the account's earlier transaction (D161): not a failure.
        <Text style={[styles.sub, { color: phase.turn ? t.colors.sub : t.colors.danger }]} accessibilityLiveRegion="polite">
          {phase.turn
            ? tl('前の取引が入るのを待っています')
            : phase.reason === 'fee'
              ? tl('できませんでした。持ち主のアカウントになっているか、手数料のための残高があるかを確かめてください。')
              : tl('送れませんでした。もう一度スワイプすると、同じものを送り直します（二重にはなりません）。')}
        </Text>
      ) : null}
      {busy ? (
        <View style={styles.busy} accessibilityLiveRegion="polite">
          <DoneRing state="loading" size={28} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel={tl('送っています')} />
          <Text style={[styles.busyText, { color: t.colors.ink }]}>{phase.kind === 'preparing' ? tl('準備しています') : phase.kind === 'sending' ? tl('送っています') : tl('ブロックに入るのを待っています')}</Text>
        </View>
      ) : (
        <SwipeToConfirm label={action.swipe} danger={action.danger} disabled={!fee} resetKey={phase} assistPrompt={action.ask} onConfirm={(proof) => void go(proof)} />
      )}
      <Button label={tl('キャンセル')} variant="secondary" disabled={busy} onPress={onClose} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 22, paddingHorizontal: 18, paddingVertical: 6 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, minHeight: 48, paddingVertical: 8 },
  label: { fontSize: 14, fontWeight: '700', lineHeight: 20 },
  value: { flex: 1, fontSize: 16, fontWeight: '800', lineHeight: 23, textAlign: 'right' },
  sub: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
  busy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, minHeight: 64 },
  busyText: { fontSize: 16, fontWeight: '800' },
  result: { alignItems: 'center', gap: 16, paddingTop: 8 },
  mark: { width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center' },
});
