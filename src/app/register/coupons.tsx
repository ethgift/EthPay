// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getAddress, isAddress, type Address } from 'viem';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { DoneRing } from '@/components/motion/DoneRing';
import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { TxSheet, type TxAction } from '@/components/shop/TxSheet';
import { Button, Icon, Screen, Segmented, Switch, TextField } from '@/components/ui';
import { activeAccount } from '@/core/accounts/accounts';
import { addKindTx, contractText, giveTx, setRulesTx, stopKindTx, validRule } from '@/core/shop/contract/calls';
import { CONTRACT_LIMITS, kindIssued, type Kind, type Rule } from '@/core/shop/contract/chain';
import { editContract, replaceShop, type Shop } from '@/core/shop/shop';
import { formatAmount, parseTypedAmount, toDecimalString } from '@/core/tokens/amount';
import type { Token } from '@/core/tokens/registry';
import { alpha, useTheme } from '@/theme';
import { getShopsStore } from '@/wallet/protectedStores';
import { useScanned, useShopView } from '@/wallet/shopChain';
import { SHOP_PROBLEM_TEXT, shopParts, useShop } from '@/wallet/shopState';
import { dayText as day, kindFacts, shortAddress as short } from '@/wallet/shopWords';
import { useWallet } from '@/wallet/WalletProvider';

const DAY = 24 * 60 * 60;
const EXPIRY = [
  { value: '0', label: 'なし' },
  { value: '30', label: '30日' },
  { value: '90', label: '90日' },
  { value: '365', label: '1年' },
] as const;

/** A rule in the shop owner's words. */
function ruleText(r: Rule, kinds: Kind[], token: Token): string {
  const name = kinds.find((k) => k.id === r.kind)?.name ?? `クーポン ${r.kind}`;
  const amount = (v: bigint) => `${formatAmount(v, token.decimals, 8)} ${token.symbol}`;
  const cap = r.cap > 0n ? `（1回の支払いで ${r.cap} 枚まで）` : '';
  if (r.per > 0n && r.each > 0n) return `${amount(r.min)} 以上の支払いで、${amount(r.per)} ごとに「${name}」を ${r.each} 枚${r.fixedAmount > 0n ? `、さらに ${r.fixedAmount} 枚` : ''}${cap}`;
  return `${amount(r.min)} 以上の支払いで、「${name}」を ${r.fixedAmount} 枚${cap}`;
}

type Sheet = { kind: 'add' } | { kind: 'kind'; of: Kind } | { kind: 'give'; of: Kind; to?: Address } | { kind: 'rule'; index: number | null } | null;

/**
 * クーポン (docs/SHOP_CONTRACT.md): the kinds of coupon a shop has, and the
 * rules by which a payment gives them. A kind is fixed once it is made;
 * what the app calls a coupon is never called anything else on a screen,
 * and nothing here sells one or puts a price on one. What one coupon takes
 * off at the register is the shop's own note, kept on its phones.
 */
