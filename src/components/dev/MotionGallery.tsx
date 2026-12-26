// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  Badge,
  BottomSheet,
  CheckMark,
  DoneRing,
  Favorite,
  ProgressRing,
  PullToRefresh,
  Ripple,
  SendFly,
  Skeleton,
  SwipeToConfirm,
  useMotion,
  usePress,
  useShake,
  useToast,
  type RippleHandle,
} from '@/components/motion';
import { Button, Card, Icon, Switch, TextField } from '@/components/ui';
import { useTheme } from '@/theme';

import { MotionCell, Section } from './Section';

function RippleKey() {
  const t = useTheme();
  const ripple = useRef<RippleHandle>(null);
  const press = usePress('scale');
  return (
    <Animated.View style={press.animatedStyle}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="5"
        onPressIn={() => {
          press.onPressIn();
          ripple.current?.pressIn();
        }}
        onPressOut={() => {
          press.onPressOut();
          ripple.current?.pressOut();
        }}
        style={[styles.key, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
      >
        <View style={[StyleSheet.absoluteFill, styles.clip]}>
          <Ripple ref={ripple} color={t.colors.accent} />
        </View>
        <Text style={[t.type.key, { color: t.colors.ink, fontSize: 24 }]}>5</Text>
      </Pressable>
    </Animated.View>
  );
}

function ShakeDemo() {
  const t = useTheme();
  const { style, shake } = useShake();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="まちがえる" onPress={shake} style={styles.center}>
      <Animated.View style={[styles.shakeBox, { backgroundColor: t.colors.dangerSoft }, style]}>
        <Text style={[styles.shakeDots, { color: t.colors.danger }]}>・・・・</Text>
      </Animated.View>
      <Text style={[styles.tiny, { color: t.colors.danger }]}>番号がちがいます</Text>
    </Pressable>
  );
}

function RefreshDemo() {
  const t = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <PullToRefresh
      nestedScrollEnabled
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        timer.current = setTimeout(() => setRefreshing(false), 1500);
      }}
      style={styles.fill}
      contentContainerStyle={styles.refreshList}
    >
      {[0, 1, 2].map((i) => (
        <View key={i} style={[styles.refreshRow, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]} />
      ))}
      <Text style={[styles.tiny, { color: t.colors.sub, textAlign: 'center' }]}>下に引いて更新</Text>
    </PullToRefresh>
  );
}

