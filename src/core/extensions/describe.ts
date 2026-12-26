// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { decodeFunctionData, getAddress, type Abi, type Address } from 'viem';

import { formatAmount, toDecimalString } from '@/core/tokens/amount';

import {
  addressesIn,
  chosenIn,
  chosenNumbers,
  holdsAddressAsNumber,
  innerParam,
  lowAddress,
  signatureOf,
  signsApart,
  speaksOfSecrets,
  valueUnits,
  withoutHiddenCharacters,
  withoutVariationSelectors,
  type AbiParam,
  type Chosen,
  type ContractRef,
  type Operand,
  type Recipe,
  type Step,
  type TokenRef,
} from './recipe';
import type { BuiltStep, CallValue, InputValue, ShownValue } from './run';
import type { AssetChange, Simulation, StepOutcome } from './simulate';

/**
 * A recipe's step said in plain words, for the confirmation sheet
 * (docs/AI_EXTENSIONS.md: レシピは関数の形を知っているので、確認シートに
 * 関数の名前と値を読める形で出せる). What is shown comes from the built
 * transaction and the recipe's own ABI, never from text an AI wrote.
 */
export type ViewContext = {
  /**
   * The symbol and decimals of a token, when known. `null` asks about the
   * network's own coin. `listed: false`: the wallet does not list this
   * token, and the symbol is only what its contract says about itself.
   */
  token(address: Address | null): TokenName | null;
  /** A name the owner knows an address by (the address book, their own accounts). */
  nameOf(address: Address): string | null;
  /** Unix seconds → a time of day, in the phone's own time zone. */
  time(seconds: bigint): string;
};

export type TokenName = { symbol: string; decimals: number; listed?: boolean };

/** How far the contract a step calls can be trusted to be what it says. */
export type Standing = ContractRef['verified'] | 'token' | 'unknown';

export type StepView = {
  /** 1-based place among the steps, and how many there are. */
  step: [number, number];
  label: string | null;
  contract: { address: Address; name: string | null; standing: Standing };
  functionName: string;
  signature: string;
  args: ArgView[];
  /**
   * Numbers that are shown above as an amount of something (with a symbol
   * and a decimal point), again as the bare whole numbers the call carries.
   */
  raw: { name: string; text: string }[];
  /** Everything this step carries that the extension decides, not the owner (see `Fixed`): the sheet warns about it every time. */
  fixed: Fixed[];
  /** For an allowance: who gets it, by the name its source was published under (else its short address). */
  allowanceTo: string | null;
  /** The network's own coin sent with the call, said as an amount; null when none is. */
  value: string | null;
  values: { label: string; text: string }[];
};

/**
 * Where a value handed to a function came from. `fixed`: written into the
 * recipe, the same on every run. `read-address`: an address a contract
 * answered to a read. `chosen-number`: a number read or worked out that
 * carries an address in it (audit M18). `mixed`: a list or struct holding
 * any of these beside what the owner supplied.
 */
export type Origin = 'typed' | 'worked-out' | 'self' | 'fixed' | 'read-address' | 'chosen-number' | 'mixed';

export type ArgView = {
  name: string;
  text: string;
  origin: Origin;
  /** Addresses inside this value that the owner did not supply (written in, or answered by a read), in full. */
  addresses: Address[];
  /** An address value in full, whoever supplied it (the row itself shows it shortened, by name where it has one). */
  full?: Address;
};

/**
 * Something a step carries that the extension decides: who gets an
 * allowance, or (see `Chosen`) a value of the call that is or could hold an
 * address. `name` is the function's parameter it goes into.
 */
export type Fixed = { as: 'spender' | 'value'; name: string; chosen: Chosen };

export const shortAddress = (a: string) => `${a.slice(0, 6)} ・・ ${a.slice(-4)}`;

/**
 * Where an operand comes from, and the addresses in it the owner did not
 * supply: written in (also packed into bytes or a number), or, with the
 * value the step was built with, an address a read answered.
 */
