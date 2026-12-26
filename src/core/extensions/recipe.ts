// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { getAddress, isAddress, keccak256, stringToHex, type Address, type Hex } from 'viem';

/**
 * AI拡張 (docs/AI_EXTENSIONS.md): an extension is a recipe, which is data and
 * never code. It says which contract function to call on which chain, with
 * values gathered by the app's own input screens, read from the chain, or
 * worked out with whole-number arithmetic. The fixed code in this folder
 * checks a recipe's shape and runs it; anything outside the shape below is
 * refused (fail closed).
 *
 * What a recipe cannot express, on purpose: signatures of any kind, an
 * allowance that is not an amount the owner typed, a transaction without a
 * destination (a deploy), and opaque data blobs.
 */
export const RECIPE_VERSION = 1;

/** The local development chain (anvil): the only chain where a contract may be vouched for by the app's own fixture instead of published source. */
export const FIXTURE_CHAIN_ID = 31337;

export const LIMITS = {
  name: 40,
  description: 300,
  label: 40,
  inputs: 8,
  values: 12,
  steps: 4,
  contracts: 8,
  list: 16,
  depth: 3,
  textMax: 1000,
  /** Text written into the recipe itself (not typed by the owner). */
  fixedText: 200,
  /** Seconds a deadline may lie ahead: one minute to one week. */
  deadlineMin: 60,
  deadlineMax: 7 * 24 * 60 * 60,
} as const;

/** One parameter of a function, as in a contract's ABI. */
export type AbiParam = { name: string; type: string; components?: AbiParam[] };

/** One function of a contract's ABI, kept in the recipe so the app never has to guess a call's shape. */
export type RecipeFunction = {
  type: 'function';
  name: string;
  stateMutability: 'pure' | 'view' | 'nonpayable' | 'payable';
  inputs: AbiParam[];
  outputs: AbiParam[];
};

/** Which token an amount is of: a fixed contract, the token picked on an earlier screen, or the network's own coin. */
export type TokenRef = { address: Address } | { input: string } | { native: true };

/** The app's ready-made input screens. Each one yields one value. */
export type InputDef =
  /** Number pad → a whole number; with `decimals`, what is typed is scaled by 10^decimals. */
  | { id: string; kind: 'number'; label: string; decimals?: number }
  /** Keyboard → text. */
  | { id: string; kind: 'text'; label: string; maxLength?: number }
  /** Pick one of my tokens on this chain → its contract address. */
  | { id: string; kind: 'token'; label: string }
  /** An amount of a token I hold → the amount in the token's smallest unit. */
  | { id: string; kind: 'amount'; label: string; token: TokenRef }
  /** An address (typed, pasted or from the address book). */
  | { id: string; kind: 'address'; label: string };

export type InputKind = InputDef['kind'];

/**
 * A value handed to a function: what a screen gathered, something worked out
 * (see ValueDef), the owner's own address, or a fixed value written in the
 * recipe. `list` fills an array or a struct, by the ABI type at that place.
 */
export type Operand =
  | { input: string }
  | { value: string }
  | { self: true }
  | { uint: string }
  | { int: string }
  | { address: Address }
  | { bool: boolean }
  | { text: string }
  | { bytes: Hex }
  | { list: Operand[] };

/** The contract a call or a read goes to: a fixed one listed in `contracts`, or the token picked on a screen. */
export type Target = { address: Address } | { input: string };

export type CalcOp = 'add' | 'sub' | 'mul' | 'div' | 'min' | 'max';

/** Values worked out each time the recipe runs, in order: later ones may use earlier ones. */
export type ValueDef =
  /** One read of the chain (a view function). */
  | { id: string; kind: 'read'; label?: string; to: Target; function: RecipeFunction; args: Operand[]; output?: number }
  /** Whole-number arithmetic. `div` rounds down; `sub` below zero stops the run. */
  | { id: string; kind: 'calc'; label?: string; op: CalcOp; a: Operand; b: Operand }
  /** The time now plus this many seconds (Unix seconds). */
  | { id: string; kind: 'deadline'; label?: string; seconds: number };

/** One transaction. They are confirmed and sent one at a time, in order. */
export type Step =
  | { kind: 'call'; label?: string; to: Target; function: RecipeFunction; args: Operand[]; value?: Operand }
  /**
   * An ERC-20 allowance. The amount is always the amount the owner typed for
   * that same token (or 0, which takes the allowance back): never "unlimited".
   */
  | { kind: 'approve'; label?: string; token: Target; spender: { address: Address }; amount: { input: string } | { uint: '0' } };

/** A fixed contract the recipe touches, with how its published source was checked when the recipe was made. */
export type ContractRef = {
  address: Address;
  name: string;
  /** 'exact' / 'partial': verified on the public source repository. 'fixture': the development chain's stand-in. */
  verified: 'exact' | 'partial' | 'fixture';
  /** For a proxy: the implementation whose ABI the functions were taken from. */
  implementation?: Address;
  checkedAt: number;
};

export type Recipe = {
  version: typeof RECIPE_VERSION;
  name: string;
  description: string;
  /** A recipe is pinned to one chain. */
  chainId: number;
  contracts: ContractRef[];
  inputs: InputDef[];
  values: ValueDef[];
  steps: Step[];
};

export type RecipeIssue = { path: string; message: string };
export type RecipeCheck = { ok: true; recipe: Recipe } | { ok: false; issues: RecipeIssue[] };

/** What a value is, as far as the checks care. */
export type ValueType = 'uint' | 'int' | 'address' | 'bool' | 'string' | 'bytes' | 'list';

const ID = /^[a-z][A-Za-z0-9_]{0,23}$/;
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
const ELEMENTARY = /^(?:u?int(?:8|16|24|32|40|48|56|64|72|80|88|96|104|112|120|128|136|144|152|160|168|176|184|192|200|208|216|224|232|240|248|256)?|address|bool|string|bytes(?:[1-9]|[12][0-9]|3[0-2])?|tuple)$/;
/** "[]" or "[n]" at the end of a type; a size is written without leading zeros and is not zero. */
const ARRAY_SUFFIX = /\[((?:[1-9]\d{0,3})?)\]$/;
/**
 * Characters that are not seen but change what is seen: control codes,
 * the Unicode "format" characters (zero-width, direction marks and
 * overrides, soft hyphen, byte-order mark, tags), the line and paragraph
 * separators, and letters that are drawn as blanks. A recipe's names,
 * labels and fixed text may not contain them, nor the code points
 * Unicode keeps unassigned and drawn as nothing (U+FFF0–FFF8,
 * U+E0080–E00FF, U+E01F0–E0FFF; audit A2-L1). Unlike the list in
 * tokens/lookalike.ts, variation selectors 17 to 256 (U+E0100–E01EF)
 * are allowed: they choose how a kanji is drawn, as in a name.
 * The list is shared beyond recipes: hasHiddenCharacters also refuses a
 * shop's names (shop.ts) and an account's name (accounts.ts) holding one,
 * and withoutHiddenCharacters takes them out of a contract's reason for
 * failing (describe.ts), of names read from a contract or the source
 * repository, and of text looked at as a possible secret (audit A2-L67,
 * round 6).
 */
const CONTROL =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u0600-\u0605\u061c\u06dd\u070f\u0890\u0891\u08e2\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff0-\ufffb]|\ud804[\udcbd\udccd]|\ud80d[\udc30-\udc3f]|\ud82f[\udca0-\udca3]|\ud834[\udd73-\udd7a]|\udb40[\udc00-\udcff\uddf0-\udfff]|[\udb41-\udb43][\udc00-\udfff]/;

/**
 * Whether text holds at least one character that is drawn: not only
 * spaces, marks that sit on other letters, variation selectors, halves of
 * characters and the like (text made of those alone looks empty).
 */
export function hasSomethingToSee(s: string): boolean {
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c <= 0x20 || (c >= 0x7f && c <= 0xa0)) continue;
    if (c >= 0xd800 && c <= 0xdfff) continue;
    if ((c >= 0x300 && c <= 0x36f) || (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0xfff0 && c <= 0xffff)) continue;
    if ((c >= 0x1d159 && c <= 0x1d17a) || (c >= 0xe0000 && c <= 0xe0fff)) continue;
    if (/\s/.test(ch) || CONTROL.test(ch)) continue;
    return true;
  }
  return false;
}

/**
 * Whether text holds half of a character: a surrogate without its other half. That is no text but broken UTF-16. It
 * is drawn as a mark of its own, and the words on either side are read apart (audit A2-L67, round 6).
 */
