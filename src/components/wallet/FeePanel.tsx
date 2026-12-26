import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { FlowFill } from '@/components/motion/FlowFill';
import { haptic } from '@/components/motion/haptics';
import { useOnSheet } from '@/components/motion/surface';
import { Button, Icon, Slider } from '@/components/ui';
import { clampRatio, priceAt, priced, RATIO_PRESETS, ratioAt, ratioText, sliderPosition } from '@/core/chain/feeGuard';
import type { FeeQuote } from '@/core/chain/fees';
import { gweiText, series, weekHeat, type Level } from '@/core/chain/gasStats';
import type { Network } from '@/core/chain/networks';
import { formatAmount } from '@/core/tokens/amount';
import { nativeToken } from '@/core/tokens/registry';
import { t as tl, tr } from '@/i18n';
import { useTheme } from '@/theme';
import { useFeeLevel } from '@/wallet/feeRatio';
import { useFiatFee } from '@/wallet/prices';

import { CongestionGauge } from './CongestionGauge';
import { GasChart } from './GasChart';
import { FEE_RAMP } from './gasColors';
import { GasHeatmap } from './GasHeatmap';

type Props = {
  network: Network;
  /** The fee at 1× (guardedQuote), with its market. */
  quote: FeeQuote;
  /** The ratio in use when the panel opens. */
  ratio: number;
  /** 「この手数料にする」: the ratio chosen. */
  onDone: (ratio: number) => void;
  /** In a site's request sheet, the way back to the request. */
  onBack?: () => void;
};

/** What the meter says of where the price of now sits among the last 30 days. */
export function levelWords(level: Level): string {
  if (level.rank >= 0.6) return tl('30 日の中で混んでいる方（上から {percent}%）', { percent: level.fromTop });
  if (level.rank < 0.4) return tl('30 日の中で空いている方（下から {percent}%）', { percent: level.fromBottom });
  return tl('30 日の中でふつう（上から {percent}%）', { percent: level.fromTop });
}

/**
 * The fee sheet (audit M12, the owner's shape): 「ネットワークの混雑状況」 (where the gas price of now sits among the
 * last 30 days) and 「手数料」, three ratios and a slider from 0.5× to 2× on a log scale (the middle is 標準, the price
 * of now). Every choice is a ratio to the current price, never a fixed gwei. The fee is what it will likely cost.
 */