function originOf(op: Operand, param: AbiParam | null = null, value?: CallValue): { origin: Origin; addresses: Address[] } {
  if ('input' in op) return { origin: 'typed', addresses: [] };
  if ('value' in op) {
    if (param?.type === 'address') return { origin: 'read-address', addresses: typeof value === 'string' ? [getAddress(value)] : [] };
    // A number that carries an address, where a contract can take one packed into a number (audit M18).
    const carried = holdsAddressAsNumber(param) && typeof value === 'bigint' ? lowAddress(asWord(value)) : [];
    return carried.length ? { origin: 'chosen-number', addresses: carried } : { origin: 'worked-out', addresses: [] };
  }
  if ('self' in op) return { origin: 'self', addresses: [] };
  if ('list' in op) {
    const parts = op.list.map((item, i) => originOf(item, innerParam(param, i), Array.isArray(value) ? value[i] : undefined));
    const kinds = new Set(parts.map((p) => p.origin));
    const notOwners = kinds.has('fixed') || kinds.has('read-address') || kinds.has('chosen-number') || kinds.has('mixed');
    const origin: Origin = !parts.length ? 'fixed' : kinds.size === 1 ? parts[0].origin : notOwners ? 'mixed' : kinds.has('worked-out') ? 'worked-out' : 'typed';
    return { origin, addresses: parts.flatMap((p) => p.addresses) };
  }
  return { origin: 'fixed', addresses: addressesIn(op) };
}

/**
 * What a step carries that the extension decides (see `Fixed`): the
 * spender of an allowance, and what `chosenIn` finds among a call's values,
 * following each worked-out value back to what it comes from. Said of the
 * recipe, before anything is read: shown before registering.
 */
export function fixedOfStep(step: Step, recipe: Pick<Recipe, 'values'>): Fixed[] {
  if (step.kind === 'approve') return [{ as: 'spender', name: 'spender', chosen: { kind: 'address', address: getAddress(step.spender.address) } }];
  const chosen = chosenNumbers(recipe.values);
  return [...fixedOfArgs(step, chosen), ...fixedOfCoin(step, chosen)];
}

const fixedOfArgs = (step: Extract<Step, { kind: 'call' }>, chosen: ReadonlyMap<string, Address[]>): Fixed[] =>
  step.args.flatMap((op, i) => chosenIn(op, step.function.inputs[i] ?? null, chosen).map((c): Fixed => ({ as: 'value', name: paramName(step, i), chosen: c })));

/**
 * The coin sent with the call: a recipe can only send what the owner typed for it (or nothing), but whatever else
 * a stored or changed recipe might carry there is said too (audit L15).
 */
const fixedOfCoin = (step: Extract<Step, { kind: 'call' }>, chosen: ReadonlyMap<string, Address[]>): Fixed[] =>
  step.value ? sentWith(step.value, chosen).map((c): Fixed => ({ as: 'value', name: '送る額', chosen: c })) : [];

/** What of the coin sent with a call the owner did not type: any number at all that is not their own amount, or zero. */
function sentWith(op: Operand, chosen: ReadonlyMap<string, Address[]>): Chosen[] {
  if ('input' in op || ('uint' in op && op.uint === '0')) return [];
  if ('uint' in op) return [{ kind: 'number', value: op.uint, addresses: lowAddress(BigInt(op.uint)) }];
  if ('value' in op) return [{ kind: 'worked-out', value: op.value, addresses: chosen.get(op.value) ?? [] }];
  return chosenIn(op, { name: 'value', type: 'uint256' }, chosen);
}

/** A number as the 32-byte word it is sent as (a negative one in two's complement, whose low bits can carry an address too). */
const asWord = (v: bigint) => (v < 0n ? v + 2n ** 256n : v);

const paramName = (step: Extract<Step, { kind: 'call' }>, i: number) => step.function.inputs[i]?.name || `${i + 1}つ目`;

/** A decoded value as a list of its items: an array as it is, a struct (decoded by field names) in the order of its fields. */
function itemsOf(v: unknown, param: AbiParam | null): unknown[] {
  if (Array.isArray(v)) return v;
  if (param?.type === 'tuple' && v && typeof v === 'object') return (param.components ?? []).map((c) => (v as Record<string, unknown>)[c.name]);
  return [];
}

