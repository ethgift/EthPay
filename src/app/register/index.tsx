import { useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Address } from 'viem';

import { AmountText } from '@/components/motion/AmountText';
import { BottomSheet } from '@/components/motion/BottomSheet';
import { haptic } from '@/components/motion/haptics';
import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { RegisterMark } from '@/components/shop/RegisterMark';
import { Button, Icon, NumberPad, Pill, Screen, SCREEN_GAP, Segmented, usePadRoom } from '@/components/ui';
import { GemBackdrop } from '@/components/ui/GemBackdrop';
import { OwnAddressCard } from '@/components/wallet/OwnAddressCard';
import { useAmountInput } from '@/components/wallet/useAmountInput';
import { activeAccount, type Account } from '@/core/accounts/accounts';
import { midAddress } from '@/core/accounts/addressText';
import { kindUsable, type Kind } from '@/core/shop/contract/chain';
import { NATIVE, TICKET_LIMITS } from '@/core/shop/contract/ticket';
import { cartCount, cartLines, cartTotal, cartUnpriced, countInGroup, editContract, findShop, isGroup, menuAt, priceIn, replaceShop, setQuantity, SHOP_LIMITS, tokenKey, type Shop, type ShopItem } from '@/core/shop/shop';
import { formatAmount, formatTyped } from '@/core/tokens/amount';
import type { Token } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { fonts, tokenAccent, tokenColor, tokenFlow, useTheme } from '@/theme';
import { useAuthorize } from '@/wallet/AuthProvider';
import { getShopsStore } from '@/wallet/protectedStores';
import { toPayScreen } from '@/wallet/payScreen';
import { useRegisterIcon } from '@/wallet/registerIconState';
import { payKey, registerOrder } from '@/wallet/registerOrder';
import { agreedAfter, shopChange, TILL_STATUS_TEXT, tillStatus, useMenuUpdate, useShopView, useTillAddress, type MenuOffer } from '@/wallet/shopChain';
import { HELD_TEXT, orderToken, SHOP_PROBLEM_TEXT, shopParts, shopSession, useShop, useShops, useShopSession } from '@/wallet/shopState';
import { useShopTamper } from '@/wallet/shopTamper';
import { trySave } from '@/wallet/trySave';
import { useWallet } from '@/wallet/WalletProvider';

/** A kind of coupon that can be handed in at this register: the shop said what one of them takes off. */
type Usable = { kind: Kind; off: bigint };

/**
 * お店のレジ, the screen shown to customers: ring up an order from the menu
 * (or type an amount when the menu is empty) and show the QR for it. It is
 * started from the settings of the shop (register/setup) and goes back
 * there. With the shop locked, it is only left through 「レジを閉じる」 (or
 * the lock button), after Face ID or the PIN: the back button and the back
 * gesture do nothing but say so.
 *
 * A レジ that takes several tokens asks which one this order is paid in:
 * the money comes to the same address, and only what is waited for differs.
 * Prices are the owner's own in each token; nothing is converted.
 *
 * A shop with its own contract (docs/SHOP_CONTRACT.md) is first looked up
 * on the chain: the register only rings up while this phone is one of the
 * shop's registered tills. Coupons the customer hands in are added to the
 * order here and come off the total.
 */
