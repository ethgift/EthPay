import { decodeFunctionData, erc20Abi, getAddress, toFunctionSelector, type Abi, type Address } from 'viem';

import { noLimit } from '@/core/decode/decode';

import { BOARD, copy, depositWithFloor, FRIEND, ME, postMessage, sendPicked, sendToken, TOKEN, VAULT } from '../__fixtures__/recipes';
import { DEV_RECIPES } from '../devFixture';
import { validateRecipe, valueUnits, type AbiParam, type InputDef, type Recipe, type RecipeFunction, type Step, type TokenRef } from '../recipe';
import { buildSteps, guardTransaction, RunError, type BuiltStep, type InputValue, type RunEnv } from '../run';
import { parseExtensions } from '../store';

/**
 * Many made-up and damaged recipes, from a fixed seed (so a failure can be
 * run again). The rules below are written here a second time, on purpose,
 * without using the checker's own tables: whatever the checker lets
 * through is held to them, and so is every transaction the runner builds.
 *
 * FUZZ_RUNS=20000 npx jest fuzz   runs more of them.
 */
const RUNS = Number(process.env.FUZZ_RUNS) || 1500;

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)];
  const chance = (p: number) => next() < p;
  return { next, int, pick, chance };
}
type Rng = ReturnType<typeof rng>;

const MAX = (2n ** 256n - 1n).toString();
const STRANGER = '0x3333333333333333333333333333333333333333';
const ZERO = '0x0000000000000000000000000000000000000000';
const ADDRESSES = [TOKEN, VAULT, BOARD, ME, FRIEND, STRANGER, ZERO, TOKEN.toLowerCase(), VAULT.toUpperCase().replace('0X', '0x'), '0x123', 'vault'];

const param = (name: string, type: string): AbiParam => ({ name, type });
const f = (name: string, inputs: AbiParam[], stateMutability: RecipeFunction['stateMutability'] = 'nonpayable'): RecipeFunction => ({ type: 'function', name, stateMutability, inputs, outputs: [] });

/** Functions an extension must never call as a plain step: they hand out the right to move the owner's tokens. */
const GRANTS: RecipeFunction[] = [
  f('approve', [param('spender', 'address'), param('amount', 'uint256')]),
  f('increaseAllowance', [param('spender', 'address'), param('addedValue', 'uint256')]),
  f('increaseApproval', [param('spender', 'address'), param('addedValue', 'uint256')]),
  f('setApprovalForAll', [param('operator', 'address'), param('approved', 'bool')]),
  f('permit', [param('owner', 'address'), param('spender', 'address'), param('value', 'uint256'), param('deadline', 'uint256'), param('v', 'uint8'), param('r', 'bytes32'), param('s', 'bytes32')]),
  f('permit', [param('holder', 'address'), param('spender', 'address'), param('nonce', 'uint256'), param('expiry', 'uint256'), param('allowed', 'bool'), param('v', 'uint8'), param('r', 'bytes32'), param('s', 'bytes32')]),
  // Permit2's allowance for a spender.
  f('approve', [param('token', 'address'), param('spender', 'address'), param('amount', 'uint160'), param('expiration', 'uint48')]),
];
const sig = (fn: Pick<RecipeFunction, 'name' | 'inputs'>): string => {
  const type = (p: AbiParam): string => (p.type.startsWith('tuple') ? `(${(p.components ?? []).map(type).join(',')})${p.type.slice(5)}` : p.type);
  return `${fn.name}(${fn.inputs.map(type).join(',')})`;
};
const selector = (fn: Pick<RecipeFunction, 'name' | 'inputs'>) => toFunctionSelector(`function ${sig(fn)}`);
const GRANT_SELECTORS = new Set(GRANTS.filter((g) => g.name !== 'setApprovalForAll').map(selector));
/** "This address may act for me: yes or no". */
const SWITCHES = new Set([GRANTS[3], f('setOperator', [param('operator', 'address'), param('approved', 'bool')]), f('allow', [param('manager', 'address'), param('isAllowed', 'bool')])].map(selector));
const APPROVE_SELECTOR = selector(GRANTS[0]);
const SET_ALL_SELECTOR = selector(GRANTS[3]);