/**
 * What a built step carries that the extension decides, read from the
 * transaction's own bytes (audit M18): everything `fixedOfStep` says,
 * except that a worked-out number counts by what it now is. Any number
 * read or worked out (whatever from, and however) that goes where an
 * address fits packed into a number, and that does carry an address, is
 * listed with that address; one that does not is an ordinary number. This
 * is what the confirmation sheet warns about and what decides that Face ID
 * or the PIN is asked for every time. Throws when the bytes cannot be read
 * back (the step is then not shown).
 */
export function fixedOfBuilt(recipe: Recipe, built: BuiltStep): Fixed[] {
  const step = recipe.steps[built.index];
  if (step.kind !== 'call') return fixedOfStep(step, recipe);
  const chosen = chosenNumbers(recipe.values);
  const fixed = [...fixedOfArgs(step, chosen).filter((f) => f.chosen.kind !== 'worked-out'), ...fixedOfCoin(step, chosen)];
  const { args } = decodeFunctionData({ abi: [step.function] as Abi, data: built.tx.data! });
  const found: Fixed[] = [];
  const walk = (op: Operand, param: AbiParam | null, v: unknown, name: string) => {
    if ('list' in op) return op.list.forEach((item, i) => walk(item, innerParam(param, i), itemsOf(v, param)[i], name));
    if (!('value' in op) || !holdsAddressAsNumber(param)) return;
    if (typeof v !== 'bigint') throw new Error('Not the number the step was built with.');
    const addresses = lowAddress(asWord(v));
    if (addresses.length) found.push({ as: 'value', name, chosen: { kind: 'worked-out', value: op.value, addresses } });
  };
  step.args.forEach((op, i) => walk(op, step.function.inputs[i] ?? null, (args ?? [])[i], paramName(step, i)));
  return [...fixed, ...found];
}

const group = (v: bigint) => v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** A symbol a contract reports about itself: kept short, with nothing unseen in it. */
const cleanSymbol = (s: string) => Array.from(s.replace(/[^\x21-\x7e\u3040-\u30ff\u4e00-\u9fff]/g, '')).slice(0, 12).join('') || '?';

/**
 * A number as an amount of a token. A token the wallet lists is said by
 * its symbol. Any other can call itself anything (also the name of another
 * token), so its own symbol is shown together with its address.
 */
function amountOf(v: bigint, token: TokenName | null, address?: Address | null): string {
  if (!token) return group(v);
  if (token.listed === false && address) return `${formatAmount(v, token.decimals, 8)}（${shortAddress(address)} のトークン。自称「${cleanSymbol(token.symbol)}」）`;
  return `${formatAmount(v, token.decimals, 8)} ${token.symbol}`;
}

function addressText(recipe: Recipe, a: string, self: Address, ctx: ViewContext): string {
  const address = getAddress(a);
  if (address === getAddress(self)) return `あなた（${shortAddress(address)}）`;
  // A name the owner gave comes first; then the name the contract was published under.
  const name = ctx.nameOf(address) ?? (recipe.contracts.find((c) => c.address.toLowerCase() === address.toLowerCase())?.name || null);
  return name ? `${name}（${shortAddress(address)}）` : shortAddress(address);
}

const inner = innerParam;

/** What `valueText` needs to know about the call the value goes into. */
type Into = { recipe: Recipe; self: Address; inputs: Record<string, InputValue>; ctx: ViewContext; /** The contract being called, and the function. */ to: Address; signature: string };

/** The standard functions of a token in which an amount is, by the standard, an amount of that very token. */
const OWN_AMOUNT = new Set(['transfer(address,uint256)', 'transferFrom(address,address,uint256)', 'approve(address,uint256)']);

/**
 * An amount of a token, as it goes into a call. When the token is the very
 * contract being called and the function is its own standard one (sending
 * it, allowing it), that is the whole story. Anywhere else (another
 * contract, or another function of the token's own contract, such as a
 * vault's deposit, which takes an amount of something else) what is made
 * of the number is the contract's own business, so the bare number is
 * shown with it.
 */
