// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { encodeFunctionData, erc20Abi, getAddress, isAddress, type Abi, type Address, type Hex } from 'viem';

import type { TxRequest } from '@/core/chain/fees';
import { decodeTransaction, noLimit, type Decoded } from '@/core/decode/decode';
import { isSelfCall } from '@/core/sponsored/refuse';

import { grantsAllowance, selectorOf, switchWord, ZERO_ADDRESS, type AbiParam, type InputDef, type Operand, type Recipe, type RecipeFunction, type Step, type Target, type ValueDef } from './recipe';
import { looksLikeSecret } from './secretLike';

/**
 * The runner (docs/AI_EXTENSIONS.md 実行役): from a checked recipe and what
 * the owner entered, works out the values and builds the transactions, one
 * step at a time. It only ever produces unsigned transactions for the
 * wallet's own confirmation sheet; it has no way to sign or send.
 */

/** What one input screen gathered. */
export type InputValue =
  | { kind: 'number'; value: bigint }
  | { kind: 'text'; value: string }
  | { kind: 'token'; address: Address }
  /** `token` is the contract the amount was entered for; null for the network's own coin. */
  | { kind: 'amount'; value: bigint; token: Address | null }
  | { kind: 'address'; address: Address };

export type RunEnv = {
  /** The owner's own address: the sender of every step. */
  self: Address;
  /** The wallet's other accounts: no step may call one of them, as none may call `self` (audit A3B-I1). */
  own?: readonly Address[];
  inputs: Record<string, InputValue>;
  /** Unix seconds. */
  now: number;
  /** One read of the chain (eth_call). Returns what viem's readContract returns. */
  read(call: { to: Address; function: RecipeFunction; args: unknown[] }): Promise<unknown>;
  /**
   * What the owner typed on the text screens of earlier runs, of any recipe:
   * a secret typed in pieces over several runs is looked at as one (audits
   * L14, A2-L66).
   */
  earlier?: string[];
};

export type RunErrorCode =
  /** A screen's value is missing or of the wrong kind. */
  | 'input'
  /** The chain did not answer a read, or answered something unexpected. */
  | 'read'
  /** Arithmetic that cannot be done: below zero, division by zero, too large. */
  | 'calc'
  /** A value does not fit the function's parameter. */
  | 'range'
  /** Text that looks like a private key or a secret phrase. */
  | 'secret'
  /** The transaction is of a kind an extension may not make. */
  | 'refused';

export class RunError extends Error {
  constructor(
    public readonly code: RunErrorCode,
    /** Which input, value or step, for the screen to point at. */
    public readonly at: string,
    message: string,
  ) {
    super(message);
  }
}

/** A value on its way into a call: bigint, address or hex or text, boolean, or a list of these. */
export type CallValue = bigint | string | boolean | CallValue[];

export type ShownArg = {
  name: string;
  type: string;
  value: CallValue;
  /** Where the value came from, so the sheet can show an amount as an amount and a deadline as a time. */
  source: Operand;
};

/** A value worked out for this run (a read, arithmetic, a deadline), for the screen to show. */
export type ShownValue = { id: string; kind: ValueDef['kind']; label?: string; value: bigint | string | boolean };

export type BuiltStep = {
  index: number;
  kind: Step['kind'];
  label?: string;
  to: Address;
  function: RecipeFunction;
  args: ShownArg[];
  /** The network's own coin sent with the call (wei). */
  value: bigint;
  tx: TxRequest;
  /** The values this step used, in the order the recipe defines them. */
  values: ShownValue[];
};

const UINT_MAX = 2n ** 256n - 1n;
const ARRAY_SUFFIX = /\[(\d{0,4})\]$/;

const APPROVE: RecipeFunction = {
  type: 'function',
  name: 'approve',
  stateMutability: 'nonpayable',
  inputs: [
    { name: 'spender', type: 'address' },
    { name: 'amount', type: 'uint256' },
  ],
  outputs: [{ name: '', type: 'bool' }],
};

const APPROVE_SELECTOR = '0x095ea7b3';

/** Works out the values of one pass over a recipe; each read is made once per pass. */
class Evaluator {
  private memo = new Map<string, Promise<bigint | string | boolean>>();
  used: string[] = [];

