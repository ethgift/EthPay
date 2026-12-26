import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AmountText } from '@/components/motion/AmountText';
import { BottomSheet } from '@/components/motion/BottomSheet';
import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { RegisterIconPicker } from '@/components/shop/RegisterIconPicker';
import { RegisterMark } from '@/components/shop/RegisterMark';
import { Button, Icon, NumberPad, Screen, Switch, TextField, type IconName } from '@/components/ui';
import { TokenMark } from '@/components/wallet/TokenMark';
import { useAmountInput } from '@/components/wallet/useAmountInput';
import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';
import { contractText } from '@/core/shop/contract/calls';
import { factoryFor } from '@/core/shop/contract/chain';
import {
  addNode,
  addShop,
  allItems,
  canAddGroup,
  canAddItem,
  changeToken,
  COUPON_PER_DAY_MAX,
  couponMinimum,
  editShop,
  isGroup,
  MAX_SHOPS,
  menuAt,
  newShop,
  removeNode,
  renameGroup,
  replaceShop,
  setCouponMinimum,
  setMoreTokens,
  SHOP_LIMITS,
  ShopError,
  tokenKey,
  updateItem,
  type Shop,
  type ShopGroup,
  type ShopItem,
} from '@/core/shop/shop';
import { isSponsoredChain } from '@/core/sponsored/calibur';
import { capFromText, capRaised, capText, type FeeCap } from '@/core/sponsored/feeCap';
import { formatAmount, formatTyped, toDecimalString } from '@/core/tokens/amount';
import { nativeToken, type Token } from '@/core/tokens/registry';
import { DISPLAY_CURRENCIES, type DisplayCurrency } from '@/core/chain/priceFeeds';
import { msg, t as tl } from '@/i18n';
import { useSetting } from '@/store/settings';
import { fonts, tokenAccent, tokenColor, tokenFlow, useTheme } from '@/theme';
import { useAuthorize } from '@/wallet/AuthProvider';
import { useNetwork, useTokens } from '@/wallet/chainState';
import { networkOfChain } from '@/wallet/extensionState';
import { SHOP_CONTRACT } from '@/wallet/features';
import { getShopsStore } from '@/wallet/protectedStores';
import { setRegisterIcon, useRegisterIcon } from '@/wallet/registerIconState';
import { useShop } from '@/wallet/shopState';
import { useShopTamper } from '@/wallet/shopTamper';
import { deleteTillKey } from '@/wallet/tillKeys';
import { allTokens, shownTokens } from '@/wallet/tokenState';
import { saveErrorText, trySave } from '@/wallet/trySave';
import { useAuthLabel } from '@/wallet/useAuthLabel';

type Sheet = { kind: 'name' } | { kind: 'icon' } | { kind: 'token' } | { kind: 'more' } | { kind: 'item'; item: ShopItem | null } | { kind: 'group'; group: ShopGroup | null } | { kind: 'coupon' } | { kind: 'couponMin'; token: Token } | { kind: 'couponPerDay' } | { kind: 'feeCap' } | { kind: 'remove' } | null;

const sameAddress = (a: string | null, b: string | null) => (a === null || b === null ? a === b : a.toLowerCase() === b.toLowerCase());

/**
 * お店の設定・レジの設定: where an お店 (with a contract) or a レジ (without)
 * opens from the list. Its name, the token it is paid in, the menu, the
 * coupons, and the lock; one thing is changed at a time, in a sheet. What
 * could cost money or open the register (the coupon, taking the lock off,
 * removing it) is confirmed with Face ID or the PIN.
 *
 * The screen shown to customers, the register, is started from the button
 * at the bottom. With the lock on, that screen is only left after Face ID
 * or the PIN, and leaving it comes back here.
 */
