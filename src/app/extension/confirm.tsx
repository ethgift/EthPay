// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useFocusEffect, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { RequestSheet } from '@/components/browser/RequestSheet';
import { SimulationBox } from '@/components/extensions/SimulationBox';
import { DoneRing } from '@/components/motion/DoneRing';
import { haptic } from '@/components/motion/haptics';
import { Skeleton } from '@/components/motion/Skeleton';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Pill, Screen } from '@/components/ui';
import { activeAccount } from '@/core/accounts/accounts';
import { explorerTxUrl } from '@/core/chain/networks';
import { describeStep, shownValueText } from '@/core/extensions/describe';
import { missingInputs } from '@/core/extensions/run';
import { useTheme } from '@/theme';
import { useAuthorize } from '@/wallet/AuthProvider';
import { extensionRun, useExtensionRun } from '@/wallet/extensionRun';
import { networkOfChain, useExtensions, viewContext } from '@/wallet/extensionState';
import { useFlowSteps } from '@/wallet/flowSteps';
import { runDraft, useRunDraft } from '@/wallet/runDraft';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * The last screen of an extension's run: what will be called, step by
 * step, and what trying the whole run on the node showed. 実行する brings
 * up the wallet's own confirmation sheet for the first step; each step is
 * swiped, confirmed with Face ID or the PIN by the same rules as a site's
 * request, sent, and waited for before the next one is built (with fresh
 * reads) and shown. The extension never signs or sends by itself.
 *
 * The run itself lives in wallet/extensionRun.ts, not in this screen: a
 * step that was sent stays sent when the screen goes away, so the screen
 * only shows the run and passes on the owner's taps.
 */
