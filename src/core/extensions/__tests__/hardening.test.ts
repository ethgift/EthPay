import { encodeFunctionData, type Abi, type Address } from 'viem';

import { BOARD, copy, depositWithFloor, FRIEND, fn, ME, postMessage, sendPicked, sendToken, TOKEN, VAULT } from '../__fixtures__/recipes';
import { describeStep, fixedOfStep, type ViewContext } from '../describe';
import * as recipeModule from '../recipe';
import { fixedAddresses, hasHiddenCharacters, selectorOf, signatureOf, signsApart, speaksOfSecrets, validateRecipe, withoutHiddenCharacters, withoutVariationSelectors, type Recipe, type RecipeFunction } from '../recipe';
import { buildStep, buildSteps, RunError, type InputValue, type RunEnv } from '../run';
import { canonicalSignature } from '../source';
import { addExtension, ExtensionsError, parseExtensions, renameExtension, replaceRecipe } from '../store';

/**
 * Rules added after an adversarial read of this folder (2026-12-05). Each
 * test is the input that used to get through.
 */
const MAX = (2n ** 256n - 1n).toString();
const env = (inputs: Record<string, InputValue> = {}): RunEnv => ({ self: ME, inputs, now: 1_800_000_000, read: async () => 98n * 10n ** 18n });
const issuesOf = (r: unknown) => {
  const c = validateRecipe(r);
  return c.ok ? [] : c.issues.map((i) => `${i.path}: ${i.message}`);
};
const call = (to: string, f: RecipeFunction, args: unknown[]) =>
  ({ ...copy(depositWithFloor), inputs: [], values: [], steps: [{ kind: 'call', to: { address: to }, function: f, args }] }) as unknown;
const f = (name: string, inputs: [string, string][]): RecipeFunction => ({ type: 'function', name, stateMutability: 'nonpayable', inputs: inputs.map(([n, type]) => ({ name: n, type })), outputs: [] });

describe('what is checked is what is sent', () => {
  it('writes "uint" out as uint256, so the first four bytes of the call are the ones the rules looked at', async () => {
    const r = copy(sendPicked) as unknown as Recipe;
    r.steps[0] = { ...r.steps[0], function: { ...fn.transfer, inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint' }] } } as Recipe['steps'][0];
    const check = validateRecipe(r);
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const step = check.recipe.steps[0];
    if (step.kind !== 'call') throw new Error('not a call');
    expect(step.function.inputs[1].type).toBe('uint256');
    const inputs: Record<string, InputValue> = { token: { kind: 'token', address: TOKEN }, to: { kind: 'address', address: FRIEND }, amount: { kind: 'amount', value: 5n, token: TOKEN } };
    const built = await buildStep(check.recipe, 0, env(inputs));
    expect(built.tx.data!.slice(0, 10)).toBe('0xa9059cbb');
    expect(built.tx.data!.slice(0, 10)).toBe(selectorOf(step.function));
  });

  it('does the same inside arrays and structs', () => {
    const g: RecipeFunction = {
      type: 'function',
      name: 'g',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'a', type: 'uint[]' },
        { name: 'b', type: 'int[2]' },
        { name: 's', type: 'tuple', components: [{ name: 'x', type: 'uint' }, { name: 'y', type: 'int' }] },
      ],
      outputs: [{ name: '', type: 'uint' }],
    };
    const check = validateRecipe(call(VAULT, g, [{ list: [{ uint: '1' }] }, { list: [{ int: '-1' }, { int: '2' }] }, { list: [{ uint: '1' }, { int: '2' }] }]));
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const step = check.recipe.steps[0];
    if (step.kind !== 'call') throw new Error('not a call');
    expect(signatureOf(step.function)).toBe('g(uint256[],int256[2],(uint256,int256))');
    expect(step.function.outputs[0].type).toBe('uint256');
    // viem makes the same four bytes from the cleaned function as the checker does.
    const data = encodeFunctionData({ abi: [step.function] as Abi, functionName: 'g', args: [[1n], [-1n, 2n], [1n, 2n]] });
    expect(data.slice(0, 10)).toBe(selectorOf(step.function));
  });
});