function amountInto(v: bigint, token: Address | null, into: Into): string {
  const text = amountOf(v, into.ctx.token(token), token);
  const same = token !== null && token.toLowerCase() === into.to.toLowerCase() && OWN_AMOUNT.has(into.signature);
  return same || text === group(v) ? text : `${text}（送る数 ${group(v)}）`;
}

/**
 * One value as text. The function's own parameter says what kind of thing
 * it is (also inside lists and structs, whose fields are named): only an
 * `address` is shown as an address, text stays text. Where it came from
 * says how the owner entered or expects it.
 */
function valueText(v: CallValue, param: AbiParam | null, source: Operand | null, into: Into): string {
  const { recipe, self, inputs, ctx } = into;
  if (Array.isArray(v)) {
    const items = source && 'list' in source ? source.list : [];
    const fields = param?.type === 'tuple' ? (param.components ?? []) : null;
    const parts = v.map((x, i) => `${fields?.[i]?.name ? `${fields[i].name}: ` : ''}${valueText(x, inner(param, i), items[i] ?? null, into)}`);
    return fields ? `{ ${parts.join(', ')} }` : `[${parts.join(', ')}]`;
  }
  if (typeof v === 'boolean') return v ? 'はい' : 'いいえ';
  if (typeof v === 'bigint') {
    if (source && 'input' in source) {
      const def = recipe.inputs.find((d) => d.id === source.input);
      const typed = def ? inputs[def.id] : undefined;
      // An amount is said with the symbol and decimals of the token it was entered for.
      if (def?.kind === 'amount') return typed?.kind === 'amount' ? amountInto(v, typed.token, into) : group(v);
      // A number is shown as it was typed; when the recipe scales what is typed, the number really sent is shown with it.
      if (def?.kind === 'number') return def.decimals ? `${toDecimalString(v, def.decimals)}（送る数 ${group(v)}）` : group(v);
    }
    if (source && 'value' in source) return workedOutText(recipe, source.value, v, inputs, ctx, into);
    return group(v);
  }
  const type = param?.type ?? '';
  if (type === 'address') return addressText(recipe, v, self, ctx);
  // Fixed bytes are shown whole: a recipient or an id may be packed inside.
  if (type.startsWith('bytes')) return v === '0x' ? '（なし）' : v;
  const chars = Array.from(v);
  return chars.length > 200 ? `${chars.slice(0, 200).join('')}…（全 ${chars.length} 文字）` : v;
}

/** The token a reference stands for in this run; undefined when it cannot be told (a picked token that was not picked). */
function tokenOfRef(ref: TokenRef, inputs: Record<string, InputValue>): Address | null | undefined {
  if ('native' in ref) return null;
  if ('address' in ref) return ref.address;
  const picked = inputs[ref.input];
  return picked?.kind === 'token' ? picked.address : undefined;
}

/**
 * A number the recipe read or worked out: a deadline as a time; an amount
 * with its token where the app itself can tell which token it is an amount
 * of (a balance read from that token, say); anything else as the plain
 * number it is. The recipe has no say in how it reads.
 */
function workedOutText(recipe: Recipe, id: string, v: bigint, inputs: Record<string, InputValue>, ctx: ViewContext, into?: Into): string {
  const def = recipe.values.find((d) => d.id === id);
  if (def?.kind === 'deadline') return `${ctx.time(v)} まで`;
  const unit = valueUnits(recipe).get(id);
  if (unit) {
    const token = tokenOfRef(unit, inputs);
    if (token !== undefined) return into ? amountInto(v, token, into) : amountOf(v, ctx.token(token), token);
  }
  return group(v);
}

function standingOf(recipe: Recipe, step: BuiltStep): Standing {
  const s = recipe.steps[step.index];
  const target = s.kind === 'approve' ? s.token : s.to;
  // A token the owner picked from their own list: the wallet already knows it.
  if ('input' in target) return 'token';
  return recipe.contracts.find((c) => c.address.toLowerCase() === step.to.toLowerCase())?.verified ?? 'unknown';
}

