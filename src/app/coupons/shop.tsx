// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getAddress, isAddress, type Address } from 'viem';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { DoneRing } from '@/components/motion/DoneRing';
import { PressableScale } from '@/components/motion/PressableScale';
import { TxSheet, type TxAction } from '@/components/shop/TxSheet';
import { Button, EmptyState, Icon, Screen, TextField } from '@/components/ui';
import { activeAccount } from '@/core/accounts/accounts';
import { handOverTx } from '@/core/shop/contract/calls';
import { isFactoryShop, kindUsable, readCoupons, readShop, type Kind } from '@/core/shop/contract/chain';
import { findKnown, setHidden } from '@/core/shop/contract/known';
import { useJsonStore } from '@/store/jsonStore';
import { alpha, useTheme } from '@/theme';
import { getClient } from '@/wallet/chainState';
import { networkOfChain } from '@/wallet/extensionState';
import { COUPON_HANDOVER } from '@/wallet/features';
import { getKnownShopsStore } from '@/wallet/protectedStores';
import { useChainRead, useScanned } from '@/wallet/shopChain';
import { kindFacts, shortAddress } from '@/wallet/shopWords';
import { useWallet } from '@/wallet/WalletProvider';

type Held = { kind: Kind; amount: bigint };
type Sheet = { kind: 'coupon'; of: Held } | { kind: 'hand'; of: Held; to?: Address } | { kind: 'hide' } | null;

/**
 * One shop's coupons in this wallet, read from the shop's contract (after
 * the chain's factory has confirmed that it made it). A coupon is used at
 * the shop's register: the payment takes it. One the shop made
 * transferable can be handed to someone else from here, one person at a
 * time, with the same confirmation as any send. There is nothing here to
 * sell one, price one, or swap one for money.
 */
export default function ShopCouponsScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const account = activeAccount(wallet.accounts);
  const params = useLocalSearchParams<{ chain?: string; address?: string }>();
  const chainId = params.chain && /^[1-9]\d{0,14}$/.test(params.chain) ? Number(params.chain) : null;
  const address = params.address && isAddress(params.address, { strict: false }) ? getAddress(params.address) : null;
  const network = chainId ? networkOfChain(chainId) : null;
  const store = getKnownShopsStore();
  const known = useJsonStore(store);
  const entry = chainId && address ? findKnown(known, chainId, address) : undefined;
  const [sheet, setSheet] = useState<Sheet>(null);
  const [action, setAction] = useState<TxAction | null>(null);
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const close = () => setSheet(null);
  useScanned('address', (r) => setSheet((s) => (s?.kind === 'hand' ? { ...s, to: r.address } : s)));

  // Only shops this wallet has paid are opened here, and not ones it hides: their names are someone else's words.
  const open = !!entry && !entry.hidden && entry.count > 0;
  const read = useChainRead(open && network && address && account && chainId ? `${network.id}:${address}:${account.address}` : null, async () => {
    const client = getClient(network!.id);
    if (!(await isFactoryShop(client, chainId!, address!))) return { verified: false as const };
    const shop = await readShop(client, address!);
    const held = await readCoupons(client, address!, account!.address, shop.kinds.map((k) => k.id));
    return { verified: true as const, name: shop.name, coupons: shop.kinds.flatMap((kind) => ((held.get(kind.id) ?? 0n) > 0n ? [{ kind, amount: held.get(kind.id)! }] : [])) };
  });

  if (!chainId || !address || !network || !account || !open) {
    return (
      <Screen title="クーポン" back footer={entry?.hidden ? <Button label="隠したお店を見る" variant="secondary" onPress={() => router.replace({ pathname: '/coupons', params: { hidden: '1' } })} /> : undefined}>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{entry?.hidden ? 'あなたが隠したお店です。' : 'このお店は、見つかりませんでした。'}</Text>
      </Screen>
    );
  }

  const data = read.data;
  const name = (data?.verified ? data.name : '') || entry?.name || 'お店';
  const coupons = data?.verified ? data.coupons : [];

  return (
    <Screen title={name} back scroll refresh={{ refreshing: false, onRefresh: read.refresh }}>
      <Text style={[t.type.num, styles.address, { color: t.colors.sub }]}>
        {shortAddress(address)}・{network.name}
      </Text>

      {!data ? (
        <View style={styles.center} accessibilityLiveRegion="polite">
          {read.status === 'error' ? (
            <>
              <Text style={[t.type.body, { color: t.colors.sub, textAlign: 'center' }]}>ネットワークにつながらないので、クーポンを読めませんでした。</Text>
              <Button label="もう一度読む" variant="secondary" icon="reload" onPress={read.refresh} />
            </>
          ) : (
            <DoneRing state="loading" size={56} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel="読んでいます" />
          )}
        </View>
      ) : !data.verified ? (
        <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]}>
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>このアドレスが、本物のお店のコントラクトかどうか、確かめられませんでした。</Text>
        </View>
      ) : coupons.length === 0 ? (
        <EmptyState icon="heart" text={'このお店のクーポンは、\nいまは持っていません'} />
      ) : (
        <View style={{ gap: 12 }}>
          {coupons.map((c) => {
            const usable = kindUsable(c.kind, now);
            return (
              <PressableScale
                key={c.kind.id}
                accessibilityRole="button"
                accessibilityLabel={`${c.kind.name} ${c.amount} 枚。${kindFacts(c.kind)}`}
                onPress={() => setSheet({ kind: 'coupon', of: c })}
                style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft, opacity: usable ? 1 : 0.6 }]}
              >
                <View style={[styles.tile, { backgroundColor: t.colors.accentSoft }]}>
                  <Icon name="heart" size={24} color={t.colors.accent} strokeWidth={2.4} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={2}>
                    {c.kind.name || `クーポン ${c.kind.id}`}
                  </Text>
                  <Text style={[styles.sub, { color: usable ? t.colors.sub : t.colors.danger }]}>{usable ? kindFacts(c.kind) : '期限が切れています'}</Text>
                </View>
                <Text style={[t.type.num, styles.count, { color: t.colors.ink }]}>× {c.amount.toString()}</Text>
              </PressableScale>
            );
          })}
        </View>
      )}

      <Button label="このお店を隠す" variant="ghost" ink={t.colors.sub} onPress={() => setSheet({ kind: 'hide' })} />

      <BottomSheet visible={!!sheet} onClose={close} accessibilityLabel="クーポン">
        {sheet?.kind === 'coupon' ? (
          <View style={{ gap: 14 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]} numberOfLines={2}>
              {sheet.of.kind.name}　× {sheet.of.amount.toString()}
            </Text>
            <Text style={[styles.body, { color: t.colors.sub }]}>{kindFacts(sheet.of.kind)}</Text>
            <Text style={[styles.body, { color: t.colors.ink }]}>
              使い方：会計のときに、お店の人に「このクーポンを使う」と伝えてください。お店のQRコードで払うと、支払いと同時に、ここからなくなります。
            </Text>
            {COUPON_HANDOVER && sheet.of.kind.transferable && kindUsable(sheet.of.kind, now) ? (
              <Button label="人に渡す" variant="secondary" icon="send" onPress={() => setSheet({ kind: 'hand', of: sheet.of })} />
            ) : null}
            <Button label="とじる" variant="secondary" onPress={close} />
          </View>
        ) : null}
        {sheet?.kind === 'hand' ? (
          <HandOver
            key={sheet.to ?? 'none'}
            of={sheet.of}
            to={sheet.to}
            self={account.address}
            onScan={() => router.push({ pathname: '/scan', params: { want: 'address' } })}
            onClose={close}
            onHand={(to, n) => {
              const c = sheet.of;
              close();
              setAction({
                title: 'クーポンを渡しますか？',
                lines: [
                  { label: 'クーポン', value: `${c.kind.name} × ${n}` },
                  { label: 'お店', value: name },
                  { label: '相手', value: shortAddress(to) },
                ],
                note: '渡したクーポンは、取り戻せません。アドレスの最初と最後の 4 文字を、もう一度確かめてください。',
                tx: handOverTx(account.address, address, to, c.kind.id, BigInt(n)),
                ask: `クーポン「${c.kind.name}」を ${n} 枚渡します。`,
                swipe: 'スワイプで渡す',
                done: '渡しました',
                onDone: read.refresh,
              });
            }}
          />
        ) : null}
        {sheet?.kind === 'hide' ? (
          <View style={{ gap: 14 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]}>「{name}」を隠しますか？</Text>
            <Text style={[styles.body, { color: t.colors.sub }]}>このお店と、そのクーポンが、一覧に出なくなります。このお店のQRコードでは、払えなくなります。クーポンは消えません：「隠したお店」から、いつでも戻せます。</Text>
            <Button
              label="隠す"
              variant="danger"
              onPress={() => {
                store.update((l) => setHidden(l, { chainId, address, name, now: Date.now() }, true));
                close();
                router.back();
              }}
            />
            <Button label="キャンセル" variant="secondary" onPress={close} />
          </View>
        ) : null}
      </BottomSheet>

      <TxSheet action={action} network={network} account={account} onClose={() => setAction(null)} />
    </Screen>
  );
}