export function hasLoneSurrogate(s: string): boolean {
  // A string is walked by characters: a pair comes as one, past U+FFFF; a half alone comes as itself.
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0xd800 && c <= 0xdfff) return true;
  }
  return false;
}

/** Text without those characters (a line feed is one of them here). */
export function withoutHiddenCharacters(s: string): string {
  return s.replace(new RegExp(CONTROL.source, 'g'), '');
}

/** Whether text carries characters that are not seen but change what is seen (a line feed is not counted). */
export function hasHiddenCharacters(s: string): boolean {
  return CONTROL.test(s.replace(/\n/g, ''));
}

/** What an emoji is made of, near enough: the pictures, and the signs joined to them (♀, ⚕, ✈, ❤, ➡). */
const pictureOf = (c: number | undefined) => c !== undefined && ((c >= 0x1f000 && c <= 0x1faff) || (c >= 0x2190 && c <= 0x2bff));
/**
 * The same for a shop's name (audit A4-I131), where the joiner U+200D between two emoji is no hidden character: it is
 * what makes one picture of them (a cook, a family). Anywhere else it is one.
 */
export function hasHiddenInName(s: string): boolean {
  const chars = Array.from(s, (ch) => ch.codePointAt(0)!);
  const kept = chars.filter((c, i) => {
    if (c !== 0x200d || !pictureOf(chars[i + 1])) return true;
    // A variation selector may stand between the picture and the joiner (a skin tone is itself among the pictures).
    return !pictureOf(chars[i - 1] === 0xfe0f ? chars[i - 2] : chars[i - 1]);
  });
  return hasHiddenCharacters(kept.length === chars.length ? s : String.fromCodePoint(...kept));
}
const UINT_MAX = 2n ** 256n - 1n;
const INT_MIN = -(2n ** 255n);
const INT_MAX = 2n ** 255n - 1n;
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/** "deposit(uint256,address)": a function's name and input types, the way selectors are made. */
export function signatureOf(fn: Pick<RecipeFunction, 'name' | 'inputs'>): string {
  return `${fn.name}(${fn.inputs.map(canonicalType).join(',')})`;
}