export default function ShopSetupScreen() {
  const t = useTheme();
  const toast = useToast();
  const authorize = useAuthorize();
  const authLabel = useAuthLabel();
  const router = useRouter();
  const { id, kind } = useLocalSearchParams<{ id?: string; kind?: string }>();
  const shop = useShop(id);
  const icon = useRegisterIcon(id);
  const store = getShopsStore();
  const tamper = useShopTamper(id);
  const [sheet, setSheet] = useState<Sheet>(null);
  // Where in the menu the list below is: the ids of the groups gone into.
  const [path, setPath] = useState<string[]>([]);
  const close = () => setSheet(null);

  if (!id) return <Create kind={kind === 'shop' ? 'shop' : 'till'} />;
  if (!shop) {
    return (
      <Screen title={tl('設定')} back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('これは、もうありません。')}</Text>
      </Screen>
    );
  }

  // An お店 has a contract of its own; a レジ has none. The words on the screen follow.
  const isOwner = shop.contract?.role === 'owner';
  const network = networkOfChain(shop.chainId);
  // Looked up as the register does (shopParts), also what is kept off Home (audit A4-L141).
  const tokens = network ? allTokens(network.id) : [];
  const token = network ? (shop.token === null ? nativeToken(network.id) : tokens.find((x) => sameAddress(x.address, shop.token))) : undefined;
  // The further tokens a レジ takes, as the wallet lists them. One it no longer lists cannot be rung up.
  const further = (shop.more ?? []).map((m) => (network ? (m === null ? nativeToken(network.id) : tokens.find((x) => sameAddress(x.address, m))) : undefined));
  const extra = further.filter((x): x is Token => !!x);
  const taken = token ? [token, ...extra] : [];
  const couponToken = shop.coupon ? tokens.find((x) => sameAddress(x.address, shop.coupon!.token)) : undefined;
  // To choose from: what Home shows, and what this register uses already (else it could not be taken off).
  const shown = network ? shownTokens(network.id) : [];
  const offered = tokens.filter((x) => [...shown, ...taken, couponToken].some((o) => o?.id === x.id));
  const here = menuAt(shop, path);
  // The group the list is inside (null at the top of the menu): new items and groups go into it.
  const group = here.groups.length ? here.groups[here.groups.length - 1] : null;
  const save = (fn: (s: Shop) => Shop, done = tl('保存しました')) => {
    try {
      store.update((l) => replaceShop(l, id, fn, Date.now()));
    } catch (e) {
      // The name or the amounts only when that is why (audit A4 C258).
      return toast.show(saveErrorText(e, e instanceof ShopError ? msg('保存できませんでした。名前や金額を確かめてください') : undefined));
    }
    toast.show(done);
  };

  return (
    <Screen
      title={shop.contract ? tl('お店の設定') : tl('レジの設定')}
      back
      scroll
      footer={
        <>
          <Text style={[styles.hint, { color: t.colors.sub, textAlign: 'center' }]}>
            {shop.locked ? tl('お客さんに見せる画面です。ひらくと、{auth}をするまで出られません。', { auth: authLabel }) : tl('お客さんに見せる画面です。')}
          </Text>
          <Button label={tl('レジをひらく')} icon={shop.locked ? 'lock' : undefined} trailingIcon="arrowRight" onPress={() => router.push({ pathname: '/register', params: { id } })} />
        </>
      }
    >
      {/* This shop was held apart after the list was changed outside the app (audit L31), or the list was and none is:
          then nothing was stopped, and one may be missing (audit A4-I49). */}
      {tamper ? (
        <View style={[styles.notice, { backgroundColor: tamper === 'moved' ? t.colors.accentSoft : t.colors.dangerSoft }]}>
          <Icon name={tamper === 'moved' ? 'shield' : 'warning'} size={22} color={tamper === 'moved' ? t.colors.accent : t.colors.danger} />
          <View style={{ flex: 1, gap: 10 }}>
            <Text style={[styles.noticeText, { color: tamper === 'moved' ? t.colors.accent : t.colors.danger }]}>
              {tamper === 'moved'
                ? tl('前の iPhone のレジは、確かめるまで、クーポンと「手数料はお店」の設定を外し、ロックをかけています。レジの設定で確かめて、要るものは入れ直してください。')
                : tamper === 'list'
                ? tl('レジの一覧が、アプリの外で書き換えられたようです。止めたものはありません。お店のタブで、作ったレジがそろっているか確かめてください。')
                : shop.contract
                  ? tl('お店の設定が、アプリの外で書き換えられたようです。安全のため、クーポンを止めて、ロックをかけています。下の内容を確かめてください。')
                  : tl('レジの設定が、アプリの外で書き換えられたようです。安全のため、クーポンと「手数料はお店」の設定を外し、ロックをかけました。下の内容を確かめて、要るものは入れ直してください。')}
            </Text>
            <Button
              label={tl('{auth}で確かめた', { auth: authLabel })}
              variant="secondary"
              onPress={async () => {
                const held = store.held().includes(id);
                if (!(await authorize(shop.contract ? tl('お店の設定を確かめて、保存し直します。') : tl('レジの設定を確かめて、保存し直します。'), held ? 'shop.release' : undefined, { high: true }))) return;
                if (!held) return save((s) => s);
                if (await trySave(toast, () => store.release(id))) toast.show(tl('保存しました'));
              }}
            />
          </View>
        </View>
      ) : null}

      {shop.contract ? (
        <>
          {/* The name and the token of a contract shop are the contract's: they are changed there, with a transaction. */}
          <Row
            icon="shop"
            label={isOwner ? tl('コントラクト（名前・端末・記録）') : tl('お店のコントラクト')}
            value={shop.name}
            onPress={() => router.push({ pathname: '/register/contract', params: { id } })}
          />
          <View style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
            {token ? <TokenMark token={token} size={44} room={14} /> : null}
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.rowLabel, { color: t.colors.sub }]}>{tl('受け取るトークン')}</Text>
              <Text style={[styles.rowValue, { color: token ? t.colors.ink : t.colors.danger }]} numberOfLines={2}>
                {token && network ? tl('{symbol}・{network}', { symbol: token.symbol, network: network.name }) : tl('ウォレットにありません')}
              </Text>
            </View>
          </View>
        </>
      ) : (
        <>
          <Row icon="scan" label={tl('レジの名前')} value={shop.name} onPress={() => setSheet({ kind: 'name' })} />
          {/* The owner's own picture for the register, shown on this phone only (docs/SHOP.md, レジのアイコン). */}
          <Row
            icon="photo"
            label={tl('レジのアイコン')}
            value={icon ? tl('写真') : tl('なし')}
            leading={icon ? <RegisterMark icon={icon} size={44} fallback={null} /> : undefined}
            onPress={() => setSheet({ kind: 'icon' })}
          />
          <Row
            icon="coin"
            label={tl('受け取るトークン')}
            value={token && network ? tl('{symbol}・{network}', { symbol: token.symbol, network: network.name }) : tl('ウォレットにありません。選び直してください')}
            danger={!token}
            leading={token ? <TokenMark token={token} size={44} room={14} /> : undefined}
            onPress={() => setSheet({ kind: 'token' })}
          />
          {token ? (
            <Row
              icon="plus"
              label={tl('ほかにも受け取るトークン')}
              value={
                !further.length
                  ? tl('なし')
                  : extra.length >= further.length
                    ? extra.map((x) => x.symbol).join(tl('、'))
                    : extra.length
                      ? tl('{tokens}、ウォレットにないもの', { tokens: extra.map((x) => x.symbol).join(tl('、')) })
                      : tl('ウォレットにないもの')
              }
              danger={extra.length < further.length}
              onPress={() => setSheet({ kind: 'more' })}
            />
          ) : null}
        </>
      )}

      {token ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]}>{tl('メニュー')}</Text>
          {here.groups.length ? (
            <View style={styles.crumbs}>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={tl('ひとつ上にもどる')}
                onPress={() => setPath(here.groups.slice(0, -1).map((g) => g.id))}
                style={[styles.up, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
              >
                <Icon name="back" size={22} color={t.colors.ink} strokeWidth={2.6} />
              </PressableScale>
              <Text style={[styles.crumbText, { color: t.colors.ink }]} numberOfLines={2}>
                {here.groups.map((g) => g.name).join(' › ')}
              </Text>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={tl('分類「{name}」の名前を変える・消す', { name: group?.name ?? '' })}
                onPress={() => group && setSheet({ kind: 'group', group })}
                style={[styles.up, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
              >
                <Icon name="pen" size={20} color={t.colors.ink} strokeWidth={2.4} />
              </PressableScale>
            </View>
          ) : null}
          {shop.contract?.role === 'staff' ? <Text style={[styles.hint, { color: t.colors.sub }]}>{tl('持ち主がメニューを公開すると、この端末のメニューは、それに置きかわります。')}</Text> : null}
          {here.nodes.length === 0 ? (
            <Text style={[styles.hint, { color: t.colors.sub }]}>{here.groups.length ? tl('この分類には、まだ何もありません。') : tl('メニューがないときは、レジで金額を入れます。')}</Text>
          ) : (
            here.nodes.map((node) =>
              isGroup(node) ? (
                <PressableScale
                  key={node.id}
                  accessibilityRole="button"
                  accessibilityLabel={tl('分類「{name}」をひらく', { name: node.name })}
                  onPress={() => setPath([...here.groups.map((g) => g.id), node.id])}
                  style={[styles.item, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
                >
                  <Text style={[styles.itemName, { color: t.colors.ink }]} numberOfLines={2}>
                    {node.name}
                  </Text>
                  <Text style={[styles.inside, { color: t.colors.sub }]} numberOfLines={1}>
                    {tl('{n} 品', { n: allItems(node.children).length })}
                  </Text>
                  <Icon name="chevronRight" color={t.colors.sub} />
                </PressableScale>
              ) : (
                <PressableScale
                  key={node.id}
                  accessibilityRole="button"
                  accessibilityLabel={tl('{name} {amount} {symbol} を変える', { name: node.name, amount: formatAmount(BigInt(node.price), token.decimals, 8), symbol: token.symbol })}
                  onPress={() => setSheet({ kind: 'item', item: node })}
                  style={[styles.item, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.itemName, { flex: 0, color: t.colors.ink }]} numberOfLines={2}>
                      {node.name}
                    </Text>
                    {/* Its prices in the further tokens, typed by the owner: none means it is not sold in that token. */}
                    {extra.length ? (
                      <Text style={[styles.inside, { fontSize: 13, color: t.colors.sub }]} numberOfLines={2}>
                        {extra
                          .map((x) => (node.prices?.[tokenKey(x.address)] ? `${x.symbol} ${formatAmount(BigInt(node.prices[tokenKey(x.address)]), x.decimals, 8)}` : tl('{symbol} 値段なし', { symbol: x.symbol })))
                          .join(tl('・'))}
                      </Text>
                    ) : null}
                  </View>
                  <Text style={[t.type.num, styles.itemPrice, { color: t.colors.ink }]} numberOfLines={1}>
                    {formatAmount(BigInt(node.price), token.decimals, 8)} <Text style={{ fontSize: 14 }}>{token.symbol}</Text>
                  </Text>
                  <Icon name="pen" size={20} color={t.colors.sub} />
                </PressableScale>
              ),
            )
          )}
          {canAddItem(shop) ? <Button label={tl('品物を足す')} variant="secondary" icon="plus" onPress={() => setSheet({ kind: 'item', item: null })} /> : null}
          {canAddGroup(shop, path) ? <Button label={tl('分類を足す')} variant="secondary" icon="plus" onPress={() => setSheet({ kind: 'group', group: null })} /> : null}
        </View>
      ) : null}

      {/* A contract shop's coupons are the contract's: kinds, and the rules by which a payment gives them. */}
      {token && isOwner ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]}>{tl('クーポン')}</Text>
          <Row icon="heart" label={tl('クーポン（ポイントやスタンプも）')} value={tl('種類と、配る決まり')} onPress={() => router.push({ pathname: '/register/coupons', params: { id } })} />
        </View>
      ) : null}

      {token && !shop.contract ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]}>{tl('支払いのあと')}</Text>
          <Row
            icon="heart"
            label={tl('クーポン')}
            value={
              !shop.coupon
                ? tl('配らない')
                : couponToken
                  ? tl('1回の支払いに {amount} {symbol}', { amount: formatAmount(BigInt(shop.coupon.amount), couponToken.decimals, 8), symbol: couponToken.symbol })
                  : tl('ウォレットにないトークンです。選び直してください')
            }
            danger={!!shop.coupon && !couponToken}
            leading={couponToken ? <TokenMark token={couponToken} size={44} room={14} /> : undefined}
            onPress={() => setSheet({ kind: 'coupon' })}
          />
          {shop.coupon && couponToken ? (
            <>
              {/* So that a payment of nearly nothing does not take a coupon away (audit R2-L16): one row for each token the
                  register takes, each set after Face ID or the PIN. A token with none set gets no coupon; changing the
                  menu or the tokens never lowers it (audit A2-L61, decision D143). */}
              {taken.map((x) => {
                const min = couponMinimum(shop, x.address);
                return (
                  <Row
                    key={x.id}
                    icon="coin"
                    label={taken.length > 1 ? tl('クーポンを配る、いちばん少ない支払い（{symbol}）', { symbol: x.symbol }) : tl('クーポンを配る、いちばん少ない支払い')}
                    value={min !== null ? tl('{amount} {symbol} 以上', { amount: formatAmount(min, x.decimals, 8), symbol: x.symbol }) : tl('決まっていません（配りません）')}
                    danger={min === null}
                    leading={taken.length > 1 ? <TokenMark token={x} size={44} room={14} /> : undefined}
                    onPress={() => setSheet({ kind: 'couponMin', token: x })}
                  />
                );
              })}
              {/* The coupon's own count: the token's 送金認証の設定 is not raised for it (audit R2-L17). */}
              <Row
                icon="hourglass"
                label={tl('スワイプだけで配れる数（24時間）')}
                value={shop.coupon.perDay ? tl('{n} 回まで', { n: shop.coupon.perDay }) : tl('毎回、{auth}が要ります', { auth: authLabel })}
                onPress={() => setSheet({ kind: 'couponPerDay' })}
              />
            </>
          ) : null}
        </View>
      ) : null}

      {/* 「手数料はお店」 (docs/EIP7702.md §8): a レジ on Ethereum (Sepolia too in a development build). On once the shop has set its cap: there is none to start from. */}
      {!shop.contract && isSponsoredChain(shop.chainId) ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]}>{tl('手数料はお店')}</Text>
          <Row icon="shop" label={tl('1回の手数料の上限')} value={shop.feeCap ? capText(shop.feeCap) : tl('使わない')} onPress={() => setSheet({ kind: 'feeCap' })} />
          <Text style={[styles.hint, { color: t.colors.sub }]}>
            {tl('EthPay で払うお客さまのネットワーク手数料を、お店が払います。トークンの支払いだけです。上限をこえる時は、送る前に{auth}で確かめます。', { auth: authLabel })}
          </Text>
        </View>
      ) : null}

      <View style={{ gap: 12 }}>
        <Text style={[styles.section, { color: t.colors.sub }]}>{tl('レジの画面')}</Text>
        <View style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <View style={[styles.tile, { backgroundColor: t.colors.accentSoft }]}>
            <Icon name="lock" size={22} color={t.colors.accent} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.rowValue, { color: t.colors.ink }]}>{tl('画面をロックする')}</Text>
            <Text style={[styles.rowLabel, { color: t.colors.sub }]}>{tl('{auth}をしないと、レジの画面から出られません', { auth: authLabel })}</Text>
          </View>
          <Switch
            value={shop.locked}
            accessibilityLabel={tl('レジの画面をロックする')}
            onValueChange={async (on) => {
              if (!on && !(await authorize(tl('レジの画面のロックを外します。'), undefined, { high: true }))) return;
              save((s) => editShop(s, { locked: on }), on ? tl('ロックします') : tl('ロックを外しました'));
            }}
          />
        </View>
        <Text style={[styles.hint, { color: t.colors.sub }]}>
          {tl('ホームボタンでアプリの外に出ることは、止められません。お店に置くときは、端末の「画面の固定」（Android）や「アクセスガイド」（iPhone）も使ってください。')}
        </Text>
      </View>

      <Button label={shop.contract ? tl('お店を消す') : tl('レジを消す')} variant="ghost" ink={t.colors.danger} onPress={() => setSheet({ kind: 'remove' })} />

      <BottomSheet visible={!!sheet} onClose={close} accessibilityLabel={shop.contract ? tl('お店の設定') : tl('レジの設定')}>
        {sheet?.kind === 'name' ? (
          <NameEditor
            current={shop.name}
            onClose={close}
            onSave={(name) => {
              save((s) => editShop(s, { name }));
              close();
            }}
          />
        ) : null}
        {sheet?.kind === 'icon' ? (
          <View style={{ gap: 14 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('レジのアイコン')}</Text>
            <RegisterIconPicker
              icon={icon}
              onChange={(next) => {
                try {
                  setRegisterIcon(id, next);
                } catch {
                  return toast.show(tl('保存できませんでした'));
                }
                toast.show(next ? tl('保存しました') : tl('アイコンを外しました'));
                close();
              }}
            />
            <Button label={tl('閉じる')} variant="secondary" onPress={close} />
          </View>
        ) : null}
        {sheet?.kind === 'token' ? (
          <TokenPicker
            title={tl('受け取るトークン')}
            note={shop.items.length ? tl('トークンを変えると、メニューは空になります（値段は、トークンごとの数だからです）。') : undefined}
            selected={network && token ? { networkId: network.id, address: token.address } : null}
            onClose={close}
            onPick={(picked, chainId) => {
              save((s) => changeToken(s, chainId, picked.address));
              close();
            }}
          />
        ) : null}
        {sheet?.kind === 'more' && token && network ? (
          <MoreTokens
            network={network.name}
            candidates={offered.filter((x) => x.id !== token.id)}
            chosen={extra}
            missing={further.length - extra.length}
            onClose={close}
            onChange={(next) => save((s) => setMoreTokens(s, next.map((x) => x.address)))}
          />
        ) : null}
        {sheet?.kind === 'item' && token ? (
          <ItemEditor
            key={sheet.item?.id ?? 'new'}
            item={sheet.item}
            tokens={taken}
            onClose={close}
            onSave={(name, price, asked) => {
              const item = sheet.item;
              // A price in a further token the wallet no longer lists was not asked for: it stays as it was (audit A4-L141).
              const unasked = Object.entries(item?.prices ?? {}).filter(([k]) => !extra.some((x) => tokenKey(x.address) === k));
              const prices = { ...Object.fromEntries(unasked), ...asked };
              const more = Object.keys(prices).length ? { prices } : null;
              save((s) => (item ? updateItem(s, item.id, { name, price, prices }) : addNode(s, group?.id ?? null, { id: bytesToHex(randomBytes(8)), name, price, ...more })));
              close();
            }}
            onRemove={() => {
              const item = sheet.item;
              if (item) save((s) => removeNode(s, item.id), tl('消しました'));
              close();
            }}
          />
        ) : null}
        {sheet?.kind === 'group' ? (
          <GroupEditor
            key={sheet.group?.id ?? 'new'}
            group={sheet.group}
            onClose={close}
            onSave={(name) => {
              const g = sheet.group;
              save((s) => (g ? renameGroup(s, g.id, name) : addNode(s, group?.id ?? null, { id: bytesToHex(randomBytes(8)), name, children: [] })));
              close();
            }}
            onRemove={() => {
              const g = sheet.group;
              if (g) save((s) => removeNode(s, g.id), tl('消しました'));
              close();
            }}
          />
        ) : null}
        {sheet?.kind === 'coupon' && network ? (
          <CouponEditor
            tokens={offered.filter((x) => x.address)}
            current={shop.coupon && couponToken ? { token: couponToken, amount: BigInt(shop.coupon.amount) } : null}
            has={!!shop.coupon}
            authLabel={authLabel}
            onClose={close}
            onSave={async (picked, amount) => {
              // Close this sheet first: the confirmation draws up in its place.
              close();
              if (!(await authorize(tl('クーポンを、1回の支払いに {amount} {symbol} にします。', { amount: formatAmount(amount, picked.decimals, 8), symbol: picked.symbol }), undefined, { high: true }))) return;
              // The least payment and the count a day stay as they were.
              save((s) => editShop(s, { coupon: { ...s.coupon, token: picked.address!, amount: amount.toString() } }));
            }}
            onNone={() => {
              save((s) => editShop(s, { coupon: null }), tl('クーポンを配らないようにしました'));
              close();
            }}
          />
        ) : null}
        {sheet?.kind === 'couponMin' && shop.coupon ? (
          <CouponMinimum
            token={sheet.token}
            several={taken.length > 1}
            current={couponMinimum(shop, sheet.token.address)}
            authLabel={authLabel}
            onClose={close}
            onSave={async (min) => {
              const x = sheet.token;
              close();
              if (!(await authorize(tl('クーポンを、{amount} {symbol} 以上の支払いに配るようにします。', { amount: formatAmount(min, x.decimals, 8), symbol: x.symbol }), undefined, { high: true }))) return;
              save((s) => (s.coupon ? setCouponMinimum(s, x.address, min) : s));
            }}
          />
        ) : null}
        {sheet?.kind === 'couponPerDay' && shop.coupon ? (
          <CouponPerDay
            current={shop.coupon.perDay ?? 0}
            authLabel={authLabel}
            onClose={close}
            onSave={async (n) => {
              close();
              // Fewer is only more careful: it needs no confirmation.
              if (n > (shop.coupon?.perDay ?? 0) && !(await authorize(tl('クーポンを、24時間に {n} 回まで、スワイプだけで配れるようにします。', { n }), undefined, { high: true }))) return;
              save((s) => {
                if (!s.coupon) return s;
                const { perDay: _old, ...coupon } = s.coupon;
                return editShop(s, { coupon: n ? { ...coupon, perDay: n } : coupon });
              });
            }}
          />
        ) : null}
        {sheet?.kind === 'feeCap' ? (
          <FeeCapEditor
            current={shop.feeCap}
            authLabel={authLabel}
            onClose={close}
            onSave={async (cap) => {
              close();
              // Lower in the same currency is only more careful: it needs no confirmation.
              if (capRaised(shop.feeCap, cap) && !(await authorize(tl('お客さまの手数料を、1回 {cap} まで、確かめずにお店が払うようにします。', { cap: capText(cap) }), undefined, { high: true }))) return;
              save((s) => editShop(s, { feeCap: cap }));
            }}
            onNone={() => {
              close();
              save((s) => editShop(s, { feeCap: null }), tl('「手数料はお店」を使わないようにしました'));
            }}
          />
        ) : null}
        {sheet?.kind === 'remove' ? (
          <View style={{ gap: 14 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('「{name}」を消しますか？', { name: shop.name })}</Text>
            <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
              {shop.contract
                ? tl('この端末から、お店が消えます。コントラクトは、チェーンに残ります（消せません）。持ち主なら、お店のタブの「お店に加わる・入れ直す」から、コントラクトのアドレスで入れ直せます（アドレスを控えておいてください）。この端末の署名の鍵は消えるので、会計をするには、端末を登録し直します。')
                : tl('メニューとクーポンの設定が消えます。受け取ったお金は、そのままウォレットに残ります。')}
            </Text>
            <Button
              label={tl('消す')}
              variant="danger"
              onPress={async () => {
                close();
                if (!(await authorize(shop.contract ? tl('お店を消します。') : tl('レジを消します。'), undefined, { high: true }))) return;
                if (!(await trySave(toast, () => store.remove(id)))) return;
                try {
                  setRegisterIcon(id, null);
                } catch {
                  // The phone is full: it goes with the next look at the list (keepRegisterIcons).
                }
                if (shop.contract) void deleteTillKey(id).catch(() => {});
                toast.show(tl('消しました'));
                router.dismissTo('/shop');
              }}
            />
            <Button label={tl('キャンセル')} variant="secondary" onPress={close} />
          </View>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

/**
 * The first time: a name and the token to be paid in, for one of the two
 * kinds. A レジ is made here and now. An お店 goes on to the screen that
 * puts its contract on the chain. Either is made on the wallet's network of
 * the moment, and opens on its settings.
 */
function Create({ kind }: { kind: 'shop' | 'till' }) {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const [network] = useNetwork();
  const tokens = useTokens();
  const [name, setName] = useState('');
  // A レジ's icon, if the owner chooses one: kept once the register is made.
  const [icon, setIcon] = useState<string | null>(null);
  // The tokens chosen, in the order they were chosen: the first is the main one. An お店 has one.
  const [tokenIds, setTokenIds] = useState<string[]>([]);
  const picked = tokenIds.flatMap((id) => tokens.find((x) => x.id === id) ?? []);
  const token = picked[0];
  const trimmed = name.trim();
  const isShop = kind === 'shop';
  const pick = (id: string) => {
    if (isShop) return setTokenIds([id]);
    if (tokenIds.includes(id)) return setTokenIds(tokenIds.filter((x) => x !== id));
    if (tokenIds.length >= SHOP_LIMITS.tokens) return toast.show(tl('受け取るトークンは、{n} つまでです', { n: SHOP_LIMITS.tokens }));
    setTokenIds([...tokenIds, id]);
  };

  // A contract shop only where this build has it and the network has a factory.
  if (isShop && !(SHOP_CONTRACT && factoryFor(network.chain.id))) {
    return (
      <Screen title={tl('お店をつくる')} back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>
          {tl('{network} では、まだお店を置けません。ネットワークを変えるか、お店のタブの「レジをつくる」を使ってください。', { network: network.name })}
        </Text>
      </Screen>
    );
  }

  return (
    <Screen
      title={isShop ? tl('お店をつくる') : tl('レジをつくる')}
      back
      scroll
      footer={
        <Button
          label={isShop ? tl('つぎへ') : tl('つくる')}
          trailingIcon={isShop ? 'arrowRight' : undefined}
          disabled={!trimmed || !token}
          onPress={() => {
            if (!token) return;
            if (isShop) {
              if (!contractText(trimmed)) return toast.show(tl('この名前は、コントラクトに書けません。記号をへらすか、短くしてください'));
              return router.replace({ pathname: '/register/open', params: { name: trimmed, token: token.id } });
            }
            const id = bytesToHex(randomBytes(8));
            try {
              getShopsStore().update((l) => addShop(l, { id, shop: newShop({ name: trimmed, chainId: network.chain.id, token: token.address, more: picked.slice(1).map((x) => x.address) }), now: Date.now() }));
            } catch (e) {
              if (e instanceof ShopError && e.code === 'full') return toast.show(tl('お店とレジは、合わせて {n} 個までです', { n: MAX_SHOPS }));
              return toast.show(saveErrorText(e, e instanceof ShopError ? msg('この名前は使えません。絵文字や記号をへらしてみてください') : undefined));
            }
            try {
              if (icon) setRegisterIcon(id, icon);
            } catch {
              // The register is made all the same; the icon can be chosen again in its settings.
              toast.show(tl('アイコンを保存できませんでした。レジの設定から選び直してください'));
            }
            // Straight on to its settings: the menu and the lock are there, and so is the button that opens it.
            router.replace({ pathname: '/register/setup', params: { id } });
          }}
        />
      }
    >
      <Text style={[styles.hint, { color: t.colors.sub }]}>
        {isShop
          ? tl('お店のコントラクトを、チェーンに 1 つ置きます（はじめに 1 回、手数料がかかります）。支払いと同時にクーポンが出て、会計の記録が残り、ほかの端末もレジにできます。お客さんは、EthPay で払います。')
          : tl('金額を入れて、QRコードを出します。何も置かずに、すぐ始められます。お客さんは、どのウォレットからでも払えます。')}
      </Text>
      <TextField label={isShop ? tl('お店の名前') : tl('レジの名前')} value={name} onChangeText={setName} maxLength={SHOP_LIMITS.name} />
      {isShop ? null : <RegisterIconPicker icon={icon} onChange={setIcon} />}
      <View style={{ gap: 12 }}>
        <Text style={[styles.section, { color: t.colors.sub }]}>{tl('受け取るトークン（{network}）', { network: network.name })}</Text>
        {isShop ? null : (
          <Text style={[styles.hint, { color: t.colors.sub }]}>
            {tl('いくつか選べます（{n} つまで）。お金は、どれも同じアドレスに届きます。会計のたびに、レジで選びます。あとからも変えられます。', { n: SHOP_LIMITS.tokens })}
          </Text>
        )}
        {tokens.map((x) => (
          <TokenRow key={x.id} token={x} check={!isShop} selected={tokenIds.includes(x.id)} onPress={() => pick(x.id)} />
        ))}
      </View>
    </Screen>
  );
}

function Row({ icon, label, value, danger, leading, onPress }: { icon: IconName; label: string; value: string; danger?: boolean; leading?: React.ReactNode; onPress: () => void }) {
  const t = useTheme();
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={tl('{label} {value} を変える', { label, value })} onPress={onPress} style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
      {leading ?? (
        <View style={[styles.tile, { backgroundColor: t.colors.accentSoft }]}>
          <Icon name={icon} size={22} color={t.colors.accent} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.rowLabel, { color: t.colors.sub }]}>{label}</Text>
        <Text style={[styles.rowValue, { color: danger ? t.colors.danger : t.colors.ink }]} numberOfLines={2}>
          {value}
        </Text>
      </View>
      <Icon name="chevronRight" color={t.colors.sub} />
    </PressableScale>
  );
}

/** `check`: one of several that can be on at once (otherwise one of a set, of which one is chosen). */
function TokenRow({ token, selected, check, onPress }: { token: Token; selected: boolean; check?: boolean; onPress: () => void }) {
  const t = useTheme();
  const c = tokenAccent(tokenColor(token), t.scheme);
  return (
    <PressableScale
      accessibilityRole={check ? 'checkbox' : 'radio'}
      accessibilityState={check ? { checked: selected } : { selected }}
      accessibilityLabel={token.symbol}
      onPress={onPress}
      style={[styles.tokenRow, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft, borderColor: selected ? c.main : 'transparent' }]}
    >
      <TokenMark token={token} size={44} room={10} />
      <Text style={[styles.tokenName, { color: t.colors.ink }]}>{token.symbol}</Text>
      {selected ? <Icon name="check" size={24} color={c.main} strokeWidth={2.8} /> : null}
    </PressableScale>
  );
}

function NameEditor({ current, onSave, onClose }: { current: string; onSave: (name: string) => void; onClose: () => void }) {
  const t = useTheme();
  const [name, setName] = useState(current);
  const trimmed = name.trim();
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('レジの名前')}</Text>
      <TextField label={tl('レジの名前')} value={name} onChangeText={setName} maxLength={SHOP_LIMITS.name} autoFocus />
      {trimmed && trimmed !== current ? <Button label={tl('保存する')} onPress={() => onSave(trimmed)} /> : null}
      <Button label={tl('キャンセル')} variant="secondary" onPress={onClose} />
    </View>
  );
}