  constructor(
    private recipe: Recipe,
    private env: RunEnv,
  ) {}

  private input(id: string): { def: InputDef; value: InputValue } {
    const def = this.recipe.inputs.find((d) => d.id === id);
    const value = this.env.inputs[id];
    if (!def || !value || value.kind !== def.kind) throw new RunError('input', id, `Input "${id}" is missing.`);
    return { def, value };
  }

  inputValue(id: string): bigint | string {
    const { def, value } = this.input(id);
    switch (value.kind) {
      case 'number':
        if (value.value < 0n || value.value > UINT_MAX) throw new RunError('input', id, 'Number out of range.');
        return value.value;
      case 'amount': {
        if (value.value < 0n || value.value > UINT_MAX) throw new RunError('input', id, 'Amount out of range.');
        // The amount must have been entered for the token the recipe names.
        const want = def.kind === 'amount' ? this.tokenOf(def.token) : null;
        if ((want?.toLowerCase() ?? null) !== (value.token?.toLowerCase() ?? null)) throw new RunError('input', id, 'Amount entered for another token.');
        return value.value;
      }
      case 'text': {
        const max = def.kind === 'text' ? (def.maxLength ?? 200) : 200;
        if (Array.from(value.value).length > max) throw new RunError('input', id, 'Text too long.');
        if (looksLikeSecret(value.value)) throw new RunError('secret', id, 'This looks like a private key or a secret phrase.');
        return value.value;
      }
      case 'token':
      case 'address':
        if (!isAddress(value.address, { strict: false })) throw new RunError('input', id, 'Not an address.');
        return getAddress(value.address);
    }
  }

  /** The contract address of a token reference; null for the network's own coin. */
  tokenOf(ref: { address: Address } | { input: string } | { native: true }): Address | null {
    if ('native' in ref) return null;
    return this.target(ref);
  }

  target(t: Target): Address {
    const a = 'address' in t ? getAddress(t.address) : (this.inputValue(t.input) as Address);
    if (a === ZERO_ADDRESS) throw new RunError('refused', 'to', 'No destination.');
    return a;
  }

  value(id: string): Promise<bigint | string | boolean> {
    let p = this.memo.get(id);
    if (!p) {
      const def = this.recipe.values.find((v) => v.id === id);
      if (!def) throw new RunError('input', id, `Value "${id}" is missing.`);
      p = this.compute(def);
      this.memo.set(id, p);
    }
    if (!this.used.includes(id)) this.used.push(id);
    return p;
  }

  private async compute(def: ValueDef): Promise<bigint | string | boolean> {
    if (def.kind === 'deadline') return BigInt(Math.floor(this.env.now)) + BigInt(def.seconds);
    if (def.kind === 'calc') {
      const a = await this.operand(def.a);
      const b = await this.operand(def.b);
      if (typeof a !== 'bigint' || typeof b !== 'bigint') throw new RunError('calc', def.id, 'Arithmetic needs whole numbers.');
      let r: bigint;
      switch (def.op) {
        case 'add':
          r = a + b;
          break;
        case 'sub':
          r = a - b;
          break;
        case 'mul':
          r = a * b;
          break;
        case 'div':
          if (b === 0n) throw new RunError('calc', def.id, 'Division by zero.');
          r = a / b;
          break;
        case 'min':
          r = a < b ? a : b;
          break;
        case 'max':
          r = a > b ? a : b;
          break;
      }
      if (r < 0n) throw new RunError('calc', def.id, 'The result is below zero.');
      if (r > UINT_MAX) throw new RunError('calc', def.id, 'The result is too large.');
      return r;
    }
    const to = this.target(def.to);
    const args = await this.args(def.function, def.args);
    let raw: unknown;
    try {
      raw = await this.env.read({ to, function: def.function, args: args.map((a) => a.value) });
    } catch {
      throw new RunError('read', def.id, 'The chain did not answer this read.');
    }
    const index = def.output ?? 0;
    const out = def.function.outputs.length === 1 ? raw : Array.isArray(raw) ? raw[index] : undefined;
    const type = def.function.outputs[index]?.type ?? '';
    if (/^u?int/.test(type) && typeof out === 'bigint') return out;
    if (type === 'address' && typeof out === 'string' && isAddress(out, { strict: false })) return getAddress(out);
    if (type === 'bool' && typeof out === 'boolean') return out;
    // viem hands small integers (uint8 … uint48) back as numbers.
    if (/^u?int/.test(type) && typeof out === 'number' && Number.isSafeInteger(out)) return BigInt(out);
    throw new RunError('read', def.id, 'The read answered something unexpected.');
  }