export default function RegisterScreen() {
  const t = useTheme();
  const router = useRouter();
  const authorize = useAuthorize();
  const toast = useToast();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const shop = useShop(id);
  const entry = findShop(useShops(), id);
  // A レジ's own icon beside its name, if the owner chose one (docs/SHOP.md).
  const icon = useRegisterIcon(shop && !shop.contract ? id : null);
  const wallet = useWallet();
  const account = activeAccount(wallet.accounts);
  const imported = !!account && wallet.accounts.wallets.find((w) => w.id === account.walletId)?.kind === 'privateKey';
  const setPayee = (payee: string) => void trySave(toast, () => getShopsStore().update((l) => l.map((e) => (e.id === id ? { ...e, payee } : e))));
  const session = useShopSession();
  const tamper = useShopTamper(id ?? '');
  const [leaving, setLeaving] = useState(false);
  // The payee sheet goes while 「やめる」 in it is confirmed: on an iPhone no sheet comes up over another (audit A4 C262).
  const [stopping, setStopping] = useState(false);
  const found = shop ? shopParts(shop) : null;
  const runnable = !!found?.ok;
  const parts = found?.ok ? found.parts : null;
  const contract = parts ? shop?.contract : undefined;
  const view = useShopView(contract && parts ? parts.network : null, contract?.address, parts ? parts.token.address : undefined);
  const mine = useTillAddress(contract ? id : null);
  // A staff phone takes in a menu its owner published only after staff have seen what it changes (audit L22).
  const menu = useMenuUpdate(id, contract ? shop : null, parts?.network ?? null, view.data?.shop, () => shopSession.clearCart());
  // A typed amount that the order left with 「戻る」 has too: what to do with it is asked (audit A4 C252).
  const [sameAsBefore, setSameAsBefore] = useState<Record<string, string> | null>(null);
  // The new menu as it was when its changes were opened: what is taken is what was seen.
  const [menuSheet, setMenuSheet] = useState<MenuOffer | null>(null);
  // Coupons past their last day are not offered; the contract has the last word when the order is paid.
  const [now] = useState(() => Math.floor(Date.now() / 1000));

  // Opening the register holds it, when the shop is locked.
  useEffect(() => {
    if (id && shop && runnable && !leaving) shopSession.open(id, shop);
  }, [id, shop, runnable, leaving]);

  // Back after the app's lock: the payment screen that was up is opened again, with its watch (shopState).
  useEffect(() => {
    const pay = id ? shopSession.takePayAgain(id) : null;
    if (pay) toPayScreen(router, pay);
    // Once, as the register opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The settings are under this screen in the stack; the layout only guards leaving the stack altogether.
  usePreventRemove(session.held && !leaving, () => toast.show(tl(HELD_TEXT)));

  // Once the hold is off (the next draw), the register is closed: back to the settings it was started from.
  useEffect(() => {
    if (!leaving || session.held) return;
    if (id) router.dismissTo({ pathname: '/register/setup', params: { id } });
    else router.dismissTo('/shop');
  }, [leaving, session.held, router, id]);

  const close = async () => {
    if (session.held && !(await authorize(tl('レジを閉じます。'), undefined, { high: true }))) return;
    setLeaving(true);
    shopSession.close();
  };

  if (leaving) return <View style={{ flex: 1, backgroundColor: t.colors.bg }} />;

  if (!id || !shop) {
    return (
      <Screen title={tl('お店のレジ')} back="close">
        <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('このお店は、もうありません。')}</Text>
      </Screen>
    );
  }

  if (!found?.ok) {
    return (
      <Screen title={shop.name} back="close" onBack={() => void close()} footer={<Button label={shop.contract ? tl('お店の設定') : tl('レジの設定')} icon="gear" onPress={() => void close()} />}>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{tl(SHOP_PROBLEM_TEXT[found?.problem ?? 'token'])}</Text>
      </Screen>
    );
  }

  const { network, tokens } = found.parts;
  // Which token this order is in: a contract shop has the one its tickets name.
  const token = contract ? found.parts.token : orderToken(found.parts, session.token);
  const frame = { title: shop.name, titleMark: icon ? <RegisterMark icon={icon} size={40} fallback={null} /> : undefined, back: session.held ? ('lock' as const) : ('close' as const), onBack: () => void close() };
  const top = (
    <>
      <View style={styles.top}>
        <Text style={[styles.where, { color: t.colors.sub }]} numberOfLines={1}>
          {tl('{symbol}・{network}', { symbol: token.symbol, network: network.name })}
        </Text>
        {/* The one way out, said in words: a held register asks for Face ID or the PIN first. */}
        <Pill label={session.held ? tl('レジを閉じる') : shop.contract ? tl('お店の設定') : tl('レジの設定')} icon={session.held ? 'lock' : 'gear'} size="sm" onPress={() => void close()} />
      </View>
      {!contract && tokens.length > 1 ? (
        <Segmented
          accessibilityLabel={tl('受け取るトークン')}
          value={token.id}
          onChange={(id) => {
            const picked = tokens.find((x) => x.id === id);
            if (picked) shopSession.setToken(tokenKey(picked.address));
          }}
          options={tokens.map((x) => ({ value: x.id, label: x.symbol }))}
        />
      ) : null}
    </>
  );
  // Only at the register that was changed: at the others nothing was stopped (audit A4-I49).
  const tampered = tamper === 'held' || tamper === 'moved' ? (
    <View style={[styles.notice, { backgroundColor: tamper === 'moved' ? t.colors.accentSoft : t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
      <Icon name={tamper === 'moved' ? 'shield' : 'warning'} size={22} color={tamper === 'moved' ? t.colors.accent : t.colors.danger} />
      <Text style={[styles.noticeText, { color: tamper === 'moved' ? t.colors.accent : t.colors.danger }]}>
        {tamper === 'moved'
          ? tl('前の iPhone のレジは、確かめるまで、クーポンと「手数料はお店」の設定を外し、ロックをかけています。レジの設定で確かめて、要るものは入れ直してください。')
          : tl('レジの設定が、アプリの外で書き換えられたようです。安全のため、クーポンと「手数料はお店」の設定を外し、ロックをかけました。レジの設定で確かめて、要るものは入れ直してください。')}
      </Text>
    </View>
  ) : null;
  const status = contract ? tillStatus(view, contract.till, mine, contract) : 'ok';
  // Without a connection the order could not be paid anyway; the others are certain.
  const stopped =
    status === 'split' || status === 'unverified' || status === 'owner-changed' || status === 'payout-changed' || status === 'unconfirmed' || status === 'unregistered' || status === 'closed';
  // The chain says the menu changed: neither the new one (not yet seen) nor the old one is rung up (audit L22).
  const blocked = stopped || menu.phase !== 'none';
  const change = contract ? shopChange(view.data?.shop, contract) : null;
  // Only the owner, on the owner's phone and account, takes a new payout or owner as right (audit R2-L15). The owner
  // and payout of a shop saved before they were kept, only on the account the chain names as owner.
  const chainOwner = view.data?.shop?.owner;
  const mayAccept = !!change && contract?.role === 'owner' && !!account && (change.kind === 'owner-changed' || chainOwner?.toLowerCase() === account.address.toLowerCase());
  const accept = async () => {
    if (!change || !id) return;
    const prompt =
      change.kind === 'unconfirmed'
        ? tl('お店の持ち主が {owner}、お金の届け先が {payout} であることを確かめて、会計を続けます。', { owner: change.owner, payout: change.payout })
        : change.kind === 'payout-changed'
          ? tl('お店のお金の届け先が {address} に変わったことを確かめて、会計を続けます。', { address: change.now })
          : tl('お店の持ち主が {address} に変わったことを確かめて、会計を続けます。', { address: change.now });
    if (!(await authorize(prompt, undefined, { high: true }))) return;
    try {
      // What was shown is what is kept: the chain may say something else by now, and that is a change again.
      getShopsStore().update((l) => replaceShop(l, id, (s) => editContract(s, agreedAfter(change)), Date.now()));
    } catch {
      toast.show(tl('保存できませんでした'));
    }
  };
  // On the owner's phone, whose each address is: the owner of an older shop has nothing else to go by.
  const whose = (a: Address) => {
    const mine = wallet.accounts.accounts.find((x) => x.address.toLowerCase() === a.toLowerCase());
    return mine ? tl('（{name}）', { name: mine.name }) : tl('（このウォレットのアドレスではありません）');
  };
  // A payout or an owner asked for and waiting (audit L17): said here too, so that the counter sees it coming.
  const pendingPayout = view.data?.shop && view.data.shop.pendingPayout !== NATIVE ? view.data.shop.pendingPayout : null;
  const pendingOwner = view.data?.shop && view.data.shop.pendingOwner !== NATIVE ? view.data.shop.pendingOwner : null;
  const offs = contract?.offs ?? {};
  const usable: Usable[] = (view.data?.shop?.kinds ?? []).flatMap((kind) => (offs[kind.id] && kindUsable(kind, now) ? [{ kind, off: BigInt(offs[kind.id]) }] : []));
  const used = usable.flatMap((u) => ((session.uses[u.kind.id] ?? 0) > 0 ? [{ ...u, n: session.uses[u.kind.id] }] : []));
  const discount = used.reduce((sum, u) => sum + u.off * BigInt(u.n), 0n);
  const notice =
    status !== 'ok' && status !== 'loading' ? (
      <View style={[styles.notice, { backgroundColor: stopped ? t.colors.dangerSoft : t.colors.accentSoft }]} accessibilityLiveRegion="polite">
        <Icon name="warning" size={22} color={stopped ? t.colors.danger : t.colors.accent} />
        <View style={{ flex: 1, gap: 10 }}>
          <Text style={[styles.noticeText, { flex: 0, color: stopped ? t.colors.danger : t.colors.accent }]}>{tl(TILL_STATUS_TEXT[status])}</Text>
          {change ? (
            <>
              <Text style={[t.type.num, styles.noticeText, { flex: 0, color: t.colors.danger }]} selectable>
                {change.kind === 'unconfirmed'
                  ? contract?.role === 'owner'
                    ? tl('持ち主：{owner}{ownerWhose}\n届け先：{payout}{payoutWhose}', { owner: change.owner, ownerWhose: whose(change.owner), payout: change.payout, payoutWhose: whose(change.payout) })
                    : tl('持ち主：{owner}\n届け先：{payout}', { owner: change.owner, payout: change.payout })
                  : tl('いま：{now}\n前：{was}', { now: change.now, was: change.was })}
              </Text>
              {mayAccept ? (
                <Button
                  label={change.kind === 'unconfirmed' ? tl('この持ち主と届け先で会計を続ける') : change.kind === 'payout-changed' ? tl('この届け先で会計を続ける') : tl('この持ち主で会計を続ける')}
                  variant="secondary"
                  onPress={() => void accept()}
                />
              ) : (
                <Text style={[styles.noticeText, { flex: 0, color: t.colors.danger }]}>
                  {contract?.role === 'owner'
                    ? tl('持ち主のアカウントに切り替えて、確かめてください。')
                    : change.kind === 'unconfirmed'
                      ? tl('お店の持ち主に、この持ち主と届け先で正しいか確かめてください。正しければ、このお店をこの端末から消して、加わり直してください。')
                      : tl('お店の持ち主に確かめてください。正しい変更なら、このお店をこの端末から消して、加わり直してください。')}
                </Text>
              )}
            </>
          ) : null}
        </View>
      </View>
    ) : menu.phase !== 'none' ? (
      <View style={[styles.notice, { backgroundColor: menu.phase === 'unreadable' ? t.colors.dangerSoft : t.colors.accentSoft }]} accessibilityLiveRegion="polite">
        <Icon name="warning" size={22} color={menu.phase === 'unreadable' ? t.colors.danger : t.colors.accent} />
        <View style={{ flex: 1, gap: 10 }}>
          <Text style={[styles.noticeText, { flex: 0, color: menu.phase === 'unreadable' ? t.colors.danger : t.colors.accent }]}>
            {menu.phase === 'due'
              ? tl('お店の新しいメニューが届きました。変わった所を確かめるまで、会計を止めます。')
              : menu.phase === 'reading'
                ? tl('お店の新しいメニューを読んでいます。読み終わるまで、会計を止めます。')
                : tl('お店の新しいメニューを読めませんでした。会計を止めています。')}
          </Text>
          {menu.phase === 'due' ? <Button label={tl('変わった所を見る')} variant="secondary" onPress={() => setMenuSheet(menu)} /> : null}
          {menu.phase === 'unreadable' ? <Button label={tl('もう一度読む')} variant="secondary" icon="reload" onPress={menu.retry} /> : null}
        </View>
      </View>
    ) : pendingPayout || pendingOwner ? (
      <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
        <Icon name="warning" size={22} color={t.colors.danger} />
        <Text style={[styles.noticeText, { color: t.colors.danger }]} selectable>
          {pendingPayout
            ? tl('お金の届け先を {address} に変える手続きが始まっています。持ち主が始めたのでなければ、お店のコントラクトの画面で取り消してください。', { address: pendingPayout })
            : tl('このお店を {address} に渡す手続きが始まっています。持ち主が始めたのでなければ、お店のコントラクトの画面で取り消してください。', { address: pendingOwner ?? '' })}
        </Text>
      </View>
    ) : null;
  const pay = (amount: bigint) => {
    const due = amount > discount ? amount - discount : 0n;
    const uses = used.map((u) => `${u.kind.id}x${u.n}`).join(',');
    // The main token goes unnamed, as before; another one is named by its key.
    const other = token.id !== found.parts.token.id ? { token: tokenKey(token.address) } : null;
    const params = { id, amount: due.toString(), ...other, ...(uses ? { uses } : null) };
    // With a menu the order is the cart, and goes on as long as that does. A typed amount says nothing of whose it is.
    if (!contract && shop.items.length === 0 && account && registerOrder.unfinished(payKey(network.id, account.address, token.address, due))) return setSameAsBefore(params);
    toPayScreen(router, params);
  };
  const coupons = contract && usable.length ? <CouponUse usable={usable} uses={session.uses} token={token} /> : null;
  const common = { frame, top, tampered: tampered ?? notice, token, onPay: pay, discount, coupons, blocked };

  const stop = () => {
    setStopping(true);
    void close().finally(() => setStopping(false));
  };
  // A simple register is paid to the address in use: shown before it starts, and again when it is not the one the
  // register was started with (audit R2-M3). A contract shop is paid to its contract.
  const payeeSheet = !contract && entry && account && entry.payee !== account.address ? <PayeeSheet account={account} before={entry.payee} imported={imported} onStart={() => setPayee(account.address)} visible={!(stopping && Platform.OS === 'ios')} onStop={stop} /> : null;
  const goOn = (params: Record<string, string>, fresh: boolean) => {
    if (fresh) registerOrder.end();
    setSameAsBefore(null);
    toPayScreen(router, params);
  };
  const takeMenu = (offer: MenuOffer) => {
    if (!offer.take()) return toast.show(tl('保存できませんでした'));
    setMenuSheet(null);
    toast.show(tl('新しいメニューにしました'));
  };
  return (
    <>
      {shop.items.length === 0 ? <TypedAmount key={token.id} {...common} /> : <Menu {...common} shop={shop} />}
      {payeeSheet}
      <BottomSheet visible={!!sameAsBefore} onClose={() => setSameAsBefore(null)} accessibilityLabel={tl('さっきと同じ金額です')}>
        <View style={{ gap: 16 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]} accessibilityRole="header">
            {tl('さっきと同じ金額です')}
          </Text>
          <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('さっきの会計は、まだ終わっていません。同じお客さまなら続けてください。さっきのQRコードで払った分も、受け取りとして出ます。')}</Text>
          <Button label={tl('さっきの会計を続ける')} onPress={() => sameAsBefore && goOn(sameAsBefore, false)} />
          <Button label={tl('新しい会計にする')} variant="secondary" onPress={() => sameAsBefore && goOn(sameAsBefore, true)} />
        </View>
      </BottomSheet>
      {menuSheet ? <MenuChangesSheet offer={menuSheet} token={token} kinds={view.data?.shop?.kinds ?? []} onTake={() => takeMenu(menuSheet)} onClose={() => setMenuSheet(null)} /> : null}
    </>
  );
}

/** 「この受け取り先で始めます」: whose address the customers will pay to; and, if it changed, which it was before. */
function PayeeSheet({ account, before, imported, visible, onStart, onStop }: { account: Account; before?: string; imported: boolean; visible: boolean; onStart: () => void; onStop: () => void }) {
  const t = useTheme();
  const wallet = useWallet();
  const was = before ? wallet.accounts.accounts.find((a) => a.address === before) : undefined;
  return (
    <BottomSheet visible={visible} onClose={onStop} dismissOnScrim={false} accessibilityLabel={tl('この受け取り先で始めます')}>
      <View style={{ gap: 16 }}>
        <Text style={[t.type.h1, { color: t.colors.ink, fontSize: 24, textAlign: 'center' }]} accessibilityRole="header">
          {tl('この受け取り先で始めます')}
        </Text>
        {before ? (
          <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]}>
            <Icon name="warning" size={22} color={t.colors.danger} />
            <Text style={[styles.noticeText, { color: t.colors.danger }]}>
              {was
                ? tl('受け取り先が前と違います。前は『{name}』{address}でした。', { name: was.name, address: midAddress(before) })
                : tl('受け取り先が前と違います。前は{address}でした。', { address: midAddress(before) })}
            </Text>
          </View>
        ) : null}
        <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('お客さまのお支払いは、このアドレスに届きます。')}</Text>
        <OwnAddressCard account={account} imported={imported} />
        {/* Two registers at one address, waiting for the same amount, both take one payment as theirs (audit A4-L83). */}
        <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('レジ1台ごとに、ちがうアドレスを使ってください。')}</Text>
        <Button label={tl('この受け取り先で始める')} onPress={onStart} />
        <Button label={tl('やめる')} variant="secondary" onPress={onStop} />
      </View>
    </BottomSheet>
  );
}