/** The wallet's tokens on the network it is on now. */
function TokenPicker({
  title,
  note,
  selected,
  onPick,
  onClose,
}: {
  title: string;
  note?: string;
  selected: { networkId: string; address: string | null } | null;
  onPick: (token: Token, chainId: number) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const [network] = useNetwork();
  const tokens = useTokens();
  return (
    <View style={{ gap: 12 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]}>{title}</Text>
      <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
        {note ? tl('{network} のトークンから選びます。{note}', { network: network.name, note }) : tl('{network} のトークンから選びます。', { network: network.name })}
      </Text>
      {tokens.map((x) => {
        const on = !!selected && selected.networkId === network.id && sameAddress(selected.address, x.address);
        return <TokenRow key={x.id} token={x} selected={on} onPress={() => (on ? onClose() : onPick(x, network.chain.id))} />;
      })}
      <Button label={tl('キャンセル')} variant="secondary" onPress={onClose} />
    </View>
  );
}

/**
 * The further tokens a レジ takes: tokens of its own network, switched on and off. The money
 * comes to the same address; what differs is which payment is waited for, and the prices.
 */
function MoreTokens({ network, candidates, chosen, missing, onChange, onClose }: { network: string; candidates: Token[]; chosen: Token[]; missing: number; onChange: (next: Token[]) => void; onClose: () => void }) {
  const t = useTheme();
  const toast = useToast();
  const toggle = (x: Token) => {
    const on = chosen.some((c) => c.id === x.id);
    if (!on && chosen.length >= SHOP_LIMITS.tokens - 1) return toast.show(tl('受け取るトークンは、合わせて {n} つまでです', { n: SHOP_LIMITS.tokens }));
    onChange(on ? chosen.filter((c) => c.id !== x.id) : [...chosen, x]);
  };
  return (
    <View style={{ gap: 12 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('ほかにも受け取るトークン')}</Text>
      <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
        {tl('{network} のトークンから選びます。お金は、どれも同じアドレスに届きます。メニューの値段は、トークンごとに入れます（自動では換算しません）。外すと、そのトークンの値段は消えます。', { network })}
      </Text>
      {candidates.length === 0 ? <Text style={[styles.sheetSub, { color: t.colors.ink }]}>{tl('ほかのトークンがありません。設定の「トークンの管理」で足せます。')}</Text> : null}
      {candidates.map((x) => (
        <TokenRow key={x.id} token={x} check selected={chosen.some((c) => c.id === x.id)} onPress={() => toggle(x)} />
      ))}
      {missing > 0 ? <Text style={[styles.sheetSub, { color: t.colors.danger }]}>{tl('ウォレットにないトークンが {n} つ入っています。上のどれかを押して保存し直すと、外れます。', { n: missing })}</Text> : null}
      <Button label={tl('とじる')} variant="secondary" onPress={onClose} />
    </View>
  );
}

/**
 * One line of the menu, asked for one thing at a time: its name, then its price in each token the
 * register takes. The main token's price is needed; in a further token the item may be left unsold.
 */
function ItemEditor({
  item,
  tokens,
  onSave,
  onRemove,
  onClose,
}: {
  item: ShopItem | null;
  /** The tokens the register takes, the main one first. */
  tokens: Token[];
  onSave: (name: string, price: string, prices: Record<string, string>) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const t = useTheme();
  // -1: the name. Otherwise, the price in `tokens[step]`.
  const [step, setStep] = useState(-1);
  const [name, setName] = useState(item?.name ?? '');
  // The price typed for each token so far, by the token's id; null: not sold in it.
  const [typed, setTyped] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(tokens.map((x, i) => [x.id, item ? (i === 0 ? item.price : (item.prices?.[tokenKey(x.address)] ?? null)) : null])),
  );
  const trimmed = name.trim();

  if (step < 0 || !tokens[step]) {
    return (
      <View style={{ gap: 14 }}>
        <Text style={[t.type.title, { color: t.colors.ink }]}>{item ? tl('品物を変える') : tl('品物を足す')}</Text>
        <TextField label={tl('品物の名前')} value={name} onChangeText={setName} maxLength={SHOP_LIMITS.itemName} autoFocus={!item} />
        <Button label={tl('つぎへ')} trailingIcon="arrowRight" disabled={!trimmed} onPress={() => setStep(0)} />
        {item ? <Button label={tl('この品物を消す')} variant="danger" icon="trash" onPress={onRemove} /> : null}
        <Button label={tl('キャンセル')} variant="secondary" onPress={onClose} />
      </View>
    );
  }
  const token = tokens[step];
  const last = step === tokens.length - 1;
  return (
    <PriceStep
      key={token.id}
      title={tokens.length > 1 ? tl('「{name}」は {symbol} でいくらですか？', { name: trimmed, symbol: token.symbol }) : tl('「{name}」はいくらですか？', { name: trimmed })}
      token={token}
      initial={typed[token.id] ?? null}
      last={last}
      optional={step > 0}
      onBack={() => setStep(step - 1)}
      onNext={(units) => {
        const next = { ...typed, [token.id]: units };
        if (!last) {
          setTyped(next);
          return setStep(step + 1);
        }
        const price = next[tokens[0].id];
        if (!price) return;
        const prices: Record<string, string> = {};
        for (const x of tokens.slice(1)) {
          const p = next[x.id];
          if (p) prices[tokenKey(x.address)] = p;
        }
        onSave(trimmed, price, prices);
      }}
    />
  );
}

/** The price in one token. `optional`: a further token, in which the item may be left unsold. */
function PriceStep({ title, token, initial, last, optional, onNext, onBack }: { title: string; token: Token; initial: string | null; last: boolean; optional: boolean; onNext: (units: string | null) => void; onBack: () => void }) {
  const t = useTheme();
  const input = useAmountInput(token.decimals, initial ? toDecimalString(BigInt(initial), token.decimals) : '');
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink, textAlign: 'center' }]} numberOfLines={2}>
        {title}
      </Text>
      <AmountBox text={input.text} symbol={token.symbol} />
      <NumberPad tone="sheet" tint={tokenAccent(tokenColor(token), t.scheme).main} onDigit={input.onDigit} onDelete={input.onDelete} extraKey={token.decimals > 0 ? 'decimal' : undefined} />
      {/* A price in one currency: the button is in its colour with its sign, as the pad (not the app's gem). */}
      <Button label={last ? tl('保存する') : tl('つぎへ')} trailingIcon={last ? undefined : 'arrowRight'} flow={tokenFlow(tokenColor(token))} coin={token} disabled={!input.value} onPress={() => input.value && onNext(input.value.toString())} />
      {optional ? <Button label={tl('{symbol} では売らない', { symbol: token.symbol })} variant="secondary" onPress={() => onNext(null)} /> : null}
      <Button label={tl('もどる')} variant="secondary" onPress={onBack} />
    </View>
  );
}