  async operand(op: Operand): Promise<CallValue> {
    if ('input' in op) return this.inputValue(op.input);
    if ('value' in op) return this.value(op.value);
    if ('self' in op) return getAddress(this.env.self);
    if ('uint' in op) return BigInt(op.uint);
    if ('int' in op) return BigInt(op.int);
    if ('address' in op) return getAddress(op.address);
    if ('bool' in op) return op.bool;
    if ('text' in op) return op.text;
    if ('bytes' in op) return op.bytes;
    return Promise.all(op.list.map((x) => this.operand(x)));
  }

  async args(fn: RecipeFunction, ops: Operand[]): Promise<ShownArg[]> {
    if (ops.length !== fn.inputs.length) throw new RunError('range', fn.name, 'Wrong number of values.');
    const out: ShownArg[] = [];
    for (let i = 0; i < ops.length; i++) {
      const p = fn.inputs[i];
      out.push({ name: p.name, type: p.type, value: fit(p, await this.operand(ops[i]), `${fn.name}.${p.name || i}`), source: ops[i] });
    }
    return out;
  }

  /** The values the current step used, with the values those were worked out from. */
  shown(): ShownValue[] {
    const all = new Set<string>();
    const add = (id: string) => {
      if (all.has(id)) return;
      all.add(id);
      const def = this.recipe.values.find((v) => v.id === id);
      const walk = (op: Operand) => {
        if ('value' in op) add(op.value);
        if ('list' in op) op.list.forEach(walk);
      };
      if (def?.kind === 'calc') [def.a, def.b].forEach(walk);
      if (def?.kind === 'read') def.args.forEach(walk);
    };
    this.used.forEach(add);
    return this.recipe.values.filter((v) => all.has(v.id) && this.settled.has(v.id)).map((v) => ({ id: v.id, kind: v.kind, ...(v.label ? { label: v.label } : null), value: this.settled.get(v.id)! }));
  }

  private settled = new Map<string, bigint | string | boolean>();
  /** Waits for every value asked for so far, so `shown()` can list them. */
  async settle(): Promise<void> {
    for (const [id, p] of this.memo) this.settled.set(id, await p);
  }
}

/** Makes sure a worked-out value really fits the parameter it is going into (ranges, lengths, shapes). */
function fit(param: AbiParam, v: CallValue, at: string): CallValue {
  const bad = (why: string): never => {
    throw new RunError('range', at, why);
  };
  const array = ARRAY_SUFFIX.exec(param.type);
  if (array) {
    if (!Array.isArray(v)) return bad('Needs a list.');
    if (array[1] !== '' && v.length !== Number(array[1])) return bad('Wrong number of items.');
    const inner: AbiParam = { ...param, type: param.type.replace(ARRAY_SUFFIX, '') };
    return v.map((x, i) => fit(inner, x, `${at}[${i}]`));
  }
  if (param.type === 'tuple') {
    const parts = param.components ?? [];
    if (!Array.isArray(v) || v.length !== parts.length) return bad('Wrong number of fields.');
    return v.map((x, i) => fit(parts[i], x, `${at}.${parts[i].name || i}`));
  }
  const t = param.type;
  if (t.startsWith('uint') || t.startsWith('int')) {
    if (typeof v !== 'bigint') return bad('Needs a number.');
    const bits = BigInt(t.replace(/^u?int/, '') || '256');
    const [lo, hi] = t.startsWith('uint') ? [0n, 2n ** bits - 1n] : [-(2n ** (bits - 1n)), 2n ** (bits - 1n) - 1n];
    if (v < lo || v > hi) return bad(`Does not fit in ${t}.`);
    return v;
  }
  if (t === 'address') return typeof v === 'string' && isAddress(v, { strict: false }) ? getAddress(v) : bad('Needs an address.');
  if (t === 'bool') return typeof v === 'boolean' ? v : bad('Needs true or false.');
  if (t === 'string') {
    if (typeof v !== 'string') return bad('Needs text.');
    if (looksLikeSecret(v)) throw new RunError('secret', at, 'This looks like a private key or a secret phrase.');
    return v;
  }
  if (t.startsWith('bytes')) {
    const n = t === 'bytes' ? 0 : Number(t.slice(5));
    return typeof v === 'string' && /^0x([0-9a-f]{2})*$/.test(v) && (v.length - 2) / 2 === n ? v : bad(`Needs ${n} bytes.`);
  }
  return bad('Unsupported type.');
}