/** The standard token functions whose amount is, by the standard, an amount of the very token being called: where the amount sits. */
const TOKEN_AMOUNT_AT: Record<string, number> = { 'transfer(address,uint256)': 1, 'transferFrom(address,address,uint256)': 2 };

export function describeStep(recipe: Recipe, step: BuiltStep, self: Address, inputs: Record<string, InputValue>, ctx: ViewContext): StepView {
  const contractName = recipe.contracts.find((c) => c.address.toLowerCase() === step.to.toLowerCase())?.name || ctx.token(step.to)?.symbol || null;
  const native = ctx.token(null);
  const spender = step.kind === 'approve' ? String(step.args[0].value) : null;
  const spenderName = spender ? (ctx.nameOf(getAddress(spender)) ?? (recipe.contracts.find((c) => c.address.toLowerCase() === spender.toLowerCase())?.name || null)) : null;
  const signature = signatureOf(step.function);
  // An allowance's amount is of the token being allowed, and a token send's amount is of the token being sent: the
  // unit is taken from where the number is used, not from what the recipe says about the number.
  const ofTarget = step.kind === 'approve' ? 1 : (TOKEN_AMOUNT_AT[signature] ?? -1);
  const into: Into = { recipe, self, inputs, ctx, to: step.to, signature };
  const args = step.args.map((a, i): ArgView => ({
    name: a.name || `${i + 1}つ目`,
    text: i === ofTarget && typeof a.value === 'bigint' ? amountOf(a.value, ctx.token(step.to), step.to) : valueText(a.value, step.function.inputs[i] ?? null, a.source, into),
    ...originOf(a.source, step.function.inputs[i] ?? null, a.value),
    ...(step.function.inputs[i]?.type === 'address' && typeof a.value === 'string' ? { full: getAddress(a.value) } : null),
  }));
  // The bare number of every top-level amount that does not already carry it on its face.
  const raw = step.args.flatMap((a, i) =>
    typeof a.value === 'bigint' && args[i].text !== group(a.value) && !args[i].text.includes('（送る数 ') && !('value' in a.source && recipe.values.find((d) => d.id === (a.source as { value: string }).value)?.kind === 'deadline')
      ? [{ name: args[i].name, text: a.value.toString() }]
      : [],
  );
  return {
    step: [step.index + 1, recipe.steps.length],
    label: step.label ?? null,
    contract: { address: step.to, name: contractName, standing: standingOf(recipe, step) },
    functionName: step.function.name,
    signature,
    args,
    raw,
    fixed: fixedOfBuilt(recipe, step),
    allowanceTo: spender ? (spenderName ?? shortAddress(spender)) : null,
    value: step.value > 0n ? amountOf(step.value, native ?? { symbol: '', decimals: 18 }).trim() : null,
    values: step.values.filter((v) => v.label).map((v) => ({ label: v.label!, text: shownValueText(recipe, v, self, inputs, ctx) })),
  };
}

export function shownValueText(recipe: Recipe, v: ShownValue, self: Address, inputs: Record<string, InputValue>, ctx: ViewContext): string {
  if (typeof v.value === 'bigint') return workedOutText(recipe, v.id, v.value, inputs, ctx);
  if (typeof v.value === 'boolean') return v.value ? 'はい' : 'いいえ';
  return addressText(recipe, v.value, self, ctx);
}

export type ChangeLine = { text: string; known: boolean };

/**
 * One asset change as an amount: "100 JPYC". A token the wallet lists is
 * said by its symbol. Any other is not known, whatever it calls itself (a
 * token can name itself after another one): its own name is shown together
 * with its address, and the line is marked.
 */