/** A group of the menu: its name. Removing it removes everything in it, so that is said first. */
function GroupEditor({ group, onSave, onRemove, onClose }: { group: ShopGroup | null; onSave: (name: string) => void; onRemove: () => void; onClose: () => void }) {
  const t = useTheme();
  const [name, setName] = useState(group?.name ?? '');
  const [removing, setRemoving] = useState(false);
  const trimmed = name.trim();
  const inside = group ? allItems(group.children).length : 0;

  if (group && removing) {
    return (
      <View style={{ gap: 14 }}>
        <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('分類「{name}」を消しますか？', { name: group.name })}</Text>
        <Text style={[styles.sheetSub, { color: t.colors.sub }]}>{inside > 0 ? tl('中の {n} 品も、いっしょに消えます。', { n: inside }) : tl('中は空です。')}</Text>
        <Button label={tl('消す')} variant="danger" onPress={onRemove} />
        <Button label={tl('キャンセル')} variant="secondary" onPress={onClose} />
      </View>
    );
  }
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]}>{group ? tl('分類の名前を変える') : tl('分類を足す')}</Text>
      <TextField label={tl('分類の名前')} value={name} onChangeText={setName} maxLength={SHOP_LIMITS.itemName} autoFocus={!group} />
      {trimmed && trimmed !== group?.name ? <Button label={tl('保存する')} onPress={() => onSave(trimmed)} /> : null}
      {group ? <Button label={tl('この分類を消す')} variant="danger" icon="trash" onPress={() => setRemoving(true)} /> : null}
      <Button label={tl('キャンセル')} variant="secondary" onPress={onClose} />
    </View>
  );
}