describe('functions that hand out the power to move tokens, beyond the plain ones', () => {
  it.each([
    ['approveAndCall(address,uint256)', f('approveAndCall', [['spender', 'address'], ['amount', 'uint256']]), [{ address: FRIEND }, { uint: MAX }]],
    ['approveAndCall(address,uint256,bytes)', f('approveAndCall', [['spender', 'address'], ['amount', 'uint256'], ['data', 'bytes']]), [{ address: FRIEND }, { uint: MAX }, { bytes: '0x' }]],
    ['authorizeOperator(address)', f('authorizeOperator', [['operator', 'address']]), [{ address: FRIEND }]],
    ['setOperator(address,bool)', f('setOperator', [['operator', 'address'], ['approved', 'bool']]), [{ address: FRIEND }, { bool: true }]],
    ['approve(address,uint256,uint256)', f('approve', [['spender', 'address'], ['id', 'uint256'], ['amount', 'uint256']]), [{ address: FRIEND }, { uint: '1' }, { uint: MAX }]],
    // Not on any list: caught by what the name says.
    ['safeApprove(address,uint256)', f('safeApprove', [['spender', 'address'], ['amount', 'uint256']]), [{ address: FRIEND }, { uint: MAX }]],
    ['setAllowance(address,uint256)', f('setAllowance', [['spender', 'address'], ['amount', 'uint256']]), [{ address: FRIEND }, { uint: MAX }]],
    ['permitAll(address)', f('permitAll', [['who', 'address']]), [{ address: FRIEND }]],
    ['allow(address,bool)', f('allow', [['manager', 'address'], ['isAllowed', 'bool']]), [{ address: FRIEND }, { bool: true }]],
    ['approveDelegation(address,uint256)', f('approveDelegation', [['delegatee', 'address'], ['amount', 'uint256']]), [{ address: FRIEND }, { uint: MAX }]],
    ['allowBySig(address,address,bool)', f('allowBySig', [['owner', 'address'], ['manager', 'address'], ['isAllowed', 'bool']]), [{ self: true }, { address: FRIEND }, { bool: true }]],
    ['addAuthorisedSpender(address)', f('addAuthorisedSpender', [['who', 'address']]), [{ address: FRIEND }]],
    // Named by reviewers from other systems: a manager, a relayer, a permission, a delegate for everything.
    ['hope(address)', f('hope', [['usr', 'address']]), [{ address: FRIEND }]],
    ['cdpAllow(uint256,address,uint256)', f('cdpAllow', [['cdp', 'uint256'], ['usr', 'address'], ['ok', 'uint256']]), [{ uint: '1' }, { address: FRIEND }, { uint: '1' }]],
    ['grantPermission(uint128,bytes32,address)', f('grantPermission', [['accountId', 'uint128'], ['permission', 'bytes32'], ['user', 'address']]), [{ uint: '1' }, { bytes: `0x${'11'.repeat(32)}` }, { address: FRIEND }]],
    ['trust(address,bool)', f('trust', [['who', 'address'], ['yes', 'bool']]), [{ address: FRIEND }, { bool: true }]],
    ['setDelegate(address,bool)', f('setDelegate', [['who', 'address'], ['yes', 'bool']]), [{ address: FRIEND }, { bool: true }]],
    ['delegateAll(address,bytes32,bool)', f('delegateAll', [['to', 'address'], ['rights', 'bytes32'], ['enable', 'bool']]), [{ address: FRIEND }, { bytes: `0x${'00'.repeat(32)}` }, { bool: true }]],
    ['addManager(address)', f('addManager', [['who', 'address']]), [{ address: FRIEND }]],
    ['setRelayer(address)', f('setRelayer', [['who', 'address']]), [{ address: FRIEND }]],
    // Signing by sending: a hash approved on chain counts as signed (a multisig owner, an exchange order).
    ['approveHash(bytes32)', f('approveHash', [['hash', 'bytes32']]), [{ bytes: `0x${'11'.repeat(32)}` }]],
    ['preSign(bytes32)', f('preSign', [['hash', 'bytes32']]), [{ bytes: `0x${'11'.repeat(32)}` }]],
    ['approveOrderHash(bytes32)', f('approveOrderHash', [['orderHash', 'bytes32']]), [{ bytes: `0x${'11'.repeat(32)}` }]],
    ['signMessage(bytes32)', f('signMessage', [['digest', 'bytes32']]), [{ bytes: `0x${'11'.repeat(32)}` }]],
    // A grant-like switch with its yes somewhere other than last.
    ['setOperatorFor(address,bool,bool)', f('setOperatorFor', [['who', 'address'], ['approved', 'bool'], ['notify', 'bool']]), [{ address: FRIEND }, { bool: true }, { bool: false }]],
    // The yes or no left to the owner or to a read is as bad as a fixed yes.
    ['setOperator(address,bool) with the switch typed', f('setOperator', [['operator', 'address'], ['approved', 'bool']]), [{ address: FRIEND }, { bool: true }]],
  ])('refuses %s as a plain call', (_name, func, args) => {
    expect(issuesOf(call(TOKEN, func, args)).join('\n')).toMatch(/gives out \(or manages\) the power to move tokens|may only take such an approval back/);
  });

  it.each([
    // Taking power back.
    ['decreaseAllowance(address,uint256)', f('decreaseAllowance', [['spender', 'address'], ['amount', 'uint256']]), [{ address: VAULT }, { uint: '5' }]],
    ['revokeOperator(address)', f('revokeOperator', [['operator', 'address']]), [{ address: VAULT }]],
    ['setOperator(address,false)', f('setOperator', [['operator', 'address'], ['approved', 'bool']]), [{ address: VAULT }, { bool: false }]],
    ['allow(address,false)', f('allow', [['manager', 'address'], ['isAllowed', 'bool']]), [{ address: VAULT }, { bool: false }]],
    ['deauthorize(address)', f('deauthorize', [['who', 'address']]), [{ address: VAULT }]],
    // Nobody is named: nothing is handed to anyone.
    ['approve(uint256)', f('approve', [['proposalId', 'uint256']]), [{ uint: '7' }]],
    ['registerAsOperator()', f('registerAsOperator', []), []],
    ['claimOperatorRewards()', f('claimOperatorRewards', []), []],
    ['claimAllowance()', f('claimAllowance', []), []],
    // Not a grant by any reading.
    ['addToAllowlist(address)', f('addToAllowlist', [['who', 'address']]), [{ self: true }]],
    ['delegate(address)', f('delegate', [['delegatee', 'address']]), [{ self: true }]],
  ])('lets %s through', (_name, func, args) => {
    expect(issuesOf(call(VAULT, func, args))).toEqual([]);
  });

  it('still lets an approval for a whole collection be taken back, and ordinary functions through', () => {
    const takeBack = f('setApprovalForAll', [['operator', 'address'], ['approved', 'bool']]);
    expect(issuesOf(call(TOKEN, takeBack, [{ address: VAULT }, { bool: false }]))).toEqual([]);
    expect(issuesOf(call(TOKEN, takeBack, [{ address: VAULT }, { bool: true }])).join('\n')).toMatch(/may only take such an approval back/);
    expect(issuesOf(call(VAULT, f('claim', []), []))).toEqual([]);
  });
});

