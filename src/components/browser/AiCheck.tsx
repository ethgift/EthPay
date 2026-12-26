// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Icon } from '@/components/ui';
import { AI_PROVIDERS } from '@/core/ai/providers';
import type { AiErrorCode, AiUsage } from '@/core/ai/types';
import type { Risk } from '@/core/decode/decode';
import type { AppReason, Assessment, AssessmentLevel, SigCheckInput } from '@/core/extensions/sigCheck';
import { useTheme } from '@/theme';
import { useMaskedAiKeys } from '@/wallet/aiKeys';
import { useAiSettings } from '@/wallet/aiState';
import { AI_EXTENSIONS } from '@/wallet/features';
import { runSigCheck, sigCheckProvider, type SigCheckOutcome } from '@/wallet/sigCheck';

/**
 * The owner's own AI on a site's request (core/extensions/sigCheck.ts),
 * under the app's own reading and warning on the request sheet. Shown only
 * when the owner turned the check on (Settings → AI拡張); nothing is sent
 * until they tap. What the AI says is framed as the AI's, never takes the
 * place of the app's warning, and has no control that approves: the swipe
 * stays the sheet's own.
 */

/** The sheet's name while it shows the AI's whole answer. */
export const AI_PANEL_LABEL = 'AI の見方';

const LEVEL: Record<AssessmentLevel, string> = {
  high: '危ないところがありそう',
  medium: '気をつけるところがある',
  low: '目立つ問題は見つからず（安全の保証ではありません）',
  unknown: 'AI には判断できませんでした',
};

/**
 * "low" under a sheet the app colours: the AI found nothing more than the app did, and the app's warning stands. (On
 * a red sheet "low" is not accepted at all, sigCheck.ts checkAssessment; this is the wording if it ever came.)
 */
const LOW_UNDER_WARNING = 'アプリの警告のほかに、AI が見つけたことはありません（警告はそのまま有効です）';

/** The level as the sheet words it, never calmer than the app's own rating. */
export function levelText(level: AssessmentLevel, appRisk: Risk, appReasons: readonly AppReason[] = []): string {
  // Any line of the sheet's own counts as a warning here, also on a sheet the app rates safe (past the amount set,
  // another account signing): review of the fixes, A5-15.
  return level === 'low' && (appRisk !== 'safe' || appReasons.length > 0) ? LOW_UNDER_WARNING : LEVEL[level];
}

const FAILED: Partial<Record<AiErrorCode | 'no-answer' | 'off', string>> = {
  auth: 'AI のキーが使えませんでした。',
  billing: 'AI の会社の支払いの設定か、残高が足りません。',
  rate: 'AI の会社の上限に当たりました。少しして、もう一度。',
  overloaded: 'AI の会社が混んでいます。少しして、もう一度。',
  'too-large': '依頼が大きすぎて、AI に送れませんでした。',
  'no-answer': 'AI が答えを出せませんでした。',
  'web-off': 'この AI では、ウェブの検索が使えません。',
  aborted: 'やめました。',
};

/** The sheet's red and yellow lines, as the panel names them again (the app's words). */
const REASON: Record<Exclude<AppReason, 'warning'>, string> = {
  'payee-lookalike': '相手が、あなたの知っているアドレスに似ていますが、別のアドレスです',
  'payee-new': 'はじめて送る相手です',
  'other-account': '使用中ではないアカウントで署名します',
  delegated: '呼ぶアドレスは委任されています',
  'payout-elsewhere': 'あなたではない受け取り先に払われます',
  'site-fee': 'サイトの手数料が1%を超えています',
  'token-unread': 'トークンとして読めないコントラクトです',
  'past-amount': '1 回に送る額の上限をこえています',
};

const VERDICT: Record<Risk, string> = { danger: '危ない依頼', caution: '気をつける依頼', safe: '警告はありません' };

/** What one check used, as the AI company bills it. */
const usageLine = (u: AiUsage | undefined): string | null =>
  u ? `使った量：入力 ${u.input.toLocaleString()}・出力 ${u.output.toLocaleString()} トークン${u.searches ? `・検索 ${u.searches} 回` : ''}` : null;

export type AiCheckPhase = 'idle' | 'running' | 'done';

type State = { kind: 'idle' } | { kind: 'running'; steps: number } | { kind: 'done'; outcome: SigCheckOutcome };

function useSigCheckOn(): string | null {
  const settings = useAiSettings();
  const keys = useMaskedAiKeys();
  const p = sigCheckProvider(settings, keys);
  return p ? AI_PROVIDERS[p].name : null;
}