/**
 * 「新しいメニュー」: what a menu the owner published changes, for staff to look at before the register takes it in
 * (audit L22): prices that differ, items that come and go, and what a coupon takes off.
 */
function MenuChangesSheet({ offer, token, kinds, onTake, onClose }: { offer: MenuOffer; token: Token; kinds: Kind[]; onTake: () => void; onClose: () => void }) {
  const t = useTheme();
  const money = (v: bigint) => `${formatAmount(v, token.decimals, 8)} ${token.symbol}`;
  const off = (v: bigint | null) => (v === null ? tl('なし') : `−${money(v)}`);
  const { items, offs } = offer.changes;
  const prices = items.flatMap((c) => (c.kind === 'price' ? [c] : []));
  const added = items.flatMap((c) => (c.kind === 'added' ? [c] : []));
  const removed = items.flatMap((c) => (c.kind === 'removed' ? [c] : []));
  const section = (title: string, lines: { key: string; name: string; value: string }[]) =>
    lines.length ? (
      <View style={{ gap: 8 }}>
        <Text style={[styles.changeHead, { color: t.colors.sub }]}>{title}</Text>
        {lines.map((l) => (
          <View key={l.key} style={styles.change}>
            <Text style={[styles.lineName, { flex: 1, color: t.colors.ink }]} numberOfLines={2}>
              {l.name}
            </Text>
            <Text style={[t.type.num, styles.changeValue, { color: t.colors.ink }]}>{l.value}</Text>
          </View>
        ))}
      </View>
    ) : null;
  return (
    <BottomSheet visible onClose={onClose} accessibilityLabel={tl('新しいメニュー')}>
      <View style={{ gap: 16 }}>
        <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('新しいメニュー')}</Text>
        <Text style={[t.type.body, { color: t.colors.sub }]}>
          {items.length || offs.length ? tl('お店の持ち主が公開したメニューです。変わる所を確かめてください。') : tl('値段の変わる品物はありません。')}
        </Text>
        {section(
          tl('値段が変わる品物'),
          prices.map((c, i) => ({ key: `p${i}`, name: c.name, value: `${money(c.from)} → ${money(c.to)}` })),
        )}
        {section(
          tl('新しい品物'),
          added.map((c, i) => ({ key: `a${i}`, name: c.name, value: money(c.price) })),
        )}
        {section(
          tl('なくなる品物'),
          removed.map((c, i) => ({ key: `r${i}`, name: c.name, value: money(c.price) })),
        )}
        {section(
          tl('クーポンの値引き（1 枚で）'),
          offs.map((c) => ({ key: `o${c.kind}`, name: kinds.find((k) => k.id === c.kind)?.name || tl('クーポン {kind}', { kind: c.kind }), value: `${off(c.from)} → ${off(c.to)}` })),
        )}
        <Text style={[styles.empty, { color: t.colors.sub, paddingVertical: 0 }]}>{tl('おかしな値段があれば、受け入れずに、お店の持ち主に確かめてください。')}</Text>
        <Button label={tl('このメニューで会計を始める')} onPress={onTake} />
        <Button label={tl('とじる')} variant="secondary" onPress={onClose} />
      </View>
    </BottomSheet>
  );
}