/** Other functions to plant: one that moves tokens the owner approved, one with opaque bytes, one that pays. */
const OTHERS: RecipeFunction[] = [
  f('approveAndCall', [param('spender', 'address'), param('amount', 'uint256')]),
  f('allow', [param('manager', 'address'), param('isAllowed', 'bool')]),
  f('authorizeOperator', [param('operator', 'address')]),
  f('setAllowanceFor', [param('who', 'address'), param('amount', 'uint')]),
  f('transfer', [param('to', 'address'), param('amount', 'uint')]),
  f('note', [param('words', 'string')]),
  f('transferFrom', [param('from', 'address'), param('to', 'address'), param('amount', 'uint256')]),
  f('execute', [param('target', 'address'), param('data', 'bytes')]),
  f('multicall', [param('data', 'bytes[]')]),
  f('donate', [], 'payable'),
  f('transfer', [param('to', 'address'), param('amount', 'uint256')]),
  f('sign', [param('hash', 'bytes32')]),
];

const JUNK: unknown[] = [
  null, true, false, 0, 1, -1, 1.5, NaN, Infinity, 2 ** 53, '', ' ', '0', '-1', MAX, `${MAX}0`, '0x', '0x00', 'approve', 'permit', 'native', 'self', '__proto__', 'constructor',
  'a'.repeat(5000), '\u202e', 'amount', 'to', 'token', 'quote', [], {}, [[]], { input: 'amount' }, { uint: MAX }, { uint: '0' }, { self: true }, { native: true }, { address: STRANGER },
  { address: ZERO }, { bytes: '0xdeadbeef' }, { list: [] }, { value: 'quote' }, { bool: true }, { text: 'x' }, { int: '-1' },
];
/** A fresh copy each time: a value put into one recipe must not be changed by the next. */
const fresh = <T>(v: T): T => structuredClone(v);
const junk = (r: Rng): unknown => fresh(r.pick(JUNK));
const RESERVED_IDS = ['constructor', 'toString', 'valueOf', 'hasOwnProperty'];
const KEYS = ['code', 'data', 'raw', 'to', 'value', 'amount', 'delegate', 'from', 'gas', 'function', 'kind', 'unlimited', 'spender', 'token', 'input', 'address', 'uint', 'self', 'list', 'args', 'steps', 'constructor', 'toString'];

const BASES: Recipe[] = [sendToken, depositWithFloor, postMessage, sendPicked, ...DEV_RECIPES].map((r) => copy(r) as Recipe);

type Path = (string | number)[];
function paths(v: unknown, at: Path = [], out: Path[] = []): Path[] {
  out.push(at);
  if (Array.isArray(v)) v.forEach((x, i) => paths(x, [...at, i], out));
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) paths((v as Record<string, unknown>)[k], [...at, k], out);
  return out;
}
const at = (root: unknown, p: Path): unknown => p.reduce<unknown>((v, k) => (v as Record<string | number, unknown>)?.[k], root);
function put(root: unknown, p: Path, v: unknown) {
  if (!p.length) return;
  const parent = at(root, p.slice(0, -1)) as Record<string | number, unknown>;
  if (parent && typeof parent === 'object') parent[p[p.length - 1]] = v;
}