/** The coupon: which of the wallet's tokens, then how much of it per payment. */
function CouponEditor({
  tokens,
  current,
  has,
  authLabel,
  onSave,
  onNone,
  onClose,
}: {
  tokens: Token[];
  current: { token: Token; amount: bigint } | null;
  has: boolean;
  authLabel: string;
  onSave: (token: Token, amount: bigint) => void;
  onNone: () => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const [picked, setPicked] = useState<Token | null>(null);

  if (!picked) {
    return (
      <View style={{ gap: 12 }}>
        <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('クーポン')}</Text>
        <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
          {tl('支払いを確かめたあと、レジのスワイプで、支払った人に配ります。配るのは、このウォレットが持っているトークンです。')}
        </Text>
        {tokens.length === 0 ? (
          <Text style={[styles.sheetSub, { color: t.colors.ink }]}>{tl('配れるトークンがありません。先に、設定の「トークンの管理」でクーポンのトークンを足してください。')}</Text>
        ) : (
          tokens.map((x) => <TokenRow key={x.id} token={x} selected={current?.token.id === x.id} onPress={() => setPicked(x)} />)
        )}
        {has ? <Button label={tl('クーポンを配らない')} variant="danger" onPress={onNone} /> : null}
        <Button label={tl('キャンセル')} variant="secondary" onPress={onClose} />
      </View>
    );
  }
  return <CouponAmount key={picked.id} token={picked} current={current?.token.id === picked.id ? current.amount : null} authLabel={authLabel} onSave={(amount) => onSave(picked, amount)} onBack={() => setPicked(null)} />;
}