/** The name of the AI a check would go to; null when there is no check. With AI拡張 switched off, nothing of it is read. */
export const useSigCheckAvailable: () => string | null = AI_EXTENSIONS ? useSigCheckOn : () => null;

/**
 * The line and the button on the sheet. `waiting`: the app is still reading
 * the request (its fee, the chain): no check until its own reading is done.
 * `onOpen`: shows the whole answer in place of the sheet (as the fee does).
 */
export function AiCheckBox({
  input,
  waiting,
  plate,
  done,
  onDone,
  onOpen,
  onPhase,
  settled = (f) => f,
}: {
  input: SigCheckInput;
  waiting: boolean;
  plate: string;
  /** A finished check of this request, kept by the sheet while the whole answer is open. */
  done: SigCheckOutcome | null;
  onDone(o: SigCheckOutcome | null): void;
  onOpen(a: Assessment): void;
  /** Where the box is: its size changes move the sheet's buttons, whose wait starts again. */
  onPhase?(p: AiCheckPhase): void;
  /** The sheet's settled tap (audit L25): a tap counts only once what it lands on has been on screen a moment. */
  settled?: (fn: () => void) => () => void;
}) {
  const t = useTheme();
  const provider = useSigCheckAvailable();
  const [state, setState] = useState<State>(done ? { kind: 'done', outcome: done } : { kind: 'idle' });
  const stop = useRef<AbortController | null>(null);
  // The sheet going (or another request taking its place) stops a check under way: nobody is billed for an answer nobody sees.
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => onPhase?.(state.kind), [state.kind, onPhase]);
  if (!provider) return null;

  const start = async () => {
    const c = new AbortController();
    stop.current = c;
    setState({ kind: 'running', steps: 0 });
    const outcome = await runSigCheck(input, { signal: c.signal, onProgress: () => setState((s) => (s.kind === 'running' ? { kind: 'running', steps: s.steps + 1 } : s)) });
    if (!c.signal.aborted || outcome.ok) {
      setState({ kind: 'done', outcome });
      onDone(outcome);
    } else setState({ kind: 'idle' });
  };

  if (state.kind === 'idle') {
    return (
      <View style={[styles.box, { backgroundColor: plate }]}>
        <Button label={`${provider} に確かめてもらう`} variant="secondary" icon="spark" disabled={waiting} onPress={() => settled(() => void start())()} />
        <Text style={[styles.note, { color: t.colors.sub }]}>依頼の中身とサイト名を {provider} に送ります（あなたのアドレスは送りません）。利用料はあなたの {provider} の請求になります。</Text>
      </View>
    );
  }
  if (state.kind === 'running') {
    return (
      <View style={[styles.box, styles.row, { backgroundColor: plate }]}>
        <ActivityIndicator color={t.colors.sub} />
        <Text style={[styles.body, { color: t.colors.sub, flex: 1 }]}>{provider} が確かめています{state.steps ? `（${state.steps} 回調べました）` : ''}…</Text>
        <Pressable accessibilityRole="button" onPress={() => settled(() => stop.current?.abort())()} hitSlop={8}>
          <Text style={[styles.link, { color: t.colors.accent }]}>やめる</Text>
        </Pressable>
      </View>
    );
  }
  const o = state.outcome;
  if (!o.ok) {
    return (
      <View style={[styles.box, { backgroundColor: plate }]}>
        <Text style={[styles.body, { color: t.colors.sub }]}>{FAILED[o.code] ?? 'AI に確かめてもらえませんでした。'}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={settled(() => {
            setState({ kind: 'idle' });
            onDone(null);
          })}
          hitSlop={8}
        >
          <Text style={[styles.link, { color: t.colors.accent }]}>もう一度</Text>
        </Pressable>
      </View>
    );
  }
  const a = o.assessment;
  const tone = levelTone(a.level, input.appRisk, t.colors);
  const said = levelText(a.level, input.appRisk, input.appReasons);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`AI の見方: ${said}。くわしく見る`} onPress={settled(() => onOpen(a))} style={[styles.box, { backgroundColor: plate, borderColor: tone, borderWidth: 1 }]}>
      <View style={styles.row}>
        <Icon name="spark" size={18} color={tone} />
        <Text style={[styles.frame, { color: t.colors.sub, flex: 1 }]}>{provider} の見方（参考・アプリの判定ではありません）</Text>
        <Icon name="chevronRight" size={18} color={t.colors.sub} />
      </View>
      <Text style={[styles.level, { color: tone }]}>{said}</Text>
      {/* On a red sheet the AI's words stand only on the panel, under the app's own verdict: next to ことわる and the
          swipe, no wording a filter missed can talk the owner past the red (review of the fixes, B5-2). */}
      {input.appRisk === 'danger' ? (
        <Text style={[styles.note, { color: t.colors.sub }]}>{provider} の文は、くわしく見ると、アプリの判定の下に出ます。</Text>
      ) : (
        <Text style={[styles.body, { color: t.colors.ink }]} numberOfLines={2}>
          {a.summary}
        </Text>
      )}
    </Pressable>
  );
}