type Frame = { title: string; titleMark?: React.ReactNode; back: 'lock' | 'close'; onBack: () => void };
type Common = {
  frame: Frame;
  top: React.ReactNode;
  tampered: React.ReactNode;
  token: Token;
  onPay: (amount: bigint) => void;
  /** What the coupons handed in take off the total. */
  discount: bigint;
  /** The button that adds coupons to the order, where the shop has any that can be handed in. */
  coupons: React.ReactNode;
  /** The register cannot ring up now (this phone is not one of the shop's tills, or the shop is closed). */
  blocked: boolean;
};

/** クーポンを使う: how many of each kind the customer hands in with this order. They come off the total, and the payment takes them. */
function CouponUse({ usable, uses, token }: { usable: Usable[]; uses: Record<string, number>; token: Token }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const c = tokenColor(token);
  const count = usable.reduce((sum, u) => sum + (uses[u.kind.id] ?? 0), 0);
  const kinds = usable.filter((u) => (uses[u.kind.id] ?? 0) > 0).length;
  const change = (kind: number, by: number) => {
    const have = uses[kind] ?? 0;
    const n = Math.max(0, Math.min(SHOP_LIMITS.quantity, have + by));
    // One payment hands in a few kinds at most (the contract's limit).
    if (n === have || (have === 0 && kinds >= TICKET_LIMITS.uses)) return;
    haptic.select();
    const next = { ...uses };
    if (n === 0) delete next[kind];
    else next[kind] = n;
    shopSession.setUses(next);
  };
  return (
    <>
      <View style={{ alignItems: 'flex-start' }}>
        <Pill label={count > 0 ? tl('クーポン {n} 枚を使う', { n: count }) : tl('クーポンを使う')} icon="heart" size="sm" onPress={() => setOpen(true)} />
      </View>
      <BottomSheet visible={open} onClose={() => setOpen(false)} accessibilityLabel={tl('クーポンを使う')}>
        <View style={{ gap: 12 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('クーポンを使う')}</Text>
          <Text style={[styles.empty, { color: t.colors.sub, paddingVertical: 0 }]}>{tl('お客さまが使うクーポンの数を入れます。合計から引かれ、支払いと同時に、お客さまのクーポンがなくなります。')}</Text>
          {usable.map((u) => (
            <View key={u.kind.id} style={styles.line}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.lineName, { color: t.colors.ink }]} numberOfLines={2}>
                  {u.kind.name}
                </Text>
                <Text style={[t.type.num, styles.itemPrice, { color: t.colors.sub }]} numberOfLines={1}>
                  {tl('1 枚で −{amount} {symbol}', { amount: formatAmount(u.off, token.decimals, 8), symbol: token.symbol })}
                </Text>
              </View>
              <Stepper name={u.kind.name} n={uses[u.kind.id] ?? 0} color={c} onMinus={() => change(u.kind.id, -1)} onPlus={() => change(u.kind.id, 1)} />
            </View>
          ))}
          <Button label={tl('とじる')} variant="secondary" onPress={() => setOpen(false)} />
        </View>
      </BottomSheet>
    </>
  );
}