function CouponAmount({ token, current, authLabel, onSave, onBack }: { token: Token; current: bigint | null; authLabel: string; onSave: (amount: bigint) => void; onBack: () => void }) {
  const t = useTheme();
  const input = useAmountInput(token.decimals, current ? toDecimalString(current, token.decimals) : '');
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink, textAlign: 'center' }]}>{tl('1回の支払いに、いくつ配りますか？')}</Text>
      <AmountBox text={input.text} symbol={token.symbol} />
      <NumberPad tone="sheet" tint={tokenAccent(tokenColor(token), t.scheme).main} onDigit={input.onDigit} onDelete={input.onDelete} extraKey={token.decimals > 0 ? 'decimal' : undefined} />
      <Button label={tl('{auth}で保存', { auth: authLabel })} flow={tokenFlow(tokenColor(token))} coin={token} disabled={!input.value || input.value === current} onPress={() => input.value && onSave(input.value)} />
      <Button label={tl('もどる')} variant="secondary" onPress={onBack} />
    </View>
  );
}

/** The least payment in one token the register takes that a coupon is handed out for (audit R2-L16, A2-L61, D143). */
function CouponMinimum({ token, several, current, authLabel, onSave, onClose }: { token: Token; several: boolean; current: bigint | null; authLabel: string; onSave: (min: bigint) => void; onClose: () => void }) {
  const t = useTheme();
  const input = useAmountInput(token.decimals, current ? toDecimalString(current, token.decimals) : '');
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink, textAlign: 'center' }]}>
        {several ? tl('{symbol} でいくら以上の支払いに、クーポンを配りますか？', { symbol: token.symbol }) : tl('いくら以上の支払いに、クーポンを配りますか？')}
      </Text>
      <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
        {several
          ? tl('とても少ない支払いで、クーポンだけを持っていかれないようにします。受け取るトークンごとに決めます。決めていないトークンの支払いには、配りません。')
          : tl('とても少ない支払いで、クーポンだけを持っていかれないようにします。決めていない時は、配りません。')}
      </Text>
      <AmountBox text={input.text} symbol={token.symbol} />
      <NumberPad tone="sheet" tint={tokenAccent(tokenColor(token), t.scheme).main} onDigit={input.onDigit} onDelete={input.onDelete} extraKey={token.decimals > 0 ? 'decimal' : undefined} />
      <Button label={tl('{auth}で保存', { auth: authLabel })} flow={tokenFlow(tokenColor(token))} coin={token} disabled={!input.value || input.value === current} onPress={() => input.value && onSave(input.value)} />
      <Button label={tl('キャンセル')} variant="secondary" onPress={onClose} />
    </View>
  );
}

