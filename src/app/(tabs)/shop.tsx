import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/motion/PressableScale';
import { RegisterMark } from '@/components/shop/RegisterMark';
import { Button, EmptyState, Icon, Screen, type IconName } from '@/components/ui';
import { GemBackdrop } from '@/components/ui/GemBackdrop';
import { allItems, MAX_SHOPS, type ShopEntry } from '@/core/shop/shop';
import { formatAmount } from '@/core/tokens/amount';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { SHOP_CONTRACT } from '@/wallet/features';
import { keepRegisterIcons, useRegisterIcon } from '@/wallet/registerIconState';
import { SHOP_PROBLEM_TEXT, shopParts, useShops } from '@/wallet/shopState';
import { getShopsStore } from '@/wallet/protectedStores';
import { useShopTamper } from '@/wallet/shopTamper';
import { useTamperOnce } from '@/wallet/tamperOnce';

/** The tiles wear the glass of the app icon, running from sky through blue to violet down the list (as in Settings). */
const FACET = 'linear-gradient(135deg, rgba(255,255,255,0.26) 0%, rgba(255,255,255,0.10) 50%, rgba(255,255,255,0) 50%)';
const PANES = [
  `${FACET}, linear-gradient(135deg, #3AA8FF 0%, #1F62FF 100%)`,
  `${FACET}, linear-gradient(135deg, #2F78FF 0%, #5B5BFF 100%)`,
  `${FACET}, linear-gradient(135deg, #6660FF 0%, #A47CFF 100%)`,
];

/**
 * お店 (docs/SHOP.md): what the owner has made, in two kinds that are kept
 * apart on the screen. An お店 has a contract of its own (a menu, coupons,
 * staff phones, a record of its orders: docs/SHOP_CONTRACT.md); a レジ only
 * shows a QR for an amount. Tapping one opens its settings, and the screen
 * shown to customers is started from there. The tab only exists once the
 * option is turned on in Settings.
 */
export default function ShopsScreen() {
  const t = useTheme();
  const router = useRouter();
  const all = useShops();
  const found = useShopTamper();
  // With none left there is no register's settings to end the notice in: said once (audit A4, C306).
  const once = useTamperOnce(getShopsStore(), 'shops.v1', all.length === 0);
  const tamper = found ?? (once === 'changed' ? 'list' : null);
  const shops = all.filter((e) => e.shop.contract);
  const tills = all.filter((e) => !e.shop.contract);
  const room = all.length < MAX_SHOPS;
  // An icon whose register is no longer on the list goes too.
  const ids = all.map((e) => e.id).join(',');
  useEffect(() => keepRegisterIcons(ids ? ids.split(',') : []), [ids]);

  return (
    <Screen title={tl('お店')} withTabBar scroll backdrop={<GemBackdrop />}>
      {tamper ? (
        <View style={[styles.notice, { backgroundColor: tamper === 'moved' ? t.colors.accentSoft : t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Icon name={tamper === 'moved' ? 'shield' : 'warning'} size={22} color={tamper === 'moved' ? t.colors.accent : t.colors.danger} />
          <Text style={[styles.noticeText, { color: tamper === 'moved' ? t.colors.accent : t.colors.danger }]}>
            {tamper === 'moved'
              ? tl('前の iPhone のレジは、確かめるまで、クーポンと「手数料はお店」の設定を外し、ロックをかけています。レジの設定で確かめて、要るものは入れ直してください。')
              : tamper === 'held'
              ? tl('お店やレジの設定が、アプリの外で書き換えられたようです。変えられたレジは、安全のため、クーポンと「手数料はお店」の設定を外し、ロックをかけました。それぞれの設定で確かめて、要るものは入れ直してください。')
              : tl('お店やレジの一覧が、アプリの外で書き換えられたようです。止めたものはありません。作ったレジがそろっているか確かめてください。確かめたら、レジの設定で、この知らせを消せます。')}
          </Text>
        </View>
      ) : null}

      {all.length === 0 ? <EmptyState icon="shop" text={SHOP_CONTRACT ? tl('お店か、レジを作って、\n支払いのQRコードを出せます') : tl('レジを作って、\n支払いのQRコードを出せます')} /> : null}

      {shops.length ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]} accessibilityRole="header">
            {tl('あなたのお店')}
          </Text>
          {shops.map((e, i) => (
            <ShopCard key={e.id} entry={e} pane={PANES[i % PANES.length]} />
          ))}
        </View>
      ) : null}

      {tills.length ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]} accessibilityRole="header">
            {tl('あなたのレジ')}
          </Text>
          {tills.map((e, i) => (
            <ShopCard key={e.id} entry={e} pane={PANES[(shops.length + i) % PANES.length]} />
          ))}
        </View>
      ) : null}

      {room ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]} accessibilityRole="header">
            {tl('あたらしく作る')}
          </Text>
          {SHOP_CONTRACT ? (
            <MakeCard
              icon="shop"
              label={tl('お店をつくる')}
              text={tl('メニュー、クーポン、店員の端末、会計の記録つき')}
              onPress={() => router.push({ pathname: '/register/setup', params: { kind: 'shop' } })}
            />
          ) : null}
          <MakeCard
            icon="scan"
            label={tl('レジをつくる')}
            text={tl('金額を入れて、QRコードを出すだけ')}
            onPress={() => router.push({ pathname: '/register/setup', params: { kind: 'till' } })}
          />
          {/* A phone that is not the owner's becomes one of a contract shop's tills (docs/SHOP_CONTRACT.md). */}
          {SHOP_CONTRACT ? <Button label={tl('お店に加わる・入れ直す')} variant="ghost" icon="scan" onPress={() => router.push('/register/join')} /> : null}
        </View>
      ) : (
        <Text style={[styles.desc, { color: t.colors.sub, textAlign: 'center' }]}>{tl('お店とレジは、合わせて {n} 個までです。', { n: MAX_SHOPS })}</Text>
      )}
    </Screen>
  );
}

