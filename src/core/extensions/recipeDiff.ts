// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { getAddress, type Address } from 'viem';

import { addressesIn, signatureOf, type AbiParam, type ContractRef, type Operand, type Recipe, type Step, type Target, type TokenRef, type ValueDef } from './recipe';

/**
 * 「AIと直す」: what a changed recipe does otherwise than the one it replaces (audit A2-L68, decision D150). Read from
 * the two checked recipes, never from what the AI said about them. Only what decides where money goes or what is
 * called is compared: the contracts, the steps (added, removed, put in another order), and every address and value
 * the recipe itself writes in, the coin sent with a call and the allowances, in full, and what a number typed is
 * multiplied by (audit A3-L18). Names and labels are the AI's
 * words: a change of them alone is no change here.
 */
export type DiffLine =
  | { kind: 'contract'; change: 'added' | 'removed'; name: string; address: Address }
  | { kind: 'step'; change: 'added' | 'removed'; step: number; label: string }
  /** The steps that are in both are in another order. */
  | { kind: 'order' }
  /** One thing written in, before and after (null: not there). `address`: an address is in either. */
  | { kind: 'value'; where: string; before: string | null; after: string | null; address: boolean };

/** `addresses`: how many of the lines change an address (asked to be ticked, and said in the confirmation). */
export type RecipeDiff = { lines: DiffLine[]; addresses: number };

/** One thing written in: `key` is what is compared, `text` what is shown (in full). */
type Fact = { key: string; text: string; addresses: Address[] };

const fact = (key: string, text: string, addresses: Address[] = []): Fact => ({ key, text, addresses });

/**
 * One place in a step or value: `at` is what places are matched by (an argument's index, never its name: two
 * parameters may have the same name, or none), `label` what is shown.
 */
type Place = { at: string; label: string; fact: Fact };
const place = (label: string, f: Fact, at = label): Place => ({ at, label, fact: f });

const INPUT_KIND: Record<Recipe['inputs'][number]['kind'], string> = { number: '数字', text: '文字', token: 'トークンを選ぶ', amount: '額', address: 'アドレス' };
const CALC: Record<Extract<ValueDef, { kind: 'calc' }>['op'], string> = { add: '足す', sub: '引く', mul: 'かける', div: 'わる（切り捨て）', min: '小さいほう', max: '大きいほう' };

const inputLabel = (r: Recipe, id: string) => r.inputs.find((d) => d.id === id)?.label ?? id;
const valueLabel = (r: Recipe, id: string) => {
  const v = r.values.find((x) => x.id === id);
  return v?.label ?? id;
};

/** An operand: by what it is, not by the AI's names for it (an input or value is compared by its id). */
function operandFacts(r: Recipe, o: Operand, label: string, at = label): Place[] {
  if ('list' in o) return o.list.length ? o.list.flatMap((x, i) => operandFacts(r, x, `${label}[${i + 1}]`, `${at}[${i}]`)) : [place(label, fact('list:', '（空）'), at)];
  const one = (f: Fact) => [place(label, f, at)];
  if ('input' in o) return one(fact(`input:${o.input}`, `入力「${inputLabel(r, o.input)}」`));
  if ('value' in o) return one(fact(`value:${o.value}`, `読み取り・計算「${valueLabel(r, o.value)}」`));
  if ('self' in o) return one(fact('self', 'あなたのアドレス'));
  if ('address' in o) {
    const a = getAddress(o.address);
    return one(fact(`address:${a}`, a, [a]));
  }
  if ('uint' in o) return one(fact(`uint:${o.uint}`, o.uint, addressesIn(o)));
  if ('int' in o) return one(fact(`int:${o.int}`, o.int, addressesIn(o)));
  if ('bool' in o) return one(fact(`bool:${o.bool}`, o.bool ? 'はい（true）' : 'いいえ（false）'));
  if ('text' in o) return one(fact(`text:${o.text}`, `"${o.text}"`));
  return one(fact(`bytes:${o.bytes.toLowerCase()}`, o.bytes === '0x' ? '（なし）' : o.bytes, addressesIn(o)));
}