function changeText(c: AssetChange, ctx: ViewContext): ChangeLine {
  const abs = c.diff < 0n ? -c.diff : c.diff;
  const named = ctx.token(c.token) ?? (c.token && c.symbol && c.decimals !== null ? { symbol: c.symbol, decimals: c.decimals, listed: false } : null);
  if (!named) return { text: `${group(abs)}（${c.token ? shortAddress(c.token) : '?'}）`, known: false };
  // The network's own coin is always known; a token only when the wallet lists it.
  const known = c.token === null || named.listed !== false;
  return { text: amountOf(abs, known ? named : { ...named, listed: false }, c.token), known };
}

export type SimulationView =
  /** Tried in full: what leaves and what arrives (both may be empty: nothing moves). */
  | { kind: 'moves'; out: ChangeLine[]; in: ChangeLine[] }
  /** It would fail. `step`: which of the steps tried together (0 for the first; left out when a step was tried on its own). */
  /**
   * `reason`: what is shown for the failure. With `said`, they are the contract's own words (Error(string)), cleaned
   * and cut at 60 characters: shown outside the app's red box and named as not the app's (decision D149). Without it,
   * the app's own reading (a panic's meaning, or "error 0x…"), shown inside. `code`: the kind of error (0x…), shown
   * alone on the review screen before registering, where the contract's words are not shown (D149).
   */
  | { kind: 'fails'; reason: string | null; said?: true; code?: string; step?: number }
  /** Only "it would not fail" is known; what moves is not. `firstOnly`: of several steps, only the first could be tried. */
  | { kind: 'unknown-moves'; firstOnly?: true }
  /** Nothing could be tried. */
  | { kind: 'untried' };

/** The kind of error whose data is the contract's own words (Error(string)). */
const STRING_CODE = '0x08c379a0';
/** Shown in place of a contract's words that are not shown: the kind of error (Error(string)), as for any error the app cannot read. */
const STRING_ERROR = `error ${STRING_CODE}`;
/** How much of a contract's words is shown, in characters (decision D149). */
const SAID_MAX = 60;
/**
 * What may stand between the parts of the app's name, in the words as they are compared (see `folded`): white space,
 * ".", "_" and "-"; the middle dots and bullets U+00B7, U+2022, U+2023, U+2027, U+2043, U+2219, U+22C5, U+25E6, U+2E31,
 * U+30FB and U+A78F; the hyphens and dashes U+2010 to U+2015, U+058A, U+05BE, U+1806, U+2E3A and U+2E3B; and the minus
 * sign U+2212. Also whatever NFKC turns into one of these (U+FF65, U+FF0D, U+FE63, U+0387 and the like). No other
 * look-alike is covered (audit A2-L67 review, round 3).
 */
const NAME_MARK = '[\\s._\\u00b7\\u2022\\u2023\\u2027\\u2043\\u2219\\u22c5\\u25e6\\u2e31\\u30fb\\ua78f\\u2010-\\u2015\\u058a\\u05be\\u1806\\u2e3a\\u2e3b\\u2212-]';
/**
 * The long vowel of イーサペイ (U+30FC), or what is drawn like it: the kanji 一 (U+4E00), the box lines U+2500 and U+2501,
 * the hyphens and dashes U+2010 to U+2015, the minus sign U+2212 and "-". Also whatever NFKC turns into one of these
 * (U+FF70, U+FF0D and the like). No other dash is covered.
 */
const LONG_VOWEL = '[\\u30fc\\u4e00\\u2500\\u2501\\u2010-\\u2015\\u2212-]';
/**
 * The app's own name, also in katakana or with a space or a mark between its parts. Set apart by anything but a
 * letter: "EthPay_" and "EthPay2" too, not "ETH payment".
 */
const APP_NAME = new RegExp(`(?:^|[^a-z])eth${NAME_MARK}?pay(?![a-z])|い${LONG_VOWEL}さ${NAME_MARK}?ぺい`);
/** A link: a scheme, "www.", or a host name with a common ending. */
const LINK = /[a-z][a-z0-9+.-]*:\/\/|www\.|[a-z0-9-]+\.(?:com|net|org|io|app|dev|xyz|site|online|link|info|top|live|eth|limo|jp)(?![a-z0-9])/;
/**
 * Words as they are compared: in half-width small letters, katakana as hiragana, and the ideographic full stop as a dot
 * (a browser takes "example。com" for example.com).
 */
