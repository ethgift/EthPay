// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { StyleSheet, Text, View } from 'react-native';

import { signatureOf, type InputKind, type Operand, type Recipe, type Target, type ValueDef } from '@/core/extensions/recipe';
import { useTheme } from '@/theme';

const KIND: Record<InputKind, string> = { number: '数字', text: '文字', token: 'トークンを選ぶ', amount: '額', address: 'アドレス' };
const OP: Record<Extract<ValueDef, { kind: 'calc' }>['op'], (a: string, b: string) => string> = {
  add: (a, b) => `${a} ＋ ${b}`,
  sub: (a, b) => `${a} − ${b}`,
  mul: (a, b) => `${a} × ${b}`,
  div: (a, b) => `${a} ÷ ${b}（切り捨て）`,
  min: (a, b) => `${a} と ${b} の小さいほう`,
  max: (a, b) => `${a} と ${b} の大きいほう`,
};

const short = (a: string) => `${a.slice(0, 6)} ・・ ${a.slice(-4)}`;

/** A span of seconds in the largest unit that divides it evenly. */
export function spanText(seconds: number): string {
  if (seconds % 86400 === 0) return `${seconds / 86400} 日`;
  if (seconds % 3600 === 0) return `${seconds / 3600} 時間`;
  if (seconds % 60 === 0) return `${seconds / 60} 分`;
  return `${seconds} 秒`;
}

/** A value used in a calculation, by the name the recipe gave it. */
function operandText(recipe: Recipe, o: Operand): string {
  if ('input' in o) return `「${recipe.inputs.find((d) => d.id === o.input)?.label ?? o.input}」`;
  if ('value' in o) return `「${recipe.values.find((v) => v.id === o.value)?.label ?? o.value}」`;
  if ('self' in o) return 'あなたのアドレス';
  if ('uint' in o) return o.uint;
  if ('int' in o) return o.int;
  if ('address' in o) return short(o.address);
  if ('bool' in o) return o.bool ? 'はい' : 'いいえ';
  if ('text' in o) return `"${o.text}"`;
  if ('bytes' in o) return o.bytes;
  return `（${o.list.map((x) => operandText(recipe, x)).join('、')}）`;
}

/** A value handed to a function, said in full: who supplies it, and (for what the recipe itself wrote in) exactly what it is. */
function suppliedBy(recipe: Recipe, o: Operand): { text: string; fixed: boolean } {
  if ('input' in o) return { text: `入力「${recipe.inputs.find((d) => d.id === o.input)?.label ?? o.input}」`, fixed: false };
  if ('value' in o) return { text: `読み取り・計算「${recipe.values.find((v) => v.id === o.value)?.label ?? o.value}」`, fixed: false };
  if ('self' in o) return { text: 'あなたのアドレス', fixed: false };
  if ('list' in o) {
    const parts = o.list.map((x) => suppliedBy(recipe, x));
    return { text: `（${parts.map((p) => p.text).join('、')}）`, fixed: parts.some((p) => p.fixed) };
  }
  // Written into the recipe: shown whole, never shortened.
  const text = 'uint' in o ? o.uint : 'int' in o ? o.int : 'address' in o ? o.address : 'bool' in o ? (o.bool ? 'はい（true）' : 'いいえ（false）') : 'text' in o ? `"${o.text}"` : o.bytes === '0x' ? '（なし）' : o.bytes;
  return { text, fixed: true };
}

/**
 * A read said with what it is asked: "MockBoard の ownerOf(uint256)
 * （tokenId: 7）". The arguments a recipe writes into a read decide its
 * answer, so they are shown whole.
 */
export function readCall(recipe: Recipe, v: Extract<ValueDef, { kind: 'read' }>): string {
  const where = 'address' in v.to ? recipe.contracts.find((c) => c.address.toLowerCase() === (v.to as { address: string }).address.toLowerCase())?.name || short(v.to.address) : '選んだトークン';
  const args = v.args.map((o, i) => `${v.function.inputs[i]?.name || `${i + 1}つ目`}: ${suppliedBy(recipe, o).text}`);
  return `${where} の ${signatureOf(v.function)}${args.length ? `（${args.join('、')}）` : ''}`;
}

/**
 * What a recipe is made of, at a glance: the input screens in the order
 * they will be asked, then the steps (which function of which contract).
 * With `values`, also what it reads and works out before the steps. With
 * `operands`, under each step every value it hands over, by parameter
 * name: who supplies it, and in full when the recipe itself wrote it in.
 * Built from the checked recipe, not from anything an AI said about it
 * (the names of the recipe, its inputs and its steps are the AI's words).
 */