function levelTone(level: AssessmentLevel, appRisk: Risk, c: ReturnType<typeof useTheme>['colors']): string {
  // Never green: "low" is the absence of findings, not a pass. Never calmer than the app's own red.
  return level === 'high' || appRisk === 'danger' ? c.danger : level === 'medium' ? c.warn : c.sub;
}

/** The whole answer, in place of the sheet; back goes to the sheet and its own swipe. */
export function AiCheckPanel({
  assessment: a,
  provider,
  appRisk,
  appWarning,
  appReasons = [],
  usage,
  settled = (f) => f,
  onBack,
}: {
  assessment: Assessment;
  provider: string;
  appRisk: Risk;
  appWarning: string | null;
  appReasons?: AppReason[];
  usage?: AiUsage;
  settled?: (fn: () => void) => () => void;
  onBack(): void;
}) {
  const t = useTheme();
  const tone = levelTone(a.level, appRisk, t.colors);
  const reasons = appReasons.filter((r): r is Exclude<AppReason, 'warning'> => r !== 'warning');
  const appTone = appRisk === 'danger' ? t.colors.danger : appRisk === 'caution' ? t.colors.accent : t.colors.sub;
  const used = usageLine(usage);
  return (
    <View style={{ gap: 14 }}>
      <Pressable accessibilityRole="button" onPress={settled(onBack)} style={styles.row} hitSlop={8}>
        <Icon name="back" size={20} color={t.colors.accent} />
        <Text style={[styles.link, { color: t.colors.accent }]}>依頼にもどる</Text>
      </Pressable>
      <Text style={[t.type.title, { color: t.colors.ink }]}>{provider} の見方</Text>
      <View style={[styles.frameBox, { backgroundColor: t.colors.raise }]}>
        <Text style={[styles.note, { color: t.colors.sub }]}>
          AI の答えです。アプリの判定ではなく、まちがえることもあります。サイトの文がまぎれこんで、AI がだまされることもあります。依頼の画面の表示と警告のほうが優先です。
        </Text>
      </View>
      {/* The app's own verdict first, as the sheet has it: every red and yellow line, in the app's words. */}
      <View style={[styles.frameBox, { backgroundColor: appRisk === 'danger' ? t.colors.dangerSoft : t.colors.accentSoft, gap: 4 }]}>
        <Text style={[styles.note, { color: appTone, fontWeight: '700' }]}>アプリの判定（そのまま）: {VERDICT[appRisk]}</Text>
        {appWarning ? <Text style={[styles.note, { color: appTone }]}>{appWarning}</Text> : null}
        {reasons.map((r) => (
          <Text key={r} style={[styles.note, { color: appTone }]}>
            {REASON[r]}
          </Text>
        ))}
      </View>
      <Text style={[styles.level, { color: tone }]}>{levelText(a.level, appRisk, appReasons)}</Text>
      <Text style={[styles.body, { color: t.colors.ink }]}>{a.summary}</Text>
      {a.concerns.length ? (
        <View style={{ gap: 6 }}>
          <Text style={[styles.frame, { color: t.colors.sub }]}>確かめたいこと</Text>
          {a.concerns.map((c, i) => (
            <Text key={i} style={[styles.body, { color: t.colors.ink }]}>
              ・{c}
            </Text>
          ))}
        </View>
      ) : null}
      {a.checked.length ? (
        <View style={{ gap: 6 }}>
          <Text style={[styles.frame, { color: t.colors.sub }]}>AI が見たもの</Text>
          {a.checked.map((c, i) => (
            <Text key={i} style={[styles.note, { color: t.colors.sub }]}>
              ・{c}
            </Text>
          ))}
        </View>
      ) : null}
      {used ? <Text style={[styles.note, { color: t.colors.sub }]}>{used}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 16, padding: 14, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  frameBox: { borderRadius: 12, padding: 12 },
  frame: { fontSize: 13, fontWeight: '600' },
  level: { fontSize: 16, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 22 },
  note: { fontSize: 13, lineHeight: 19 },
  link: { fontSize: 15, fontWeight: '600' },
});