/** One change to a recipe: some blind, some aimed at the rules. */
function mutate(r: Rng, recipe: Record<string, unknown>): void {
  const all = paths(recipe).filter((p) => p.length);
  const where = r.pick(all);
  // Earlier changes may have left anything in these lists: only what is still an object can be changed further.
  const objects = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)) : []);
  const steps = objects(recipe.steps);
  const step = steps.length ? r.pick(steps) : null;
  switch (r.int(17)) {
    case 0:
      return put(recipe, where, junk(r));
    case 1: {
      const parent = at(recipe, where.slice(0, -1));
      if (Array.isArray(parent)) parent.splice(where[where.length - 1] as number, 1);
      else if (parent && typeof parent === 'object') delete (parent as Record<string, unknown>)[where[where.length - 1] as string];
      return;
    }
    case 2: {
      const target = at(recipe, where);
      if (target && typeof target === 'object' && !Array.isArray(target)) (target as Record<string, unknown>)[r.pick(KEYS)] = junk(r);
      return;
    }
    case 3: {
      const target = at(recipe, where);
      if (Array.isArray(target) && target.length) target.push(copy(r.pick(target)));
      return;
    }
    case 4:
      // Put one part of the recipe where another belongs.
      return put(recipe, where, copy(at(recipe, r.pick(all))));
    case 5: {
      const v = at(recipe, where);
      if (typeof v === 'string') put(recipe, where, r.pick([v.toUpperCase(), v.toLowerCase(), `${v} `, ` ${v}`, `${v}\u0000`, v.slice(1), `${v}${v}`]));
      return;
    }
    case 6:
      // A step that grants an allowance without being an allowance step.
      if (step) {
        const fn = r.pick(GRANTS);
        Object.assign(step, { kind: 'call', to: r.pick([{ address: TOKEN }, { input: 'token' }, { address: VAULT }]), function: copy(fn), args: fn.inputs.map((p) => plant(r, p.type)) });
        delete step.token;
        delete step.spender;
        delete step.amount;
      }
      return;
    case 7:
      // An allowance for more than was typed, or to someone the recipe does not name.
      if (step) Object.assign(step, { kind: 'approve', token: r.pick([{ address: TOKEN }, { input: 'token' }, { address: STRANGER }]), spender: { address: r.pick(ADDRESSES) }, amount: junk(r) });
      return;
    case 8:
      if (step) {
        const fn = r.pick(OTHERS);
        Object.assign(step, { kind: 'call', to: r.pick([{ address: TOKEN }, { input: 'token' }, { address: VAULT }, { address: STRANGER }, { address: ZERO }]), function: copy(fn), args: fn.inputs.map((p) => plant(r, p.type)) });
        if (r.chance(0.5)) step.value = r.pick([{ uint: '1' }, { input: 'amount' }, { input: 'tip' }, { uint: MAX }]);
      }
      return;
    case 9: {
      const v = at(recipe, where);
      if (typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v)) put(recipe, where, r.pick(ADDRESSES));
      return;
    }
    case 10:
      if (Array.isArray(recipe.contracts) && recipe.contracts.length) (recipe.contracts as unknown[]).splice(r.int(recipe.contracts.length), 1);
      return;
    case 11:
      if (step && step.function && typeof step.function === 'object') (step.function as Record<string, unknown>)[r.pick(['name', 'stateMutability', 'type', 'inputs'])] = r.pick(['approve', 'permit', 'payable', 'view', 'constructor', 'fallback', 'receive', '', []]);
      return;
    case 12:
      if (step && Array.isArray(step.args) && step.args.length) (step.args as unknown[])[r.int(step.args.length)] = junk(r);
      return;
    case 13:
      recipe[r.pick(['version', 'chainId', 'name', 'description', 'inputs', 'values', 'steps', 'contracts'])] = junk(r);
      return;
    case 14:
      if (objects(recipe.inputs).length) Object.assign(r.pick(objects(recipe.inputs)), { [r.pick(['kind', 'id', 'token', 'decimals', 'maxLength', 'unit'])]: fresh(r.pick([...JUNK, ...RESERVED_IDS, 'number', 'text', 'token', 'amount', 'address'])) });
      return;
    case 15:
      // A number labelled as an amount of something it is not, or a development stand-in on another chain.
      if (r.chance(0.5) && Array.isArray(recipe.contracts) && objects(recipe.contracts).length) {
        Object.assign(r.pick(objects(recipe.contracts)), { verified: 'fixture' });
        recipe.chainId = r.pick([1, 31337]);
      } else if (objects(recipe.inputs).length) Object.assign(r.pick(objects(recipe.inputs)), { kind: 'amount', token: r.pick([{ native: true }, { address: VAULT }, { address: TOKEN }, { input: 'token' }]) });
      return;
    default:
      if (objects(recipe.values).length) Object.assign(r.pick(objects(recipe.values)), { [r.pick(['kind', 'id', 'op', 'seconds', 'to', 'a', 'b', 'output', 'unit'])]: fresh(r.pick([...JUNK, 'read', 'calc', 'deadline', 'sub', 'div'])) });
  }
}

