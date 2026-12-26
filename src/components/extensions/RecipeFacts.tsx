// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { StyleSheet, Text, View } from 'react-native';
import { getAddress } from 'viem';

import { Icon, Pill } from '@/components/ui';
import { fixedOfStep } from '@/core/extensions/describe';
import type { Chosen, ContractRef, Recipe } from '@/core/extensions/recipe';
import { useTheme } from '@/theme';

import { readCall, RecipeOutline } from './RecipeOutline';

const VERIFIED: Record<ContractRef['verified'], { text: string; ok: boolean }> = {
  exact: { text: 'ソース公開済み（完全に一致）', ok: true },
  partial: { text: 'ソース公開済み（細部は未確認）', ok: false },
  fixture: { text: '開発用の見本', ok: false },
};

/**
 * What a recipe will do, read from the checked recipe itself (never from
 * what an AI said about it): its name, the contracts it calls and how
 * their source was checked, the input screens and the steps, a note when
 * it grants an allowance, and what it hands over that the owner does not
 * enter (addresses and values written in, addresses a contract answers).
 * Shown before registering (8-10) and for a registered one (8-11).
 */
export function RecipeFacts({ recipe, networkName, values = false, wording = 'register' }: { recipe: Recipe; networkName: string; values?: boolean; wording?: 'register' | 'kept' }) {
  const t = useTheme();
  // Every address the recipe itself hands to a function as a value, with the step and the parameter it goes into.
  // Listed whether or not its source is published: being published says nothing about who it is.
  // So is whoever an allowance is given to, unless a step of this recipe calls that same contract (allowing a
  // contract and then calling it is the ordinary pattern, and the note about allowances below covers it).
  // Taking an allowance back names nobody new.
  const called = new Set(recipe.steps.flatMap((s) => (s.kind === 'call' && 'address' in s.to ? [getAddress(s.to.address)] : [])));
  const fixed = recipe.steps.flatMap((s, i) =>
    fixedOfStep(s, recipe)
      .filter((f) => f.as === 'value' || (s.kind === 'approve' && 'input' in s.amount && f.chosen.kind === 'address' && !called.has(f.chosen.address)))
      .map((f) => ({
        ...f,
        step: i + 1,
        label: s.label ?? (s.kind === 'call' ? s.function.name : 'approve'),
        known: f.chosen.kind === 'address' ? recipe.contracts.find((c) => c.address === (f.chosen as { address: string }).address)?.name : undefined,
      })),
  );
  const reads = fixed.some((f) => f.chosen.kind === 'read' || f.chosen.kind === 'worked-out');
  const packed = fixed.some((f) => f.chosen.kind === 'worked-out');
  const grants = recipe.steps.some((s) => s.kind === 'approve' && 'input' in s.amount);
  // What each listed contract is there for: only a contract that is called, read, allowed to spend, or whose token
  // an amount is of can be on the list at all.
  const roles = (address: string) => {
    const is = (t: { address: string } | { input: string } | { native: true }) => 'address' in t && getAddress(t.address) === getAddress(address);
    const out: string[] = [];
    if (recipe.steps.some((s) => s.kind === 'call' && is(s.to))) out.push('呼び出す');
    if (recipe.values.some((v) => v.kind === 'read' && is(v.to))) out.push('読み取る');
    if (recipe.steps.some((s) => s.kind === 'approve' && is(s.spender))) out.push('使う許可の相手');
    if (recipe.steps.some((s) => s.kind === 'approve' && is(s.token)) || recipe.inputs.some((d) => d.kind === 'amount' && is(d.token))) out.push('額のトークン');
    return out;
  };
  const card = [styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }];
  return (
    <>
      <View style={card}>
        <Text style={[styles.name, { color: t.colors.ink }]}>{recipe.name}</Text>
        {recipe.description ? <Text style={[styles.text, { color: t.colors.sub }]}>{recipe.description}</Text> : null}
        <View style={styles.pills}>
          <Pill label={networkName} size="sm" />
        </View>
      </View>

      <View style={card}>
        <Text style={[styles.head, { color: t.colors.sub }]}>{recipe.contracts.length ? 'このレシピが使うコントラクト' : 'コントラクトは、実行のたびにあなたが選ぶトークンです'}</Text>
        {recipe.contracts.map((c) => {
          const v = VERIFIED[c.verified];
          return (
            <View key={c.address} style={{ gap: 4 }}>
              <View style={styles.contractHead}>
                <Text style={[styles.contractName, { color: t.colors.ink }]} numberOfLines={1}>
                  {c.name || 'コントラクト'}
                </Text>
                <View style={[styles.tag, { backgroundColor: v.ok ? t.colors.okSoft : t.colors.raise }]}>
                  <Text style={[styles.tagText, { color: v.ok ? t.colors.ok : t.colors.sub }]}>{v.text}</Text>
                </View>
              </View>
              <Text style={[t.type.num, styles.address, { color: t.colors.sub }]} selectable>
                {c.address}
              </Text>
              <Text style={[styles.small, { color: t.colors.sub }]}>役目：{roles(c.address).join('・') || '（使われていません）'}。名前は、ソースを公開した人が付けたものです。</Text>
              {c.verified === 'partial' ? (
                <Text style={[styles.small, { color: t.colors.sub }]}>
                  動いているものと公開ソースが、細かい所まで一致するとは確かめられていません。確認の画面に出る値の名前が、作った人のものと違うことがあります。
                </Text>
              ) : null}
              {c.implementation ? (
                <Text style={[styles.small, { color: t.colors.sub }]}>
                  プロキシです。中身は {c.implementation.slice(0, 6)} ・・ {c.implementation.slice(-4)} にあり、運営者が入れ替えられることがあります。
                </Text>
              ) : null}
            </View>
          );
        })}
      </View>

      <View style={card}>
        <RecipeOutline recipe={recipe} on="card" values={values} operands />
      </View>

      {grants ? (
        <View style={[styles.notice, { backgroundColor: t.colors.accentSoft }]}>
          <Icon name="shield" size={22} color={t.colors.accent} />
          <Text style={[styles.noticeText, { color: t.colors.accent }]}>
            トークンを使う許可を出す手順があります。許可する量は、実行のたびにあなたが入力した額までです。
          </Text>
        </View>
      ) : null}

      {fixed.length ? (
        <View style={[styles.notice, styles.column, { backgroundColor: t.colors.dangerSoft }]}>
          <View style={styles.noticeHead}>
            <Icon name="warning" size={22} color={t.colors.danger} />
            <Text style={[styles.noticeText, { color: t.colors.danger }]}>このレシピは、あなたが入力しないアドレスや値を使います</Text>
          </View>
          {fixed.map((f, i) => (
            <View key={i} style={{ gap: 2 }}>
              <Text style={[styles.small, { color: t.colors.danger }]}>
                手順 {f.step}（{f.label}）の {f.name}
                {f.known ? `　${f.known}` : ''}
              </Text>
              <ChosenText recipe={recipe} chosen={f.chosen} />
            </View>
          ))}
          <Text style={[styles.small, { color: t.colors.danger }]}>
            実行するたびに、これが値として使われます。受け取る相手や、あなたの資産を任せる相手になることがあります。
            {reads ? '読み取りの答えは、実行のたびにコントラクトが決めます。' : ''}
            {packed ? 'アドレスは、数の中に詰めて渡されることもあります。' : ''}
            あなたが入力するものではないので、心当たりがなければ、{wording === 'register' ? '登録しないでください' : 'このレシピを消してください'}。
          </Text>
        </View>
      ) : null}

      <Text style={[styles.small, { color: t.colors.sub }]}>名前、説明、入力や手順の名前は、AI が付けた言葉です。関数の名前と値、アドレスは、検査を通ったレシピそのものから出しています。</Text>
    </>
  );
}