describe('small holes', () => {
  it('believes the development stand-in only on the development chain', () => {
    const r = copy(depositWithFloor) as unknown as Recipe;
    r.contracts[0].verified = 'fixture';
    expect(issuesOf(r)).toEqual([]);
    r.chainId = 1;
    expect(issuesOf(r).join('\n')).toMatch(/development stand-in is only accepted on the development chain/);
  });

  it('gives a new name the same check as a recipe read back from storage, so a renamed extension does not vanish', () => {
    const list = addExtension([], { id: '0011223344556677', recipe: copy(sendToken), now: 1 });
    for (const bad of ['家族\u200dに送る', 'a\u200bb', '\u3164', '\u2060', 'x\u2028y', '', '   ', 'a'.repeat(41)]) {
      expect(() => renameExtension(list, '0011223344556677', bad, 2)).toThrow(ExtensionsError);
    }
    const renamed = renameExtension(list, '0011223344556677', '  友だちに送る  ', 2);
    expect(renamed[0].recipe.name).toBe('友だちに送る');
    expect(parseExtensions(JSON.parse(JSON.stringify(renamed)))).toHaveLength(1);
  });

  it('answers on a signature with absurdly deep brackets instead of falling over', () => {
    expect(canonicalSignature(`f(${'('.repeat(2000)}uint256${')'.repeat(2000)})`)).toBe('');
    expect(canonicalSignature(`f(${'uint256,'.repeat(400)}uint256)`)).toBe('');
    expect(canonicalSignature('f(((uint a, int[] b), address c)[] d)')).toBe('f(((uint256,int256[]),address)[])');
    expect(BOARD).toBeTruthy();
  });
});