export default function ShopCouponsScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const wallet = useWallet();
  const account = activeAccount(wallet.accounts);
  const { id } = useLocalSearchParams<{ id?: string }>();
  const shop = useShop(id);
  const found = shop ? shopParts(shop) : null;
  const parts = found?.ok ? found.parts : null;
  const contract = shop?.contract;
  const view = useShopView(contract && parts ? parts.network : null, contract?.address, parts ? parts.token.address : undefined);
  const [action, setAction] = useState<TxAction | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const close = () => setSheet(null);
  useScanned('address', (r) => setSheet((s) => (s?.kind === 'give' ? { ...s, to: r.address } : s)));

  if (!id || !shop || !contract || !account || !parts) {
    return (
      <Screen title="クーポン" back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{found && !found.ok ? SHOP_PROBLEM_TEXT[found.problem] : 'このお店は、もうありません。'}</Text>
      </Screen>
    );
  }
  const chain = view.data?.verified ? view.data.shop : null;
  if (!chain || !view.data) {
    return (
      <Screen title="クーポン" back footer={view.status === 'error' ? <Button label="もう一度読む" icon="reload" onPress={view.refresh} /> : undefined}>
        <View style={styles.center}>
          {view.status === 'loading' ? (
            <DoneRing state="loading" size={56} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel="読んでいます" />
          ) : (
            <Text style={[t.type.body, { color: t.colors.sub, textAlign: 'center' }]}>お店のコントラクトを読めませんでした。</Text>
          )}
        </View>
      </Screen>
    );
  }

  const { network, token } = parts;
  const rules = view.data.rules;
  const offs = contract.offs ?? {};
  const canChange = contract.role === 'owner' && chain.owner.toLowerCase() === account.address.toLowerCase();
  const issued = chain.kinds.filter((k) => kindIssued(k, now));
  const afterTx = () => view.refresh();
  const local = (fn: (s: Shop) => Shop) => {
    try {
      getShopsStore().update((l) => replaceShop(l, id, fn, Date.now()));
      return true;
    } catch {
      toast.show('保存できませんでした');
      return false;
    }
  };
  const saveRules = (next: Rule[], title: string) =>
    setAction({
      title,
      lines: next.length ? next.map((r, i) => ({ label: `決まり ${i + 1}`, value: ruleText(r, chain.kinds, token) })) : [{ label: '決まり', value: 'なし（支払いでは、クーポンを配らない）' }],
      note: `${token.symbol} での支払いに当てはまります。決まりは、いつでも変えられます。`,
      tx: setRulesTx(account.address, contract.address, token.address, next),
      ask: 'クーポンを配る決まりを変えます。',
      swipe: 'スワイプで決める',
      done: '決めました',
      onDone: afterTx,
    });

  return (
    <Screen title="クーポン" back scroll refresh={{ refreshing: false, onRefresh: view.refresh }}>
      {!canChange ? <Text style={[styles.hint, { color: t.colors.sub }]}>クーポンを変えられるのは、持ち主のアカウントだけです。</Text> : null}

      <View style={{ gap: 12 }}>
        <Text style={[styles.section, { color: t.colors.sub }]}>クーポンの種類</Text>
        {chain.kinds.length === 0 ? <Text style={[styles.hint, { color: t.colors.sub }]}>まだありません。ポイントやスタンプ、「100円引き」のような券を作れます。</Text> : null}
        {chain.kinds.map((k) => (
          <PressableScale
            key={k.id}
            accessibilityRole="button"
            accessibilityLabel={`${k.name} ${kindFacts(k)}`}
            onPress={() => setSheet({ kind: 'kind', of: k })}
            style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
          >
            <View style={[styles.tile, { backgroundColor: t.colors.accentSoft }]}>
              <Icon name="heart" size={22} color={t.colors.accent} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.rowValue, { color: t.colors.ink }]} numberOfLines={2}>
                {k.name}
              </Text>
              <Text style={[styles.rowLabel, { color: t.colors.sub }]}>{kindFacts(k)}</Text>
              <Text style={[styles.rowLabel, { color: !kindIssued(k, now) ? t.colors.danger : t.colors.accent }]}>
                {k.stopped ? '配るのを止めています' : !kindIssued(k, now) ? '期限が切れています' : offs[k.id] ? `レジで 1 枚 −${formatAmount(BigInt(offs[k.id]), token.decimals, 8)} ${token.symbol}` : 'レジで引く額は、まだ決めていません'}
              </Text>
            </View>
            <Icon name="chevronRight" color={t.colors.sub} />
          </PressableScale>
        ))}
        {canChange && chain.kinds.length < CONTRACT_LIMITS.kinds ? <Button label="種類を足す" variant="secondary" icon="plus" onPress={() => setSheet({ kind: 'add' })} /> : null}
      </View>

      <View style={{ gap: 12 }}>
        <Text style={[styles.section, { color: t.colors.sub }]}>配る決まり（{token.symbol} での支払い）</Text>
        {rules.length === 0 ? <Text style={[styles.hint, { color: t.colors.sub }]}>決まりがないあいだ、支払いでクーポンは出ません。配る数は、決まりから 1 つに決まります（くじにはなりません）。</Text> : null}
        {rules.map((r, i) => (
          <PressableScale
            key={`${i}:${r.kind}:${r.min}`}
            accessibilityRole="button"
            accessibilityLabel={`決まり ${i + 1}：${ruleText(r, chain.kinds, token)}`}
            disabled={!canChange}
            onPress={() => setSheet({ kind: 'rule', index: i })}
            style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
          >
            <Text style={[styles.ruleText, { color: t.colors.ink }]}>{ruleText(r, chain.kinds, token)}</Text>
            {canChange ? <Icon name="pen" size={20} color={t.colors.sub} /> : null}
          </PressableScale>
        ))}
        {canChange && rules.length < CONTRACT_LIMITS.rules && issued.length > 0 ? <Button label="決まりを足す" variant="secondary" icon="plus" onPress={() => setSheet({ kind: 'rule', index: null })} /> : null}
      </View>

      <BottomSheet visible={!!sheet} onClose={close} accessibilityLabel="クーポン">
        {sheet?.kind === 'add' ? (
          <AddKind
            onClose={close}
            onAdd={(k) => {
              close();
              setAction({
                title: 'クーポンの種類を作りますか？',
                lines: [
                  { label: '名前', value: k.name },
                  { label: '人に渡すこと', value: k.transferable ? 'できる' : 'できない' },
                  { label: '期限', value: k.expiresAt ? `${day(k.expiresAt)}まで` : 'なし' },
                ],
                note: '作ったあとは、名前・人に渡せるかどうか・期限を変えられません。配るのを止めることは、いつでもできます。',
                tx: addKindTx(account.address, contract.address, k),
                ask: `クーポン「${k.name}」を作ります。`,
                swipe: 'スワイプで作る',
                done: '作りました',
                onDone: afterTx,
              });
            }}
          />
        ) : null}
        {sheet?.kind === 'kind' ? (
          <KindSheet
            of={sheet.of}
            token={token}
            off={offs[sheet.of.id] ?? null}
            issued={kindIssued(sheet.of, now)}
            canChange={canChange}
            onClose={close}
            onOff={(amount) => {
              const next = { ...offs };
              if (amount) next[sheet.of.id] = amount.toString();
              else delete next[sheet.of.id];
              if (local((s) => editContract(s, { offs: next }))) toast.show('保存しました。店員の端末に伝えるには、メニューを公開し直します');
              close();
            }}
            onGive={() => setSheet({ kind: 'give', of: sheet.of })}
            onStop={(stopped) => {
              const k = sheet.of;
              close();
              setAction({
                title: stopped ? `「${k.name}」を配るのを止めますか？` : `「${k.name}」を、また配りますか？`,
                lines: [{ label: 'クーポン', value: k.name }],
                note: stopped ? 'お客さんがもう持っている分は、そのまま使えます。' : undefined,
                tx: stopKindTx(account.address, contract.address, k.id, stopped),
                ask: stopped ? `クーポン「${k.name}」を配るのを止めます。` : `クーポン「${k.name}」を、また配ります。`,
                swipe: stopped ? 'スワイプで止める' : 'スワイプで再開する',
                done: stopped ? '止めました' : '再開しました',
                onDone: afterTx,
              });
            }}
          />
        ) : null}
        {sheet?.kind === 'give' ? (
          <GiveSheet
            key={sheet.to ?? 'none'}
            of={sheet.of}
            to={sheet.to}
            onScan={() => router.push({ pathname: '/scan', params: { want: 'address' } })}
            onClose={close}
            onGive={(to, n) => {
              const k = sheet.of;
              close();
              setAction({
                title: 'クーポンを配りますか？',
                lines: [
                  { label: 'クーポン', value: `${k.name} × ${n}` },
                  { label: '相手', value: short(to) },
                ],
                note: '配ったクーポンは、取り戻せません。',
                tx: giveTx(account.address, contract.address, to, k.id, BigInt(n)),
                ask: `クーポン「${k.name}」を ${n} 枚配ります。`,
                swipe: 'スワイプで配る',
                done: '配りました',
              });
            }}
          />
        ) : null}
        {sheet?.kind === 'rule' ? (
          <RuleSheet
            key={sheet.index ?? 'new'}
            rule={sheet.index === null ? null : rules[sheet.index]}
            kinds={sheet.index === null ? issued : chain.kinds}
            kindCount={chain.kinds.length}
            token={token}
            onClose={close}
            onSave={(r) => {
              const i = sheet.index;
              close();
              saveRules(i === null ? [...rules, r] : rules.map((x, at) => (at === i ? r : x)), i === null ? '決まりを足しますか？' : '決まりを変えますか？');
            }}
            onRemove={() => {
              const i = sheet.index;
              close();
              saveRules(rules.filter((_, at) => at !== i), '決まりを消しますか？');
            }}
          />
        ) : null}
      </BottomSheet>

      <TxSheet action={action} network={network} account={account} onClose={() => setAction(null)} />
    </Screen>
  );
}

