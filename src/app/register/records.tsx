// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { DoneRing } from '@/components/motion/DoneRing';
import { Button, EmptyState, Screen } from '@/components/ui';
import { readPaid, type PaidLog } from '@/core/shop/contract/chain';
import { NATIVE } from '@/core/shop/contract/ticket';
import { formatAmount } from '@/core/tokens/amount';
import { nativeToken } from '@/core/tokens/registry';
import { alpha, useTheme } from '@/theme';
import { getClient } from '@/wallet/chainState';
import { useChainRead, useShopView } from '@/wallet/shopChain';
import { SHOP_PROBLEM_TEXT, shopParts, useShop } from '@/wallet/shopState';
import { dayTimeText, shortAddress } from '@/wallet/shopWords';
import { allTokens } from '@/wallet/tokenState';

/** Blocks asked for in one request: public RPCs refuse wide ranges. */
const CHUNK = 2000n;
/** Requests per page of looking back. */
const CHUNKS_PER_PAGE = 10;

type Page = { records: PaidLog[]; times: Map<string, number>; from: bigint; reachedStart: boolean };

/**
 * 会計の記録 (docs/SHOP_CONTRACT.md 記録): the payments the shop's
 * contract recorded, newest first, each with the till it came from. They
 * are read from the chain, back from the newest block toward the block the
 * shop was made in, a stretch at a time. What was bought is not in the
 * record, and neither is anyone's name.
 */
export default function ShopRecordsScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const shop = useShop(id);
  const found = shop ? shopParts(shop) : null;
  const parts = found?.ok ? found.parts : null;
  const contract = shop?.contract;
  const view = useShopView(contract && parts ? parts.network : null, contract?.address, parts ? parts.token.address : undefined);
  const [pages, setPages] = useState(1);
  const verified = !!view.data?.verified;
  const start = BigInt(contract?.fromBlock ?? 0);

  const read = useChainRead<Page>(contract && parts && verified ? `${parts.network.id}:${contract.address}:${pages}` : null, async () => {
    const client = getClient(parts!.network.id);
    const latest = await client.getBlockNumber();
    const records: PaidLog[] = [];
    let to = latest;
    let from = latest + 1n;
    for (let i = 0; i < pages * CHUNKS_PER_PAGE && to >= start; i++) {
      from = to - CHUNK + 1n > start ? to - CHUNK + 1n : start;
      records.push(...(await readPaid(client, contract!.address, from, to)));
      if (from === 0n) break;
      to = from - 1n;
    }
    records.sort((a, b) => b.seq - a.seq);
    // The time of a payment is its block's; the newest few are enough for the list.
    const blocks = [...new Set(records.slice(0, 60).map((r) => r.blockNumber))];
    const stamps = await Promise.all(blocks.map((blockNumber) => client.getBlock({ blockNumber }).then((b) => Number(b.timestamp)).catch(() => 0)));
    return { records, times: new Map(blocks.map((b, i) => [b.toString(), stamps[i]])), from, reachedStart: from <= start };
  });

  if (!id || !shop || !contract || !parts) {
    return (
      <Screen title="会計の記録" back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{found && !found.ok ? SHOP_PROBLEM_TEXT[found.problem] : 'このお店は、もうありません。'}</Text>
      </Screen>
    );
  }

  const { network, token } = parts;
  const names = contract.tillNames ?? {};
  const tokens = allTokens(network.id);
  const tokenOf = (address: string) => (address === NATIVE ? nativeToken(network.id) : tokens.find((x) => x.address?.toLowerCase() === address.toLowerCase()));
  const page = read.data;
  const mine = (page?.records ?? []).filter((r) => (token.address ?? NATIVE).toLowerCase() === r.token.toLowerCase());
  const sum = mine.reduce((n, r) => n + r.amount, 0n);
  const busy = read.status === 'loading' || (view.status === 'loading' && !view.data);

  return (
    <Screen title="会計の記録" back scroll refresh={{ refreshing: false, onRefresh: () => (view.refresh(), read.refresh()) }}>
      <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <Text style={[styles.label, { color: t.colors.sub }]}>これまでの会計（お店のコントラクトの数字）</Text>
        <Text style={[t.type.amount, styles.count, { color: t.colors.ink }]}>
          {view.data?.shop?.orderCount ?? '…'}
          <Text style={styles.unit}> 件</Text>
        </Text>
        {page ? (
          <Text style={[styles.label, { color: t.colors.sub }]}>
            下に読みこんだ {page.records.length} 件のうち、{token.symbol} の合計：{formatAmount(sum, token.decimals, 8)} {token.symbol}
          </Text>
        ) : null}
      </View>

      {view.data && !verified ? <Text style={[styles.hint, { color: t.colors.danger }]}>お店のコントラクトを確かめられませんでした。</Text> : null}
      {read.status === 'error' ? <Text style={[styles.hint, { color: t.colors.danger }]}>記録を読めませんでした。画面を引っぱって、もう一度ためしてください。</Text> : null}
      {busy && !page ? (
        <View style={styles.center}>
          <DoneRing state="loading" size={48} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel="読んでいます" />
        </View>
      ) : null}
      {page && page.records.length === 0 ? <EmptyState icon="book" text={page.reachedStart ? 'まだ会計がありません' : 'この範囲には、会計がありません'} /> : null}

      <View style={{ gap: 10 }}>
        {(page?.records ?? []).map((r) => {
          const paidIn = tokenOf(r.token);
          const at = page?.times.get(r.blockNumber.toString());
          return (
            <View key={r.seq} style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[t.type.num, styles.amount, { color: t.colors.ink }]} numberOfLines={1}>
                  {paidIn ? `${formatAmount(r.amount, paidIn.decimals, 8)} ${paidIn.symbol}` : '（ウォレットにないトークン）'}
                </Text>
                <Text style={[styles.sub, { color: t.colors.sub }]} numberOfLines={1}>
                  {at ? `${dayTimeText(at)}・` : ''}端末 {r.till}
                  {names[r.till] ? `（${names[r.till]}）` : ''}
                </Text>
                <Text style={[t.type.num, styles.sub, { color: t.colors.sub }]} numberOfLines={1}>
                  {shortAddress(r.payer)} から
                </Text>
              </View>
              <Text style={[t.type.num, styles.seq, { color: t.colors.mute }]}>#{r.seq}</Text>
            </View>
          );
        })}
      </View>

      {page && !page.reachedStart ? (
        <>
          <Button label={busy ? '読んでいます…' : 'もっと前を読む'} variant="secondary" disabled={busy} onPress={() => setPages((n) => n + 1)} />
          <Text style={[styles.hint, { color: t.colors.sub }]}>ブロック {page.from.toString()} まで読みました。</Text>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 28, padding: 20, gap: 6 },
  label: { fontSize: 14, fontWeight: '700', lineHeight: 20 },
  count: { fontSize: 44, lineHeight: 50 },
  unit: { fontSize: 20 },
  hint: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  center: { alignItems: 'center', justifyContent: 'center', minHeight: 120 },
  row: { minHeight: 84, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  amount: { fontSize: 20 },
  sub: { fontSize: 13, fontWeight: '700' },
  seq: { fontSize: 16 },
});