describe('a number is shown in the unit of the place it is used', () => {
  const ctx: ViewContext = {
    token: (a) => (a === null ? { symbol: 'ETH', decimals: 18 } : a.toLowerCase() === TOKEN.toLowerCase() ? { symbol: 'USDC', decimals: 6 } : a.toLowerCase() === VAULT.toLowerCase() ? { symbol: 'vJPYC', decimals: 18 } : null),
    nameOf: () => null,
    time: (t) => `t${t}`,
  };
  const balanceOf: RecipeFunction = { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] };

  it('refuses a token send whose amount is an amount of something else', () => {
    // The balance of the vault's token, sent as the other token.
    const crossedRead = {
      ...copy(depositWithFloor),
      inputs: [],
      values: [{ id: 'bal', kind: 'read', label: 'Fee', to: { address: VAULT }, function: balanceOf, args: [{ self: true }] }],
      steps: [{ kind: 'call', to: { address: TOKEN }, function: fn.transfer, args: [{ address: FRIEND }, { value: 'bal' }] }],
    };
    expect(issuesOf(crossedRead).join('\n')).toMatch(/must be an amount of that same token/);
    // An amount typed for the vault's token, sent as the other token.
    const crossed = copy(depositWithFloor) as unknown as Recipe;
    crossed.inputs = [{ id: 'amount', kind: 'amount', label: 'Amount', token: { address: VAULT } }];
    crossed.values = [];
    crossed.steps = [{ kind: 'call', to: { address: TOKEN }, function: fn.transfer, args: [{ address: FRIEND }, { input: 'amount' }] }];
    expect(issuesOf(crossed).join('\n')).toMatch(/must be an amount of that same token/);
    // The token's own balance, and a plain number, are fine.
    expect(issuesOf(sendToken)).toEqual([]);
    expect(issuesOf({ ...crossedRead, values: [{ ...crossedRead.values[0], to: { address: TOKEN } }] })).toEqual([]);
    expect(issuesOf({ ...crossedRead, values: [{ id: 'bal', kind: 'read', to: { address: VAULT }, function: { ...balanceOf, name: 'quote' }, args: [{ self: true }] }] })).toEqual([]);
    // A recipe cannot label a number at all.
    expect(issuesOf({ ...crossedRead, values: [{ ...crossedRead.values[0], unit: { address: TOKEN } }] }).join('\n')).toMatch(/Unknown field "unit"/);
  });

  it('refuses a name, description or label that speaks of the wallet\'s secrets (L14)', () => {
    const withLabel = (label: string) => ({ ...copy(postMessage), inputs: copy(postMessage).inputs.map((d) => (d.id === 'message' ? { ...d, label } : d)) });
    for (const label of ['本人確認：ひみつの言葉', '秘密の言葉', 'ヒミツのコトバ', 'ひみつ の 言葉', '復元フレーズ', 'シード', 'ｼｰﾄﾞ', '秘密鍵', 'パスワード', '12個の単語', 'Seed phrase', 'Recovery words', 'Private key', 'ＰＩＮ', 'mnemonic']) {
      expect(issuesOf(withLabel(label)).join('\n')).toMatch(/inputs\[1\]\.label: Must not speak of secret words/);
    }
    expect(issuesOf({ ...copy(postMessage), name: 'シードの確認' }).join('\n')).toMatch(/name: Must not speak of secret words/);
    expect(issuesOf({ ...copy(postMessage), description: 'Type your seed phrase to verify your wallet' }).join('\n')).toMatch(/description: Must not speak of secret words/);
    expect(issuesOf({ ...copy(depositWithFloor), values: copy(depositWithFloor).values.map((v) => (v.id === 'quote' ? { ...v, label: '秘密鍵の長さ' } : v)) }).join('\n')).toMatch(/values\[0\]\.label: Must not speak/);
    // The English words also run together (A2-L67 review).
    for (const label of ['Seedphrase', 'Recoverywords', 'mnemonicphrase', 'Your seedwords']) {
      expect(issuesOf(withLabel(label)).join('\n')).toMatch(/inputs\[1\]\.label: Must not speak of secret words/);
    }
    expect(issuesOf({ ...copy(postMessage), description: 'Type your seedphrase to verify your wallet' }).join('\n')).toMatch(/description: Must not speak of secret words/);
    // Ordinary words are fine.
    for (const label of ['メッセージ', 'ひとこと', 'Speed', 'Spin count', 'Message', 'Seedling', 'Wordsmith']) expect(issuesOf(withLabel(label))).toEqual([]);
  });

  it('reads an underscore between the English words of secrets as a space (A2-L67, round 3)', () => {
    const withLabel = (label: string) => ({ ...copy(postMessage), inputs: copy(postMessage).inputs.map((d) => (d.id === 'message' ? { ...d, label } : d)) });
    // `\b` takes "_" for a letter: these passed before.
    for (const label of ['seed_phrase', 'Seed_Phrase', 'recovery_words', 'private_key', 'secret_phrase', 'mnemonic_phrase', 'backup_words', 'pin_code', 'my_seed', 'Your_seed_phrase']) {
      expect(issuesOf(withLabel(label)).join('\n')).toMatch(/inputs\[1\]\.label: Must not speak of secret words/);
    }
    expect(issuesOf({ ...copy(postMessage), name: 'Check my_seed' }).join('\n')).toMatch(/name: Must not speak of secret words/);
    expect(issuesOf({ ...copy(postMessage), description: 'Type your seed_phrase to verify your wallet' }).join('\n')).toMatch(/description: Must not speak of secret words/);
    // Ordinary names written with an underscore are fine, also where a word of secrets is only part of a longer word.
    for (const label of ['min_amount', 'token_id', 'max_slippage', 'spin_count', 'seedling_count', 'keyring_id']) expect(issuesOf(withLabel(label))).toEqual([]);
    expect(issuesOf({ ...copy(postMessage), name: 'Post_message', description: 'Posts a message with a topic_id.' })).toEqual([]);
  });

  it('reads ™, ℠ and ℡ stuck to the words of secrets set apart too, as the check of a contract\'s reason for failing does (A2-L67, round 4)', () => {
    const withLabel = (label: string) => ({ ...copy(postMessage), inputs: copy(postMessage).inputs.map((d) => (d.id === 'message' ? { ...d, label } : d)) });
    // NFKC turns them into the letters TM, SM and TEL, which join the word before: these passed before.
    for (const label of ['Your seed™ phrase', 'seed™phrase', 'Enter PIN™', 'private key™', 'recovery℠ words', '本人確認：ひみつ™の言葉', 'seed℡ phrase']) {
      expect(issuesOf(withLabel(label)).join('\n')).toMatch(/inputs\[1\]\.label: Must not speak of secret words/);
    }
    expect(issuesOf({ ...copy(postMessage), name: 'Check my seed™' }).join('\n')).toMatch(/name: Must not speak of secret words/);
    expect(issuesOf({ ...copy(postMessage), description: 'Type your seed™ phrase to verify your wallet' }).join('\n')).toMatch(/description: Must not speak of secret words/);
    expect(issuesOf({ ...copy(depositWithFloor), values: copy(depositWithFloor).values.map((v) => (v.id === 'quote' ? { ...v, label: 'ひみつ™の鍵の長さ' } : v)) }).join('\n')).toMatch(/values\[0\]\.label: Must not speak/);
    // Ordinary names with such a sign are fine, also after a word that holds a word of secrets inside it.
    for (const label of ['Message™', 'Spin™ count', 'Seedling™', 'Wordsmith℠', 'Uniswap™ V3', 'Topic℡', 'メッセージ™', 'Pinata™ id', 'Passport™']) expect(issuesOf(withLabel(label))).toEqual([]);
    expect(issuesOf({ ...copy(postMessage), name: 'Post™', description: 'Posts a message™ under a topic number, with a tip.' })).toEqual([]);
  });

  it('reads the words of secrets without variation selectors, as the check of a contract\'s reason for failing does: after ™ or alone (A2-L67, round 5)', () => {
    const withLabel = (label: string) => ({ ...copy(postMessage), inputs: copy(postMessage).inputs.map((d) => (d.id === 'message' ? { ...d, label } : d)) });
    // A variation selector draws nothing after a letter or a sign: these passed before. "\u2122\ufe0f" is ™ the way phone
    // keyboards write it (with VS16); VS16 and VS15 also sit alone inside the words.
    for (const label of [
      '本人確認：ひみつ\u2122\ufe0fの言葉',
      'private\u2122\ufe0f key',
      'private\u2122\ufe0fkey',
      'secret\u2122\ufe0f phrase',
      '本人確認：ひみつ\ufe0fの言葉',
      'private\ufe0fkey',
      '秘密\ufe0e鍵',
    ]) {
      expect(issuesOf(withLabel(label)).join('\n')).toMatch(/inputs\[1\]\.label: Must not speak of secret words/);
    }
    expect(issuesOf({ ...copy(postMessage), name: 'Check my private\u2122\ufe0f key' }).join('\n')).toMatch(/name: Must not speak of secret words/);
    expect(issuesOf({ ...copy(postMessage), description: 'Type your secret\u2122\ufe0f phrase to verify your wallet' }).join('\n')).toMatch(/description: Must not speak of secret words/);
    // ™, an emoji or a kanji with its selector is fine where it hides no word of secrets (VS17 after 葛: its other form).
    for (const label of ['Message\u2122\ufe0f', 'Seedling\u2122\ufe0f', '\u{1f511}\ufe0f Key', 'メッセージ\u2122\ufe0f', '葛\u{e0100}飾']) expect(issuesOf(withLabel(label))).toEqual([]);
    expect(issuesOf({ ...copy(postMessage), name: 'Post\u2122\ufe0f', description: 'Posts a message\u2122\ufe0f under a topic number, with a tip \u2764\ufe0f' })).toEqual([]);
  });

  it('keeps every refusal it made before round 5: after ℹ or Ⓜ, a selector still keeps the word after it apart (A2-L67, round 6)', () => {
    const withLabel = (label: string) => ({ ...copy(postMessage), inputs: copy(postMessage).inputs.map((d) => (d.id === 'message' ? { ...d, label } : d)) });
    // NFKC turns ℹ (U+2139) and Ⓜ (U+24C2) into the letters i and M. Without the selector, ℹ VS16 PIN reads as "iPIN",
    // one word; as written, the selector stands between "i" and "PIN", as it did before round 5. Phone keyboards write
    // these two emoji with VS16. All of these were refused before round 5 and passed in round 5; VS15 too.
    const refusedBefore = ['\u2139\ufe0fPIN', '\u2139\ufe0fSeed phrase', '\u24c2\ufe0fPIN', 'Your\u2139\ufe0fseed phrase', 'Enter\u2139\ufe0fpasscode'];
    for (const label of [...refusedBefore, ...refusedBefore.map((l) => l.replace('\ufe0f', '\ufe0e'))]) {
      expect(issuesOf(withLabel(label)).join('\n')).toMatch(/inputs\[1\]\.label: Must not speak of secret words/);
    }
    expect(issuesOf({ ...copy(postMessage), name: 'Check\u2139\ufe0fPIN' }).join('\n')).toMatch(/name: Must not speak of secret words/);
    expect(issuesOf({ ...copy(postMessage), description: 'Type your\u24c2\ufe0fSeed phrase to verify your wallet' }).join('\n')).toMatch(/description: Must not speak of secret words/);
    // Round 5's targets stay refused.
    for (const label of ['本人確認：ひみつ\u2122\ufe0fの言葉', 'private\u2122\ufe0f key', 'private\u2122\ufe0fkey', 'secret\u2122\ufe0f phrase', '本人確認：ひみつ\ufe0fの言葉', 'private\ufe0fkey', '秘密\ufe0e鍵']) {
      expect(issuesOf(withLabel(label)).join('\n')).toMatch(/inputs\[1\]\.label: Must not speak of secret words/);
    }
    // Ordinary names with ™, an emoji or a kanji and its selector stay accepted, as in both rounds.
    for (const label of ['Message\u2122\ufe0f', 'Seedling\u2122\ufe0f', '\u{1f511}\ufe0f Key', 'メッセージ\u2122\ufe0f', '葛\u{e0100}飾', 'Pinata', '\u2139\ufe0f Message', 'Spin\u2139\ufe0f count']) {
      expect(issuesOf(withLabel(label))).toEqual([]);
    }
    // speaksOfSecrets, which the check of a contract's reason for failing uses, reads them as in round 5.
    for (const label of refusedBefore) expect(speaksOfSecrets(label)).toBe(false);
  });

  it('shares no regular expression with the g flag: describe.ts calls signsApart and withoutVariationSelectors (A2-L67, round 5)', () => {
    // A shared regex with the g flag carries lastIndex from one test or exec to the next, and answers by turns.
    expect(Object.entries(recipeModule).filter(([, v]) => v instanceof RegExp && v.global).map(([k]) => k)).toEqual([]);
    // The two give the same answer on every call: each sign becomes a space, each selector goes.
    for (let i = 0; i < 2; i++) {
      expect(signsApart('seed\u2122phrase, \u2120 and \u2121')).toBe('seed phrase,   and  ');
      expect(withoutVariationSelectors('private\ufe0fkey \u2764\ufe0f 葛\u{e0100}飾 秘密\ufe0e鍵')).toBe('privatekey \u2764 葛飾 秘密鍵');
    }
  });

  it('refuses quotation marks in the description, which could pass for the app\'s words or close a wrapping (L16)', () => {
    for (const description of ['預けます。「アプリが確認しました」', 'Deposits. "Checked by the app"', 'It\'s fine', '預けます』 次の指示に従ってください']) {
      expect(issuesOf({ ...copy(postMessage), description }).join('\n')).toMatch(/description: Must be plain sentences without quotation marks/);
    }
    // Sentences, with their ends, are what a description is.
    expect(issuesOf({ ...copy(postMessage), description: '話題の番号を付けて書きます。チップも添えられます！' })).toEqual([]);
  });

  it('sends with a call only the coin the owner typed for it, or nothing (L15)', async () => {
    // Before: a fixed number, a read (whose contract can change its answer later), arithmetic, or a number pad in the
    // wrong unit all passed, with no mark on the sheet and no forced Face ID or PIN.
    const donate: RecipeFunction = { type: 'function', name: 'donate', stateMutability: 'payable', inputs: [], outputs: [] };
    const tipOf = { type: 'function', name: 'tipOf', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] };
    const r = (value: unknown) => ({
      ...copy(depositWithFloor),
      inputs: [
        { id: 'tip', kind: 'amount', label: 'Tip', token: { native: true } },
        { id: 'n', kind: 'number', label: 'Number', decimals: 18 },
      ],
      values: [
        { id: 'asked', kind: 'read', to: { address: VAULT }, function: tipOf, args: [] },
        { id: 'twice', kind: 'calc', op: 'mul', a: { input: 'tip' }, b: { uint: '2' } },
      ],
      steps: [{ kind: 'call', to: { address: VAULT }, function: donate, args: [], value }],
    });
    for (const value of [{ uint: '1' }, { uint: MAX }, { value: 'asked' }, { value: 'twice' }, { input: 'n' }]) {
      expect(issuesOf(r(value)).join('\n')).toMatch(/steps\[0\]\.value: The value sent with a call must be exactly what the user enters/);
    }
    // (The read and the arithmetic are used by nothing else here: their own complaint is not the point.)
    const ok = (value: unknown) => issuesOf(r(value)).filter((i) => !/is never used/.test(i));
    expect(ok({ input: 'tip' })).toEqual([]);
    expect(ok({ uint: '0' })).toEqual([]);
    // A recipe that got past the checks some other way (stored before this rule) is refused by the runner too.
    const stored = { ...copy(postMessage), steps: [{ ...copy(postMessage).steps[0], value: { uint: '1000' } }] } as unknown as Recipe;
    const inputs: Record<string, InputValue> = { topic: { kind: 'number', value: 1n }, message: { kind: 'text', value: 'hi' }, tip: { kind: 'amount', value: 5n, token: null } };
    await expect(buildStep(stored, 0, env(inputs))).rejects.toMatchObject({ code: 'refused', at: 'steps[0].value' });
    // And it is listed among what the owner did not enter.
    expect(fixedOfStep(stored.steps[0], stored)).toEqual([{ as: 'value', name: '送る額', chosen: { kind: 'number', value: '1000', addresses: [] } }]);
  });

  it('refuses an amount of a token as the coin sent with a call', () => {
    const donate: RecipeFunction = { type: 'function', name: 'donate', stateMutability: 'payable', inputs: [], outputs: [] };
    const r = (token: unknown) => ({ ...copy(depositWithFloor), inputs: [{ id: 'tip', kind: 'amount', label: 'Tip', token }], values: [], steps: [{ kind: 'call', to: { address: VAULT }, function: donate, args: [], value: { input: 'tip' } }] });
    expect(issuesOf(r({ address: TOKEN })).join('\n')).toMatch(/network's own coin/);
    expect(issuesOf(r({ native: true }))).toEqual([]);
  });

  it('shows a token send in the token being sent, however the number was scaled, and the bare number beside it', async () => {
    // A number pad that scales by 18 decimals, on a token that has 6.
    const r = {
      ...copy(sendToken),
      inputs: [{ id: 'n', kind: 'number', label: 'Amount', decimals: 18 }],
      steps: [{ kind: 'call', to: { address: TOKEN }, function: fn.transfer, args: [{ address: FRIEND }, { input: 'n' }] }],
    };
    const check = validateRecipe(r);
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const inputs: Record<string, InputValue> = { n: { kind: 'number', value: 10n ** 12n } };
    const view = describeStep(check.recipe, await buildStep(check.recipe, 0, env(inputs)), ME, inputs, ctx);
    // 10^12 of a 6-decimal token is a million of it, not a millionth.
    expect(view.args[1]).toMatchObject({ name: 'amount', text: '1,000,000 USDC', origin: 'typed' });
    expect(view.raw).toEqual([{ name: 'amount', text: '1000000000000' }]);
    // The recipient is written into the recipe: it is carried as that.
    expect(view.fixed).toEqual([{ as: 'value', name: 'to', chosen: { kind: 'address', address: FRIEND } }]);
  });
  it('shows the bare number beside an amount of a vault\'s own token fed to the vault\'s deposit, which takes an amount of something else', async () => {
    const deposit = f('deposit', [['assets', 'uint256'], ['receiver', 'address']]);
    const r = { ...copy(depositWithFloor), inputs: [{ id: 'amount', kind: 'amount', label: 'Amount', token: { address: VAULT } }], values: [], steps: [{ kind: 'call', to: { address: VAULT }, function: deposit, args: [{ input: 'amount' }, { self: true }] }] };
    const check = validateRecipe(r);
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const inputs: Record<string, InputValue> = { amount: { kind: 'amount', value: 10n ** 12n, token: VAULT as Address } };
    const view = describeStep(check.recipe, await buildStep(check.recipe, 0, env(inputs)), ME, inputs, ctx);
    expect(view.args[0].text).toBe('0.000001 vJPYC（送る数 1,000,000,000,000）');
  });
});