function targetFact(r: Recipe, t: Target): Fact {
  if ('input' in t) return fact(`input:${t.input}`, `入力「${inputLabel(r, t.input)}」で選ぶトークン`);
  const a = getAddress(t.address);
  return fact(`address:${a}`, a, [a]);
}

function tokenRefFact(r: Recipe, t: TokenRef): Fact {
  if ('native' in t) return fact('native', 'ネットワークのコイン');
  return targetFact(r, t);
}

const argName = (params: AbiParam[], i: number) => params[i]?.name || `${i + 1}つ目`;
/** The arguments of a call or a read, placed by index and shown by name. */
const argFacts = (r: Recipe, args: readonly Operand[], params: AbiParam[]) => args.flatMap((o, i) => operandFacts(r, o, argName(params, i), `#${i}`));

/** What a step writes in, by where it is in the step. */
function stepFacts(r: Recipe, s: Step): Place[] {
  if (s.kind === 'approve') {
    const spender = getAddress(s.spender.address);
    return [
      place('トークン', targetFact(r, s.token)),
      place('使う許可の相手', fact(`address:${spender}`, spender, [spender])),
      place('許可する量', 'input' in s.amount ? fact(`input:${s.amount.input}`, `入力「${inputLabel(r, s.amount.input)}」の額`) : fact('uint:0', '0（許可を取り消す）')),
    ];
  }
  return [
    place('呼び出す先', targetFact(r, s.to)),
    place('関数', fact(`fn:${signatureOf(s.function)}:${s.function.stateMutability}`, signatureOf(s.function))),
    ...argFacts(r, s.args, s.function.inputs),
    ...(s.value ? operandFacts(r, s.value, '一緒に送るコイン') : [place('一緒に送るコイン', fact('none', 'なし'))]),
  ];
}

/** What a value worked out before the steps writes in. */
function valueFacts(r: Recipe, v: ValueDef): Place[] {
  if (v.kind === 'read') {
    return [
      place('読む先', targetFact(r, v.to)),
      place('関数', fact(`fn:${signatureOf(v.function)}`, signatureOf(v.function))),
      ...argFacts(r, v.args, v.function.inputs),
      place('答えの何番目', fact(`out:${v.output ?? 0}`, `${(v.output ?? 0) + 1} つ目`)),
    ];
  }
  if (v.kind === 'calc') return [place('計算', fact(`op:${v.op}`, CALC[v.op])), ...operandFacts(r, v.a, '1つ目'), ...operandFacts(r, v.b, '2つ目')];
  return [place('足す秒数', fact(`seconds:${v.seconds}`, `${v.seconds} 秒`))];
}

/**
 * What a recipe's inputs fix: the token an amount is of, and what a number typed is multiplied by (its decimals: the
 * same "5" is 1000 times as much at 21 as at 18, audit A3-L18).
 */
function inputFacts(r: Recipe, id: string): Place[] {
  const d = r.inputs.find((x) => x.id === id);
  if (!d) return [];
  const scale = (n: number) => place('倍率', fact(`dec:${n}`, `10の${n}乗`));
  return [
    place('種類', fact(`kind:${d.kind}`, INPUT_KIND[d.kind])),
    ...(d.kind === 'amount' ? [place('額のトークン', tokenRefFact(r, d.token))] : []),
    ...(d.kind === 'number' ? [scale(d.decimals ?? 0)] : []),
  ];
}

/** Compares two lists of facts by place: a line for each that differs, named as the new recipe names it. */
function compare(where: (label: string) => string, before: Place[], after: Place[]): DiffLine[] {
  const old = new Map(before.map((p) => [p.at, p]));
  const now = new Map(after.map((p) => [p.at, p]));
  const places = [...new Set([...before.map((p) => p.at), ...after.map((p) => p.at)])];
  return places.flatMap((at): DiffLine[] => {
    const b = old.get(at);
    const a = now.get(at);
    if (b && a && b.fact.key === a.fact.key) return [];
    const label = (a ?? b)!.label;
    return [{ kind: 'value', where: where(label), before: b?.fact.text ?? null, after: a?.fact.text ?? null, address: !!(b?.fact.addresses.length || a?.fact.addresses.length) }];
  });
}