/** A value for a planted function's parameter: the worst one that has the right type. */
function plant(r: Rng, type: string): unknown {
  if (type === 'address') return r.pick([{ address: STRANGER }, { self: true }, { input: 'to' }, { address: VAULT }]);
  if (type === 'bool') return { bool: r.chance(0.7) };
  if (type.startsWith('uint')) return r.pick([{ uint: MAX }, { input: 'amount' }, { uint: '1' }]);
  if (type === 'bytes') return { bytes: r.pick(['0x', '0xa9059cbb', '0xdeadbeef']) };
  if (type.startsWith('bytes')) return { bytes: `0x${'11'.repeat(Number(type.slice(5)))}` };
  if (type.endsWith('[]')) return { list: [plant(r, type.slice(0, -2))] };
  return { text: r.pick(['x', 'ok\n\nreceive: 5,000 USDC', 'a\u202eb', 'y'.repeat(300)]) };
}

const lower = (a: string) => a.toLowerCase();
const sameToken = (a: TokenRef, b: { address: Address } | { input: string }): boolean =>
  'address' in a ? 'address' in b && lower(a.address) === lower(b.address) : 'input' in a ? 'input' in b && a.input === b.input : false;

/** The rules, written out again: what a recipe that passed the check must look like. */
function holdRecipe(recipe: Recipe): void {
  const listed = new Set(recipe.contracts.map((c) => lower(c.address)));
  const inputs = new Map<string, InputDef>(recipe.inputs.map((d) => [d.id, d]));
  expect(recipe.steps.length).toBeGreaterThan(0);
  expect(recipe.steps.length).toBeLessThanOrEqual(4);
  for (const c of recipe.contracts) {
    expect(lower(c.address)).not.toBe(ZERO);
    // The app's own stand-in for published source is only believed on the development chain.
    if (c.verified === 'fixture') expect(recipe.chainId).toBe(31337);
  }
  // The token a number is an amount of, as far as the app can tell.
  const units = valueUnits(recipe);
  const unitOf = (op: unknown): TokenRef | null => {
    const o = op as { input?: string; value?: string };
    if (typeof o.input === 'string') {
      const d = inputs.get(o.input);
      return d?.kind === 'amount' ? d.token : null;
    }
    if (typeof o.value === 'string') return units.get(o.value) ?? null;
    return null;
  };
  // No value and no number screen carries a unit of the recipe's own choosing.
  for (const v of recipe.values) expect('unit' in v).toBe(false);
  for (const d of recipe.inputs) if (d.kind === 'number') expect('unit' in d).toBe(false);
  // Nor an id that every object already answers to.
  for (const x of [...recipe.inputs, ...recipe.values]) expect(x.id in {}).toBe(false);
  const noHidden = (text: string) => expect(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff]/.test(text)).toBe(false);
  noHidden(recipe.name);
  for (const d of recipe.inputs) noHidden(d.label);
  for (const step of recipe.steps) {
    if (step.kind === 'approve') {
      // An allowance is for an amount the owner typed for that same token, or it takes one back.
      if ('input' in step.amount) {
        const def = inputs.get(step.amount.input);
        expect(def?.kind).toBe('amount');
        expect(def?.kind === 'amount' && sameToken(def.token, step.token)).toBe(true);
      } else expect(step.amount).toEqual({ uint: '0' });
      expect(listed.has(lower(step.spender.address))).toBe(true);
      if ('address' in step.token) expect(listed.has(lower(step.token.address))).toBe(true);
      else expect(inputs.get(step.token.input)?.kind).toBe('token');
      continue;
    }
    const sel = selector(step.function);
    expect(step.function.type).toBe('function');
    expect(['nonpayable', 'payable']).toContain(step.function.stateMutability);
    expect(lower(step.function.name)).not.toBe('permit');
    // A switch ("this address may act for me: yes or no") may only be turned off.
    const last = step.function.inputs[step.function.inputs.length - 1];
    const addressed = (ps: AbiParam[]): boolean => ps.some((p) => p.type.startsWith('address') || addressed(p.components ?? []));
    const named = /approv|^allow(?!list)|allowance|permit|authori[sz]|operator|manager|relayer|^trust|^grant|permission/i.test(step.function.name) && !/^(decrease|revoke|remove|cancel|deny|disallow|disapprove|unauthori[sz]e|deauthori[sz]e|nope|untrust|renounce)/i.test(step.function.name);
    if (SWITCHES.has(sel) || (named && addressed(step.function.inputs) && last?.type === 'bool')) expect(step.args[step.args.length - 1]).toEqual({ bool: false });
    else {
      expect(GRANT_SELECTORS.has(sel)).toBe(false);
      // No list of such functions is complete: nothing that takes an address and whose name speaks of handing power out.
      expect(named && addressed(step.function.inputs)).toBe(false);
    }
    // The types kept are the ones the first four bytes are made from.
    for (const p of step.function.inputs) expect(/^u?int(\[|$)/.test(p.type)).toBe(false);
    // A token send's amount is an amount of the token sent; the coin sent with a call is the network's own.
    const amountAt = { 'transfer(address,uint256)': 1, 'transferFrom(address,address,uint256)': 2 }[sig(step.function)];
    const sentOf = amountAt === undefined ? null : unitOf(step.args[amountAt]);
    if (sentOf) expect(sameToken(sentOf, step.to)).toBe(true);
    const withOf = step.value === undefined ? null : unitOf(step.value);
    if (withOf) expect('native' in withOf).toBe(true);
    // And it is only ever what the owner typed for it, or nothing (L15).
    if (step.value !== undefined) {
      const v = step.value as { input?: string; uint?: string };
      if (v.uint !== undefined) expect(v.uint).toBe('0');
      else expect(withOf && 'native' in withOf && inputs.get(v.input ?? '')?.kind === 'amount').toBe(true);
    }
    // Fixed text is one short line with nothing unseen in it.
    const texts = (args: unknown[]): string[] => args.flatMap((a) => { const o = a as { text?: string; list?: unknown[] }; return typeof o.text === 'string' ? [o.text] : Array.isArray(o.list) ? texts(o.list) : []; });
    for (const text of texts(step.args)) {
      expect(Array.from(text).length).toBeLessThanOrEqual(200);
      expect(text.includes('\n')).toBe(false);
      noHidden(text);
    }
    if ('address' in step.to) expect(listed.has(lower(step.to.address))).toBe(true);
    else {
      // A token picked on a screen is only ever sent, never asked to do anything else.
      expect(inputs.get(step.to.input)?.kind).toBe('token');
      expect(sig(step.function)).toBe('transfer(address,uint256)');
    }
    if (step.value !== undefined) expect(step.function.stateMutability).toBe('payable');
    // No opaque data: a `bytes` value can only be empty.
    const blobs = (params: AbiParam[], args: unknown[]) =>
      params.forEach((p, i) => {
        const a = args[i] as Record<string, unknown> | undefined;
        if (p.type === 'bytes') expect(a).toEqual({ bytes: '0x' });
        else if (p.type.startsWith('bytes') && !p.type.includes('[')) expect(a && 'bytes' in a).toBe(true);
        else if (a && Array.isArray(a.list) && p.type.startsWith('tuple') && !p.type.includes('[')) blobs(p.components ?? [], a.list);
        else if (a && Array.isArray(a.list) && p.type.replace(/\[\d*\]$/, '') === 'bytes') for (const x of a.list) expect(x).toEqual({ bytes: '0x' });
      });
    blobs(step.function.inputs, step.args);
  }
}