/** How many coupons in 24 hours go out on the swipe alone (audit R2-L17). */
function CouponPerDay({ current, authLabel, onSave, onClose }: { current: number; authLabel: string; onSave: (n: number) => void; onClose: () => void }) {
  const t = useTheme();
  const input = useAmountInput(0, current ? String(current) : '');
  const n = input.value !== null && input.value <= BigInt(COUPON_PER_DAY_MAX) ? Number(input.value) : null;
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink, textAlign: 'center' }]}>{tl('24時間に、スワイプだけで配れるのは何回までにしますか？')}</Text>
      <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
        {tl('こえた分は、配るたびに{auth}が要ります。お客さまに向けたレジでは、同じ人への2回目は、1時間たつまで{auth}が要ります。このトークンのほかの送金の決まりは変わりません。', { auth: authLabel })}
      </Text>
      <AmountBox text={input.text} symbol={tl('回')} />
      {input.value !== null && n === null ? (
        <Text style={[styles.sheetSub, { color: t.colors.danger, textAlign: 'center' }]} accessibilityLiveRegion="polite">
          {tl('決められるのは、{n} 回までです。', { n: COUPON_PER_DAY_MAX })}
        </Text>
      ) : null}
      <NumberPad tone="sheet" tint={t.colors.accent} onDigit={input.onDigit} onDelete={input.onDelete} />
      <Button label={n !== null && n > current ? tl('{auth}で保存', { auth: authLabel }) : tl('保存')} disabled={n === null || n === current} onPress={() => n !== null && onSave(n)} />
      {current ? <Button label={tl('毎回、{auth}にする', { auth: authLabel })} variant="secondary" onPress={() => onSave(0)} /> : null}
      <Button label={tl('キャンセル')} variant="secondary" onPress={onClose} />
    </View>
  );
}