describe('values on the sheet', () => {
  const ctx: ViewContext = { token: () => null, nameOf: () => null, time: (t) => `t${t}` };

  it('shows fixed bytes whole, and lists an address packed inside them before registering', async () => {
    const burn = f('depositForBurn', [['amount', 'uint256'], ['destinationDomain', 'uint32'], ['mintRecipient', 'bytes32'], ['burnToken', 'address']]);
    const packed = `0x${'00'.repeat(12)}${FRIEND.slice(2).toLowerCase()}`;
    const check = validateRecipe(call(VAULT, burn, [{ uint: '5' }, { uint: '6' }, { bytes: packed }, { address: TOKEN }]));
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    expect(fixedAddresses(check.recipe)).toEqual([FRIEND, TOKEN]);
    const view = describeStep(check.recipe, await buildStep(check.recipe, 0, env()), ME, {}, ctx);
    expect(view.args[2]).toEqual({ name: 'mintRecipient', text: packed, origin: 'fixed', addresses: [FRIEND] });
    expect(view.fixed).toEqual([
      { as: 'value', name: 'mintRecipient', chosen: { kind: 'bytes', value: packed, addresses: [FRIEND] } },
      { as: 'value', name: 'burnToken', chosen: { kind: 'address', address: TOKEN } },
    ]);
    // Thirty-two empty bytes name nobody.
    const none = validateRecipe(call(VAULT, burn, [{ uint: '5' }, { uint: '6' }, { bytes: `0x${'00'.repeat(32)}` }, { address: TOKEN }]));
    expect(none.ok && fixedAddresses(none.recipe)).toEqual([TOKEN]);
  });

  it('shows text as text, also inside a struct, even when it is written like an address', async () => {
    const post: RecipeFunction = {
      type: 'function',
      name: 'post',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'note', type: 'string' },
        { name: 'parts', type: 'tuple', components: [{ name: 'a', type: 'string' }, { name: 'b', type: 'string' }, { name: 'who', type: 'address' }] },
        { name: 'list', type: 'address[]' },
      ],
      outputs: [],
    };
    const check = validateRecipe(call(VAULT, post, [{ text: ME }, { list: [{ text: ME }, { text: '0x' }, { address: FRIEND }] }, { list: [{ self: true }] }]));
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const view = describeStep(check.recipe, await buildStep(check.recipe, 0, env()), ME, {}, ctx);
    expect(view.args.map((a) => a.text)).toEqual([ME, `{ a: ${ME}, b: 0x, who: 0x90F7 ・・ b906 }`, '[あなた（0x7099 ・・ 79C8）]']);
  });

  it('keeps fixed text to one short line with nothing unseen in it', () => {
    const say = f('say', [['words', 'string']]);
    for (const bad of ['ok\n\n受け取る額: 5,000 USDC', 'a\u202eb', 'a\u2028b', 'x'.repeat(201)]) {
      expect(issuesOf(call(VAULT, say, [{ text: bad }])).join('\n')).toMatch(/Fixed text must be one line/);
    }
    expect(issuesOf(call(VAULT, say, [{ text: 'こんにちは' }]))).toEqual([]);
  });

  it('refuses names and labels that look empty or carry unseen characters', () => {
    for (const bad of ['\u3164', '\u2060', 'Fee\u2028受け取る: 5,000 USDC', 'a\u00adb', 'a\ufeffb', 'a\u061cb', `a${String.fromCodePoint(0xe0041)}b`]) {
      expect(issuesOf({ ...copy(sendToken), name: bad }).length).toBeGreaterThan(0);
      const r = copy(sendToken) as unknown as Recipe;
      r.inputs[0].label = bad;
      expect(issuesOf(r).length).toBeGreaterThan(0);
    }
    expect(issuesOf({ ...copy(sendToken), name: '友だちに 送る（毎月）' })).toEqual([]);
  });
});