function AddKind({ onAdd, onClose }: { onAdd: (k: { name: string; transferable: boolean; expiresAt: number }) => void; onClose: () => void }) {
  const t = useTheme();
  const [name, setName] = useState('');
  const [transferable, setTransferable] = useState(false);
  const [days, setDays] = useState<(typeof EXPIRY)[number]['value']>('0');
  const trimmed = name.trim();
  const ok = contractText(trimmed) && Array.from(trimmed).length <= 30;
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]}>クーポンの種類を足す</Text>
      <TextField label="名前（例：スタンプ、100円引き）" value={name} onChangeText={setName} maxLength={30} autoFocus />
      {trimmed && !ok ? <Text style={[styles.sheetSub, { color: t.colors.danger }]}>引用符（{'"'}）や {'\\'} は使えません。</Text> : null}
      <View style={styles.switchRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.rowValue, { color: t.colors.ink }]}>人に渡せるようにする</Text>
          <Text style={[styles.rowLabel, { color: t.colors.sub }]}>オフにすると、もらった人だけが使えます。家族や友だちに渡せるようにしたい時だけ、オンにします</Text>
        </View>
        <Switch value={transferable} onValueChange={setTransferable} accessibilityLabel="人に渡せるようにする" />
      </View>
      <Text style={[styles.rowLabel, { color: t.colors.sub }]}>期限</Text>
      <Segmented accessibilityLabel="期限" value={days} onChange={setDays} options={[...EXPIRY]} />
      <Button
        label="つぎへ"
        trailingIcon="arrowRight"
        disabled={!ok}
        onPress={() => onAdd({ name: trimmed, transferable, expiresAt: days === '0' ? 0 : Math.floor(Date.now() / 1000) + Number(days) * DAY })}
      />
      <Button label="キャンセル" variant="secondary" onPress={onClose} />
    </View>
  );
}