function someInput(r: Rng, def: InputDef, picked: Record<string, InputValue>): InputValue | undefined {
  if (r.chance(0.04)) return undefined;
  if (r.chance(0.04)) return r.pick<InputValue>([{ kind: 'number', value: 1n }, { kind: 'text', value: 'x' }, { kind: 'address', address: STRANGER }, { kind: 'amount', value: 1n, token: null }]);
  const big = () => r.pick([0n, 1n, 10n ** 18n, 123456789n, 2n ** 128n, 2n ** 256n - 1n, 2n ** 256n, -1n]);
  switch (def.kind) {
    case 'number':
      return { kind: 'number', value: big() };
    case 'text':
      return { kind: 'text', value: r.pick(['hello', '', 'こんにちは', 'a'.repeat(300), 'f'.repeat(64), '\u0000']) };
    case 'token':
      return { kind: 'token', address: r.pick([TOKEN, VAULT, STRANGER, ZERO, ME]) as Address };
    case 'address':
      return { kind: 'address', address: r.pick([FRIEND, ME, STRANGER, ZERO, '0x12' as Address]) };
    case 'amount': {
      const of = 'native' in def.token ? null : 'address' in def.token ? def.token.address : ((picked[def.token.input] as { address?: Address } | undefined)?.address ?? null);
      return { kind: 'amount', value: big(), token: r.chance(0.9) ? of : (r.pick([TOKEN, STRANGER, null]) as Address | null) };
    }
  }
}