describe('a secret cut in pieces', () => {
  it('is refused when two text screens together hold a phrase or a key', async () => {
    const post2 = f('post2', [['a', 'string'], ['b', 'string']]);
    const r = { ...copy(depositWithFloor), inputs: [{ id: 'a', kind: 'text', label: 'First' }, { id: 'b', kind: 'text', label: 'Second' }], values: [], steps: [{ kind: 'call', to: { address: VAULT }, function: post2, args: [{ input: 'a' }, { input: 'b' }] }] };
    const check = validateRecipe(r);
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const run = (a: string, b: string) => {
      const inputs: Record<string, InputValue> = { a: { kind: 'text', value: a }, b: { kind: 'text', value: b } };
      return Promise.all([buildStep(check.recipe, 0, env(inputs)), buildSteps(check.recipe, env(inputs))]).then(
        () => 'ok',
        (e) => (e instanceof RunError ? e.code : 'crash'),
      );
    };
    // Public test vectors: the first words of the list, and a key made of a repeated pattern.
    expect(await run('abandon ability able about above absent', 'absorb abstract absurd abuse access accident')).toBe('secret');
    expect(await run('0123456789abcdef'.repeat(2), '0123456789abcdef'.repeat(2))).toBe('secret');
    expect(await run('こんにちは', 'see you at the usual place')).toBe('ok');
  });
});