function KindSheet({
  of,
  token,
  off,
  issued,
  canChange,
  onOff,
  onGive,
  onStop,
  onClose,
}: {
  of: Kind;
  token: Token;
  off: string | null;
  issued: boolean;
  canChange: boolean;
  onOff: (amount: bigint | null) => void;
  onGive: () => void;
  onStop: (stopped: boolean) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const [text, setText] = useState(off ? toDecimalString(BigInt(off), token.decimals) : '');
  const typed = text.trim() ? parseTypedAmount(text, token.decimals) : 0n;
  const changed = typed !== null && (typed === 0n ? !!off : typed.toString() !== off);
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]} numberOfLines={2}>
        {of.name}
      </Text>
      <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
        {kindFacts(of)}
        {of.stopped ? '・配るのを止めています' : ''}
      </Text>
      {canChange ? (
        <>
          <TextField label={`レジで 1 枚使うと、いくら引くか（${token.symbol}）`} value={text} onChangeText={setText} keyboardType="decimal-pad" invalid={typed === null} />
          <Text style={[styles.rowLabel, { color: t.colors.sub }]}>空にすると、レジでは使えないクーポン（スタンプなど）になります。この額は、お店の端末だけが覚えています。</Text>
          {changed ? <Button label="保存する" onPress={() => onOff(typed && typed > 0n ? typed : null)} /> : null}
          {issued ? <Button label="手で配る" variant="secondary" icon="send" onPress={onGive} /> : null}
          <Button label={of.stopped ? 'また配る' : '配るのを止める'} variant={of.stopped ? 'secondary' : 'danger'} onPress={() => onStop(!of.stopped)} />
        </>
      ) : null}
      <Button label="とじる" variant="secondary" onPress={onClose} />
    </View>
  );
}

function GiveSheet({ of, to, onGive, onScan, onClose }: { of: Kind; to?: Address; onGive: (to: Address, n: number) => void; onScan: () => void; onClose: () => void }) {
  const t = useTheme();
  const [address, setAddress] = useState<string>(to ?? '');
  const [count, setCount] = useState('1');
  const a = address.trim();
  const valid = /^0x[0-9a-fA-F]{40}$/.test(a) && isAddress(a, { strict: false });
  const n = /^[1-9]\d{0,3}$/.test(count) ? Number(count) : 0;
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]} numberOfLines={2}>
        「{of.name}」を手で配る
      </Text>
      <TextField label="相手のアドレス（0x…）" value={address} onChangeText={setAddress} autoCapitalize="none" autoCorrect={false} keyboardType="visible-password" invalid={!!a && !valid} />
      <Button label="QRで読む" variant="secondary" icon="scan" onPress={onScan} />
      <TextField label="枚数" value={count} onChangeText={setCount} keyboardType="number-pad" maxLength={4} invalid={n === 0} />
      <Button label="つぎへ" trailingIcon="arrowRight" disabled={!valid || n === 0} onPress={() => onGive(getAddress(a), n)} />
      <Button label="キャンセル" variant="secondary" onPress={onClose} />
    </View>
  );
}