async function build(recipe: Recipe, index: number, env: RunEnv, ev: Evaluator): Promise<BuiltStep> {
  const step = recipe.steps[index];
  if (!step) throw new RunError('refused', `steps[${index}]`, 'No such step.');
  const from = getAddress(env.self);
  ev.used = [];
  let built: Omit<BuiltStep, 'values'>;
  if (step.kind === 'approve') {
    const token = ev.target(step.token);
    const spender = getAddress(step.spender.address);
    const amount = 'uint' in step.amount ? 0n : (ev.inputValue(step.amount.input) as bigint);
    // An allowance is an amount the owner typed, never "everything".
    if (noLimit(amount)) throw new RunError('refused', `steps[${index}]`, 'An unlimited allowance is not allowed.');
    const args: ShownArg[] = [
      { name: 'spender', type: 'address', value: spender, source: { address: spender } },
      { name: 'amount', type: 'uint256', value: amount, source: step.amount },
    ];
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] });
    built = { index, kind: 'approve', ...(step.label ? { label: step.label } : null), to: token, function: APPROVE, args, value: 0n, tx: { from, to: token, value: 0n, data } };
  } else {
    const to = ev.target(step.to);
    const args = await ev.args(step.function, step.args);
    // The coin sent with the call is what the owner typed for it, or nothing (audit L15; the checks say the same).
    const sent = step.value && !('uint' in step.value && step.value.uint === '0') ? step.value : null;
    const typed = sent && 'input' in sent ? recipe.inputs.find((d) => d.id === sent.input) : undefined;
    if (sent && !(typed?.kind === 'amount' && 'native' in typed.token)) throw new RunError('refused', `steps[${index}].value`, 'The coin sent must be the amount the owner typed for it.');
    const value = step.value ? await ev.operand(step.value) : 0n;
    if (typeof value !== 'bigint' || value < 0n || value > UINT_MAX) throw new RunError('range', `steps[${index}].value`, 'The value sent must be a whole number.');
    if (value > 0n && step.function.stateMutability !== 'payable') throw new RunError('refused', `steps[${index}]`, 'This function takes no value.');
    let data: Hex;
    try {
      data = encodeFunctionData({ abi: [step.function] as Abi, functionName: step.function.name, args: args.map((a) => a.value) });
    } catch {
      throw new RunError('range', `steps[${index}]`, 'The values do not fit this function.');
    }
    // The bytes begin with the very function the recipe's rules were checked against.
    if (data.slice(0, 10) !== selectorOf(step.function)) throw new RunError('refused', `steps[${index}]`, 'The call does not match its function.');
    built = { index, kind: 'call', ...(step.label ? { label: step.label } : null), to, function: step.function, args, value, tx: { from, to, value, data } };
  }
  guardTransaction(step, built.tx, env.own);
  await ev.settle();
  return { ...built, values: ev.shown() };
}

/**
 * The last check before a transaction leaves the runner, made on the bytes
 * themselves and not on what the recipe says they are: no missing
 * destination, no call to the owner's own accounts, no allowance outside
 * an approve step, no unlimited allowance, no approval for a whole
 * collection.
 */
/** A batch with an allowance (or an approval for a whole collection) among its calls, at any depth (audit H2). */
function grantsInside(d: Decoded): boolean {
  return d.kind === 'batch' && d.calls.some((c) => c.kind === 'approve' || (c.kind === 'approve-all' && c.approved) || grantsInside(c));
}