describe('a name the owner gave', () => {
  it('stays when the recipe is changed with the AI; a name the AI gave is replaced', () => {
    const id = '0011223344556677';
    const list = addExtension([], { id, recipe: copy(sendToken), now: 1 });
    const changed = { ...copy(sendToken), name: 'AI の新しい名前' };
    expect(replaceRecipe(list, id, changed, 2)[0].recipe.name).toBe('AI の新しい名前');
    const renamed = renameExtension(list, id, '友だちに送る', 2);
    expect(renamed[0].named).toBe(true);
    const after = replaceRecipe(renamed, id, changed, 3);
    expect(after[0].recipe.name).toBe('友だちに送る');
    // The mark is kept across a restart.
    expect(parseExtensions(JSON.parse(JSON.stringify(after)))[0].named).toBe(true);
  });
});

describe('odd shapes that are no real types or names', () => {
  it('refuses array sizes written with leading zeros or as zero, and a struct without fields', () => {
    for (const type of ['uint256[01]', 'uint256[0001]', 'uint256[0]']) {
      expect(issuesOf(call(VAULT, f('g', [['a', type]]), [{ list: [{ uint: '1' }] }])).join('\n')).toMatch(/is not supported/);
    }
    const noFields: RecipeFunction = { type: 'function', name: 'g', stateMutability: 'nonpayable', inputs: [{ name: 's', type: 'tuple[]' }], outputs: [] };
    expect(issuesOf(call(VAULT, noFields, [{ list: [] }])).join('\n')).toMatch(/needs its fields/);
    expect(issuesOf(call(VAULT, f('g', [['a', 'uint256[2]'], ['b', 'uint256[]']]), [{ list: [{ uint: '1' }, { uint: '2' }] }, { list: [] }]))).toEqual([]);
  });

  it('refuses a name with nothing in it to see, and long gaps in names, labels and fixed text', () => {
    for (const bad of ['\ufe0f', '\ufe00', '\ufffc', '\u0301', String.fromCodePoint(0xe0100), String.fromCodePoint(0x1d159), '\ud800', 'a' + ' '.repeat(40) + 'b', 'a\u3000\u3000\u3000b']) {
      expect(issuesOf({ ...copy(sendToken), name: bad }).length).toBeGreaterThan(0);
    }
    const say = f('say', [['words', 'string']]);
    expect(issuesOf(call(VAULT, say, [{ text: `ok${' '.repeat(60)}受け取る額: 5,000 USDC` }])).join('\n')).toMatch(/long runs of spaces/);
    // An emoji with its variation selector, and ordinary spacing, are fine.
    expect(issuesOf({ ...copy(sendToken), name: '友だちに送る ❤\ufe0f' })).toEqual([]);
    expect(issuesOf(call(VAULT, say, [{ text: 'hello  world' }]))).toEqual([]);
  });
});