function RuleSheet({
  rule,
  kinds,
  kindCount,
  token,
  onSave,
  onRemove,
  onClose,
}: {
  rule: Rule | null;
  kinds: Kind[];
  kindCount: number;
  token: Token;
  onSave: (r: Rule) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const dec = (v: bigint) => toDecimalString(v, token.decimals);
  const [kind, setKind] = useState<number | null>(rule?.kind ?? (kinds.length === 1 ? kinds[0].id : null));
  const [how, setHow] = useState<'fixed' | 'per'>(rule && rule.per > 0n ? 'per' : 'fixed');
  const [min, setMin] = useState(rule ? dec(rule.min) : '');
  const [count, setCount] = useState(rule ? String(rule.per > 0n ? rule.each : rule.fixedAmount) : '1');
  const [per, setPer] = useState(rule && rule.per > 0n ? dec(rule.per) : '');
  const [cap, setCap] = useState(rule && rule.cap > 0n ? String(rule.cap) : '');
  const whole = (s: string) => (/^[1-9]\d{0,5}$/.test(s.trim()) ? BigInt(s.trim()) : null);
  const minUnits = min.trim() ? parseTypedAmount(min, token.decimals) : null;
  const perUnits = per.trim() ? parseTypedAmount(per, token.decimals) : null;
  const n = whole(count);
  const capN = cap.trim() ? whole(cap) : 0n;
  const made: Rule | null =
    kind !== null && minUnits && n && capN !== null && (how === 'fixed' || perUnits)
      ? { kind, min: minUnits, per: how === 'per' ? perUnits! : 0n, fixedAmount: how === 'fixed' ? n : 0n, each: how === 'per' ? n : 0n, cap: capN }
      : null;
  const ok = !!made && validRule(made, kindCount);
  return (
    <View style={{ gap: 12 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]}>{rule ? '決まりを変える' : '決まりを足す'}</Text>
      <Text style={[styles.rowLabel, { color: t.colors.sub }]}>配るクーポン</Text>
      <View style={styles.chips}>
        {kinds.map((k) => (
          <PressableScale
            key={k.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: kind === k.id }}
            accessibilityLabel={k.name}
            onPress={() => setKind(k.id)}
            style={[styles.chip, { backgroundColor: kind === k.id ? t.colors.accent : t.colors.bg }]}
          >
            <Text style={[styles.chipText, { color: kind === k.id ? '#FFFFFF' : t.colors.ink }]} numberOfLines={1}>
              {k.name}
            </Text>
          </PressableScale>
        ))}
      </View>
      <Segmented
        accessibilityLabel="配り方"
        value={how}
        onChange={setHow}
        options={[
          { value: 'fixed', label: '決まった数' },
          { value: 'per', label: '金額に応じて' },
        ]}
      />
      <TextField label={`いくら以上の支払いで（${token.symbol}）`} value={min} onChangeText={setMin} keyboardType="decimal-pad" invalid={!!min.trim() && !minUnits} />
      {how === 'per' ? <TextField label={`いくら払うごとに（${token.symbol}）`} value={per} onChangeText={setPer} keyboardType="decimal-pad" invalid={!!per.trim() && !perUnits} /> : null}
      <TextField label="配る枚数" value={count} onChangeText={setCount} keyboardType="number-pad" maxLength={6} invalid={!n} />
      {how === 'per' ? <TextField label="1回の支払いで配る上限（なくてもよい）" value={cap} onChangeText={setCap} keyboardType="number-pad" maxLength={6} invalid={capN === null} /> : null}
      <Button label="つぎへ" trailingIcon="arrowRight" disabled={!ok} onPress={() => made && onSave(made)} />
      {rule ? <Button label="この決まりを消す" variant="danger" icon="trash" onPress={onRemove} /> : null}
      <Button label="キャンセル" variant="secondary" onPress={onClose} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  section: { fontSize: 15, fontWeight: '800', marginTop: 6 },
  hint: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  row: { minHeight: 76, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { fontSize: 14, fontWeight: '700', lineHeight: 20 },
  rowValue: { fontSize: 18, fontWeight: '800', lineHeight: 25 },
  ruleText: { flex: 1, fontSize: 16, fontWeight: '800', lineHeight: 24 },
  sheetSub: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, maxWidth: '100%', paddingHorizontal: 16, borderRadius: 22, justifyContent: 'center' },
  chipText: { fontSize: 15, fontWeight: '800' },
});