const stepKey = (s: Step) => (s.kind === 'approve' ? 'approve' : `call:${s.function.name}`);
const stepLabel = (s: Step) => s.label ?? (s.kind === 'call' ? s.function.name : 'approve');

const contractKey = (c: ContractRef) => getAddress(c.address);

export function diffRecipes(before: Recipe, after: Recipe): RecipeDiff {
  const lines: DiffLine[] = [];

  // The contracts it uses: added and removed, and a proxy whose implementation is another.
  const old = new Map(before.contracts.map((c) => [contractKey(c), c]));
  const now = new Map(after.contracts.map((c) => [contractKey(c), c]));
  for (const [a, c] of now) if (!old.has(a)) lines.push({ kind: 'contract', change: 'added', name: c.name, address: a });
  for (const [a, c] of old) if (!now.has(a)) lines.push({ kind: 'contract', change: 'removed', name: c.name, address: a });
  for (const [a, c] of now) {
    const was = old.get(a);
    if (!was) continue;
    const impl = (x: ContractRef) => (x.implementation ? [place('中身（プロキシ）', fact(`address:${getAddress(x.implementation)}`, getAddress(x.implementation), [getAddress(x.implementation)]))] : []);
    lines.push(...compare((label) => `コントラクト「${c.name || a}」の ${label}`, impl(was), impl(c)));
  }

  // The steps: each new one is matched to the first unmatched old one of the same kind and function.
  const used = new Set<number>();
  const pairs: [number, number][] = [];
  after.steps.forEach((s, j) => {
    const i = before.steps.findIndex((o, k) => !used.has(k) && stepKey(o) === stepKey(s));
    if (i < 0) return;
    used.add(i);
    pairs.push([i, j]);
  });
  before.steps.forEach((s, i) => {
    if (!used.has(i)) lines.push({ kind: 'step', change: 'removed', step: i + 1, label: stepLabel(s) }, ...compare((label) => `消す手順 ${i + 1}（${stepLabel(s)}）の ${label}`, stepFacts(before, s), []));
  });
  after.steps.forEach((s, j) => {
    if (!pairs.some(([, b]) => b === j)) lines.push({ kind: 'step', change: 'added', step: j + 1, label: stepLabel(s) }, ...compare((label) => `足す手順 ${j + 1}（${stepLabel(s)}）の ${label}`, [], stepFacts(after, s)));
  });
  if (pairs.some(([i], n) => n > 0 && i < pairs[n - 1][0])) lines.push({ kind: 'order' });
  for (const [i, j] of pairs) {
    const s = after.steps[j];
    lines.push(...compare((label) => `手順 ${j + 1}（${stepLabel(s)}）の ${label}`, stepFacts(before, before.steps[i]), stepFacts(after, s)));
  }

  // What is read and worked out before the steps, by id.
  const ids = [...new Set([...before.values.map((v) => v.id), ...after.values.map((v) => v.id)])];
  for (const id of ids) {
    const b = before.values.find((v) => v.id === id);
    const a = after.values.find((v) => v.id === id);
    const name = valueLabel(a ? after : before, id);
    lines.push(...compare((label) => `読み取り・計算「${name}」の ${label}`, b ? valueFacts(before, b) : [], a ? valueFacts(after, a) : []));
  }

  // The token an amount typed by the owner is of, and what a number typed is multiplied by, by input id.
  const inputs = [...new Set([...before.inputs.map((d) => d.id), ...after.inputs.map((d) => d.id)])];
  for (const id of inputs) {
    if (!before.inputs.some((d) => d.id === id) || !after.inputs.some((d) => d.id === id)) continue;
    lines.push(...compare((label) => `入力「${inputLabel(after, id)}」の ${label}`, inputFacts(before, id), inputFacts(after, id)));
  }

  return { lines, addresses: lines.filter((l) => l.kind === 'value' && l.address).length };
}