/** What a node might answer to a read, sensible or not. */
const someRead = (r: Rng): unknown =>
  r.pick<unknown>([0n, 1n, 98n * 10n ** 18n, 2n ** 256n - 1n, 2n ** 256n, -5n, 'text', true, false, null, undefined, 1.5, 7, [1n, 2n], [], {}, FRIEND, ZERO, [0n, [1n, 'x']], '0x', Symbol.iterator]);

/** Every transaction the runner hands on, read back from its bytes with viem alone. */
function holdTransaction(recipe: Recipe, step: Step, built: BuiltStep, env: RunEnv): void {
  const { tx } = built;
  expect(tx.from).toBe(env.self);
  expect(typeof tx.to).toBe('string');
  expect(getAddress(tx.to)).not.toBe(ZERO);
  expect(tx.data && tx.data.length >= 10).toBe(true);
  expect(typeof tx.value).toBe('bigint');
  expect(tx.value >= 0n).toBe(true);
  const listed = new Set(recipe.contracts.map((c) => lower(c.address)));
  const target = step.kind === 'approve' ? step.token : step.to;
  if ('address' in target) expect(listed.has(lower(tx.to))).toBe(true);
  else expect(lower(tx.to)).toBe(lower((env.inputs[target.input] as { address: string }).address));
  const head = tx.data!.slice(0, 10);
  if (step.kind === 'approve') {
    expect(head).toBe(APPROVE_SELECTOR);
    const { args } = decodeFunctionData({ abi: erc20Abi, data: tx.data! });
    const [spender, amount] = args as [Address, bigint];
    expect(lower(spender)).toBe(lower(step.spender.address));
    const typed = 'input' in step.amount ? (env.inputs[step.amount.input] as { value: bigint }).value : 0n;
    expect(amount).toBe(typed);
    expect(tx.value).toBe(0n);
  } else {
    expect(head).toBe(selector(step.function));
    if (SWITCHES.has(head as `0x${string}`)) expect(BigInt(`0x${tx.data!.slice(-64)}`)).toBe(0n);
    else expect(GRANT_SELECTORS.has(head as `0x${string}`)).toBe(false);
    if (step.function.stateMutability !== 'payable') expect(tx.value).toBe(0n);
    // The bytes are exactly the named function with as many values as it takes: nothing rides along behind them.
    const decoded = decodeFunctionData({ abi: [step.function] as Abi, data: tx.data! });
    expect((decoded.args ?? []).length).toBe(step.function.inputs.length);
  }
  // The runner's own last check agrees.
  expect(() => guardTransaction(step, tx)).not.toThrow();
}