/** One of the two things that can be made: what it is called, and in a line what it is for. */
function MakeCard({ icon, label, text, onPress }: { icon: IconName; label: string; text: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} accessibilityHint={text} onPress={onPress} style={[styles.card, styles.make, { borderColor: t.colors.accent, backgroundColor: t.colors.accentSoft }]}>
      <View style={[styles.tile, { backgroundColor: t.colors.surface }]}>
        <Icon name={icon} size={24} color={t.colors.accent} strokeWidth={2.4} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.name, { color: t.colors.accent }]} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[styles.desc, { color: t.colors.ink }]}>{text}</Text>
      </View>
      <View style={styles.more}>
        <Icon name="plus" size={24} color={t.colors.accent} strokeWidth={2.6} />
      </View>
    </PressableScale>
  );
}

function ShopCard({ entry, pane }: { entry: ShopEntry; pane: string }) {
  const t = useTheme();
  const router = useRouter();
  const { id, shop } = entry;
  // A レジ's own icon, if the owner chose one (docs/SHOP.md).
  const icon = useRegisterIcon(shop.contract ? null : id);
  const found = shopParts(shop);
  const parts = found.ok ? found.parts : null;
  const n = allItems(shop.items).length;
  const facts = (() => {
    if (shop.contract?.role === 'owner') return shop.items.length ? tl('メニュー {n} 品・持ち主', { n }) : tl('金額を入れて会計・持ち主');
    if (shop.contract) {
      const till = shop.contract.till;
      return shop.items.length ? tl('メニュー {n} 品・店員・端末 {till}', { n, till }) : tl('金額を入れて会計・店員・端末 {till}', { till });
    }
    if (parts?.coupon) {
      const amount = formatAmount(parts.coupon.amount, parts.coupon.token.decimals, 8);
      const symbol = parts.coupon.token.symbol;
      return shop.items.length ? tl('メニュー {n} 品・クーポン {amount} {symbol}', { n, amount, symbol }) : tl('金額を入れて会計・クーポン {amount} {symbol}', { amount, symbol });
    }
    return shop.items.length ? tl('メニュー {n} 品', { n }) : tl('金額を入れて会計');
  })();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={tl('{name}をひらく', { name: shop.name })}
      onPress={() => router.push({ pathname: '/register/setup', params: { id } })}
      style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
    >
      <RegisterMark
        icon={icon}
        size={48}
        fallback={
          <View style={[styles.tile, { backgroundImage: pane }]}>
            <Icon name={shop.contract ? 'shop' : 'scan'} size={24} color="#FFFFFF" strokeWidth={2.4} />
          </View>
        }
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={1}>
          {shop.name}
        </Text>
        <Text style={[styles.desc, { color: parts ? t.colors.sub : t.colors.danger }]} numberOfLines={2}>
          {found.ok ? facts : tl(SHOP_PROBLEM_TEXT[found.problem])}
        </Text>
        {parts ? (
          <View style={styles.whereRow}>
            {shop.locked ? <Icon name="lock" size={14} color={t.colors.accent} strokeWidth={2.6} /> : null}
            <Text style={[styles.where, { color: t.colors.accent }]} numberOfLines={1}>
              {tl('{tokens}・{network}', { tokens: parts.tokens.map((x) => x.symbol).join(tl('、')), network: parts.network.name })}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.more}>
        <Icon name="chevronRight" size={24} color={t.colors.sub} strokeWidth={2.2} />
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  section: { fontSize: 15, fontWeight: '800', marginTop: 6 },
  make: { borderWidth: 2, borderStyle: 'dashed' },
  card: { minHeight: 88, borderRadius: 28, paddingLeft: 18, paddingRight: 8, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 19, fontWeight: '800' },
  desc: { fontSize: 14, fontWeight: '700', lineHeight: 20 },
  whereRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  where: { fontSize: 13, fontWeight: '800' },
  more: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