/**
 * The menu: groups open on a tap (ドリンク → ホット → お茶), an item adds
 * one on a tap and the − takes one away. The total and the button stay at
 * the bottom; the total opens the whole order, wherever in the menu its
 * lines are.
 */
function Menu({ frame, top, tampered, shop, token, onPay, discount, coupons, blocked }: Common & { shop: Shop }) {
  const t = useTheme();
  const { cart } = useShopSession();
  const [path, setPath] = useState<string[]>([]);
  const [order, setOrder] = useState(false);
  const c = tokenColor(token);
  const a = tokenAccent(c, t.scheme);
  const total = cartTotal(shop, cart, token.address);
  const due = total > discount ? total - discount : 0n;
  const count = cartCount(shop, cart);
  // Things in the order that the owner gave no price in this token: it cannot be paid in it as it stands.
  const unpriced = cartUnpriced(shop, cart, token.address);
  const { groups, nodes } = menuAt(shop, path);
  const change = (id: string, by: number) => {
    const next = setQuantity(cart, id, (cart[id] ?? 0) + by);
    if ((next[id] ?? 0) === (cart[id] ?? 0)) return;
    haptic.select();
    shopSession.setCart(next);
  };
  const priceOf = (item: ShopItem) => {
    const price = priceIn(shop, item, token.address);
    return price === null ? tl('{symbol} の値段がありません', { symbol: token.symbol }) : `${formatAmount(price, token.decimals, 8)} ${token.symbol}`;
  };

  return (
    <Screen
      {...frame}
      scroll
      backdrop={<GemBackdrop />}
      footer={
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={count > 0 ? tl('合計 {amount} {symbol}。会計の内容を見る', { amount: formatAmount(due, token.decimals, 8), symbol: token.symbol }) : tl('合計 {amount} {symbol}', { amount: formatAmount(due, token.decimals, 8), symbol: token.symbol })}
            accessibilityLiveRegion="polite"
            disabled={count === 0}
            onPress={() => setOrder(true)}
            style={styles.totalRow}
          >
            <Text style={[styles.totalLabel, { color: count > 0 ? t.colors.accent : t.colors.sub }]}>{count > 0 ? tl('{n} 点の合計 ›', { n: count }) : tl('合計')}</Text>
            <Text style={[t.type.amount, styles.total, { color: total > 0n ? t.colors.ink : t.colors.mute }]} numberOfLines={1} adjustsFontSizeToFit>
              {formatAmount(due, token.decimals, 8)}
              <Text style={styles.totalSymbol}> {token.symbol}</Text>
            </Text>
          </Pressable>
          {discount > 0n ? (
            <Text style={[t.type.num, styles.discount, { color: t.colors.accent }]} numberOfLines={1}>
              {tl('クーポン −{amount} {symbol}', { amount: formatAmount(discount > total ? total : discount, token.decimals, 8), symbol: token.symbol })}
            </Text>
          ) : null}
          {unpriced.length ? (
            <Text style={[styles.discount, { color: t.colors.danger, fontWeight: '800' }]} accessibilityLiveRegion="polite">
              {unpriced.length > 1
                ? tl('「{name}」など {n} 品は、{symbol} の値段がありません', { name: unpriced[0].name, n: unpriced.length, symbol: token.symbol })
                : tl('「{name}」は、{symbol} の値段がありません', { name: unpriced[0].name, symbol: token.symbol })}
            </Text>
          ) : null}
          <Button label={tl('QRコードを出す')} trailingIcon="arrowRight" flow={tokenFlow(c)} coin={token} disabled={total === 0n || blocked || unpriced.length > 0} onPress={() => onPay(total)} />
        </>
      }
    >
      {top}
      {tampered}
      {groups.length ? (
        <View style={styles.crumbs}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tl('ひとつ上にもどる')}
            hitSlop={8}
            onPress={() => setPath(groups.slice(0, -1).map((g) => g.id))}
            style={[styles.up, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
          >
            <Icon name="back" size={22} color={t.colors.ink} strokeWidth={2.6} />
          </Pressable>
          <Text style={[styles.crumbText, { color: t.colors.ink }]} numberOfLines={2} accessibilityRole="header">
            {groups.map((g) => g.name).join(' › ')}
          </Text>
        </View>
      ) : null}
      <View key={groups.map((g) => g.id).join('/')} style={{ gap: 12 }}>
        {nodes.length === 0 ? <Text style={[styles.empty, { color: t.colors.sub }]}>{tl('ここには、まだ何もありません。')}</Text> : null}
        {nodes.map((node) => {
          if (isGroup(node)) {
            const inside = countInGroup(node, cart);
            return (
              <PressableScale
                key={node.id}
                accessibilityRole="button"
                accessibilityLabel={inside > 0 ? tl('{name}をひらく。この中に {n} 点', { name: node.name, n: inside }) : tl('{name}をひらく', { name: node.name })}
                onPress={() => setPath([...groups.map((g) => g.id), node.id])}
                style={[styles.item, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
              >
                <Text style={[styles.itemName, { flex: 1, color: t.colors.ink }]} numberOfLines={2}>
                  {node.name}
                </Text>
                {inside > 0 ? (
                  <View style={[styles.count, { backgroundColor: a.main }]}>
                    <Text style={[styles.countText, { color: a.on }]}>{inside}</Text>
                  </View>
                ) : null}
                <View style={styles.plus}>
                  <Icon name="chevronRight" size={24} color={t.colors.sub} strokeWidth={2.4} />
                </View>
              </PressableScale>
            );
          }
          const n = cart[node.id] ?? 0;
          const sold = priceIn(shop, node, token.address) !== null;
          return (
            <PressableScale
              key={node.id}
              accessibilityRole="button"
              accessibilityLabel={sold ? tl('{name} {price}。いま {n} 点。押すと 1 点ふやす', { name: node.name, price: priceOf(node), n }) : tl('{name}。{price}', { name: node.name, price: priceOf(node) })}
              disabled={n >= SHOP_LIMITS.quantity || (!sold && n === 0)}
              onPress={() => change(node.id, 1)}
              style={[styles.item, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }, n > 0 && { borderColor: a.main }]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.itemName, { color: t.colors.ink }]} numberOfLines={2}>
                  {node.name}
                </Text>
                <Text style={[sold ? t.type.num : null, styles.itemPrice, { color: sold ? t.colors.sub : t.colors.danger }, !sold && { fontSize: 14, fontWeight: '800' }]} numberOfLines={1}>
                  {priceOf(node)}
                </Text>
              </View>
              {n > 0 ? (
                <Stepper name={node.name} n={n} color={c} onMinus={() => change(node.id, -1)} />
              ) : (
                <View style={[styles.plus, { backgroundColor: t.colors.raise }]}>
                  <Icon name="plus" size={22} color={t.colors.sub} strokeWidth={2.6} />
                </View>
              )}
            </PressableScale>
          );
        })}
      </View>
      {count > 0 ? coupons : null}
      {count > 0 ? <Button label={tl('会計をやり直す')} variant="ghost" onPress={() => shopSession.clearCart()} /> : null}

      <BottomSheet visible={order && count > 0} onClose={() => setOrder(false)} accessibilityLabel={tl('会計の内容')}>
        <View style={{ gap: 12 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('会計の内容')}</Text>
          {cartLines(shop, cart, token.address).map((line) => (
            <View key={line.item.id} style={styles.line}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.lineName, { color: t.colors.ink }]} numberOfLines={2}>
                  {line.item.name}
                </Text>
                <Text style={[t.type.num, styles.itemPrice, { color: line.amount === null ? t.colors.danger : t.colors.sub }]} numberOfLines={1}>
                  {line.amount === null ? tl('{symbol} の値段がありません', { symbol: token.symbol }) : `${formatAmount(line.amount, token.decimals, 8)} ${token.symbol}`}
                </Text>
              </View>
              <Stepper name={line.item.name} n={line.quantity} color={c} onMinus={() => change(line.item.id, -1)} onPlus={() => change(line.item.id, 1)} />
            </View>
          ))}
          <Button label={tl('とじる')} variant="secondary" onPress={() => setOrder(false)} />
        </View>
      </BottomSheet>
    </Screen>
  );
}