export function RecipeOutline({ recipe, on = 'screen', values = false, operands = false }: { recipe: Recipe; on?: 'screen' | 'card'; values?: boolean; operands?: boolean }) {
  const t = useTheme();
  const chip = on === 'card' ? t.colors.bg : t.colors.raise;
  const nameOf = (address: string) => recipe.contracts.find((c) => c.address.toLowerCase() === address.toLowerCase())?.name || short(address);
  const whereOf = (target: Target) => ('address' in target ? nameOf(target.address) : '選んだトークン');
  const valueText = (v: ValueDef) => {
    if (v.kind === 'read') return `${readCall(recipe, v)} を読み取る`;
    if (v.kind === 'calc') return OP[v.op](operandText(recipe, v.a), operandText(recipe, v.b));
    return `いまから ${spanText(v.seconds)}後の時刻`;
  };
  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 8 }}>
        <Text style={[styles.head, { color: t.colors.sub }]}>{recipe.inputs.length ? '入力する画面（この順に出ます）' : '入力はありません'}</Text>
        {recipe.inputs.map((d, i) => (
          <View key={d.id} style={styles.row}>
            <View style={[styles.num, { backgroundColor: t.colors.accentSoft }]}>
              <Text style={[t.type.num, styles.numText, { color: t.colors.accent }]}>{i + 1}</Text>
            </View>
            <Text style={[styles.label, { color: t.colors.ink }]} numberOfLines={2}>
              {d.label}
            </Text>
            <View style={[styles.chip, { backgroundColor: chip }]}>
              <Text style={[styles.chipText, { color: t.colors.sub }]}>
                {KIND[d.kind]}
                {/* How a typed number is scaled is the recipe's own choice: shown here, before it is registered. */}
                {d.kind === 'number' && d.decimals ? `（入れた数に 10の${d.decimals}乗をかける）` : ''}
              </Text>
            </View>
          </View>
        ))}
      </View>
      {values && recipe.values.length ? (
        <View style={{ gap: 8 }}>
          <Text style={[styles.head, { color: t.colors.sub }]}>実行の前に、読み取る値・計算する値</Text>
          {recipe.values.map((v) => (
            <View key={v.id} style={{ gap: 1 }}>
              <Text style={[styles.label, styles.plain, { color: t.colors.ink }]} numberOfLines={2}>
                {v.label ?? v.id}
              </Text>
              <Text style={[t.type.num, styles.sub, { color: t.colors.sub }]}>{valueText(v)}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <View style={{ gap: 8 }}>
        <Text style={[styles.head, { color: t.colors.sub }]}>実行すること</Text>
        {recipe.steps.map((s, i) => {
          const takesBack = s.kind === 'approve' && !('input' in s.amount);
          // Every value the step hands over, by the function's own parameter names.
          const handed: { name: string; text: string; fixed: boolean }[] = !operands
            ? []
            : s.kind === 'approve'
              ? [
                  { name: 'spender', text: s.spender.address, fixed: true },
                  { name: 'amount', ...suppliedBy(recipe, s.amount) },
                ]
              : [
                  ...s.args.map((o, n) => ({ name: s.function.inputs[n]?.name || `${n + 1}つ目`, ...suppliedBy(recipe, o) })),
                  ...(s.value ? [{ name: '一緒に送る額（ネットワークの通貨）', ...suppliedBy(recipe, s.value) }] : []),
                ];
          return (
            <View key={i} style={{ gap: 6 }}>
              <View style={styles.row}>
                <View style={[styles.num, { backgroundColor: t.colors.raise }]}>
                  <Text style={[t.type.num, styles.numText, { color: t.colors.sub }]}>{i + 1}</Text>
                </View>
                <View style={{ flex: 1, gap: 1 }}>
                  <Text style={[styles.label, { color: t.colors.ink }]} numberOfLines={2}>
                    {s.label ?? (s.kind === 'approve' ? (takesBack ? '使う許可を取り消す' : '使う許可を出す') : s.function.name)}
                  </Text>
                  <Text style={[t.type.num, styles.sub, { color: t.colors.sub }]} numberOfLines={values || operands ? 3 : 1}>
                    {s.kind === 'approve'
                      ? `${whereOf(s.token)} の approve（${nameOf(s.spender.address)} ${takesBack ? 'への許可を 0 にもどす' : 'に、入力した額まで'}）`
                      : `${whereOf(s.to)} の ${signatureOf(s.function)}`}
                  </Text>
                </View>
              </View>
              {handed.map((h, n) => (
                <View key={n} style={styles.handed}>
                  <Text style={[styles.handedName, { color: t.colors.sub }]} numberOfLines={2}>
                    {h.name}
                  </Text>
                  <View style={{ flex: 1, gap: 1 }}>
                    {h.fixed ? <Text style={[styles.fixedTag, { color: t.colors.accent }]}>このレシピに書きこまれた値</Text> : null}
                    <Text style={[h.fixed ? t.type.num : null, styles.handedText, { color: t.colors.ink }]} selectable>
                      {h.text}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { fontSize: 13, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  num: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  numText: { fontSize: 14 },
  label: { flex: 1, fontSize: 16, fontWeight: '800', lineHeight: 22 },
  plain: { flex: 0 },
  handed: { flexDirection: 'row', gap: 10, paddingLeft: 42 },
  handedName: { width: 92, fontSize: 12, fontWeight: '800', lineHeight: 18 },
  handedText: { fontSize: 13, fontWeight: '700', lineHeight: 19 },
  fixedTag: { fontSize: 11, fontWeight: '800' },
  sub: { fontSize: 12, lineHeight: 18 },
  chip: { minHeight: 26, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 13, justifyContent: 'center', maxWidth: '55%' },
  chipText: { fontSize: 12, fontWeight: '800' },
});
