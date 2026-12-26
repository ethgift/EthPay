// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/motion/PressableScale';
import { Button, EmptyState, Icon, Pill, Screen } from '@/components/ui';
import { setHidden, type KnownShop } from '@/core/shop/contract/known';
import { useJsonStore } from '@/store/jsonStore';
import { useTheme } from '@/theme';
import { networkOfChain } from '@/wallet/extensionState';
import { REPORT_CONTACT } from '@/wallet/features';
import { getKnownShopsStore } from '@/wallet/protectedStores';
import { shortAddress } from '@/wallet/shopWords';

/**
 * お店のクーポン: the contract shops this wallet has paid. Opening one
 * reads from its contract what coupons the wallet holds there. A shop can
 * be hidden: its name and its coupons are words someone else wrote.
 */
export default function CouponShopsScreen() {
  const t = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ hidden?: string }>();
  const store = getKnownShopsStore();
  const known = useJsonStore(store);
  const [showHidden, setShowHidden] = useState(params.hidden === '1');
  const hidden = known.filter((k) => k.hidden);
  const shown = showHidden ? hidden : known.filter((k) => !k.hidden && k.count > 0);
  const unhide = (k: KnownShop) => store.update((l) => setHidden(l, { chainId: k.chainId, address: k.address, name: k.name, now: Date.now() }, false));

  return (
    <Screen title={showHidden ? '隠したお店' : 'お店のクーポン'} back scroll>
      {store.tampered() ? (
        <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]}>
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>払ったお店の覚え書きが、アプリの外で書き換えられたようです。安全のため、すべて忘れました。クーポンは、チェーンに残っています：お店でもう一度払うと、また出てきます。</Text>
        </View>
      ) : null}

      {shown.length === 0 ? (
        <EmptyState icon="heart" text={showHidden ? '隠したお店はありません' : 'お店のQRコードで払うと、\nもらったクーポンがここに出ます'} />
      ) : (
        <View style={{ gap: 12 }}>
          {shown.map((k) => {
            const network = networkOfChain(k.chainId);
            return (
              <PressableScale
                key={`${k.chainId}:${k.address}`}
                accessibilityRole="button"
                accessibilityLabel={showHidden ? `${k.name} を戻す` : `${k.name} のクーポンを見る`}
                onPress={() => (showHidden ? unhide(k) : router.push({ pathname: '/coupons/shop', params: { chain: String(k.chainId), address: k.address } }))}
                style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
              >
                <View style={[styles.tile, { backgroundColor: t.colors.accentSoft }]}>
                  <Icon name="shop" size={24} color={t.colors.accent} strokeWidth={2.4} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={2}>
                    {k.name || '（名前のないお店）'}
                  </Text>
                  <Text style={[t.type.num, styles.sub, { color: t.colors.sub }]} numberOfLines={1}>
                    {shortAddress(k.address)}・{network?.name ?? `チェーン ${k.chainId}`}
                  </Text>
                </View>
                {showHidden ? <Text style={[styles.back, { color: t.colors.accent }]}>戻す</Text> : <Icon name="chevronRight" color={t.colors.sub} />}
              </PressableScale>
            );
          })}
        </View>
      )}

      {showHidden ? (
        <Button label="お店のクーポンへ" variant="secondary" onPress={() => setShowHidden(false)} />
      ) : hidden.length ? (
        <View style={{ alignItems: 'center' }}>
          <Pill label={`隠したお店（${hidden.length}）`} size="sm" onPress={() => setShowHidden(true)} />
        </View>
      ) : null}
      <Text style={[styles.hint, { color: t.colors.sub }]}>
        お店の名前とクーポンの名前は、お店が自分で書いたものです。クーポンは、そのお店でだけ使えます。お金には換えられません。
        {REPORT_CONTACT ? `\n問題のあるお店は、${REPORT_CONTACT} に知らせてください。` : ''}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  row: { minHeight: 84, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 19, fontWeight: '800', lineHeight: 26 },
  sub: { fontSize: 13 },
  back: { fontSize: 15, fontWeight: '800' },
  hint: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
});