export function FeePanel({ network, quote, ratio: initial, onDone, onBack }: Props) {
  const t = useTheme();
  const [ratio, setRatio] = useState(() => clampRatio(initial));
  const [details, setDetails] = useState(false);
  const { level, fraction, short, price: current, samples, now: at } = useFeeLevel(network, quote);
  const fee = priced(quote, ratio);
  const price = priceAt(quote, ratio);
  const symbol = nativeToken(network.id).symbol;
  // Under the fee: what it comes to in the display currency (「約 25 円」), when that can be told.
  const converted = useFiatFee(network)(fee.likelyFee);
  const pick = (r: number) => {
    const next = clampRatio(r);
    if (next !== ratio) haptic.select();
    setRatio(next);
  };

  const words = level ? levelWords(level) : short ? tl('このネットワークには 30 日分の記録がありません') : tl('過去 30 日の記録を読んでいます（{percent}%）', { percent: Math.round(fraction * 100) });
  const points = series(samples, at);

  if (details) {
    return (
      <View style={{ gap: 14 }}>
        <Head title={tl('混雑のようす')} onBack={() => setDetails(false)} />
        <Section title={tl('過去 30 日のガス価格')}>
          <GasChart points={points} level={level} price={current} now={at} />
        </Section>
        <Section title={tl('曜日と時刻ごとの混み具合')}>
          <Text style={[styles.caption, { color: t.colors.sub }]}>{tl('直近 4 週間の平均です（この端末の時刻）')}</Text>
          <GasHeatmap heat={weekHeat(samples, at)} />
        </Section>
      </View>
    );
  }

  return (
    <View style={{ gap: 14 }}>
      {onBack ? <Head title={tl('手数料')} onBack={onBack} /> : null}

      <Section title={tl('ネットワークの混雑状況')}>
        <CongestionGauge level={level} price={current} words={words} />
        <Text testID="fee-level" style={[level ? styles.levelText : styles.noteCentre, { color: level ? t.colors.ink : t.colors.sub }]}>
          {words}
        </Text>
        {points.length >= 24 ? (
          <Pressable accessibilityRole="button" onPress={() => setDetails(true)} hitSlop={6} style={styles.more}>
            <Text style={[styles.moreText, { color: t.colors.accent }]}>{tl('くわしく見る')}</Text>
            <Icon name="chevronRight" size={18} color={t.colors.accent} />
          </Pressable>
        ) : null}
      </Section>

      <Section title={tl('手数料')}>
        <View style={styles.presets} accessibilityRole="radiogroup" accessibilityLabel={tl('手数料の速さ')}>
          {RATIO_PRESETS.map((p) => (
            <Preset key={p.key} label={tl(p.label)} on={ratio === p.ratio} onPress={() => pick(p.ratio)} />
          ))}
        </View>
        <Slider value={sliderPosition(ratio)} onChange={(f) => pick(ratioAt(f))} ramp={FEE_RAMP} accessibilityLabel={tl('いまのガス価格に対する倍率')} />
        <View style={styles.scale}>
          {[tl('{ratio} 倍', { ratio: '0.5' }), tl('{ratio} 倍', { ratio: '1' }), tl('{ratio} 倍', { ratio: '2' })].map((x) => (
            <Text key={x} style={[styles.scaleText, { color: t.colors.sub }]}>
              {x}
            </Text>
          ))}
        </View>
        {price !== null ? (
          <Text style={[styles.note, { color: t.colors.sub }]}>
            {tl('ガス価格 {gwei} gwei（いまの {ratio} 倍）', { gwei: gweiText(Number(price)), ratio: ratioText(ratio) })}
          </Text>
        ) : null}
        <View style={styles.amount}>
          <Text testID="fee-amount" style={[t.type.num, styles.feeBig, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit>
            {tr('約 {amount} {symbol}', { amount: formatAmount(fee.likelyFee, 18, 6), symbol })}
          </Text>
          {converted ? <Text style={[styles.converted, { color: t.colors.sub }]}>{converted}</Text> : null}
        </View>
        {ratio !== 1 ? (
          <View style={[styles.hint, { backgroundColor: ratio < 1 ? t.colors.okSoft : t.colors.accentSoft }]}>
            <Icon name={ratio < 1 ? 'hourglass' : 'send'} size={20} color={ratio < 1 ? t.colors.ok : t.colors.accent} />
            <Text style={[styles.hintText, { color: ratio < 1 ? t.colors.ok : t.colors.accent }]}>
              {ratio < 1 ? tl('値段が下がるまで待つことがあります') : tl('値段が上がっても、すぐに入ります')}
            </Text>
          </View>
        ) : null}
      </Section>

      <Button label={tl('この手数料にする')} onPress={() => onDone(ratio)} />
    </View>
  );
}

/** The head of a pane in the sheet: the way back and the pane's title. */
function Head({ title, onBack }: { title: string; onBack: () => void }) {
  const t = useTheme();
  return (
    <View style={styles.head}>
      <Pressable accessibilityRole="button" accessibilityLabel={tl('もどる')} onPress={onBack} hitSlop={8} style={[styles.back, { backgroundColor: t.colors.bg }]}>
        <Icon name="back" size={22} color={t.colors.ink} strokeWidth={2.6} />
      </Pressable>
      <Text accessibilityRole="header" style={[t.type.title, { flex: 1, color: t.colors.ink }]}>
        {title}
      </Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const t = useTheme();
  const onSheet = useOnSheet();
  return (
    <View style={[styles.section, { backgroundColor: onSheet ? t.colors.bg : t.colors.surface }]}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: t.colors.ink }]}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/** One of the three ratios: the chosen one flows in the app's sky, the others are quiet. */
function Preset({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      aria-checked={on}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.preset, { backgroundColor: t.colors.surface, boxShadow: on ? t.shadows.soft : t.shadows.none }, pressed && { opacity: 0.7 }]}
    >
      {on ? <FlowFill flow={t.flow.brand} style={styles.presetFill} /> : null}
      <Text style={[styles.presetText, { color: on ? t.flow.brand.on : t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit>
        {label}
      </Text>
    </Pressable>
  );
}

type SheetProps = Omit<Props, 'onBack'> & { visible: boolean; onClose: () => void };

/** The fee sheet on its own (the send screen): FeePanel in a bottom sheet. */
export function FeeSheet({ visible, onClose, onDone, ...rest }: SheetProps) {
  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel={tl('手数料')}>
      {visible ? (
        <FeePanel
          {...rest}
          onDone={(r) => {
            onDone(r);
            onClose();
          }}
        />
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  section: { borderRadius: 24, padding: 16, gap: 12 },
  sectionTitle: { fontSize: 17, fontWeight: '800' },
  levelText: { fontSize: 16, fontWeight: '800', lineHeight: 23, textAlign: 'center' },
  note: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
  noteCentre: { fontSize: 15, fontWeight: '700', lineHeight: 22, textAlign: 'center' },
  caption: { fontSize: 13, fontWeight: '700', lineHeight: 19, marginTop: -6 },
  more: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 2, minHeight: 44 },
  moreText: { fontSize: 15, fontWeight: '800' },
  presets: { flexDirection: 'row', gap: 8 },
  preset: { flex: 1, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, overflow: 'hidden' },
  presetFill: { borderRadius: 24 },
  presetText: { fontSize: 15, fontWeight: '800' },
  scale: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 10, marginTop: -4 },
  scaleText: { fontSize: 13, fontWeight: '700' },
  amount: { alignItems: 'center', gap: 2 },
  feeBig: { fontSize: 30, lineHeight: 38 },
  converted: { fontSize: 16, fontWeight: '800' },
  hint: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  hintText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 22 },
});