export default function RunConfirmScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const wallet = useWallet();
  const authorize = useAuthorize();
  const params = useLocalSearchParams<{ id?: string }>();
  const extension = useExtensions().find((e) => e.id === params.id);
  const draft = useRunDraft();
  const account = activeAccount(wallet.accounts);
  const network = extension ? networkOfChain(extension.recipe.chainId) : null;
  const total = (extension?.recipe.inputs.length ?? 0) + 1;
  const visited = useFlowSteps('extension', total);
  const run = useExtensionRun();
  const [closing, setClosing] = useState(false);

  const mine = run && run.extensionId === params.id ? run : null;
  // A run that has already sent a step is shown as it stands, whatever has become of the extension or the inputs since.
  const resumed = !!mine && extensionRun.underWay();
  const startable = !!extension && !extension.disabled && !!account && !!network && draft.id === extension.id && !missingInputs(extension.recipe, draft.inputs).length;
  const accountId = account?.id;
  const address = account?.address;

  // On arrival: begin the run (read, build, try). A run under way is left as it is (`begin` does nothing then);
  // a finished one from before is not shown in its place.
  useEffect(() => {
    if (!startable || !extension || !network || !accountId || !address) return;
    // The wallet's accounts, as they are now: no step may call one of them (audit A3B-I1).
    const own = wallet.accounts.accounts.map((a) => a.address);
    extensionRun.begin({ extension, network, account: { id: accountId, address }, own, inputs: runDraft.get().inputs });
    // `extension` and `network` are stood for by their ids: a new object for the same extension does not begin the run again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startable, extension?.id, network?.id, accountId, address]);

  // While this screen is in front, the run's next step may come up on the sheet; a step put there while it was not
  // is taken off as it comes back, and brought up by a tap (audit R2-L13).
  useFocusEffect(useCallback(() => extensionRun.watch(), []));

  const phase = mine?.phase ?? { kind: 'preparing' as const };
  const sent = phase.kind === 'sending' || phase.kind === 'waiting';
  // While a step is being sent or waited for, the screen is not left by accident (back button, gesture, the phone's own back).
  usePreventRemove(sent && !closing, () => toast.show('送っている途中です。この画面のまま、お待ちください'));

  const shownAgain = !!mine?.shownAgain;
  useEffect(() => {
    if (!shownAgain) return;
    toast.show('時間がたったので、もう一度確かめます');
    extensionRun.seenAgain();
  }, [shownAgain, toast]);
  const kind = phase.kind;
  useEffect(() => {
    if (kind === 'done') haptic.success();
    else if (kind === 'failed') haptic.error();
  }, [kind]);

  const close = () => {
    // Not while a step is being sent: the run must be there when the send comes back.
    if (extensionRun.sending()) return toast.show('送っている途中です。この画面のまま、お待ちください');
    // The screen goes away first: resetting what it shows would draw "cannot run" for a moment on the way out.
    setClosing(true);
    extensionRun.close();
    runDraft.reset();
    router.dismissTo('/extensions');
  };

  if (closing) return <View style={{ flex: 1, backgroundColor: t.colors.bg }} />;

  // Another extension's run has sent a step and is not finished: that one first. It is not opened from here: this
  // screen may have been reached with any id, and the way to the run is the tab's own つづきを見る (audit R2-L13).
  if (run && !mine && extensionRun.underWay()) {
    return (
      <Screen title="実行できません" back="close">
        <Text style={[t.type.body, { color: t.colors.sub }]}>「{run.recipe.name}」の実行が途中です。先に、そちらをつづけるか、やめてください。下のタブの「つづきを見る」から開けます。</Text>
      </Screen>
    );
  }

  // The first moment after arriving, before the run has been begun.
  if (!mine && startable && extension) {
    return (
      <Screen title={extension.recipe.name} back>
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.head, { color: t.colors.sub }]}>チェーンから読み取って、ためしています…</Text>
          <Skeleton width={220} height={22} radius={8} />
        </View>
      </Screen>
    );
  }

  if (!mine || (!resumed && !startable && phase.kind !== 'done')) {
    return (
      <Screen title="実行できません" back="close">
        <Text style={[t.type.body, { color: t.colors.sub }]}>
          {extension && !network ? 'このレシピのネットワークが、ウォレットにありません。' : 'このレシピは、いまは実行できません。入力からやり直してください。'}
        </Text>
      </Screen>
    );
  }

  const { recipe, steps, overview, hashes } = mine;
  const self = mine.account.address;
  const runNetwork = mine.network;

  if (phase.kind === 'done') {
    return (
      <Screen footer={<Button label="とじる" onPress={close} />}>
        <View style={styles.result}>
          <DoneRing state="done" size={132} color={t.colors.accent} onColor={t.colors.onAction} trackColor={t.colors.accentSoft} accessibilityLabel="実行しました" />
          <Text style={[styles.resultTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            実行しました
          </Text>
          <Text style={[styles.resultSub, { color: t.colors.sub }]}>{recipe.name}</Text>
          {hashes.map((h, i) => {
            const url = explorerTxUrl(runNetwork, h);
            return url ? <Button key={h} label={hashes.length > 1 ? `手順 ${i + 1} をくわしく見る` : 'くわしく見る'} variant="ghost" icon="link" onPress={() => void Linking.openURL(url)} /> : null;
          })}
        </View>
      </Screen>
    );
  }

  const ctx = viewContext(runNetwork);
  const current = 'index' in phase ? phase.index : -1;
  const busy = phase.kind === 'asking' || phase.kind === 'sending' || phase.kind === 'waiting';
  // Only a first step that would fail stops the run before it starts. A later step is judged on how things stand
  // before the earlier ones have run (it may only work once they have), and is tried again when its turn comes.
  const blocked = overview?.kind === 'fails' && !overview.step;
  const labeled = (steps ?? []).flatMap((s) => s.values).filter((v, i, all) => v.label && all.findIndex((x) => x.id === v.id) === i);
  // Sent, or perhaps sent and never to be sent again: only closing is offered.
  const wasSent = 'index' in phase && hashes.length > phase.index;
  const ended = wasSent || (phase.kind === 'failed' && !!phase.final);

  const footer =
    phase.kind === 'ready' ? (
      <Button label="実行する" disabled={blocked} onPress={() => extensionRun.start()} />
    ) : phase.kind === 'problem' ? (
      <Button label="もう一度ためす" onPress={() => extensionRun.retry()} />
    ) : phase.kind === 'stopped' || phase.kind === 'failed' ? (
      <>
        <Button label={ended ? 'とじる' : recipe.steps.length > 1 ? `手順 ${phase.index + 1} をもう一度` : 'もう一度'} onPress={ended ? close : () => extensionRun.start()} />
        {ended ? null : <Button label="やめる" variant="secondary" onPress={close} />}
      </>
    ) : phase.kind === 'slow' ? (
      <Button label="もう一度確かめる" onPress={() => extensionRun.recheck()} />
    ) : undefined;

  return (
    <Screen title={recipe.name} back={recipe.inputs.length && !resumed ? true : 'close'} step={recipe.inputs.length ? [total, total, visited] : undefined} scroll footer={footer}>
      <View style={styles.pills}>
        <Pill label={runNetwork.name} size="sm" />
      </View>

      {resumed && hashes.length > 0 && phase.kind !== 'sending' && phase.kind !== 'waiting' && phase.kind !== 'slow' && hashes.length < recipe.steps.length ? (
        <View style={[styles.notice, { backgroundColor: t.colors.accentSoft }]}>
          <Icon name="warning" size={22} color={t.colors.accent} />
          <Text style={[styles.noticeText, { color: t.colors.accent }]}>
            手順 {hashes.length} まで送りました。のこりの手順は、まだ実行していません。
          </Text>
        </View>
      ) : null}

      {phase.kind === 'preparing' ? (
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.head, { color: t.colors.sub }]}>チェーンから読み取って、ためしています…</Text>
          <Skeleton width={220} height={22} radius={8} />
          <Skeleton width={160} height={22} radius={8} />
        </View>
      ) : null}

      {phase.kind === 'problem' ? (
        <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>{phase.message}</Text>
        </View>
      ) : null}

      {steps ? (
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.head, { color: t.colors.sub }]}>{steps.length > 1 ? `${steps.length} つの手順を、順に実行します` : '実行すること'}</Text>
          {steps.map((s, i) => {
            // A step is done once the run has moved past it.
            const done = current >= 0 && i < current;
            const now = i === current;
            const view = describeStep(recipe, s, self, mine.inputs, ctx);
            const state = now
              ? phase.kind === 'asking'
                ? '確認しています'
                : phase.kind === 'sending'
                  ? '送っています'
                  : phase.kind === 'waiting'
                    ? '完了を待っています'
                    : phase.kind === 'slow'
                      ? '時間がかかっています'
                      : phase.kind === 'failed'
                        ? phase.unsure
                          ? '確認中'
                          : 'できませんでした'
                        : phase.kind === 'stopped'
                          ? 'やめました'
                          : ''
              : done
                ? '済み'
                : '';
            return (
              <View key={i} style={styles.stepRow}>
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: done ? t.colors.okSoft : now ? t.colors.accentSoft : t.colors.raise },
                  ]}
                >
                  {done ? <Icon name="check" size={18} color={t.colors.ok} /> : <Text style={[t.type.num, styles.dotText, { color: now ? t.colors.accent : t.colors.sub }]}>{i + 1}</Text>}
                </View>
                <View style={{ flex: 1, gap: 1 }}>
                  <Text style={[styles.stepName, { color: t.colors.ink }]}>{s.label ?? view.functionName}</Text>
                  <Text style={[styles.stepSub, { color: t.colors.sub }]} numberOfLines={1}>
                    {view.contract.name ?? `${s.to.slice(0, 6)} ・・ ${s.to.slice(-4)}`} の {view.functionName}
                  </Text>
                </View>
                {state ? <Text style={[styles.stepState, { color: phase.kind === 'failed' && !phase.unsure && now ? t.colors.danger : now ? t.colors.accent : t.colors.ok }]}>{state}</Text> : null}
              </View>
            );
          })}
        </View>
      ) : null}

      {steps && overview && phase.kind !== 'problem' ? (
        <SimulationBox simulation={overview} heading={steps.length > 1 ? 'ぜんぶ実行すると（ためした結果）' : 'ためした結果'} on="screen" />
      ) : null}

      {labeled.length ? (
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.head, { color: t.colors.sub }]}>いま読み取った値</Text>
          {labeled.map((v) => (
            <View key={v.id} style={styles.valueRow}>
              <Text style={[styles.valueName, { color: t.colors.sub }]}>{v.label}</Text>
              <Text style={[t.type.num, styles.valueText, { color: t.colors.ink }]}>{shownValueText(recipe, v, self, mine.inputs, ctx)}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {phase.kind === 'failed' || phase.kind === 'slow' ? (
        // Slow, or perhaps out (audit M10): not the colour of a failure.
        <View style={[styles.notice, { backgroundColor: phase.kind === 'slow' || phase.unsure ? t.colors.accentSoft : t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" size={22} color={phase.kind === 'slow' || phase.unsure ? t.colors.accent : t.colors.danger} />
          <Text style={[styles.noticeText, { color: phase.kind === 'slow' || phase.unsure ? t.colors.accent : t.colors.danger }]}>
            {phase.kind === 'failed' ? phase.message : '送りましたが、完了まで時間がかかっています。少し待ってから、もう一度確かめてください。'}
            {/* A try that may be out keeps the step's transaction number, and the number is looked at before another try: trying again cannot make it run twice. */}
            {phase.kind === 'failed' && !ended && (mine.attempts[phase.index] ?? []).some((h) => !mine.refused.includes(h)) ? '\n（もう一度実行しても、この手順が二重に実行されることはありません。）' : ''}
          </Text>
        </View>
      ) : null}

      {busy && phase.kind !== 'asking' ? <Text style={[styles.wait, { color: t.colors.sub }]}>この画面のまま、お待ちください</Text> : null}

      <RequestSheet
        request={phase.kind === 'asking' ? (mine.asked?.request ?? null) : null}
        network={runNetwork}
        onApprove={(o) => void extensionRun.approve(wallet, authorize, o?.proof)}
        onReject={() => extensionRun.reject()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  pills: { flexDirection: 'row', gap: 8, marginTop: -6 },
  card: { borderRadius: 28, padding: 20, gap: 14 },
  head: { fontSize: 14, fontWeight: '800' },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  dot: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  dotText: { fontSize: 16 },
  stepName: { fontSize: 18, fontWeight: '800' },
  stepSub: { fontSize: 13, fontWeight: '700' },
  stepState: { fontSize: 13, fontWeight: '800' },
  valueRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  valueName: { flex: 1, fontSize: 15, fontWeight: '700', lineHeight: 22 },
  valueText: { fontSize: 16, lineHeight: 22, textAlign: 'right', flexShrink: 1 },
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  wait: { textAlign: 'center', fontSize: 14, fontWeight: '700' },
  result: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  resultTitle: { fontSize: 30, fontWeight: '800' },
  resultSub: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
});