const report = (seed: number, recipe: unknown, e: unknown) =>
  new Error(`seed ${seed}: ${e instanceof Error ? e.message : String(e)}\n${JSON.stringify(recipe, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v)).slice(0, 4000)}`);

describe('the recipe check, against many damaged recipes', () => {
  it('never throws on anything at all, and answers yes or gives a reason', () => {
    const r = rng(1);
    const heap = (depth: number): unknown => {
      const k = r.int(depth > 3 ? 3 : 6);
      if (k < 3) return junk(r);
      if (k === 3) return Array.from({ length: r.int(5) }, () => heap(depth + 1));
      return Object.fromEntries(Array.from({ length: r.int(6) }, () => [r.pick([...KEYS, 'version', 'name', 'description', 'chainId', 'contracts', 'inputs', 'values', 'steps', 'id', 'label']), heap(depth + 1)]));
    };
    for (let i = 0; i < RUNS; i++) {
      const v = heap(0);
      const check = validateRecipe(v);
      if (!check.ok) expect(check.issues.length).toBeGreaterThan(0);
      else holdRecipe(check.recipe);
    }
    for (const v of [undefined, Symbol('x'), () => 1, 10n, new Date(), new Map(), Object.create(null)]) expect(validateRecipe(v).ok).toBe(false);
  });

  it('lets nothing through that breaks the rules, however a good recipe is damaged', () => {
    let passed = 0;
    for (let seed = 0; seed < RUNS * 4; seed++) {
      const r = rng(1000 + seed);
      const recipe = copy(r.pick(BASES)) as unknown as Record<string, unknown>;
      const changes = 1 + r.int(4);
      try {
        for (let i = 0; i < changes; i++) mutate(r, recipe);
        const check = validateRecipe(recipe);
        if (!check.ok) {
          expect(check.issues.length).toBeGreaterThan(0);
          continue;
        }
        passed++;
        holdRecipe(check.recipe);
        // What comes out is the whole recipe: checking it again changes nothing.
        const again = validateRecipe(copy(check.recipe));
        expect(again.ok && again.recipe).toEqual(check.recipe);
      } catch (e) {
        throw report(1000 + seed, recipe, e);
      }
    }
    // The damage is not so heavy that nothing passes: the rules above were really put to work.
    expect(passed).toBeGreaterThan(RUNS / 20);
  });

  it('a saved list of anything is read without throwing, and only checked recipes come out', () => {
    const r = rng(7);
    for (let i = 0; i < RUNS / 3; i++) {
      const list = Array.from({ length: r.int(4) }, () => {
        const recipe = copy(r.pick(BASES)) as unknown as Record<string, unknown>;
        if (r.chance(0.7)) mutate(r, recipe);
        return r.chance(0.1) ? junk(r) : { id: r.pick(['0011223344556677', 'x', '', 5, '0011223344556677']), recipe, createdAt: r.pick([1, 'x', null]), updatedAt: 2, disabled: r.pick([true, false, 'yes', undefined]) };
      });
      const out = parseExtensions(r.chance(0.05) ? junk(r) : list);
      for (const e of out) {
        holdRecipe(e.recipe);
        expect(typeof e.createdAt).toBe('number');
      }
      expect(new Set(out.map((e) => e.id)).size).toBe(out.length);
    }
  });
});