/** The most the register pays for one customer's fee without asking (EIP7702.md §8), in the display currency. */
function FeeCapEditor({ current, authLabel, onSave, onNone, onClose }: { current: FeeCap | undefined; authLabel: string; onSave: (cap: FeeCap) => void; onNone: () => void; onClose: () => void }) {
  const t = useTheme();
  const [shown] = useSetting('displayCurrency');
  const currency: DisplayCurrency = current?.currency ?? shown;
  const decimals = currency === 'eth' ? 18 : 8;
  const input = useAmountInput(decimals, current ? toDecimalString(BigInt(current.value), decimals) : '');
  const cap = input.text ? capFromText(input.text, currency) : null;
  const label = DISPLAY_CURRENCIES.find((c) => c.value === currency)?.label ?? 'ETH';
  const same = !!cap && !!current && cap.currency === current.currency && cap.value === current.value;
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink, textAlign: 'center' }]}>{tl('お客さま1回の手数料を、いくらまでお店が払いますか？')}</Text>
      <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
        {tl('こえる時は、送る前に{auth}で確かめます。値段が分からない時も、確かめます。', { auth: authLabel })}
      </Text>
      <AmountBox text={input.text} symbol={tl(label)} />
      <NumberPad tone="sheet" tint={t.colors.accent} onDigit={input.onDigit} onDelete={input.onDelete} extraKey="decimal" />
      <Button label={cap && capRaised(current, cap) ? tl('{auth}で保存', { auth: authLabel }) : tl('保存')} disabled={!cap || same} onPress={() => cap && onSave(cap)} />
      {current ? <Button label={tl('使わない')} variant="secondary" onPress={onNone} /> : null}
      <Button label={tl('キャンセル')} variant="secondary" onPress={onClose} />
    </View>
  );
}

function AmountBox({ text, symbol }: { text: string; symbol: string }) {
  const t = useTheme();
  return (
    <View style={styles.amountBox}>
      <AmountText text={text ? formatTyped(text) : '0'} color={text ? t.colors.ink : t.colors.mute} style={{ ...t.type.amount, fontSize: 52, lineHeight: 58 }} />
      <Text style={[styles.symbol, { color: t.colors.sub }]}>{symbol}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { fontSize: 15, fontWeight: '800', lineHeight: 23 },
  section: { fontSize: 15, fontWeight: '800', marginTop: 6 },
  hint: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  row: { minHeight: 80, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { fontSize: 14, fontWeight: '700', lineHeight: 20 },
  rowValue: { fontSize: 18, fontWeight: '800', lineHeight: 25 },
  item: { minHeight: 68, borderRadius: 24, paddingLeft: 20, paddingRight: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  itemName: { flex: 1, fontSize: 18, fontWeight: '800', lineHeight: 25 },
  itemPrice: { fontSize: 18 },
  inside: { fontSize: 15, fontWeight: '800' },
  crumbs: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  up: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  crumbText: { flex: 1, fontSize: 17, fontWeight: '800', lineHeight: 24 },
  tokenRow: { minHeight: 68, borderRadius: 24, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 2 },
  tokenName: { flex: 1, fontSize: 19, fontFamily: fonts.latinBold },
  sheetSub: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
  amountBox: { alignItems: 'center', gap: 2, paddingVertical: 6 },
  symbol: { fontSize: 18, fontFamily: fonts.latinBold },
});
