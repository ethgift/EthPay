// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import type { Address } from 'viem';

import { Carousel, DoneRing, useShake } from '@/components/motion';
import {
  BackButton,
  Button,
  Card,
  Icon,
  IconTile,
  NumberPad,
  Pill,
  Segmented,
  Switch,
  TabBarView,
  TextField,
} from '@/components/ui';
import { BalanceCard } from '@/components/wallet/BalanceCard';
import { RecipientNote } from '@/components/wallet/RecipientNote';
import { tokensFor } from '@/core/tokens/registry';
import { useTheme, useThemePreference } from '@/theme';

import { Section } from './Section';

const PIN_LENGTH = 6;
/** Demo only: the showcase accepts this PIN. Real PIN handling is M1-3. */
const DEMO_PIN = '123456';

// The real currency cards with made-up balances.
const E18 = 10n ** 18n;
const tokens = tokensFor('ethereum').map((token, i) => ({
  token,
  name: token.symbol,
  balance: [8400n * E18, 12500n * E18, 42100000000000000n][i] ?? 0n,
}));

function HeroCard({ token }: { token: (typeof tokens)[number] }) {
  return <BalanceCard token={token.token} balance={token.balance} />;
}

function PinDemo() {
  const t = useTheme();
  const [pin, setPin] = useState('');
  const [state, setState] = useState<'idle' | 'wrong' | 'ok'>('idle');
  const { style, shake } = useShake();

  const onDigit = (d: string) => {
    if (state === 'ok') return;
    const next = (pin + d).slice(0, PIN_LENGTH);
    setPin(next);
    setState('idle');
    if (next.length < PIN_LENGTH) return;
    if (next === DEMO_PIN) {
      setState('ok');
    } else {
      setState('wrong');
      shake();
      setPin('');
    }
  };

  return (
    <View style={styles.pin}>
      {state === 'ok' ? (
        <View style={styles.pinTop}>
          <DoneRing state="done" size={96} accessibilityLabel="解除しました" />
          <Button label="もう一度" variant="secondary" onPress={() => { setPin(''); setState('idle'); }} />
        </View>
      ) : (
        <View style={styles.pinTop}>
          <Text style={[t.type.title, { color: t.colors.ink }]}>パスコード</Text>
          <Animated.View style={[styles.dots, style]} accessibilityLabel={`${pin.length}桁入力済み`}>
            {Array.from({ length: PIN_LENGTH }, (_, i) => (
              <View
                key={i}
                style={[
                  styles.pinDot,
                  { backgroundColor: i < pin.length ? t.colors.accent : t.colors.mute },
                  state === 'wrong' && { backgroundColor: t.colors.danger },
                ]}
              />
            ))}
          </Animated.View>
          <Text style={[t.type.small, { color: state === 'wrong' ? t.colors.danger : t.colors.sub }]}>
            {state === 'wrong' ? '番号がちがいます' : `見本では ${DEMO_PIN} で解除`}
          </Text>
        </View>
      )}
      <NumberPad
        onDigit={onDigit}
        onDelete={() => setPin((p) => p.slice(0, -1))}
        extraKey={{
          label: '顔認証で解除',
          node: <Icon name="faceId" size={34} color={t.colors.accent} />,
          onPress: () => setState('ok'),
        }}
      />
    </View>
  );
}