function canonicalType(p: AbiParam): string {
  if (!p.type.startsWith('tuple')) return p.type.replace(/^(u?int)(?=$|\[)/, '$1256');
  return `(${(p.components ?? []).map(canonicalType).join(',')})${p.type.slice('tuple'.length)}`;
}

/** The first four bytes of a call's data. */
export function selectorOf(fn: Pick<RecipeFunction, 'name' | 'inputs'>): Hex {
  return keccak256(stringToHex(signatureOf(fn))).slice(0, 10) as Hex;
}

const sel = (signature: string) => keccak256(stringToHex(signature)).slice(0, 10);

/**
 * Functions that hand out the power to move the owner's tokens or to act
 * for their account. A plain `call` step may not use them: an ERC-20
 * allowance has its own step kind with its own rules, and the rest
 * (allowances by signature, Permit2, operators, managers) are not offered
 * at all.
 */
const ALLOWANCE_SELECTORS: Record<string, string> = Object.fromEntries(
  [
    'approve(address,uint256)',
    'increaseAllowance(address,uint256)',
    'increaseApproval(address,uint256)',
    'permit(address,address,uint256,uint256,uint8,bytes32,bytes32)',
    'permit(address,address,uint256,uint256,bool,uint8,bytes32,bytes32)',
    'approve(address,address,uint160,uint48)',
    'permit(address,((address,uint160,uint48,uint48),address,uint256),bytes)',
    'permit(address,((address,uint160,uint48,uint48)[],address,uint256),bytes)',
    // Approve and call in one (ERC-1363 and its forerunners).
    'approveAndCall(address,uint256)',
    'approveAndCall(address,uint256,bytes)',
    // Operators (ERC-777, ERC-6909) and credit lines.
    'authorizeOperator(address)',
    'approve(address,uint256,uint256)',
    'approveDelegation(address,uint256)',
    // "This address may act for my account", as some lending and vault systems spell it.
    'hope(address)',
    'cdpAllow(uint256,address,uint256)',
    'grantPermission(uint128,bytes32,address)',
    // Signatures made by sending a transaction: a hash approved on chain is as good as signed (a multisig owner's
    // approveHash, an exchange's preSign, a marketplace order validated in advance).
    'approveHash(bytes32)',
    'preSign(bytes32)',
    'preSign(bytes32,address,bytes)',
    'setPreSignature(bytes,bool)',
    'validate(((address,address,(uint8,address,uint256,uint256,uint256)[],(uint8,address,uint256,uint256,uint256,address)[],uint8,uint256,uint256,bytes32,uint256,bytes32,uint256),bytes)[])',
  ].map((s) => [sel(s), s]),
);

/**
 * Switches: "this address may act for me: yes or no", with the yes or no
 * as the last value. A recipe may only switch one off (a fixed `false`).
 * The number is the place of that last value among the call's words.
 */
const SWITCH_SELECTORS: Record<string, number> = Object.fromEntries(
  [
    'setApprovalForAll(address,bool)',
    'setOperator(address,bool)',
    'allow(address,bool)',
    'trust(address,bool)',
    'setDelegate(address,bool)',
    'delegateAll(address,bytes32,bool)',
    'setRelayerApproval(address,address,bool)',
  ].map((s) => [sel(s), s.split(',').length - 1]),
);

/**
 * No list of such functions can be complete, so the name is looked at too:
 * a function that takes an address and whose name speaks of approving,
 * allowing, permits, authorising, operators, managers, relayers, trust or
 * permissions is not offered as a plain call, unless its name says it
 * takes such a thing back. (A name proves nothing about a contract written
 * to deceive, and a harmless function may be caught: this is for the
 * standard interfaces and their relatives, where names mean what they say.
 * What catches the rest is that an address written into a recipe is shown
 * and warned about wherever it goes.)
 */
const GRANT_NAME = /approv|^allow(?!list)|allowance|permit|authoriz|authoris|operator|^hope$|^grant|manager|relayer|^trust|permission|^delegate(all|contract|erc)|^setdelegate|presign|^sign(hash|message|order|digest)?$/i;
const TAKES_BACK = /^(decrease|revoke|remove|cancel|deny|disallow|disapprove|unauthori[sz]e|deauthori[sz]e|nope|untrust|renounce)/i;

const takesAddress = (params: AbiParam[]): boolean => params.some((p) => p.type.replace(/\[\d*\]/g, '') === 'address' || takesAddress(p.components ?? []));
/** A 32-byte value: the shape of a hash, and so of something signed by being approved. */
const takesHash = (params: AbiParam[]): boolean => params.some((p) => p.type.replace(/\[\d*\]/g, '') === 'bytes32' || takesHash(p.components ?? []));

/**
 * What a function is as far as handing out power goes: 'grant' (never a
 * plain call), 'switch' (only with its last value a fixed false), or null.
 */
function grantKind(fn: RecipeFunction): 'grant' | 'switch' | null {
  const selector = selectorOf(fn);
  // (Anything called just "permit" is an approval by signature in one of its many shapes.)
  if (ALLOWANCE_SELECTORS[selector] || fn.name === 'permit') return 'grant';
  if (selector in SWITCH_SELECTORS) return 'switch';
  // A grant-like name over somebody (an address) or over something signed (a hash).
  if (!GRANT_NAME.test(fn.name) || TAKES_BACK.test(fn.name) || !(takesAddress(fn.inputs) || takesHash(fn.inputs))) return null;
  return fn.inputs[fn.inputs.length - 1]?.type === 'bool' ? 'switch' : 'grant';
}

/** Whether a call's first four bytes are one of the listed grants: the runner's last check asks this of the built bytes. */
export function grantsAllowance(selector: string): boolean {
  return selector.toLowerCase() in ALLOWANCE_SELECTORS;
}

/** For a listed switch: the place of its yes-or-no among the call's words (the runner's last check reads that word). */
export function switchWord(selector: string): number | null {
  return SWITCH_SELECTORS[selector.toLowerCase()] ?? null;
}

/** The only functions a recipe may use on a token picked on a screen (its source is not looked up). */
const ERC20: Record<'transfer' | 'balanceOf' | 'allowance' | 'decimals' | 'totalSupply', RecipeFunction> = {
  transfer: {
    type: 'function',
    name: 'transfer',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  balanceOf: {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  allowance: {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  decimals: { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint8' }] },
  totalSupply: { type: 'function', name: 'totalSupply', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] },
};

/** The standard ERC-20 function of this name and these input types, if it is one a picked token may be asked. */
export function erc20Function(signature: string): RecipeFunction | null {
  return Object.values(ERC20).find((f) => signatureOf(f) === signature) ?? null;
}

class Issues {
  list: RecipeIssue[] = [];
  add(path: string, message: string) {
    if (this.list.length < 40) this.list.push({ path, message });
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Only the keys named may be present: a recipe carries nothing the app does not understand. */
function onlyKeys(v: Record<string, unknown>, keys: string[], path: string, issues: Issues): void {
  for (const k of Object.keys(v)) if (!keys.includes(k)) issues.add(`${path}.${k}`, `Unknown field "${k}". Allowed: ${keys.join(', ')}.`);
}

function text(v: unknown, max: number, path: string, issues: Issues, opts: { empty?: boolean } = {}): string {
  if (typeof v !== 'string') {
    issues.add(path, 'Must be text.');
    return '';
  }
  const s = v.trim();
  if (!s && !opts.empty) issues.add(path, 'Must not be empty.');
  if (Array.from(s).length > max) issues.add(path, `Too long (at most ${max} characters).`);
  if (hasHiddenCharacters(s)) issues.add(path, 'Contains control or invisible characters.');
  if (hasLoneSurrogate(s)) issues.add(path, 'Contains half of a character (a lone surrogate).');
  // A long gap can push words out of sight, or make one line look like two fields.
  if (/\s{3,}/.test(s.replace(/\n/g, ''))) issues.add(path, 'Contains a long run of spaces.');
  if (s && !hasSomethingToSee(s)) issues.add(path, 'Must contain something that can be seen.');
  return s;
}

/**
 * Quotation marks and the ends of sentences. A name or a label is shown
 * inside the app's own sentences ("拡張機能「…」を実行します"): with these,
 * it could close the quotation and go on in the app's voice.
 */
export const BREAKS_OUT = /[「」『』【】〈〉《》〔〕"'“”‘’`。．！？!?]/;
/**
 * Quotation marks alone: the description is sentences, but with these it
 * could still pass part of itself off as the app's words, or, sent back to
 * an AI when the extension is changed, close the field it is wrapped in
 * (audit L16).
 */
const QUOTES = /[「」『』【】〈〉《》〔〕"'“”‘’`]/;

function label(v: unknown, path: string, issues: Issues): string {
  const s = text(v, LIMITS.label, path, issues);
  if (s.includes('\n')) issues.add(path, 'Must be one line.');
  if (BREAKS_OUT.test(s)) issues.add(path, 'Must be a plain name: no quotation marks and no sentence endings (。！？!?).');
  noSecretTalk(s, path, issues);
  return s;
}

/**
 * Words that speak of the wallet's secrets: the secret words (ひみつの言葉), a
 * recovery phrase (復元), a seed, a private key, a password or a PIN, in
 * Japanese or English. Nothing of the kind is ever entered into a recipe's
 * screens, so no name, description or label may mention it: a text screen
 * labelled 「本人確認：ひみつの言葉」 is the start of a trick (audit L14).
 * English words also run together ("seedphrase", "recoverywords"; audit
 * A2-L67 review), or are joined by an underscore, which is read as a space
 * ("seed_phrase", "private_key", "my_seed"; audit A2-L67, round 3).
 */
const SECRET_TALK_JA = /(?:ひみつ|秘密)の?(?:ことば|言葉|かぎ|鍵)|秘密鍵|復元|ふくげん|しーど|にーもにっく|りかばり|ぱすふれーず|合言葉|あいことば|ぱすわーど|暗証|あんしょう|(?:12|15|18|21|24)(?:個|こ)?の?(?:単語|たんご|ことば|言葉)/;
const SECRET_TALK_EN = /\b(?:seeds?|mnemonics?|recovery|(?:seed|recovery|mnemonic)\s*(?:phrases?|words?)|passphrases?|passwords?|passcodes?|pins?|private\s*keys?|secret\s*(?:phrases?|words?|keys?)|backup\s*(?:phrases?|words?)|(?:12|15|18|21|24)\s*words)\b/i;
/** The signs ℠, ℡ and ™, which NFKC turns into the letters SM, TEL and TM. */
const SIGNS_AS_LETTERS = /[\u2120-\u2122]/g;
/**
 * Variation selectors (VS1 to VS16, VS17 to VS256): they choose how an emoji or a kanji is drawn, and draw nothing
 * after a letter. The words shown keep them; the words looked at are read without them (audit A2-L67 review; recipe
 * texts, round 5).
 */
const VARIATION_SELECTORS = /[\ufe00-\ufe0f]|\udb40[\udd00-\uddef]/g;
// Both have the g flag: they are used with replace only and stay in this file, and describe.ts calls the two functions
// below. A shared regex with the g flag would carry lastIndex from one test or exec to the next (audit A2-L67, round 5).

/** Text with ℠, ℡ and ™ set apart: each becomes a space. */
export function signsApart(text: string): string {
  return text.replace(SIGNS_AS_LETTERS, ' ');
}

/** Text without variation selectors. */
export function withoutVariationSelectors(text: string): string {
  return text.replace(VARIATION_SELECTORS, '');
}

/**
 * Whether text speaks of the wallet's secrets (see SECRET_TALK_JA): also in katakana, full-width letters, with spaces
 * or unseen characters between, or, in English, with an underscore between words (`\b` takes "_" for a letter).
 * Variation selectors are taken out first, as they draw nothing between letters: "private" VS16 "key" is read as
 * "privatekey" (audit A2-L67, round 5). ℠, ℡ and ™ are then read both ways: as the letters NFKC turns them into, and
 * set apart as a space, a mark stuck to a word ("seed™ phrase", "Enter PIN™", "ひみつ™の言葉"; audit A2-L67, round 4),
 * also with VS16 after the sign, as phone keyboards write it ("private™" VS16 " key", round 5). Text without them
 * is read once. The check of a contract's reason for failing reads this way only; the recipe check also reads the
 * text as written (readsAsWritten, round 6).
 */
export function speaksOfSecrets(text: string): boolean {
  const bare = withoutVariationSelectors(text);
  const apart = signsApart(bare);
  return secretWordsIn(bare) || (apart !== bare && secretWordsIn(apart));
}

/**
 * The reading speaksOfSecrets made before round 5: the text as written, variation selectors kept, also with ℠, ℡ and
 * ™ set apart. A selector draws nothing, but it is no letter: after a sign that NFKC turns into a letter it keeps that
 * letter off the word after it. "ℹ" VS16 "PIN" is read as "i", VS16, "PIN" here, where the text without the selector
 * reads "iPIN" ("Ⓜ" VS16 "Seed phrase" the same way). The recipe check reads both ways, so it keeps every refusal it
 * made before round 5 (audit A2-L67, round 6).
 */
function readsAsWritten(text: string): boolean {
  const apart = signsApart(text);
  return secretWordsIn(text) || (apart !== text && secretWordsIn(apart));
}

/** One reading of speaksOfSecrets or readsAsWritten: the Japanese and the English words of secrets. */
function secretWordsIn(text: string): boolean {
  const s = withoutHiddenCharacters(text.normalize('NFKC'));
  const hiragana = s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/\s+/g, '');
  return SECRET_TALK_JA.test(hiragana) || SECRET_TALK_EN.test(s.replace(/_/g, ' '));
}

/** Whether text speaks of the wallet's secrets, read both ways the recipe check reads it (shared with info pages, page.ts). */
export function talksOfSecrets(s: string): boolean {
  return speaksOfSecrets(s) || readsAsWritten(s);
}

function noSecretTalk(s: string, path: string, issues: Issues): void {
  if (speaksOfSecrets(s) || readsAsWritten(s)) issues.add(path, 'Must not speak of secret words, a recovery phrase, a seed, a private key, a password or a PIN: none of these is ever entered into an extension, and the app refuses to ask for them.');
}

function address(v: unknown, path: string, issues: Issues, opts: { zero?: boolean } = {}): Address {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(v)) {
    issues.add(path, 'Must be an address (0x and 40 hex characters).');
    return ZERO_ADDRESS;
  }
  const mixed = v.slice(2) !== v.slice(2).toLowerCase() && v.slice(2) !== v.slice(2).toUpperCase();
  if (mixed && !isAddress(v, { strict: true })) {
    issues.add(path, 'The address has a wrong checksum (its capital letters do not match).');
    return ZERO_ADDRESS;
  }
  const a = getAddress(v);
  if (!opts.zero && a === ZERO_ADDRESS) issues.add(path, 'The zero address is not allowed here.');
  return a;
}

function abiParams(v: unknown, path: string, issues: Issues, depth = 0): AbiParam[] {
  if (!Array.isArray(v)) {
    issues.add(path, 'Must be a list of parameters.');
    return [];
  }
  if (v.length > 24) issues.add(path, 'Too many parameters.');
  return v.slice(0, 24).map((p, i) => {
    const at = `${path}[${i}]`;
    if (!isObject(p) || typeof p.type !== 'string') {
      issues.add(at, 'Must be a parameter with a type.');
      return { name: '', type: 'bool' };
    }
    const name = typeof p.name === 'string' && (p.name === '' || IDENT.test(p.name)) ? p.name : '';
    let base = p.type;
    let dims = 0;
    while (ARRAY_SUFFIX.test(base)) {
      base = base.replace(ARRAY_SUFFIX, '');
      dims++;
    }
    if (!ELEMENTARY.test(base) || dims > 2) issues.add(`${at}.type`, `Type "${p.type}" is not supported.`);
    if (base === 'tuple') {
      if (!Array.isArray(p.components) || !p.components.length) issues.add(at, 'A struct needs its fields ("components").');
      if (depth >= LIMITS.depth) issues.add(at, 'Structs are nested too deep.');
      else return { name, type: p.type, components: abiParams(p.components, `${at}.components`, issues, depth + 1) };
    }
    // "uint" and "int" are written out as uint256 and int256: the type kept here is the one the
    // call's first four bytes are made from, so what is checked is what is sent.
    return { name, type: p.type.replace(/^(u?int)(?=$|\[)/, '$1256') };
  });
}

/** Reads one function of an ABI, keeping only what a call needs (legacy fields such as `constant` are dropped). */
function abiFunction(v: unknown, path: string, issues: Issues): RecipeFunction {
  const blank: RecipeFunction = { type: 'function', name: 'unknown', stateMutability: 'nonpayable', inputs: [], outputs: [] };
  if (!isObject(v)) {
    issues.add(path, 'Must be one function of the contract ABI.');
    return blank;
  }
  if (v.type !== 'function') issues.add(`${path}.type`, 'Must be "function".');
  const name = typeof v.name === 'string' && IDENT.test(v.name) ? v.name : '';
  if (!name) issues.add(`${path}.name`, 'Must be a function name.');
  const m = v.stateMutability;
  if (m !== 'pure' && m !== 'view' && m !== 'nonpayable' && m !== 'payable') {
    issues.add(`${path}.stateMutability`, 'Must be pure, view, nonpayable or payable.');
    return { ...blank, name: name || 'unknown' };
  }
  return {
    type: 'function',
    name: name || 'unknown',
    stateMutability: m,
    inputs: abiParams(v.inputs, `${path}.inputs`, issues),
    outputs: abiParams(v.outputs ?? [], `${path}.outputs`, issues),
  };
}

/**
 * The functions of a published ABI that a recipe could use. Entries that are
 * not functions, or that use types a recipe cannot fill, are left out.
 */
export function parseAbiFunctions(abi: unknown): RecipeFunction[] {
  if (!Array.isArray(abi)) return [];
  const out: RecipeFunction[] = [];
  for (const item of abi.slice(0, 2000)) {
    if (!isObject(item) || item.type !== 'function') continue;
    const issues = new Issues();
    const fn = abiFunction(item, 'abi', issues);
    if (!issues.list.length) out.push(fn);
  }
  return out;
}

type Env = {
  inputs: Map<string, InputDef>;
  /** Values defined so far, with what they are. */
  values: Map<string, ValueType>;
  contracts: Set<string>;
  usedInputs: Set<string>;
  usedValues: Set<string>;
  /** The token each worked-out value is an amount of, where the app itself can tell (see `unitOfValue`). */
  units: Map<string, TokenRef>;
};

/** The token an operand is an amount of, as far as the app itself can tell: an amount screen's token, or a value's worked-out unit. */
function tokenOfOperand(op: Operand, env: Env): TokenRef | null {
  if ('input' in op) {
    const d = env.inputs.get(op.input);
    return d?.kind === 'amount' ? d.token : null;
  }
  if ('value' in op) return env.units.get(op.value) ?? null;
  return null;
}

/** The standard token reads whose answer is, by the standard, an amount of the very token asked. */
const AMOUNT_READS = new Set(['balanceOf(address)', 'allowance(address,address)', 'totalSupply()']);

/**
 * Which token a worked-out value is an amount of. A recipe has no say in
 * this (it cannot label a number): the app works it out from where the
 * number came from, and only where that is certain.
 * - A standard balance, allowance or supply read from a token is an amount of that token.
 * - The smaller or larger of two amounts of one token, their sum or their difference, is an amount of that token.
 * - Anything else (another contract's answer, a product, a quotient, a deadline) is a plain number.
 */
function unitOfValue(def: ValueDef, unitOf: (op: Operand) => TokenRef | null): TokenRef | null {
  if (def.kind === 'read') return AMOUNT_READS.has(signatureOf(def.function)) && !def.output ? def.to : null;
  if (def.kind === 'calc' && (def.op === 'min' || def.op === 'max' || def.op === 'add' || def.op === 'sub')) {
    const a = unitOf(def.a);
    const b = unitOf(def.b);
    return a && b && sameUnit(a, b) ? a : null;
  }
  return null;
}

const sameUnit = (a: TokenRef, b: TokenRef) =>
  ('native' in a && 'native' in b) || ('address' in a && 'address' in b && a.address.toLowerCase() === b.address.toLowerCase()) || ('input' in a && 'input' in b && a.input === b.input);

/** The token each worked-out value of a checked recipe is an amount of (absent: a plain number). */
export function valueUnits(recipe: Recipe): Map<string, TokenRef> {
  const units = new Map<string, TokenRef>();
  const unitOf = (op: Operand): TokenRef | null => {
    if ('input' in op) {
      const d = recipe.inputs.find((x) => x.id === op.input);
      return d?.kind === 'amount' ? d.token : null;
    }
    return 'value' in op ? (units.get(op.value) ?? null) : null;
  };
  for (const v of recipe.values) {
    const u = unitOfValue(v, unitOf);
    if (u) units.set(v.id, u);
  }
  return units;
}

const inputType = (d: InputDef): ValueType => (d.kind === 'number' || d.kind === 'amount' ? 'uint' : d.kind === 'text' ? 'string' : 'address');

/** What stands where a name should, for an issue's text. Never String(): a value that turns into nothing throws there (audit A4-J249). */
const named = (x: unknown): string => (typeof x === 'string' ? x : (JSON.stringify(x) ?? 'nothing').slice(0, 80));

/** Reads one operand and says what it is. `null`: it was not an operand at all. */
function operand(v: unknown, path: string, env: Env, issues: Issues, depth = 0): { op: Operand; type: ValueType } | null {
  if (!isObject(v) || Object.keys(v).length !== 1) {
    issues.add(path, 'Must have exactly one of: input, value, self, uint, int, address, bool, text, bytes, list.');
    return null;
  }
  const [key] = Object.keys(v);
  const x = v[key];
  switch (key) {
    case 'input': {
      const d = typeof x === 'string' ? env.inputs.get(x) : undefined;
      if (!d) {
        issues.add(path, `There is no input "${named(x)}".`);
        return null;
      }
      env.usedInputs.add(d.id);
      return { op: { input: d.id }, type: inputType(d) };
    }
    case 'value': {
      const t = typeof x === 'string' ? env.values.get(x) : undefined;
      if (!t) {
        issues.add(path, `There is no earlier value "${named(x)}" (a value may only use values defined before it).`);
        return null;
      }
      env.usedValues.add(x as string);
      return { op: { value: x as string }, type: t };
    }
    case 'self':
      if (x !== true) issues.add(path, '"self" must be true.');
      return { op: { self: true }, type: 'address' };
    case 'uint': {
      if (typeof x !== 'string' || !/^\d{1,78}$/.test(x) || BigInt(x) > UINT_MAX) {
        issues.add(path, 'A fixed number must be a decimal string of a whole number that fits in 256 bits.');
        return null;
      }
      return { op: { uint: BigInt(x).toString() }, type: 'uint' };
    }
    case 'int': {
      if (typeof x !== 'string' || !/^-?\d{1,78}$/.test(x) || BigInt(x) > INT_MAX || BigInt(x) < INT_MIN) {
        issues.add(path, 'A fixed signed number must be a decimal string that fits in 256 bits.');
        return null;
      }
      return { op: { int: BigInt(x).toString() }, type: 'int' };
    }
    case 'address':
      return { op: { address: address(x, path, issues, { zero: true }) }, type: 'address' };
    case 'bool':
      if (typeof x !== 'boolean') {
        issues.add(path, '"bool" must be true or false.');
        return null;
      }
      return { op: { bool: x }, type: 'bool' };
    case 'text':
      // Fixed text is the recipe's own words inside a call: it is shown whole on the sheet, so it is kept to one
      // short line with nothing unseen in it (it could otherwise draw lines of its own there), and no half of a character
      // (sent, it would become U+FFFD: what is shown would not be what is sent; review of round 6, A2-L67).
      if (typeof x !== 'string' || Array.from(x).length > LIMITS.fixedText || x.includes('\n') || hasHiddenCharacters(x) || hasLoneSurrogate(x) || /\s{3,}/.test(x)) {
        issues.add(path, `Fixed text must be one line of at most ${LIMITS.fixedText} characters, without control or invisible characters or long runs of spaces.`);
        return null;
      }
      return { op: { text: x }, type: 'string' };
    case 'bytes':
      if (typeof x !== 'string' || !/^0x(?:[0-9a-fA-F]{2}){0,32}$/.test(x)) {
        issues.add(path, 'Fixed bytes must be hex of at most 32 bytes.');
        return null;
      }
      return { op: { bytes: x.toLowerCase() as Hex }, type: 'bytes' };
    case 'list': {
      if (!Array.isArray(x) || x.length > LIMITS.list) {
        issues.add(path, `A list must have at most ${LIMITS.list} items.`);
        return null;
      }
      if (depth >= LIMITS.depth) {
        issues.add(path, 'Lists are nested too deep.');
        return null;
      }
      const items = x.map((item, i) => operand(item, `${path}.list[${i}]`, env, issues, depth + 1));
      if (items.some((i) => !i)) return null;
      return { op: { list: items.map((i) => i!.op) }, type: 'list' };
    }
    default:
      issues.add(path, `Unknown kind of value "${key}".`);
      return null;
  }
}

/** What an operand that already passed `operand()` is. */
function typeOf(op: Operand, env: Env): ValueType {
  if ('list' in op) return 'list';
  if ('input' in op) return inputType(env.inputs.get(op.input)!);
  if ('value' in op) return env.values.get(op.value)!;
  if ('uint' in op) return 'uint';
  if ('int' in op) return 'int';
  if ('address' in op || 'self' in op) return 'address';
  if ('bool' in op) return 'bool';
  if ('text' in op) return 'string';
  return 'bytes';
}

/** Whether an operand may fill a parameter of this ABI type. */
function fits(param: AbiParam, op: Operand, env: Env, path: string, issues: Issues): void {
  const array = ARRAY_SUFFIX.exec(param.type);
  if (array) {
    if (!('list' in op)) return issues.add(path, `"${param.type}" needs a list.`);
    if (array[1] !== '' && op.list.length !== Number(array[1])) return issues.add(path, `"${param.type}" needs exactly ${array[1]} items.`);
    const inner: AbiParam = { ...param, type: param.type.replace(ARRAY_SUFFIX, '') };
    op.list.forEach((item, i) => fits(inner, item, env, `${path}.list[${i}]`, issues));
    return;
  }
  if (param.type === 'tuple') {
    const parts = param.components ?? [];
    if (!('list' in op)) return issues.add(path, 'A struct needs a list with one item per field.');
    if (op.list.length !== parts.length) return issues.add(path, `This struct has ${parts.length} fields.`);
    op.list.forEach((item, i) => fits(parts[i], item, env, `${path}.list[${i}]`, issues));
    return;
  }
  const t = typeOf(op, env);
  if (param.type.startsWith('uint')) {
    if (t !== 'uint') issues.add(path, `"${param.type}" needs a whole number, not ${words(t)}.`);
  } else if (param.type.startsWith('int')) {
    if (t !== 'uint' && t !== 'int') issues.add(path, `"${param.type}" needs a number, not ${words(t)}.`);
  } else if (param.type === 'address') {
    if (t !== 'address') issues.add(path, `"address" needs an address, not ${words(t)}.`);
  } else if (param.type === 'bool') {
    if (t !== 'bool') issues.add(path, `"bool" needs true or false, not ${words(t)}.`);
  } else if (param.type === 'string') {
    if (t !== 'string') issues.add(path, `"string" needs text, not ${words(t)}.`);
  } else if (param.type === 'bytes') {
    // Opaque data cannot be read on the confirmation sheet, so only "nothing" is allowed.
    if (!('bytes' in op) || op.bytes !== '0x') issues.add(path, 'A "bytes" parameter may only be empty ({"bytes":"0x"}) in a recipe.');
  } else if (param.type.startsWith('bytes')) {
    const n = Number(param.type.slice(5));
    if (!('bytes' in op) || (op.bytes.length - 2) / 2 !== n) issues.add(path, `"${param.type}" needs fixed bytes of exactly ${n} bytes.`);
  } else {
    issues.add(path, `Type "${param.type}" is not supported.`);
  }
}

const words = (t: ValueType) => ({ uint: 'a whole number', int: 'a signed number', address: 'an address', bool: 'true/false', string: 'text', bytes: 'bytes', list: 'a list' })[t];

function args(fn: RecipeFunction, v: unknown, path: string, env: Env, issues: Issues): Operand[] {
  if (!Array.isArray(v)) {
    issues.add(path, 'Must be a list with one value per function parameter.');
    return [];
  }
  if (v.length !== fn.inputs.length) {
    issues.add(path, `${signatureOf(fn)} takes ${fn.inputs.length} values, but ${v.length} were given.`);
    return [];
  }
  const out: Operand[] = [];
  v.forEach((item, i) => {
    const at = `${path}[${i}]`;
    const o = operand(item, at, env, issues);
    if (!o) return;
    fits(fn.inputs[i], o.op, env, at, issues);
    out.push(o.op);
  });
  return out;
}

function target(v: unknown, path: string, env: Env, issues: Issues): Target | null {
  if (!isObject(v) || Object.keys(v).length !== 1) {
    issues.add(path, 'Must be {"address": "0x…"} (a contract listed in "contracts") or {"input": "<a token input>"}.');
    return null;
  }
  if ('address' in v) {
    const a = address(v.address, `${path}.address`, issues);
    if (!env.contracts.has(a.toLowerCase())) issues.add(path, `The contract ${a} is not listed in "contracts".`);
    return { address: a };
  }
  if ('input' in v) {
    const d = typeof v.input === 'string' ? env.inputs.get(v.input) : undefined;
    if (!d || d.kind !== 'token') {
      issues.add(path, `"${named(v.input)}" is not a token input.`);
      return null;
    }
    env.usedInputs.add(d.id);
    return { input: d.id };
  }
  issues.add(path, 'Must be {"address": …} or {"input": …}.');
  return null;
}

/** On a token picked on a screen, only the standard ERC-20 functions, exactly as the standard writes them. */
function standardOnly(fn: RecipeFunction, to: Target | null, allowed: (keyof typeof ERC20)[], path: string, issues: Issues): void {
  if (!to || !('input' in to)) return;
  const std = allowed.map((k) => ERC20[k]).find((f) => signatureOf(f) === signatureOf(fn));
  if (!std || std.stateMutability !== fn.stateMutability) {
    issues.add(path, `On a token picked by the user only these may be used: ${allowed.map((k) => signatureOf(ERC20[k])).join(', ')}.`);
  }
}

/** The standard token functions whose amount is, by the standard, an amount of the very token being called: where the amount sits. */
const TOKEN_AMOUNT_AT: Record<string, number> = { 'transfer(address,uint256)': 1, 'transferFrom(address,address,uint256)': 2 };

const sameToken = (a: TokenRef | Target, b: TokenRef | Target) =>
  ('address' in a && 'address' in b && a.address.toLowerCase() === b.address.toLowerCase()) || ('input' in a && 'input' in b && a.input === b.input);

/**
 * Checks anything (what an AI handed back, what was read from storage, a
 * hand-written recipe) against the recipe shape and its rules. Returns a
 * clean copy on success; on failure, every problem found, in words the AI
 * can act on.
 */
export function validateRecipe(raw: unknown): RecipeCheck {
  const issues = new Issues();
  if (!isObject(raw)) return { ok: false, issues: [{ path: '', message: 'A recipe must be an object.' }] };
  onlyKeys(raw, ['version', 'name', 'description', 'chainId', 'contracts', 'inputs', 'values', 'steps'], 'recipe', issues);
  if (raw.version !== RECIPE_VERSION) issues.add('version', `Must be ${RECIPE_VERSION}.`);
  const name = text(raw.name, LIMITS.name, 'name', issues);
  if (name.includes('\n')) issues.add('name', 'Must be one line.');
  if (BREAKS_OUT.test(name)) issues.add('name', 'Must be a plain name: no quotation marks and no sentence endings (。！？!?).');
  noSecretTalk(name, 'name', issues);
  const description = text(raw.description ?? '', LIMITS.description, 'description', issues, { empty: true });
  // One paragraph: lines of their own could pass for the app's own notes or ticks.
  if (description.includes('\n')) issues.add('description', 'Must be one paragraph, without line breaks.');
  if (QUOTES.test(description)) issues.add('description', 'Must be plain sentences without quotation marks or brackets of any kind (also no apostrophes: write "does not", not "doesn\'t").');
  noSecretTalk(description, 'description', issues);
  const chainId = typeof raw.chainId === 'number' && Number.isSafeInteger(raw.chainId) && raw.chainId > 0 ? raw.chainId : 0;
  if (!chainId) issues.add('chainId', 'Must be a chain id (a positive whole number).');

  // Contracts
  const contracts: ContractRef[] = [];
  const rawContracts = Array.isArray(raw.contracts) ? raw.contracts : [];
  if (!Array.isArray(raw.contracts)) issues.add('contracts', 'Must be a list.');
  if (rawContracts.length > LIMITS.contracts) issues.add('contracts', `At most ${LIMITS.contracts} contracts.`);
  rawContracts.slice(0, LIMITS.contracts).forEach((c, i) => {
    const at = `contracts[${i}]`;
    if (!isObject(c)) return issues.add(at, 'Must be an object.');
    onlyKeys(c, ['address', 'name', 'verified', 'implementation', 'checkedAt'], at, issues);
    const a = address(c.address, `${at}.address`, issues);
    if (contracts.some((x) => x.address === a)) issues.add(at, 'Listed twice.');
    if (c.verified !== 'exact' && c.verified !== 'partial' && c.verified !== 'fixture') issues.add(`${at}.verified`, 'Must say how the source was checked.');
    if (c.verified === 'fixture' && chainId !== FIXTURE_CHAIN_ID) issues.add(`${at}.verified`, 'A development stand-in is only accepted on the development chain.');
    contracts.push({
      address: a,
      name: text(c.name ?? '', LIMITS.label, `${at}.name`, issues, { empty: true }),
      verified: c.verified === 'exact' || c.verified === 'partial' ? c.verified : 'fixture',
      ...(c.implementation !== undefined ? { implementation: address(c.implementation, `${at}.implementation`, issues) } : null),
      checkedAt: typeof c.checkedAt === 'number' && Number.isFinite(c.checkedAt) ? c.checkedAt : 0,
    });
  });

  const env: Env = {
    inputs: new Map(),
    values: new Map(),
    contracts: new Set(contracts.map((c) => c.address.toLowerCase())),
    usedInputs: new Set(),
    usedValues: new Set(),
    units: new Map(),
  };
  const taken = new Set<string>();
  const id = (v: unknown, path: string): string => {
    // (Names every object already answers to, such as "constructor", are no ids: looked up in a plain table they would seem to be there.)
    if (typeof v !== 'string' || !ID.test(v) || v in {}) {
      issues.add(path, 'An id starts with a small letter and has only letters, digits and _ (at most 24), and is not a reserved word such as "constructor".');
      return '';
    }
    if (taken.has(v)) issues.add(path, `The id "${v}" is used twice.`);
    taken.add(v);
    return v;
  };

  // Inputs
  const inputs: InputDef[] = [];
  const rawInputs = Array.isArray(raw.inputs) ? raw.inputs : [];
  if (!Array.isArray(raw.inputs)) issues.add('inputs', 'Must be a list (it may be empty).');
  if (rawInputs.length > LIMITS.inputs) issues.add('inputs', `At most ${LIMITS.inputs} input screens.`);
  rawInputs.slice(0, LIMITS.inputs).forEach((d, i) => {
    const at = `inputs[${i}]`;
    if (!isObject(d)) return issues.add(at, 'Must be an object.');
    const base = { id: id(d.id, `${at}.id`), label: label(d.label, `${at}.label`, issues) };
    let def: InputDef | null = null;
    switch (d.kind) {
      case 'number': {
        // No "unit": a number is a number. What it is an amount of is for an "amount" input, whose token the app knows.
        onlyKeys(d, ['id', 'kind', 'label', 'decimals'], at, issues);
        const decimals = d.decimals === undefined ? 0 : d.decimals;
        if (typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) issues.add(`${at}.decimals`, 'Must be a whole number from 0 to 36.');
        def = { ...base, kind: 'number', ...(decimals ? { decimals: decimals as number } : null) };
        break;
      }
      case 'text': {
        onlyKeys(d, ['id', 'kind', 'label', 'maxLength'], at, issues);
        const max = d.maxLength === undefined ? undefined : d.maxLength;
        if (max !== undefined && (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > LIMITS.textMax)) issues.add(`${at}.maxLength`, `Must be from 1 to ${LIMITS.textMax}.`);
        def = { ...base, kind: 'text', ...(typeof max === 'number' ? { maxLength: max } : null) };
        break;
      }
      case 'token':
        onlyKeys(d, ['id', 'kind', 'label'], at, issues);
        def = { ...base, kind: 'token' };
        break;
      case 'address':
        onlyKeys(d, ['id', 'kind', 'label'], at, issues);
        def = { ...base, kind: 'address' };
        break;
      case 'amount': {
        onlyKeys(d, ['id', 'kind', 'label', 'token'], at, issues);
        const t = d.token;
        let token: TokenRef | null = null;
        if (isObject(t) && Object.keys(t).length === 1) {
          if (t.native === true) token = { native: true };
          else if ('address' in t) {
            const a = address(t.address, `${at}.token.address`, issues);
            if (!env.contracts.has(a.toLowerCase())) issues.add(`${at}.token`, `The token ${a} is not listed in "contracts". List it, or let the user pick the token with a "token" input.`);
            token = { address: a };
          } else if ('input' in t) {
            const picked = typeof t.input === 'string' ? env.inputs.get(t.input) : undefined;
            if (!picked || picked.kind !== 'token') issues.add(`${at}.token`, 'Must name a "token" input that comes before this one.');
            else {
              env.usedInputs.add(picked.id);
              token = { input: picked.id };
            }
          }
        }
        if (!token) issues.add(`${at}.token`, 'Must be {"address": "0x…"}, {"input": "<token input>"} or {"native": true}.');
        def = { ...base, kind: 'amount', token: token ?? { native: true } };
        break;
      }
      default:
        issues.add(`${at}.kind`, 'Must be one of: number, text, token, amount, address.');
    }
    if (def) {
      inputs.push(def);
      if (def.id) env.inputs.set(def.id, def);
    }
  });

  // Values
  const values: ValueDef[] = [];
  const rawValues = Array.isArray(raw.values) ? raw.values : [];
  if (!Array.isArray(raw.values)) issues.add('values', 'Must be a list (it may be empty).');
  if (rawValues.length > LIMITS.values) issues.add('values', `At most ${LIMITS.values} values.`);
  rawValues.slice(0, LIMITS.values).forEach((d, i) => {
    const at = `values[${i}]`;
    if (!isObject(d)) return issues.add(at, 'Must be an object.');
    const vid = id(d.id, `${at}.id`);
    const lab = d.label === undefined ? null : { label: label(d.label, `${at}.label`, issues) };
    let type: ValueType | null = null;
    switch (d.kind) {
      case 'read': {
        onlyKeys(d, ['id', 'kind', 'label', 'to', 'function', 'args', 'output'], at, issues);
        const fn = abiFunction(d.function, `${at}.function`, issues);
        if (fn.stateMutability !== 'view' && fn.stateMutability !== 'pure') issues.add(`${at}.function`, 'A read must be a view or pure function.');
        const to = target(d.to, `${at}.to`, env, issues);
        standardOnly(fn, to, ['balanceOf', 'allowance', 'decimals', 'totalSupply'], `${at}.function`, issues);
        const a = args(fn, d.args ?? [], `${at}.args`, env, issues);
        const output = d.output === undefined ? 0 : d.output;
        const out = typeof output === 'number' && Number.isInteger(output) ? fn.outputs[output] : undefined;
        if (!out) issues.add(`${at}.output`, `The function has ${fn.outputs.length} outputs; "output" must be the position of one of them.`);
        else if (/^uint\d*$/.test(out.type)) type = 'uint';
        else if (/^int\d*$/.test(out.type)) type = 'int';
        else if (out.type === 'address') type = 'address';
        else if (out.type === 'bool') type = 'bool';
        else issues.add(`${at}.output`, `An output of type "${out.type}" cannot be used. Only numbers, addresses and true/false can.`);
        if (to) {
          const def: ValueDef = { id: vid, kind: 'read', ...lab, to, function: fn, args: a, ...(output ? { output: output as number } : null) };
          values.push(def);
          const of = type === 'uint' ? unitOfValue(def, (op) => tokenOfOperand(op, env)) : null;
          if (of && vid) env.units.set(vid, of);
        }
        break;
      }
      case 'calc': {
        onlyKeys(d, ['id', 'kind', 'label', 'op', 'a', 'b'], at, issues);
        const op = d.op;
        if (op !== 'add' && op !== 'sub' && op !== 'mul' && op !== 'div' && op !== 'min' && op !== 'max') {
          issues.add(`${at}.op`, 'Must be one of: add, sub, mul, div, min, max.');
          break;
        }
        const a = operand(d.a, `${at}.a`, env, issues);
        const b = operand(d.b, `${at}.b`, env, issues);
        for (const [side, o] of [['a', a], ['b', b]] as const) if (o && o.type !== 'uint') issues.add(`${at}.${side}`, `Arithmetic needs whole numbers, not ${words(o.type)}.`);
        // Worked out from two written-in numbers, a value is itself written in, only harder to read (an address can
        // be built that way and pass as a number). There is no reason for it: the number itself can be written.
        if (a && b && 'uint' in a.op && 'uint' in b.op) issues.add(at, 'A value worked out only from fixed numbers is not allowed. Write the resulting number itself.');
        if (a && b) {
          const def: ValueDef = { id: vid, kind: 'calc', ...lab, op, a: a.op, b: b.op };
          values.push(def);
          const of = unitOfValue(def, (o) => tokenOfOperand(o, env));
          if (of && vid) env.units.set(vid, of);
          type = 'uint';
        }
        break;
      }
      case 'deadline': {
        onlyKeys(d, ['id', 'kind', 'label', 'seconds'], at, issues);
        const s = d.seconds;
        if (typeof s !== 'number' || !Number.isInteger(s) || s < LIMITS.deadlineMin || s > LIMITS.deadlineMax) {
          issues.add(`${at}.seconds`, `Must be a whole number of seconds from ${LIMITS.deadlineMin} to ${LIMITS.deadlineMax}.`);
          break;
        }
        values.push({ id: vid, kind: 'deadline', ...lab, seconds: s });
        type = 'uint';
        break;
      }
      default:
        issues.add(`${at}.kind`, 'Must be one of: read, calc, deadline.');
    }
    // Defined only after its own operands were read: a value cannot use itself or a later one.
    if (vid && type) env.values.set(vid, type);
  });

  // Steps
  const steps: Step[] = [];
  const rawSteps = Array.isArray(raw.steps) ? raw.steps : [];
  if (!Array.isArray(raw.steps) || rawSteps.length === 0) issues.add('steps', 'A recipe needs at least one step.');
  if (rawSteps.length > LIMITS.steps) issues.add('steps', `At most ${LIMITS.steps} steps.`);
  rawSteps.slice(0, LIMITS.steps).forEach((d, i) => {
    const at = `steps[${i}]`;
    if (!isObject(d)) return issues.add(at, 'Must be an object.');
    const lab = d.label === undefined ? null : { label: label(d.label, `${at}.label`, issues) };
    if (d.kind === 'call') {
      onlyKeys(d, ['kind', 'label', 'to', 'function', 'args', 'value'], at, issues);
      const fn = abiFunction(d.function, `${at}.function`, issues);
      if (fn.stateMutability === 'view' || fn.stateMutability === 'pure') issues.add(`${at}.function`, 'A step sends a transaction; a view function belongs in "values" as a read.');
      const grant = grantKind(fn);
      if (grant === 'grant') {
        issues.add(`${at}.function`, `${signatureOf(fn)} gives out (or manages) the power to move tokens, or signs something by approving it on chain. Use a step of kind "approve" for an ERC-20 allowance; signatures (also on-chain approvals of a hash), operators and other approvals are not available.`);
      }
      const to = target(d.to, `${at}.to`, env, issues);
      standardOnly(fn, to, ['transfer'], `${at}.function`, issues);
      const a = args(fn, d.args ?? [], `${at}.args`, env, issues);
      if (grant === 'switch') {
        const last = a[fn.inputs.length - 1];
        // Every yes or no of such a function, not only the last: which of them grants is not known for certain.
        const allNo = fn.inputs.every((p, i) => p.type !== 'bool' || (a[i] && 'bool' in a[i] && (a[i] as { bool: boolean }).bool === false));
        if (!(last && 'bool' in last && last.bool === false) || !allNo) {
          issues.add(`${at}.args[${fn.inputs.length - 1}]`, `${signatureOf(fn)} lets an address act for the user. A recipe may only take such an approval back: its last value must be {"bool": false}.`);
        }
      }
      // A token send's amount is an amount of the token being called: a number entered or labelled as an amount of
      // something else would be shown to the owner in the wrong unit.
      const amountAt = to ? TOKEN_AMOUNT_AT[signatureOf(fn)] : undefined;
      const sent = amountAt === undefined ? undefined : a[amountAt];
      const sentOf = sent ? tokenOfOperand(sent, env) : null;
      if (to && sentOf && !sameToken(sentOf, to)) {
        issues.add(`${at}.args[${amountAt}]`, `${signatureOf(fn)} moves the token it is called on, so its amount must be an amount of that same token (an "amount" input of it, or its own balance), not of another token.`);
      }
      let value: Operand | undefined;
      if (d.value !== undefined) {
        if (fn.stateMutability !== 'payable') issues.add(`${at}.value`, 'This function is not payable, so no value can be sent with it.');
        const v = operand(d.value, `${at}.value`, env, issues);
        // What is sent with a call is the network's own coin, and only ever what the owner typed for it on an amount
        // screen (or nothing): never a fixed number, a read (a contract could change its answer later) or arithmetic
        // (audit L15).
        const typed = v && 'input' in v.op ? env.inputs.get(v.op.input) : undefined;
        const ownCoin = typed?.kind === 'amount' && 'native' in typed.token;
        const none = !!v && 'uint' in v.op && v.op.uint === '0';
        if (v && !ownCoin && !none) {
          issues.add(`${at}.value`, 'The value sent with a call must be exactly what the user enters on an "amount" input with {"native": true} (the network\'s own coin), or {"uint": "0"}. A fixed, read or computed value, or an amount of a token, is not allowed.');
        }
        value = v?.op;
      }
      if (to) steps.push({ kind: 'call', ...lab, to, function: fn, args: a, ...(value ? { value } : null) });
    } else if (d.kind === 'approve') {
      onlyKeys(d, ['kind', 'label', 'token', 'spender', 'amount'], at, issues);
      const token = target(d.token, `${at}.token`, env, issues);
      let spender: Address = ZERO_ADDRESS;
      if (!isObject(d.spender) || Object.keys(d.spender).length !== 1 || !('address' in d.spender)) {
        issues.add(`${at}.spender`, 'Must be {"address": "0x…"}: a contract listed in "contracts".');
      } else {
        spender = address(d.spender.address, `${at}.spender.address`, issues);
        if (!env.contracts.has(spender.toLowerCase())) issues.add(`${at}.spender`, `The contract ${spender} is not listed in "contracts".`);
      }
      const amt = d.amount;
      let amount: { input: string } | { uint: '0' } | null = null;
      if (isObject(amt) && Object.keys(amt).length === 1 && amt.uint === '0') amount = { uint: '0' };
      else if (isObject(amt) && Object.keys(amt).length === 1 && typeof amt.input === 'string') {
        const src = env.inputs.get(amt.input);
        if (src?.kind === 'amount' && token && sameToken(src.token, token)) {
          env.usedInputs.add(src.id);
          amount = { input: src.id };
        }
      }
      if (!amount) {
        issues.add(`${at}.amount`, 'An allowance must be exactly the amount the user enters for this same token ({"input": "<an amount input of this token>"}), or {"uint": "0"} to take it back. A fixed or computed allowance is not allowed.');
      }
      if (token && amount) steps.push({ kind: 'approve', ...lab, token, spender: { address: spender }, amount });
    } else {
      issues.add(`${at}.kind`, 'Must be "call" or "approve". Signatures and deploying contracts are not available.');
    }
  });

  for (const d of inputs) if (d.id && !env.usedInputs.has(d.id)) issues.add('inputs', `The input "${d.id}" is never used. Remove it or use it.`);
  for (const v of values) if (v.id && !env.usedValues.has(v.id)) issues.add('values', `The value "${v.id}" is never used. Remove it or use it.`);

  if (issues.list.length) return { ok: false, issues: issues.list };
  return { ok: true, recipe: { version: RECIPE_VERSION, name, description, chainId, contracts, inputs, values, steps } };
}

/**
 * The addresses a fixed value holds: an address, or one packed into fixed
 * bytes or a number the ways contracts take them (20 bytes; 32 bytes with
 * the twelve spare ones in front or behind; the low 160 bits of a whole
 * number, when they fill more than 96 of them). A recipient can be handed
 * over in any of these, so all of them count as an address the recipe
 * wrote in. (What else could hold one is in `chosenIn`.)
 */
export function addressesIn(op: Operand): Address[] {
  if ('address' in op) return [getAddress(op.address)];
  if ('list' in op) return op.list.flatMap(addressesIn);
  if ('bytes' in op) {
    const hex = op.bytes.slice(2).toLowerCase();
    if (/^0+$/.test(hex) || hex === '') return [];
    if (hex.length === 40) return [getAddress(`0x${hex}`)];
    if (hex.length === 64 && hex.startsWith('0'.repeat(24))) return [getAddress(`0x${hex.slice(24)}`)];
    if (hex.length === 64 && hex.endsWith('0'.repeat(24))) return [getAddress(`0x${hex.slice(0, 40)}`)];
    return [];
  }
  if ('uint' in op) return lowAddress(BigInt(op.uint));
  if ('int' in op) return lowAddress(BigInt(op.int));
  return [];
}

const ADDRESS_FLOOR = 2n ** 96n;
const ADDRESS_SPAN = 2n ** 160n;

/**
 * The address in the low 160 bits of a number, when they fill more than 96
 * of them: where contracts that take an address packed into a number put it
 * (with flags, or a pool's kind, in the bits above).
 */
export function lowAddress(n: bigint): Address[] {
  if (n < 0n) return [];
  const low = n % ADDRESS_SPAN;
  return low >= ADDRESS_FLOOR ? [getAddress(`0x${low.toString(16).padStart(40, '0')}`)] : [];
}

/**
 * Whether a parameter is a number wide enough to carry a whole address
 * (160 bits or more): where a contract can take a recipient packed into a
 * number (audit M18).
 */
export function holdsAddressAsNumber(param: AbiParam | null): boolean {
  const m = param ? /^u?int(\d*)$/.exec(param.type) : null;
  return !!m && Number(m[1] || '256') >= 160;
}

/**
 * The worked-out values whose number the recipe or a contract decides, and
 * not the owner (audit M18): a read other than a token's own standard
 * amount reads (whatever the recipe asked, the contract chooses what it
 * answers); arithmetic with a written-in number of 2^96 or more (an
 * address can be packed into it and pass as a number); and anything worked
 * out from one of these. Each with the addresses packed into the
 * written-in numbers it was worked out from. A deadline, an amount the
 * owner typed, and a token's balance, allowance or supply are the owner's
 * or the standard's.
 *
 * Arithmetic on small written-in numbers can still come to an address (a
 * value minus itself, plus one number, times another). What such a value
 * holds is only known when the step is built: the runner looks at the
 * built numbers again (describe.ts, fixedOfBuilt).
 */
export function chosenNumbers(values: readonly ValueDef[]): Map<string, Address[]> {
  const out = new Map<string, Address[]>();
  const from = (op: Operand): Address[] | null => {
    if ('value' in op) return out.get(op.value) ?? null;
    if ('uint' in op) {
      const n = BigInt(op.uint);
      return n >= ADDRESS_FLOOR ? lowAddress(n) : null;
    }
    return null;
  };
  for (const v of values) {
    if (v.kind === 'read') {
      const answer = v.function.outputs[v.output ?? 0];
      const standard = AMOUNT_READS.has(signatureOf(v.function)) && !v.output;
      if (answer && /^u?int\d*$/.test(answer.type) && !standard) out.set(v.id, []);
    } else if (v.kind === 'calc') {
      const a = from(v.a);
      const b = from(v.b);
      if (a || b) out.set(v.id, [...new Set([...(a ?? []), ...(b ?? [])])]);
    }
  }
  return out;
}

/** The parameter one level down: an array's item, or a struct's field. */
export function innerParam(param: AbiParam | null, index: number): AbiParam | null {
  if (!param) return null;
  const array = ARRAY_SUFFIX.exec(param.type);
  if (array) return { ...param, type: param.type.replace(ARRAY_SUFFIX, '') };
  return param.type === 'tuple' ? (param.components?.[index] ?? null) : null;
}

/**
 * Something a step hands over that the owner did not supply and that could
 * carry a destination: an address written into the recipe; a large
 * written-in number, long fixed bytes, or fixed text that could hold an
 * address (packed into the number, the bytes, or written out as text for
 * another chain); or an address a contract answers to a read, which the
 * recipe chose to ask and the contract chooses to answer.
 */
export type Chosen =
  | { kind: 'address'; address: Address }
  | { kind: 'number'; value: string; addresses: Address[] }
  | { kind: 'bytes'; value: Hex; addresses: Address[] }
  | { kind: 'text'; value: string }
  | { kind: 'read'; value: string }
  /**
   * A worked-out number (see `chosenNumbers`) handed to a number wide
   * enough to carry an address: `value` is the value's id, `addresses` the
   * ones packed into written-in numbers it comes from (or, once the step is
   * built, the one the number itself carries).
   */
  | { kind: 'worked-out'; value: string; addresses: Address[] };

const NO_CHOSEN: ReadonlyMap<string, Address[]> = new Map();

/**
 * What in a value handed to a parameter the recipe (and not the owner)
 * decides, of the kinds in `Chosen`. Not a guess at which values look like
 * addresses: anything the owner did not type, that is not their own address,
 * and that is big enough to hold an address, counts. Small numbers, yes or
 * no, and empty or short bytes cannot hold one and do not. `chosen`: the
 * recipe's worked-out values that the recipe or a contract decides (see
 * `chosenNumbers`); a value is followed back to what it was worked out from.
 */
export function chosenIn(op: Operand, param: AbiParam | null, chosen: ReadonlyMap<string, Address[]> = NO_CHOSEN): Chosen[] {
  if ('list' in op) return op.list.flatMap((item, i) => chosenIn(item, innerParam(param, i), chosen));
  if ('input' in op || 'self' in op || 'bool' in op) return [];
  if ('value' in op) {
    // Only a read can answer an address (arithmetic works on numbers): whatever the read was asked, the contract answers.
    if (param?.type === 'address') return [{ kind: 'read', value: op.value }];
    // A number the recipe or a contract decides, going where an address fits packed into a number (audit M18).
    const from = chosen.get(op.value);
    return from && holdsAddressAsNumber(param) ? [{ kind: 'worked-out', value: op.value, addresses: from }] : [];
  }
  if ('address' in op) return [{ kind: 'address', address: getAddress(op.address) }];
  if ('uint' in op || 'int' in op) {
    const n = BigInt('uint' in op ? op.uint : op.int);
    return (n < 0n ? -n : n) >= ADDRESS_FLOOR ? [{ kind: 'number', value: n.toString(), addresses: lowAddress(n) }] : [];
  }
  if ('bytes' in op) {
    const hex = op.bytes.slice(2);
    return hex.length >= 40 && !/^0*$/.test(hex) ? [{ kind: 'bytes', value: op.bytes, addresses: addressesIn(op) }] : [];
  }
  // Addresses of every chain written out are long runs of letters and digits; ordinary words and names are not.
  return /[0-9A-Za-z]{20,}/.test(op.text.normalize('NFKC')) ? [{ kind: 'text', value: op.text }] : [];
}

/** Every fixed address written into a recipe's values (not its targets), for the owner to see before registering. */
export function fixedAddresses(recipe: Recipe): Address[] {
  const out = new Set<Address>();
  const walk = (op: Operand) => addressesIn(op).forEach((a) => out.add(a));
  for (const v of recipe.values) {
    if (v.kind === 'read') v.args.forEach(walk);
    if (v.kind === 'calc') [v.a, v.b].forEach(walk);
  }
  for (const s of recipe.steps) if (s.kind === 'call') s.args.forEach(walk);
  return [...out];
}