export function guardTransaction(step: Step, tx: TxRequest, own: readonly Address[] = []): void {
  const refuse = (why: string): never => {
    throw new RunError('refused', step.kind, why);
  };
  if (!tx.to || !isAddress(tx.to, { strict: false }) || getAddress(tx.to) === ZERO_ADDRESS) refuse('No destination.');
  // A call to the account itself is a call into its delegate, if it has one (Calibur's onlyThis: a new entry point, a
  // batch of any calls): refused as the browser's router refuses it (isSelfCall, release condition 2), and so is a
  // call to another of the wallet's accounts (audit A3B-I1).
  if ([tx.from, ...own].some((a) => isSelfCall(tx.to, a))) refuse('A call to your own account is not allowed.');
  if (!tx.data || tx.data.length < 10) refuse('No function call.');
  const d = decodeTransaction({ to: tx.to, value: tx.value, data: tx.data });
  if (d.kind === 'deploy') refuse('Deploying a contract is not allowed.');
  if (d.kind === 'approve-all' && d.approved) refuse('Approving a whole collection is not allowed.');
  if (step.kind === 'approve') {
    // Only the plain approve: the "increase" forms add to whatever is already allowed, so their amount is not the limit the owner typed.
    if (d.kind !== 'approve' || tx.data!.slice(0, 10).toLowerCase() !== APPROVE_SELECTOR) return refuse('Not an allowance.');
    if (d.unlimited || noLimit(d.amount)) refuse('An unlimited allowance is not allowed.');
    if (getAddress(d.spender) !== getAddress(step.spender.address)) refuse('The allowance is for someone else.');
    if (tx.value !== 0n) refuse('An allowance sends no coin.');
  } else if (d.kind === 'approve' || grantsAllowance(tx.data!.slice(0, 10)) || grantsInside(d)) {
    // Told by the first four bytes, whatever the recipe called the function: an allowance, by any of its forms, is never an ordinary call.
    refuse('An allowance must be its own step.');
  } else {
    // "This address may act for me: yes or no": only the "no" may leave. The word is read the way a contract reads
    // it (anything but zero is a yes).
    const at = switchWord(tx.data!.slice(0, 10));
    if (at !== null) {
      const word = tx.data!.slice(10 + at * 64, 10 + (at + 1) * 64);
      if (word.length !== 64 || BigInt(`0x${word}`) !== 0n) refuse('Letting an address act for the owner is not allowed.');
    }
  }
}

/**
 * A secret cut in pieces is still a secret: everything typed on this run's
 * text screens, with what was typed on earlier runs of any recipe, is
 * looked at once more as one text (half a phrase on one screen and half on
 * the next, or half now and half on the next run, would pass each check of
 * its own).
 */
function screenTypedText(recipe: Recipe, env: RunEnv): void {
  const typed = recipe.inputs.flatMap((d) => {
    const v = env.inputs[d.id];
    return d.kind === 'text' && v?.kind === 'text' ? [{ id: d.id, text: v.value }] : [];
  });
  const earlier = env.earlier ?? [];
  if (typed.length && typed.length + earlier.length > 1 && looksLikeSecret([...earlier, ...typed.map((t) => t.text)].join(' '))) {
    throw new RunError('secret', typed[0].id, 'Together, the texts look like a private key or a secret phrase.');
  }
}

/** One step's transaction, with values read from the chain as it is now. */
export function buildStep(recipe: Recipe, index: number, env: RunEnv): Promise<BuiltStep> {
  // Inside the promise: a refusal is a rejected promise, like every other reason a step cannot be built.
  return Promise.resolve().then(() => {
    screenTypedText(recipe, env);
    return build(recipe, index, env, new Evaluator(recipe, env));
  });
}

/** Every step in one pass (each read made once), for showing and simulating the whole run before it starts. */
export async function buildSteps(recipe: Recipe, env: RunEnv): Promise<BuiltStep[]> {
  screenTypedText(recipe, env);
  const ev = new Evaluator(recipe, env);
  const out: BuiltStep[] = [];
  for (let i = 0; i < recipe.steps.length; i++) out.push(await build(recipe, i, env, ev));
  return out;
}

/** The inputs a recipe's screens must fill, in order. */
export function missingInputs(recipe: Recipe, inputs: Record<string, InputValue>): string[] {
  return recipe.inputs.filter((d) => inputs[d.id]?.kind !== d.kind).map((d) => d.id);
}