/** 人に渡す: one person, by address or QR, and how many. Nothing is asked for in return here, and nothing can be. */
function HandOver({ of, to, self, onHand, onScan, onClose }: { of: Held; to?: Address; self: Address; onHand: (to: Address, n: number) => void; onScan: () => void; onClose: () => void }) {
  const t = useTheme();
  const [text, setText] = useState<string>(to ?? '');
  const [count, setCount] = useState('1');
  const a = text.trim();
  const valid = /^0x[0-9a-fA-F]{40}$/.test(a) && isAddress(a, { strict: false }) && !/^0x0{40}$/.test(a);
  const own = valid && a.toLowerCase() === self.toLowerCase();
  const n = /^[1-9]\d{0,5}$/.test(count) ? Number(count) : 0;
  const enough = n > 0 && BigInt(n) <= of.amount;
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]} numberOfLines={2}>
        「{of.kind.name}」を人に渡す
      </Text>
      <TextField label="相手のアドレス（0x…）" value={text} onChangeText={setText} autoCapitalize="none" autoCorrect={false} keyboardType="visible-password" invalid={!!a && (!valid || own)} />
      {own ? <Text style={[styles.body, { color: t.colors.danger }]}>いま使っているアカウントです。</Text> : null}
      <Button label="QRで読む" variant="secondary" icon="scan" onPress={onScan} />
      <TextField label={`枚数（${of.amount.toString()} 枚まで）`} value={count} onChangeText={setCount} keyboardType="number-pad" maxLength={6} invalid={!enough} />
      <Button label="つぎへ" trailingIcon="arrowRight" disabled={!valid || own || !enough} onPress={() => onHand(getAddress(a), n)} />
      <Button label="キャンセル" variant="secondary" onPress={onClose} />
    </View>
  );
}

const styles = StyleSheet.create({
  address: { fontSize: 13, marginTop: -8 },
  center: { minHeight: 200, alignItems: 'center', justifyContent: 'center', gap: 14 },
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  row: { minHeight: 84, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 19, fontWeight: '800', lineHeight: 26 },
  sub: { fontSize: 13, fontWeight: '700', lineHeight: 19 },
  count: { fontSize: 22 },
  body: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
});