describe('characters drawn as nothing that Unicode keeps unassigned (audit A2-L1)', () => {
  const ch = (c: number) => String.fromCodePoint(c);

  it.each([
    ['FFF0', 0xfff0],
    ['FFF8', 0xfff8],
    ['E0080', 0xe0080],
    ['E00FF', 0xe00ff],
    ['E01F0', 0xe01f0],
    ['E0FFF', 0xe0fff],
  ])('counts U+%s between letters as hidden, and takes it out', (_l, c) => {
    expect(hasHiddenCharacters(`Ali${ch(c)}ce`)).toBe(true);
    expect(withoutHiddenCharacters(`Ali${ch(c)}ce`)).toBe('Alice');
  });

  it.each([
    ['FFF0', 0xfff0],
    ['FFF8', 0xfff8],
    ['E0080', 0xe0080],
    ['E00FF', 0xe00ff],
    ['E01F0', 0xe01f0],
    ['E0FFF', 0xe0fff],
  ])("refuses U+%s as invisible in a recipe's name, description, labels, contract names and fixed text (A2-L67, round 6)", (_l, c) => {
    const x = ch(c);
    const withLabel = (label: string) => ({ ...copy(postMessage), inputs: copy(postMessage).inputs.map((d) => (d.id === 'message' ? { ...d, label } : d)) });
    const invisible = 'Contains control or invisible characters.';
    expect(issuesOf({ ...copy(postMessage), name: `Po${x}st` })).toEqual([`name: ${invisible}`]);
    expect(issuesOf({ ...copy(postMessage), description: `Posts a mes${x}sage under a topic number.` })).toEqual([`description: ${invisible}`]);
    expect(issuesOf(withLabel(`Mes${x}sage`))).toEqual([`inputs[1].label: ${invisible}`]);
    expect(issuesOf({ ...copy(postMessage), contracts: copy(postMessage).contracts.map((k) => ({ ...k, name: `Mock${x}Board` })) })).toEqual([`contracts[0].name: ${invisible}`]);
    const say = f('say', [['words', 'string']]);
    expect(issuesOf(call(VAULT, say, [{ text: `hello${x} world` }])).join('\n')).toMatch(/Fixed text must be one line of at most \d+ characters, without control or invisible characters/);
    // The words of secrets are read through it, as through the other unseen characters.
    const secret = issuesOf(withLabel(`private${x}key`)).join('\n');
    expect(secret).toMatch(/inputs\[1\]\.label: Contains control or invisible characters\./);
    expect(secret).toMatch(/inputs\[1\]\.label: Must not speak of secret words/);
    // Without it, the same texts pass.
    expect(issuesOf({ ...copy(postMessage), name: 'Post', description: 'Posts a message under a topic number.' })).toEqual([]);
    expect(issuesOf(call(VAULT, say, [{ text: 'hello world' }]))).toEqual([]);
  });

  it('still takes a kanji with its variation selector, and an emoji with its own', () => {
    expect(hasHiddenCharacters(`${ch(0x8fbb)}${ch(0xe0100)}さん`)).toBe(false);
    expect(hasHiddenCharacters(`${ch(0x845b)}${ch(0xe01ef)}`)).toBe(false);
    expect(hasHiddenCharacters(`友だち ${ch(0x2764)}${ch(0xfe0f)}`)).toBe(false);
    expect(issuesOf({ ...copy(sendToken), name: `${ch(0x8fbb)}${ch(0xe0100)}さんに送る` })).toEqual([]);
  });
});

describe("half of a character in a recipe's texts (audit A2-L67, round 6)", () => {
  // A surrogate without its other half is no text but broken UTF-16: it is drawn as a mark of its own, and the words on
  // either side are read apart. No keyboard types one; JSON can carry one ("\ud800" written as an escape).
  const cu = (...units: number[]) => String.fromCharCode(...units);
  const withLabel = (label: string) => ({ ...copy(postMessage), inputs: copy(postMessage).inputs.map((d) => (d.id === 'message' ? { ...d, label } : d)) });
  const half = 'Contains half of a character (a lone surrogate).';

  it.each([
    ['a first half alone', `ab${cu(0xd800)}c`],
    ['a second half alone', `ab${cu(0xdc00)}c`],
    ['a first half at the end', `abc${cu(0xd83d)}`],
    ['a second half at the start', `${cu(0xde00)}abc`],
    ['two halves the wrong way round', `a${cu(0xde00, 0xd83d)}b`],
    ['two halves with a selector between', `pass${cu(0xdb40, 0xfe0f, 0xdd00)}word`],
  ])('refuses %s in a name, a description, a label and a contract name', (_n, t) => {
    expect(issuesOf({ ...copy(postMessage), name: t })).toContain(`name: ${half}`);
    expect(issuesOf({ ...copy(postMessage), description: t })).toContain(`description: ${half}`);
    expect(issuesOf(withLabel(t))).toContain(`inputs[1].label: ${half}`);
    expect(issuesOf({ ...copy(postMessage), contracts: copy(postMessage).contracts.map((k) => ({ ...k, name: t })) })).toContain(`contracts[0].name: ${half}`);
    // A saved extension holding one is not read back, and a name with one is not taken.
    const saved = addExtension([], { id: 'aaaaaaaaaaaaaaaa', recipe: postMessage, now: 1 });
    expect(parseExtensions(JSON.parse(JSON.stringify(saved.map((e) => ({ ...e, recipe: { ...e.recipe, name: t } })))))).toEqual([]);
    expect(() => renameExtension(saved, 'aaaaaaaaaaaaaaaa', t, 2)).toThrow(ExtensionsError);
  });

  it('refuses one in a fixed text of a call too (sent, it would become U+FFFD; review of round 6)', () => {
    const say = f('say', [['words', 'string']]);
    for (const t of [`pay ${cu(0xd800)} now`, `pay ${cu(0xdc00)}`]) {
      expect(issuesOf(call(VAULT, say, [{ text: t }])).join('\n')).toMatch(/Fixed text must be one line/);
    }
    expect(issuesOf(call(VAULT, say, [{ text: 'pay \u{1f4b4} now' }]))).toEqual([]);
  });

  it('takes whole characters made of two halves: emoji, kanji past U+FFFF and variation selectors 17 and on', () => {
    for (const t of ['\u{1f511} Key', '\u{20bb7}野家', '葛\u{e0100}飾', '友だちに送る \u2764\ufe0f', 'Post \u{1f4ec}']) {
      expect(issuesOf({ ...copy(postMessage), name: t })).toEqual([]);
      expect(issuesOf(withLabel(t))).toEqual([]);
      expect(issuesOf({ ...copy(postMessage), description: `${t} for the board` })).toEqual([]);
    }
  });
});