export function MotionGallery() {
  const t = useTheme();
  const toast = useToast();
  const { reduced } = useMotion();
  const [toggle, setToggle] = useState(true);
  const [fav, setFav] = useState(false);
  const [progress, setProgress] = useState(0.66);
  const [checks, setChecks] = useState(true);
  const [fly, setFly] = useState(0);
  const [done, setDone] = useState<'loading' | 'done'>('loading');
  const [badge, setBadge] = useState(1);
  const [sheet, setSheet] = useState(false);
  const [swipeKey, setSwipeKey] = useState(0);
  const [label, setLabel] = useState('');
  const doneTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(doneTimer.current), []);

  const replayDone = () => {
    clearTimeout(doneTimer.current);
    setDone('loading');
    doneTimer.current = setTimeout(() => setDone('done'), 1600);
  };

  return (
    <Section title={`部品の動き 16${reduced ? '（視差効果を減らす：オン）' : ''}`}>
      <View style={styles.grid}>
        <MotionCell n="01" title="ボタンプレス" use="すべてのボタン">
          <Button label="送る" onPress={() => {}} style={styles.smallButton} />
        </MotionCell>

        <MotionCell n="02" title="トグルスイッチ" use="顔認証の入切">
          <Switch value={toggle} onValueChange={setToggle} accessibilityLabel="見本のスイッチ" />
        </MotionCell>

        <MotionCell n="03" title="お気に入りアニメ" use="よく使うサイト・送り先">
          <Favorite value={fav} onValueChange={setFav} accessibilityLabel="お気に入り" />
        </MotionCell>

        <MotionCell
          n="04"
          title="プログレスリング"
          use="送金の進み具合"
          onReplay={() => setProgress((p) => (p >= 1 ? 0 : Math.min(1, p + 0.34)))}
        >
          <ProgressRing progress={progress} />
        </MotionCell>

        <MotionCell n="05" title="チェックアニメ" use="言葉の確認・手順の完了" onReplay={() => setChecks((c) => !c)}>
          <View style={styles.checks}>
            {[90, 70, 100].map((w, i) => (
              <View key={w} style={styles.checkRow}>
                <CheckMark checked={checks} delay={i * 400} />
                <View style={[styles.line, { width: w, backgroundColor: t.colors.raise }]} />
              </View>
            ))}
          </View>
        </MotionCell>

        <MotionCell n="07" title="送信アニメ" use="送金が飛んでいく" onReplay={() => setFly((k) => k + 1)}>
          <SendFly playKey={fly} />
        </MotionCell>

        <MotionCell n="06" title="スワイプ確定" use="送金・署名の決定。危険な許可は赤" wide stageHeight={196}>
          <View style={styles.swipes}>
            <SwipeToConfirm
              label="スワイプで送る"
              assistPrompt="見本です。"
              resetKey={swipeKey}
              onConfirm={() => {
                toast.show('送りました');
                setTimeout(() => setSwipeKey((k) => k + 1), 1200);
              }}
            />
            <SwipeToConfirm
              danger
              label="スワイプで許可"
              assistPrompt="見本です。"
              resetKey={swipeKey}
              onConfirm={() => {
                toast.show('許可しました');
                setTimeout(() => setSwipeKey((k) => k + 1), 1200);
              }}
            />
          </View>
        </MotionCell>

        <MotionCell n="08" title="スケルトン" use="残高の読み込み中">
          <View style={styles.skeleton}>
            <Skeleton width={36} height={36} radius={18} />
            <View style={styles.skeletonLines}>
              <Skeleton width={80} height={12} />
              <Skeleton width={56} height={12} />
            </View>
          </View>
        </MotionCell>

        <MotionCell n="09" title="トースト通知" use="コピー・保存の完了">
          <Button label="コピー" variant="secondary" onPress={() => toast.show('コピーしました')} style={styles.smallButton} />
        </MotionCell>

        <MotionCell n="10" title="リップル" use="数字キー・丸ボタン">
          <RippleKey />
        </MotionCell>

        <MotionCell n="11" title="ローディング完了" use="ロック解除・送金完了" onReplay={replayDone}>
          <DoneRing state={done} size={52} />
        </MotionCell>

        <MotionCell n="12" title="シェイク" use="入力のまちがい・残高不足">
          <ShakeDemo />
        </MotionCell>

        <MotionCell n="13" title="通知バッジ" use="受け取りのお知らせ" onReplay={() => setBadge((b) => (b >= 3 ? 0 : b + 1))}>
          <View>
            <Icon name="bell" size={40} color={t.colors.ink} />
            <Badge count={badge} />
          </View>
        </MotionCell>

        <MotionCell n="14" title="プルトゥリフレッシュ" use="残高を引いて更新">
          <RefreshDemo />
        </MotionCell>

        <MotionCell n="15" title="ボトムシート" use="署名の確認・手順の案内">
          <Button label="開く" variant="secondary" onPress={() => setSheet(true)} style={styles.smallButton} />
        </MotionCell>

        <MotionCell n="16" title="フローティングラベル" use="アドレス・キーの入力欄">
          <View style={styles.fieldWrap}>
            <TextField label="送り先" value={label} onChangeText={setLabel} autoCapitalize="none" />
          </View>
        </MotionCell>
      </View>

      <BottomSheet visible={sheet} onClose={() => setSheet(false)} accessibilityLabel="署名の確認">
        <Text style={[t.type.h1, { color: t.colors.ink, fontSize: 24 }]}>このサイトとつなぎますか？</Text>
        <Card style={[styles.sheetCard, { backgroundColor: t.colors.raise, boxShadow: t.shadows.none }]}>
          <Icon name="shield" color={t.colors.accent} />
          <Text style={[t.type.body, { color: t.colors.ink, flexShrink: 1 }]}>お金は動きません</Text>
        </Card>
        <Button label="ことわる" onPress={() => setSheet(false)} />
        <Button label="つなぐ" variant="secondary" onPress={() => setSheet(false)} />
      </BottomSheet>
    </Section>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  smallButton: { minWidth: 120 },
  center: { alignItems: 'center', gap: 8 },
  key: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  clip: { overflow: 'hidden', borderRadius: 32 },
  checks: { gap: 8, alignSelf: 'stretch', paddingHorizontal: 20 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  line: { height: 10, borderRadius: 5, flexShrink: 1 },
  swipes: { alignSelf: 'stretch', paddingHorizontal: 12, gap: 14 },
  skeleton: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  skeletonLines: { gap: 10 },
  shakeBox: { width: 112, height: 44, borderRadius: 14, justifyContent: 'center', paddingHorizontal: 14 },
  shakeDots: { fontSize: 18, fontWeight: '800', letterSpacing: 3 },
  tiny: { fontSize: 12, fontWeight: '800' },
  fill: { alignSelf: 'stretch' },
  refreshList: { padding: 12, gap: 8 },
  refreshRow: { height: 22, borderRadius: 10 },
  fieldWrap: { alignSelf: 'stretch', paddingHorizontal: 10 },
  sheetCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18, borderRadius: 20 },
});