/** One value the recipe decides, whole: an address, a number, bytes or text as written in, or the read whose answer it is. */
function ChosenText({ recipe, chosen }: { recipe: Recipe; chosen: Chosen }) {
  const t = useTheme();
  const value = (text: string) => (
    // Small enough to keep an address on one line: an address broken before its last character can be misread as ending earlier.
    <Text style={[t.type.num, styles.fixedAddress, { color: t.colors.ink }]} selectable>
      {text}
    </Text>
  );
  if (chosen.kind === 'address') return value(chosen.address);
  if (chosen.kind === 'text') return value(`"${chosen.value}"`);
  if (chosen.kind === 'read') {
    const v = recipe.values.find((x) => x.id === chosen.value);
    const what = v?.kind === 'read' ? readCall(recipe, v) : chosen.value;
    return (
      <Text style={[styles.small, { color: t.colors.ink }]} selectable>
        読み取り「{v?.label ?? chosen.value}」の答えのアドレス：{what}
      </Text>
    );
  }
  if (chosen.kind === 'worked-out') {
    // A number read, or worked out from a read or a large written-in number: it can carry an address (audit M18).
    const v = recipe.values.find((x) => x.id === chosen.value);
    return (
      <View style={{ gap: 2 }}>
        <Text style={[styles.small, { color: t.colors.ink }]} selectable>
          {v?.kind === 'read' ? `読み取り「${v.label ?? v.id}」の答えの数：${readCall(recipe, v)}` : `計算「${v?.label ?? chosen.value}」の答えの数（読み取りの答えや、書きこまれた大きな数から計算します）`}
        </Text>
        {chosen.addresses.map((a) => (
          <Text key={a} style={[styles.small, { color: t.colors.danger }]} selectable>
            この中に、アドレス {a} が入っています
          </Text>
        ))}
      </View>
    );
  }
  return (
    <View style={{ gap: 2 }}>
      {value(chosen.value)}
      {chosen.addresses.map((a) => (
        <Text key={a} style={[styles.small, { color: t.colors.danger }]} selectable>
          この中に、アドレス {a} が入っています
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 28, padding: 20, gap: 12 },
  name: { fontSize: 24, fontWeight: '800' },
  text: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
  pills: { flexDirection: 'row' },
  head: { fontSize: 13, fontWeight: '800' },
  contractHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  contractName: { flex: 1, fontSize: 18, fontWeight: '800' },
  tag: { height: 26, paddingHorizontal: 10, borderRadius: 13, justifyContent: 'center' },
  tagText: { fontSize: 12, fontWeight: '800' },
  address: { fontSize: 13, lineHeight: 20 },
  fixedAddress: { fontSize: 12, lineHeight: 18 },
  small: { fontSize: 13, fontWeight: '700', lineHeight: 20 },
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  column: { flexDirection: 'column' },
  noticeHead: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
});