function folded(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/。/g, '.');
}

/** Whether words speak of the wallet's secrets, name the app or carry a link. */
function soundsLikeTheApp(text: string): boolean {
  const bare = withoutVariationSelectors(text);
  // ℠, ℡ and ™ are read both ways (audit A2-L67 review). As the letters they become, as a browser reads them in a
  // host: "evil™.com" is eviltm.com. And as a space, a mark set apart from the word before it: "EthPay™". Words without
  // them are read once. speaksOfSecrets reads the words of secrets itself, without variation selectors and both ways,
  // "seed™ phrase" (round 4). It is given the text as it came, so it takes the selectors out once, as here: a
  // second pass could take out one that the first made by joining two halves of a character (round 5).
  const apart = signsApart(bare);
  const readings = apart === bare ? [bare] : [bare, apart];
  return speaksOfSecrets(text) || readings.map((r) => folded(r)).some((f) => APP_NAME.test(f) || LINK.test(f));
}

/**
 * What a contract said when a call failed, made fit to show under the app's red box, named as the contract's (audit
 * A2-L67, decision D149). The words are the contract's, written by whoever wrote it: they are put on one line (line
 * breaks and runs of spaces become one space), cut at 60 characters,
 * without characters that are not seen or that turn text around (variation selectors stay, as an emoji or a kanji
 * needs them; the words are looked at without them). Words that speak of the wallet's secrets, name the app or carry
 * a link would pass for the app's own: only the kind of error is shown, as for an error the app cannot read. Empty
 * when nothing is left.
 */
function shownReason(reason: string): string {
  const line = withoutHiddenCharacters(reason.replace(/\s/g, ' ')).replace(/ {2,}/g, ' ').trim();
  const chars = Array.from(line);
  const shown = chars.slice(0, SAID_MAX).join('');
  // Looked at whole and as cut: the cut can end a longer word in one of them ("…example.comx" as "…example.com").
  if (soundsLikeTheApp(line) || soundsLikeTheApp(shown)) return STRING_ERROR;
  return chars.length > SAID_MAX ? `${shown.trimEnd()}…` : shown;
}

/**
 * A failed step as it is shown (decision D149): the contract's own words (Error(string), or a reason with no kind
 * known, which can only be that) apart from the app's reading of the others.
 */
function failureView(failed: StepOutcome): { reason: string | null; said?: true; code?: string } {
  const code = failed.code ? { code: failed.code } : null;
  if (!failed.reason) return { reason: null, ...code };
  if (failed.code && failed.code !== STRING_CODE) return { reason: failed.reason, ...code };
  const shown = shownReason(failed.reason);
  if (!shown) return { reason: null, ...code };
  return shown === STRING_ERROR ? { reason: shown, code: STRING_CODE } : { reason: shown, said: true, ...code };
}

/** `steps`: how many steps were handed in to be tried together (the view says which one fails, and when only the first could be tried). */
export function describeSimulation(sim: Simulation, ctx: ViewContext, steps = 1): SimulationView {
  const at = sim.kind === 'full' ? sim.steps.findIndex((s) => s.status === 'failure') : sim.kind === 'first-only' && sim.first.status === 'failure' ? 0 : -1;
  const failed: StepOutcome | undefined = at < 0 ? undefined : sim.kind === 'full' ? sim.steps[at] : sim.kind === 'first-only' ? sim.first : undefined;
  if (failed) return { kind: 'fails', ...failureView(failed), ...(steps > 1 ? { step: at } : null) };
  if (sim.kind === 'none') return { kind: 'untried' };
  if (sim.kind === 'first-only') return { kind: 'unknown-moves', ...(steps > 1 ? { firstOnly: true as const } : null) };
  return {
    kind: 'moves',
    out: sim.changes.filter((c) => c.diff < 0n).map((c) => changeText(c, ctx)),
    in: sim.changes.filter((c) => c.diff > 0n).map((c) => changeText(c, ctx)),
  };
}