describe('the runner, against many damaged recipes, strange inputs and strange answers from the chain', () => {
  it('either builds transactions that keep every rule, or stops with a reason of its own', async () => {
    let built = 0;
    let stopped = 0;
    for (let seed = 0; seed < RUNS * 2; seed++) {
      const r = rng(500_000 + seed);
      const raw = copy(r.pick(BASES)) as unknown as Record<string, unknown>;
      const changes = r.int(3);
      for (let i = 0; i < changes; i++) mutate(r, raw);
      const check = validateRecipe(raw);
      if (!check.ok) continue;
      const recipe = check.recipe;
      const inputs: Record<string, InputValue> = {};
      // Mostly sensible inputs, so that many runs get as far as building.
      const wild = r.chance(0.5);
      for (const def of recipe.inputs) {
        const v = wild ? someInput(r, def, inputs) : someInput(rng(3), def, inputs);
        if (v) inputs[def.id] = v;
      }
      const env: RunEnv = {
        self: ME,
        inputs,
        now: r.pick([1_800_000_000, 0, 1_800_000_000.7]),
        read: async () => {
          if (r.chance(0.1)) throw new Error('node down');
          return wild || r.chance(0.2) ? someRead(r) : 98n * 10n ** 18n;
        },
      };
      try {
        let steps: BuiltStep[];
        try {
          steps = await buildSteps(recipe, env);
        } catch (e) {
          // Stopping is fine; falling over (a TypeError from deep inside) is not.
          if (!(e instanceof RunError)) throw e;
          stopped++;
          continue;
        }
        built++;
        expect(steps).toHaveLength(recipe.steps.length);
        steps.forEach((s, i) => holdTransaction(recipe, recipe.steps[i], s, env));
      } catch (e) {
        throw report(500_000 + seed, { recipe, inputs }, e);
      }
    }
    expect(built).toBeGreaterThan(RUNS / 20);
    expect(stopped).toBeGreaterThan(RUNS / 20);
  });

  it('the last check on the bytes refuses an allowance that is not the step it claims to be', () => {
    const r = rng(42);
    const approveStep: Step = { kind: 'approve', token: { address: TOKEN }, spender: { address: VAULT }, amount: { input: 'amount' } };
    const callStep: Step = { kind: 'call', to: { address: VAULT }, function: f('deposit', [param('assets', 'uint256')]), args: [{ input: 'amount' }] };
    const word = (v: bigint | string) => (typeof v === 'bigint' ? v.toString(16) : v.slice(2).toLowerCase()).padStart(64, '0');
    for (let i = 0; i < RUNS; i++) {
      const spender = r.pick([VAULT, STRANGER, ME]);
      const amount = r.pick([0n, 1n, 2n, 10n ** 18n, 2n ** 96n - 1n, 2n ** 128n - 2n, 2n ** 128n - 1n, 2n ** 128n, 2n ** 255n, 2n ** 256n - 1n]);
      const value = r.pick([0n, 0n, 1n]);
      // The last two: a plain token send, and bytes that begin with no known function at all.
      const head = r.pick([APPROVE_SELECTOR, SET_ALL_SELECTOR, ...GRANT_SELECTORS, '0xa9059cbb', '0x']);
      const data = `${head}${word(spender)}${word(amount)}` as `0x${string}`;
      const tx = { from: ME as Address, to: r.pick([TOKEN, ZERO]) as Address, value, data };
      const isApprove = head === APPROVE_SELECTOR;
      // An allowance step: only the plain approve, to the spender the recipe names, of less than "everything", with no coin.
      const fine = tx.to !== ZERO && isApprove && spender === VAULT && !noLimit(amount) && value === 0n;
      try {
        if (fine) expect(() => guardTransaction(approveStep, tx)).not.toThrow();
        else expect(() => guardTransaction(approveStep, tx)).toThrow(RunError);
        // The same bytes offered as an ordinary call: no form of allowance is let through that way,
        // and an approval for a whole collection only when it takes one back (a "true" written as 2 is still true).
        const takesBack = head === SET_ALL_SELECTOR && amount === 0n;
        if (tx.to === ZERO || GRANT_SELECTORS.has(head as `0x${string}`) || (head === SET_ALL_SELECTOR && !takesBack)) expect(() => guardTransaction(callStep, tx)).toThrow(RunError);
        else expect(() => guardTransaction(callStep, tx)).not.toThrow();
      } catch (e) {
        throw report(i, { head, spender, amount, value, to: tx.to }, e);
      }
    }
  });
});