/** − and the count; with `onPlus`, a + as well (where the row itself is not the +). */
function Stepper({ name, n, color, onMinus, onPlus }: { name: string; n: number; color: { main: string; on: string }; onMinus: () => void; onPlus?: () => void }) {
  const t = useTheme();
  return (
    <View style={styles.stepper}>
      <Pressable accessibilityRole="button" accessibilityLabel={tl('{name}を 1 点へらす', { name })} hitSlop={8} onPress={onMinus} style={[styles.minus, { backgroundColor: t.colors.raise }]}>
        <View style={[styles.minusBar, { backgroundColor: t.colors.ink }]} />
      </Pressable>
      <View style={[styles.count, { backgroundColor: color.main }]}>
        <Text style={[styles.countText, { color: color.on }]}>{n}</Text>
      </View>
      {onPlus ? (
        <Pressable accessibilityRole="button" accessibilityLabel={tl('{name}を 1 点ふやす', { name })} hitSlop={8} disabled={n >= SHOP_LIMITS.quantity} onPress={onPlus} style={[styles.minus, { backgroundColor: t.colors.raise }]}>
          <Icon name="plus" size={20} color={t.colors.ink} strokeWidth={2.8} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** With no menu, the amount is typed. */
function TypedAmount({ frame, top, tampered, token, onPay, discount, coupons, blocked }: Common) {
  const t = useTheme();
  const c = tokenColor(token);
  const a = tokenAccent(c, t.scheme);
  const input = useAmountInput(token.decimals);
  // On a short phone, or with large text, the keys give way to the amount, as on ② of a send (audit A4, C268).
  const room = usePadRoom(2);
  return (
    <Screen {...frame}>
      <ScrollView testID="register-amount-page" {...room.page}>
        <View testID="register-amount-top" onLayout={room.part('top')} style={styles.typedTop}>
          {top}
          {tampered}
        </View>
        <View style={styles.typedRoom}>
          <View testID="register-amount-typed" onLayout={room.part('typed')} style={styles.typed}>
            <Text style={[styles.totalLabel, { color: t.colors.sub }]}>{tl('いくら受け取りますか？')}</Text>
            <AmountText text={input.text ? formatTyped(input.text) : '0'} color={input.text ? t.colors.ink : t.colors.mute} style={{ ...t.type.amount, fontSize: 56, lineHeight: 62 }} />
            <Text style={[styles.symbol, { color: t.colors.sub }]}>{token.symbol}</Text>
            {discount > 0n ? (
              <Text style={[t.type.num, styles.discount, { color: t.colors.accent, textAlign: 'center' }]} numberOfLines={1}>
                {tl('クーポン −{amount} {symbol}', { amount: formatAmount(discount, token.decimals, 8), symbol: token.symbol })}
              </Text>
            ) : null}
            {coupons}
          </View>
        </View>
        <NumberPad tint={a.main} onDigit={input.onDigit} onDelete={input.onDelete} extraKey={token.decimals > 0 ? 'decimal' : undefined} height={room.pad} />
      </ScrollView>
      <Button
        label={tl('QRコードを出す')}
        trailingIcon="arrowRight"
        flow={tokenFlow(c)}
        coin={token}
        disabled={!input.value || blocked}
        onPress={() => {
          if (!input.value) return;
          onPay(input.value);
          input.clear();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: -6 },
  where: { flex: 1, fontSize: 15, fontWeight: '800' },
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  item: { minHeight: 84, borderRadius: 26, paddingLeft: 20, paddingRight: 14, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 2, borderColor: 'transparent' },
  itemName: { fontSize: 19, fontWeight: '800', lineHeight: 26 },
  itemPrice: { fontSize: 16 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  minus: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  minusBar: { width: 16, height: 3, borderRadius: 2 },
  plus: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  count: { minWidth: 44, height: 44, borderRadius: 22, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  countText: { fontSize: 20, fontFamily: fonts.numeric },
  totalRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, paddingHorizontal: 6 },
  totalLabel: { fontSize: 15, fontWeight: '800' },
  total: { flexShrink: 1, fontSize: 34, lineHeight: 40, textAlign: 'right' },
  totalSymbol: { fontSize: 18 },
  discount: { fontSize: 15, textAlign: 'right', paddingHorizontal: 6 },
  typedTop: { gap: SCREEN_GAP },
  typedRoom: { flexGrow: 1, justifyContent: 'center' },
  typed: { alignItems: 'center', gap: 4 },
  crumbs: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  up: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  crumbText: { flex: 1, fontSize: 18, fontWeight: '800', lineHeight: 25 },
  empty: { fontSize: 15, fontWeight: '700', lineHeight: 23, paddingVertical: 12 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
  lineName: { fontSize: 17, fontWeight: '800', lineHeight: 24 },
  changeHead: { fontSize: 14, fontWeight: '800' },
  change: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  changeValue: { fontSize: 16, flexShrink: 1, textAlign: 'right' },
  symbol: { fontSize: 18, fontFamily: fonts.latinBold },
});