export function PartsGallery() {
  const t = useTheme();
  const { preference, setPreference } = useThemePreference();
  const [face, setFace] = useState(true);
  const [address, setAddress] = useState('');
  const [tab, setTab] = useState<'book' | 'recent'>('book');
  const [token, setToken] = useState(0);
  const [nav, setNav] = useState(0);
  const valid = /^0x[0-9a-fA-F]{40}$/.test(address.trim());

  return (
    <>
      <Section title="テーマ">
        <Segmented
          accessibilityLabel="テーマ"
          value={preference}
          onChange={setPreference}
          options={[
            { value: 'system', label: '端末' },
            { value: 'light', label: 'ライト', icon: 'sun' },
            { value: 'dark', label: 'ダーク', icon: 'moon' },
          ]}
        />
      </Section>

      <Section title="ボタン">
        <Button label="つぎへ" trailingIcon="arrowRight" onPress={() => {}} />
        <Button label="貼り付ける" icon="paste" variant="secondary" onPress={() => {}} />
        <Button label="拒否する" variant="danger" onPress={() => {}} />
        <Button label="つぎへ" disabled onPress={() => {}} />
      </Section>

      <Section title="カード">
        <Card onPress={() => {}} style={styles.recent} accessibilityLabel="1,200 JPYC きのう送りました">
          <View style={[styles.okDot, { backgroundColor: t.colors.okSoft }]}>
            <Icon name="check" size={22} color={t.colors.ok} strokeWidth={2.8} />
          </View>
          <Text style={[t.type.bodyBold, { color: t.colors.ink, flexGrow: 1 }]}>1,200 JPYC</Text>
          <Text style={[t.type.body, { color: t.colors.sub, fontSize: 15 }]}>きのう送りました</Text>
        </Card>
      </Section>

      <Section title="通貨の切り替え（横スワイプ）">
        <View style={styles.bleed}>
          <Carousel
            items={tokens}
            index={token}
            onIndexChange={setToken}
            itemLabel={(x) => x.name}
            height={240}
            arrows
            renderItem={(x) => <HeroCard token={x} />}
          />
        </View>
      </Section>

      <Section title="入力欄">
        <TextField
          label="送り先のアドレス"
          value={address}
          onChangeText={setAddress}
          autoCapitalize="none"
          autoCorrect={false}
          multiline
          invalid={address.trim().length >= 42 && !valid}
        />
        {/* As under the send screen's recipient: a valid address is not called correct (audit M16). */}
        {valid ? <RecipientNote address={address.trim().toLowerCase() as Address} known={[]} /> : null}
      </Section>

      <Section title="ピル">
        <View style={styles.row}>
          <Pill
            label="ふだん用"
            onPress={() => {}}
            trailingIcon="chevronDown"
            leading={
              <View style={[styles.walletIco, { backgroundColor: t.colors.accent }]}>
                <Icon name="user" size={20} color={t.colors.onAccent} />
              </View>
            }
          />
          <Pill label="Ethereum" live onPress={() => {}} />
        </View>
        <View style={styles.row}>
          <Pill label="25%" size="sm" onPress={() => {}} />
          <Pill label="50%" size="sm" onPress={() => {}} />
          <Pill label="全額" size="sm" onPress={() => {}} />
        </View>
      </Section>

      <Section title="タブ切り替え">
        <Segmented
          accessibilityLabel="一覧"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'book', label: 'アドレス帳' },
            { value: 'recent', label: 'さいきん送った' },
          ]}
        />
      </Section>

      <Section title="スイッチ">
        <Card style={styles.settingRow}>
          <IconTile name="faceId" variant="soft" />
          <Text style={[t.type.label, { color: t.colors.ink, flexGrow: 1 }]} nativeID="face-label">
            顔認証
          </Text>
          <Switch value={face} onValueChange={setFace} accessibilityLabel="顔認証" />
        </Card>
        <Card onPress={() => {}} style={styles.settingRow} accessibilityLabel="ウォレットの管理">
          <IconTile name="user" />
          <Text style={[t.type.label, { color: t.colors.ink, flexGrow: 1 }]}>ウォレットの管理</Text>
          <Icon name="chevronRight" size={20} color={t.colors.sub} />
        </Card>
      </Section>

      <Section title="数字キー">
        <PinDemo />
      </Section>

      <Section title="戻るボタン">
        <View style={styles.row}>
          <BackButton onPress={() => {}} />
          <Text style={[t.type.h1, { color: t.colors.ink, fontSize: 24 }]}>だれに送りますか？</Text>
        </View>
      </Section>

      <Section title="下部タブ">
        <TabBarView
          placement="inline"
          activeIndex={nav}
          onSelect={setNav}
          items={[
            { key: 'home', label: 'ウォレット', icon: 'wallet' },
            { key: 'browser', label: 'ブラウザ', icon: 'globe' },
            { key: 'settings', label: '設定', icon: 'gear' },
          ]}
        />
      </Section>
    </>
  );
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -24 },
  recent: { height: 64, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 14 },
  okDot: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  walletIco: { width: 36, height: 36, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  settingRow: { height: 68, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 14 },
  pin: { gap: 28 },
  pinTop: { alignItems: 'center', gap: 18, minHeight: 150, justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: 16 },
  pinDot: { width: 18, height: 18, borderRadius: 9 },
});
