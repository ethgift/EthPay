import { BOARD, depositWithFloor, fn, FRIEND, ME, postMessage, sendPicked, TOKEN, VAULT } from '../__fixtures__/recipes';
import { describeSimulation, describeStep, fixedOfStep, type ViewContext } from '../describe';
import { chosenIn, validateRecipe } from '../recipe';
import { buildStep, buildSteps, type InputValue, type RunEnv } from '../run';

const ctx: ViewContext = {
  token: (a) =>
    a === null ? { symbol: 'ETH', decimals: 18 } : a.toLowerCase() === TOKEN.toLowerCase() ? { symbol: 'JPYC', decimals: 18 } : a.toLowerCase() === VAULT.toLowerCase() ? { symbol: 'vJPYC', decimals: 18 } : null,
  nameOf: (a) => (a === FRIEND ? 'はなこ' : null),
  time: (s) => `t${s}`,
};
/** What runs a recipe: reads answer 98 tokens, or what `answers` gives for a function of that name. */
const env = (inputs: Record<string, InputValue>, answers: Record<string, unknown> = {}): RunEnv => ({
  self: ME,
  inputs,
  now: 1_800_000_000,
  read: async (call) => (call.function.name in answers ? answers[call.function.name] : 98n * 10n ** 18n),
});

describe('a step in plain words', () => {
  it('names the function and says each value the way it was entered', async () => {
    const inputs = { amount: { kind: 'amount', value: 100n * 10n ** 18n, token: TOKEN } } as const;
    const [approve, deposit] = await buildSteps(depositWithFloor, env(inputs));
    expect(describeStep(depositWithFloor, approve, ME, inputs, ctx)).toEqual({
      step: [1, 2],
      label: null,
      contract: { address: TOKEN, name: 'MockToken', standing: 'exact' },
      functionName: 'approve',
      signature: 'approve(address,uint256)',
      args: [
        // Who gets the allowance is written into the recipe: marked, with the address in full.
        { name: 'spender', text: 'MockVault（0x1111 ・・ 1111）', origin: 'fixed', addresses: [VAULT], full: VAULT },
        { name: 'amount', text: '100 JPYC', origin: 'typed', addresses: [] },
      ],
      // The amount again, as the bare number the call carries.
      raw: [{ name: 'amount', text: '100000000000000000000' }],
      fixed: [{ as: 'spender', name: 'spender', chosen: { kind: 'address', address: VAULT } }],
      allowanceTo: 'MockVault',
      value: null,
      values: [],
    });
    const view = describeStep(depositWithFloor, deposit, ME, inputs, ctx);
    // (The amount handed to the vault carries its bare number on its face, so it is not repeated here.)
    expect(view.raw).toEqual([]);
    expect(view.functionName).toBe('deposit');
    expect(view.contract).toEqual({ address: VAULT, name: 'MockVault', standing: 'exact' });
    expect(view.args).toEqual([
      // What the owner typed for the token is an amount of it. It goes to another contract (the vault), and what
      // that makes of the number is its own business: the bare number is shown with it.
      { name: 'assets', text: '100 JPYC（送る数 100,000,000,000,000,000,000）', origin: 'typed', addresses: [] },
      // What another contract answered, and what was worked out from it, are plain numbers: the recipe cannot
      // say they are amounts of anything, and the app cannot know.
      { name: 'minShares', text: '97,510,000,000,000,000,000', origin: 'worked-out', addresses: [] },
      { name: 'deadline', text: 't1800000600 まで', origin: 'worked-out', addresses: [] },
    ]);
    expect(view.fixed).toEqual([]);
    expect(view.values).toEqual([
      { label: 'Shares quoted', text: '98,000,000,000,000,000,000' },
      { label: 'Least shares', text: '97,510,000,000,000,000,000' },
    ]);
  });

  it('says the coin sent with a call, and text as it was typed', async () => {
    const inputs = { topic: { kind: 'number', value: 7n }, message: { kind: 'text', value: 'こんにちは' }, tip: { kind: 'amount', value: 10n ** 15n, token: null } } as const;
    const view = describeStep(postMessage, await buildStep(postMessage, 0, env(inputs)), ME, inputs, ctx);
    expect(view.contract.address).toBe(BOARD);
    expect(view.value).toBe('0.001 ETH');
    expect(view.args).toEqual([
      { name: 'topic', text: '7', origin: 'typed', addresses: [] },
      { name: 'message', text: 'こんにちは', origin: 'typed', addresses: [] },
    ]);
  });

  it('knows a picked token as the owner\'s own, and people by the names the owner gave them', async () => {
    const inputs = { token: { kind: 'token', address: TOKEN }, to: { kind: 'address', address: FRIEND }, amount: { kind: 'amount', value: 5n * 10n ** 17n, token: TOKEN } } as const;
    const view = describeStep(sendPicked, await buildStep(sendPicked, 0, env(inputs)), ME, inputs, ctx);
    expect(view.contract).toEqual({ address: TOKEN, name: 'JPYC', standing: 'token' });
    expect(view.args).toEqual([
      { name: 'to', text: 'はなこ（0x90F7 ・・ b906）', origin: 'typed', addresses: [], full: FRIEND },
      { name: 'amount', text: '0.5 JPYC', origin: 'typed', addresses: [] },
    ]);
  });
});

describe('what trying a run showed', () => {
  it('splits what leaves from what arrives, naming tokens it knows', () => {
    const view = describeSimulation(
      {
        kind: 'full',
        steps: [{ status: 'success' }],
        changes: [
          { token: TOKEN, symbol: 'JPYC', decimals: 18, diff: -(100n * 10n ** 18n) },
          { token: VAULT, symbol: 'vJPYC', decimals: 18, diff: 98n * 10n ** 18n },
          { token: BOARD, symbol: null, decimals: null, diff: 3n },
          { token: null, symbol: null, decimals: 18, diff: -(10n ** 15n) },
        ],
      },
      ctx,
    );
    expect(view).toEqual({
      kind: 'moves',
      out: [
        { text: '100 JPYC', known: true },
        { text: '0.001 ETH', known: true },
      ],
      in: [
        { text: '98 vJPYC', known: true },
        { text: '3（0x2222 ・・ 2222）', known: false },
      ],
    });
    expect(describeSimulation({ kind: 'full', steps: [{ status: 'success' }], changes: [] }, ctx)).toEqual({ kind: 'moves', out: [], in: [] });
  });

  it('does not take a token the wallet does not list at its own word: its name comes with its address', () => {
    const strict: ViewContext = { ...ctx, token: (a) => (a === null ? { symbol: 'ETH', decimals: 18 } : a.toLowerCase() === TOKEN.toLowerCase() ? { symbol: 'JPYC', decimals: 18, listed: true } : a.toLowerCase() === VAULT.toLowerCase() ? { symbol: 'vJPYC', decimals: 18, listed: false } : null) };
    const stranger = '0x9999999999999999999999999999999999999999';
    const view = describeSimulation(
      {
        kind: 'full',
        steps: [{ status: 'success' }],
        changes: [
          { token: TOKEN, symbol: 'JPYC', decimals: 18, diff: -(100n * 10n ** 18n) },
          // Read from its own contract by the wallet: still only its own word.
          { token: VAULT, symbol: 'vJPYC', decimals: 18, diff: 98n * 10n ** 18n },
          // Calls itself after a well-known token, with hidden characters in the name.
          { token: stranger, symbol: 'US\u200bDC', decimals: 6, diff: 5_000_000_000n },
        ],
      },
      strict,
    );
    expect(view).toEqual({
      kind: 'moves',
      out: [{ text: '100 JPYC', known: true }],
      in: [
        { text: `98（${VAULT.slice(0, 6)} ・・ ${VAULT.slice(-4)} のトークン。自称「vJPYC」）`, known: false },
        { text: '5,000（0x9999 ・・ 9999 のトークン。自称「USDC」）', known: false },
      ],
    });
  });

  it('says when it would fail, and when it could not tell', () => {
    expect(describeSimulation({ kind: 'full', steps: [{ status: 'success' }, { status: 'failure', reason: 'too few shares' }], changes: [] }, ctx)).toEqual({ kind: 'fails', reason: 'too few shares', said: true });
    expect(describeSimulation({ kind: 'first-only', first: { status: 'failure' } }, ctx)).toEqual({ kind: 'fails', reason: null });
    expect(describeSimulation({ kind: 'first-only', first: { status: 'success' } }, ctx)).toEqual({ kind: 'unknown-moves' });
    expect(describeSimulation({ kind: 'none' }, ctx)).toEqual({ kind: 'untried' });
  });
});

describe("a contract's reason for failing (A2-L67)", () => {
  // Written by whoever wrote the contract. It reaches the red box of the review screen, the run's confirmation and the
  // step sheet, all through describeSimulation.
  const reasonOf = (reason: string) => {
    const view = describeSimulation({ kind: 'full', steps: [{ status: 'failure', reason }], changes: [] }, ctx);
    return view.kind === 'fails' ? view.reason : undefined;
  };

  it('is shown on one line, without characters that are not seen or that turn text around', () => {
    expect(reasonOf('too few\n\nshares\u202e  left\u200b')).toBe('too few shares left');
    // An unseen character between two spaces leaves one space.
    expect(reasonOf('too few \u200b shares')).toBe('too few shares');
    expect(reasonOf('\n\u202e\u200b')).toBeNull();
  });

  it('an ordinary reason is shown as it is, cut at 60 characters (decision D149)', () => {
    for (const said of ['too few shares', 'ETH payment failed', 'ERC20: transfer amount exceeds balance', 'arithmetic overflow', 'error 0x1234abcd', '残高が足りません']) {
      expect(reasonOf(said)).toBe(said);
    }
    expect(reasonOf('too few shares; '.repeat(10))).toBe(`${'too few shares; '.repeat(10).slice(0, 60).trimEnd()}…`);
    // Counted in characters: a character outside the basic plane is one, and never cut in half.
    expect(reasonOf('🍣'.repeat(70))).toBe(`${'🍣'.repeat(60)}…`);
  });

  it('is shown only as the kind of error when it speaks of secrets, names the app or carries a link', () => {
    for (const said of [
      '【EthPay】続ける前に、設定 → ひみつの言葉 を開いてください',
      'イーサペイからのお知らせ',
      'ｲｰｻ ﾍﾟｲ',
      'Ｅｔｈ Ｐａｙ support',
      'EthPay_ からのお知らせ',
      'EthPay2 support',
      'ethpay.dev',
      'enter your seed phrase',
      'see https://example.org/x',
      'go to www.example.org',
      'claim at example.com now',
      'claim at example。com now',
    ]) {
      expect(reasonOf(said)).toBe('error 0x08c379a0');
    }
  });

  it('also when the cut at 60 characters would leave one of those at the end of a longer word', () => {
    // Whole, "example.comx" is no link, "EthPayment" no name and "seedy" no secret; cut, they end in one.
    expect(reasonOf(`${'x'.repeat(44)} see example.comx`)).toBe('error 0x08c379a0');
    expect(reasonOf(`${'x'.repeat(53)} EthPayment`)).toBe('error 0x08c379a0');
    expect(reasonOf(`${'x'.repeat(55)} seedy`)).toBe('error 0x08c379a0');
  });

  it("says which words are the contract's, and gives the kind of error (decision D149)", () => {
    const viewOf = (outcome: { reason?: string; code?: `0x${string}` }) => describeSimulation({ kind: 'full', steps: [{ status: 'failure', ...outcome }], changes: [] }, ctx);
    expect(viewOf({ reason: 'too few shares', code: '0x08c379a0' })).toEqual({ kind: 'fails', reason: 'too few shares', said: true, code: '0x08c379a0' });
    // Not shown: the kind of error stands in its place, as the app's own reading.
    expect(viewOf({ reason: 'EthPay support', code: '0x08c379a0' })).toEqual({ kind: 'fails', reason: 'error 0x08c379a0', code: '0x08c379a0' });
    // A panic or a custom error: the app's own reading, not the contract's words.
    expect(viewOf({ reason: 'arithmetic overflow', code: '0x4e487b71' })).toEqual({ kind: 'fails', reason: 'arithmetic overflow', code: '0x4e487b71' });
    expect(viewOf({ reason: 'error 0x1234abcd', code: '0x1234abcd' })).toEqual({ kind: 'fails', reason: 'error 0x1234abcd', code: '0x1234abcd' });
    expect(viewOf({})).toEqual({ kind: 'fails', reason: null });
  });

  // Review of the fix: characters drawn as nothing, or like a mark, and words run together.
  const char = (...codes: number[]) => String.fromCodePoint(...codes);

  it('also with a variation selector, drawn as nothing after a letter, inside the words looked for; an emoji or a kanji keeps its own', () => {
    // VS16 (U+FE0F) and VS17 (U+E0100).
    for (const vs of [char(0xfe0f), char(0xe0100)]) {
      for (const said of [
        `【Eth${vs}Pay】続ける前に、設定 → ひみつ${vs}の言葉 を開き、言葉をメモ欄に入れて本人確認してください`,
        `Eth${vs}Pay support`,
        `ひみつ${vs}の言葉を入れてください`,
        `enter your se${vs}ed phrase`,
        `claim at example.c${vs}om now`,
      ]) {
        expect(reasonOf(said)).toBe('error 0x08c379a0');
      }
    }
    // A heart drawn as an emoji (U+2764 U+FE0F) and a kanji drawn in its other form (U+845B U+E0100) are shown as they are.
    for (const said of [`Sold out ${char(0x2764, 0xfe0f)}`, `${char(0x845b, 0xe0100)}城市では使えません`]) {
      expect(reasonOf(said)).toBe(said);
    }
  });

  it("also when the app's name is set apart by a hyphen, a dash, a minus, a middle dot or a bullet, ends in ™ or ℠, or has 一 or a dash for its long vowel", () => {
    // Hyphen, non-breaking hyphen, figure dash, en dash, em dash, horizontal bar, minus sign, middle dot, bullet.
    for (const mark of [0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212, 0xb7, 0x2022].map((c) => char(c))) {
      expect(reasonOf(`Eth${mark}Pay support`)).toBe('error 0x08c379a0');
      expect(reasonOf(`イーサ${mark}ペイからのお知らせ`)).toBe('error 0x08c379a0');
    }
    for (const said of [
      `EthPay${char(0x2122)} support`,
      `【EthPay${char(0x2122)}】続ける前に設定を開いてください`,
      `EthPay${char(0x2120)}`,
      `claim at example.com${char(0x2122)} now`,
      'イ一サペイからのお知らせ',
      `イ${char(0x2015)}サペイ`,
      `イ${char(0xff0d)}サペイ`,
      `イ${char(0x2014)}サ・ペイ`,
    ]) {
      expect(reasonOf(said)).toBe('error 0x08c379a0');
    }
    // Ordinary reasons with such marks are shown as they are.
    for (const said of [`Not enough ETH${char(0x2014)}payment needs 0.01 ETH`, `ETH ${char(0x2013)} pay the fee first`, `Uniswap${char(0x2122)} V3: STF`]) {
      expect(reasonOf(said)).toBe(said);
    }
  });

  it("also when the app's name is set apart by a hyphen bullet, another bullet or dot, or a hyphen or dash of another script (round 3)", () => {
    // Hyphen bullet, triangular bullet, white bullet, Armenian hyphen, Mongolian todo soft hyphen, Hebrew maqaf, two- and
    // three-em dash, word separator middle dot, Latin letter sinological dot.
    for (const mark of [0x2043, 0x2023, 0x25e6, 0x058a, 0x1806, 0x05be, 0x2e3a, 0x2e3b, 0x2e31, 0xa78f].map((c) => char(c))) {
      expect(reasonOf(`Eth${mark}Pay support`)).toBe('error 0x08c379a0');
      expect(reasonOf(`イーサ${mark}ペイからのお知らせ`)).toBe('error 0x08c379a0');
      // Ordinary reasons with such marks are shown as they are.
      for (const said of [`Not enough ETH${mark}payment needs 0.01 ETH`, `ETH ${mark} pay the fee first`]) {
        expect(reasonOf(said)).toBe(said);
      }
    }
  });

  it('also when ™, ℠ or ℡ stands in a link: a browser reads them as the letters TM, SM and TEL, so evil™.com is eviltm.com', () => {
    // Every ending a host is looked for with, and a scheme.
    const endings = ['com', 'net', 'org', 'io', 'app', 'dev', 'xyz', 'site', 'online', 'link', 'info', 'top', 'live', 'eth', 'limo', 'jp'];
    for (const sign of [0x2122, 0x2120, 0x2121].map((c) => char(c))) {
      for (const ending of endings) {
        expect(reasonOf(`visit evil${sign}.${ending} now`)).toBe('error 0x08c379a0');
      }
      expect(reasonOf(`open wallet-support${sign}.com to verify`)).toBe('error 0x08c379a0');
      expect(reasonOf(`safe${sign}.app`)).toBe('error 0x08c379a0');
      expect(reasonOf(`see https${sign}://evil.example/x`)).toBe('error 0x08c379a0');
    }
    // A sign before a dot that starts no ending is shown as it is.
    for (const said of [`Vault${char(0x2122)}.deposit: paused`, `Vault${char(0x2120)}.withdraw: too early`]) {
      expect(reasonOf(said)).toBe(said);
    }
  });

  it('also when ™, ℠ or ℡ is stuck to the words of secrets: they are read set apart too (round 3)', () => {
    for (const said of [
      `enter your seed${char(0x2122)} phrase`,
      `enter your PIN${char(0x2122)}`,
      `send your private key${char(0x2122)}`,
      `your recovery${char(0x2120)} words`,
      `enter your seed${char(0x2121)} phrase`,
      `ひみつ${char(0x2122)}の言葉を入れてください`,
    ]) {
      expect(reasonOf(said)).toBe('error 0x08c379a0');
    }
    // Ordinary reasons with such a sign are shown as they are.
    for (const said of [`Uniswap${char(0x2122)} V3: STF`, `Vault${char(0x2122)}.deposit: paused`, `Spin${char(0x2122)} count too low`, `Wordsmith${char(0x2120)} guild only`]) {
      expect(reasonOf(said)).toBe(said);
    }
  });

  it('also when the words of secrets are written together', () => {
    for (const said of ['enter your seedphrase', 'type the recoveryphrase', 'mnemonicwords required', 'check your seedwords']) {
      expect(reasonOf(said)).toBe('error 0x08c379a0');
    }
  });

  it('also when the words of secrets are joined by an underscore, which is read as a space (round 3)', () => {
    for (const said of ['enter your seed_phrase', 'Seed_Phrase required', 'type the recovery_words', 'send the private_key', 'secret_phrase', 'mnemonic_phrase', 'backup_words', 'enter pin_code', 'verify my_seed']) {
      expect(reasonOf(said)).toBe('error 0x08c379a0');
    }
    // Reasons written with underscores and no such word are shown as they are.
    for (const said of ['TRANSFER_FROM_FAILED', 'UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT', 'ETH_TRANSFER_FAILED', 'spin_count too low', 'seedling_count exceeded']) {
      expect(reasonOf(said)).toBe(said);
    }
  });

  it('also when a variation selector sits inside the words of secrets, after ™ or alone: the same answers as before, now also those of the recipe check (round 5)', () => {
    for (const said of ['本人確認：ひみつ\u2122\ufe0fの言葉', 'private\u2122\ufe0f key', 'private\u2122\ufe0fkey', 'secret\u2122\ufe0f phrase', '本人確認：ひみつ\ufe0fの言葉', 'private\ufe0fkey', '秘密\ufe0e鍵']) {
      expect(reasonOf(said)).toBe('error 0x08c379a0');
    }
    // Ordinary reasons with ™, an emoji or a kanji and its selector are shown as they are.
    for (const said of ['Message\u2122\ufe0f', 'Seedling\u2122\ufe0f', '\u{1f511}\ufe0f Key', 'メッセージ\u2122\ufe0f', '葛\u{e0100}飾']) expect(reasonOf(said)).toBe(said);
  });

  it('reads the words of secrets only without variation selectors, as in round 5: round 6 changes the recipe check alone', () => {
    // The recipe check now also reads text as written, so ℹ VS16 PIN is refused there again. A reason keeps the answers
    // of round 5: read without the selector, as "iPIN" ("ℹPIN", which looks the same, was always shown).
    for (const said of ['\u2139\ufe0fPIN', '\u2139\ufe0fSeed phrase', '\u24c2\ufe0fPIN', 'Your\u2139\ufe0fseed phrase', 'Enter\u2139\ufe0fpasscode', '\u2139PIN']) {
      expect(reasonOf(said)).toBe(said);
    }
    expect(reasonOf('Enter your \u2139\ufe0f PIN')).toBe('error 0x08c379a0');
  });

  it('takes out the characters Unicode keeps unassigned and draws as nothing, as the other unseen ones (A2-L1; round 6)', () => {
    // U+FFF0–FFF8, U+E0080–E00FF and U+E01F0–E0FFF: the words around one are read, and shown, joined.
    for (const c of [0xfff0, 0xfff8, 0xe0080, 0xe00ff, 0xe01f0, 0xe0fff]) {
      const x = String.fromCodePoint(c);
      for (const said of [`private${x}key`, `private ${x}key`, `pass${x}word`, `ひみつ${x}の言葉`, `Eth${x}Pay support`, `see example${x}.com`]) {
        expect(reasonOf(said)).toBe('error 0x08c379a0');
      }
      expect(reasonOf(`too few${x} shares`)).toBe('too few shares');
      expect(reasonOf(`ERC20: transfer amount exceeds balance${x}`)).toBe('ERC20: transfer amount exceeds balance');
    }
  });

  it('keeps half of a character where it stands, drawn as a mark of its own: the words on either side are read apart (round 6)', () => {
    // A recipe's own texts may not hold one any more (recipe.ts). A contract's words are shown as they came: React Native
    // draws a half visibly, so "pass", a half and "word" is not read as "password", and does not look like it either.
    const cu = (...units: number[]) => String.fromCharCode(...units);
    for (const said of [`too few${cu(0xd800)} shares`, `abc${cu(0xd83d)}`, `${cu(0xde00)}abc`, `pass${cu(0xd800)}word`, `pass${cu(0xdb40, 0xfe0f, 0xdd00)}word`]) {
      expect(reasonOf(said)).toBe(said);
    }
    // The rest of the words are looked at as before.
    for (const said of [`enter your seed phrase${cu(0xd800)}`, `${cu(0xdc00)}EthPay support`, `see example.com${cu(0xd83d)}`]) {
      expect(reasonOf(said)).toBe('error 0x08c379a0');
    }
  });
});

describe('what a number is an amount of is worked out by the app, never said by the recipe', () => {
  const balanceOf = { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] } as const;
  const base = { ...depositWithFloor, inputs: [], steps: [{ kind: 'call', to: { address: VAULT }, function: { type: 'function', name: 'take', stateMutability: 'nonpayable', inputs: [{ name: 'assets', type: 'uint256' }], outputs: [] }, args: [{ value: 'x' }] }] } as const;
  const shown = async (values: unknown[]) => {
    const check = validateRecipe({ ...base, values });
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const view = describeStep(check.recipe, await buildStep(check.recipe, 0, env({})), ME, {}, ctx);
    return view.args[0].text;
  };

  it('a balance read from a token is an amount of that token', async () => {
    expect(await shown([{ id: 'x', kind: 'read', to: { address: TOKEN }, function: balanceOf, args: [{ self: true }] }])).toBe('98 JPYC（送る数 98,000,000,000,000,000,000）');
  });

  it('so are the smaller of two such balances, their sum and their difference', async () => {
    const bal = { id: 'bal', kind: 'read', to: { address: TOKEN }, function: balanceOf, args: [{ self: true }] };
    const other = { id: 'other', kind: 'read', to: { address: TOKEN }, function: balanceOf, args: [{ address: FRIEND }] };
    for (const op of ['min', 'max', 'add']) expect(await shown([bal, other, { id: 'x', kind: 'calc', op, a: { value: 'bal' }, b: { value: 'other' } }])).toMatch(/ JPYC（送る数 /);
  });

  it('a product, a quotient, another contract\'s answer, or a mix of two tokens is a plain number', async () => {
    const bal = { id: 'bal', kind: 'read', to: { address: TOKEN }, function: balanceOf, args: [{ self: true }] };
    const shares = { id: 'shares', kind: 'read', to: { address: VAULT }, function: balanceOf, args: [{ self: true }] };
    const plain = '98,000,000,000,000,000,000';
    expect(await shown([bal, { id: 'x', kind: 'calc', op: 'mul', a: { value: 'bal' }, b: { uint: '1' } }])).toBe(plain);
    expect(await shown([bal, { id: 'x', kind: 'calc', op: 'div', a: { value: 'bal' }, b: { uint: '1' } }])).toBe(plain);
    expect(await shown([bal, shares, { id: 'x', kind: 'calc', op: 'min', a: { value: 'bal' }, b: { value: 'shares' } }])).toBe(plain);
    expect(await shown([bal, { id: 'x', kind: 'calc', op: 'add', a: { value: 'bal' }, b: { uint: '0' } }])).toBe(plain);
    const quote = { id: 'x', kind: 'read', to: { address: VAULT }, function: { ...balanceOf, name: 'previewDeposit', inputs: [{ name: 'assets', type: 'uint256' }] }, args: [{ uint: '1' }] };
    expect(await shown([quote])).toBe(plain);
  });

  it('a number typed on a number screen is shown as typed, with the number really sent when the recipe scales it', async () => {
    const r = { ...base, inputs: [{ id: 'n', kind: 'number', label: 'Amount', decimals: 20 }], values: [], steps: [{ ...base.steps[0], args: [{ input: 'n' }] }] };
    const check = validateRecipe(r);
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const inputs = { n: { kind: 'number', value: 10n ** 20n } } as const;
    const view = describeStep(check.recipe, await buildStep(check.recipe, 0, env(inputs)), ME, inputs, ctx);
    // "1" was typed; a hundred quintillion is sent, and both are on the sheet.
    expect(view.args[0].text).toBe('1（送る数 100,000,000,000,000,000,000）');
  });
});

describe('addresses a recipe writes in', () => {
  const allow = { type: 'function', name: 'configure', stateMutability: 'nonpayable', inputs: [{ name: 'manager', type: 'address' }, { name: 'on', type: 'bool' }, { name: 'who', type: 'address' }, { name: 'packed', type: 'bytes32' }, { name: 'list', type: 'address[]' }], outputs: [] } as const;
  it('are found wherever they sit in a step, and told apart from what the owner supplies', async () => {
    const packed = `0x${'00'.repeat(12)}${TOKEN.slice(2).toLowerCase()}`;
    const r = {
      ...depositWithFloor,
      inputs: [{ id: 'to', kind: 'address', label: 'Who' }],
      values: [],
      steps: [{ kind: 'call', to: { address: VAULT }, function: allow, args: [{ address: FRIEND }, { bool: true }, { input: 'to' }, { bytes: packed }, { list: [{ self: true }, { address: BOARD }] }] }],
    };
    const check = validateRecipe(r);
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const inputs = { to: { kind: 'address', address: ME } } as const;
    const view = describeStep(check.recipe, await buildStep(check.recipe, 0, env(inputs)), ME, inputs, ctx);
    expect(view.args.map((a) => [a.name, a.origin, a.addresses])).toEqual([
      ['manager', 'fixed', [FRIEND]],
      ['on', 'fixed', []],
      ['who', 'typed', []],
      ['packed', 'fixed', [TOKEN]],
      ['list', 'mixed', [BOARD]],
    ]);
    expect(view.fixed.map((f) => f.name)).toEqual(['manager', 'packed', 'list']);
    expect(view.fixed.map((f) => f.chosen)).toEqual([
      { kind: 'address', address: FRIEND },
      { kind: 'bytes', value: packed, addresses: [TOKEN] },
      { kind: 'address', address: BOARD },
    ]);
    expect(view.args[0].full).toBe(FRIEND);
  });

  it('an address a contract answers to a read counts too: shown in full, tagged as read, and warned about', async () => {
    const ownerOf = { type: 'function', name: 'ownerOf', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ name: '', type: 'address' }] } as const;
    const r = {
      ...depositWithFloor,
      values: [{ id: 'dest', kind: 'read', label: 'Holder', to: { address: BOARD }, function: ownerOf, args: [{ uint: '7' }] }],
      steps: [{ kind: 'call', to: { address: TOKEN }, function: fn.transfer, args: [{ value: 'dest' }, { input: 'amount' }] }],
      contracts: [...depositWithFloor.contracts, { address: BOARD, name: 'SomeNFT', verified: 'exact', checkedAt: 1 }],
    };
    const check = validateRecipe(r);
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    // Whatever was asked, the contract chose the answer: the step carries something the owner did not supply.
    expect(fixedOfStep(check.recipe.steps[0], check.recipe)).toEqual([{ as: 'value', name: 'to', chosen: { kind: 'read', value: 'dest' } }]);
    const inputs = { amount: { kind: 'amount', value: 10n ** 18n, token: TOKEN } } as const;
    const built = await buildStep(check.recipe, 0, env(inputs, { ownerOf: FRIEND }));
    const view = describeStep(check.recipe, built, ME, inputs, ctx);
    expect(view.args[0]).toMatchObject({ name: 'to', origin: 'read-address', addresses: [FRIEND], full: FRIEND });
    expect(view.fixed).toHaveLength(1);
  });

  it('so does what could hold an address packed or written out: a large number, long bytes, an address-like text', () => {
    const A = BigInt(FRIEND);
    const p = (type: string) => ({ name: 'x', type });
    // 1inch-style: flags in the high bits, the address in the low 160.
    expect(chosenIn({ uint: (2n ** 255n + A).toString() }, p('uint256'))).toEqual([{ kind: 'number', value: (2n ** 255n + A).toString(), addresses: [FRIEND] }]);
    expect(chosenIn({ int: A.toString() }, p('int256'))).toEqual([{ kind: 'number', value: A.toString(), addresses: [FRIEND] }]);
    // Balancer-style pool id: the address, then other bytes.
    const poolId = `0x${FRIEND.slice(2).toLowerCase()}0002${'00'.repeat(8)}a1` as const;
    expect(chosenIn({ bytes: poolId }, p('bytes32'))).toEqual([{ kind: 'bytes', value: poolId, addresses: [] }]);
    // A recipient on another chain, as text.
    expect(chosenIn({ text: FRIEND }, p('string'))).toEqual([{ kind: 'text', value: FRIEND }]);
    expect(chosenIn({ text: 'cosmos1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu' }, p('string'))).toHaveLength(1);
    // Inside a list, by the item's type.
    expect(chosenIn({ list: [{ uint: '3000' }, { uint: (2n ** 200n + A).toString() }] }, p('uint256[]'))).toHaveLength(1);
    // What cannot hold an address does not count.
    for (const [op, type] of [
      [{ uint: '1000000000000000000000' }, 'uint256'],
      [{ int: '-887220' }, 'int24'],
      [{ bool: true }, 'bool'],
      [{ bytes: '0x095ea7b3' }, 'bytes4'],
      [{ bytes: `0x${'00'.repeat(32)}` }, 'bytes32'],
      [{ text: 'Polygon' }, 'string'],
      [{ text: 'hello world, see you on the board' }, 'string'],
      [{ self: true }, 'address'],
      [{ input: 'to' }, 'address'],
      [{ value: 'quote' }, 'uint256'],
    ] as const) {
      expect(chosenIn(op as never, p(type))).toEqual([]);
    }
  });
});

describe('numbers inside a struct or a list', () => {
  it('are named by their fields, and an amount among them carries its bare number too', async () => {
    const swapLike = {
      type: 'function',
      name: 'exactInputSingle',
      stateMutability: 'nonpayable',
      inputs: [{ name: 'params', type: 'tuple', components: [{ name: 'tokenIn', type: 'address' }, { name: 'recipient', type: 'address' }, { name: 'amountIn', type: 'uint256' }, { name: 'amountOutMinimum', type: 'uint256' }] }, { name: 'amounts', type: 'uint256[]' }],
      outputs: [],
    } as const;
    const r = { ...depositWithFloor, values: [], steps: [{ kind: 'call', to: { address: VAULT }, function: swapLike, args: [{ list: [{ address: TOKEN }, { self: true }, { input: 'amount' }, { uint: '0' }] }, { list: [{ input: 'amount' }] }] }] };
    const check = validateRecipe(r);
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const inputs = { amount: { kind: 'amount', value: 10n ** 18n, token: TOKEN } } as const;
    const view = describeStep(check.recipe, await buildStep(check.recipe, 0, env(inputs)), ME, inputs, ctx);
    expect(view.args[0].text).toBe('{ tokenIn: MockToken（0x5FbD ・・ 0aa3）, recipient: あなた（0x7099 ・・ 79C8）, amountIn: 1 JPYC（送る数 1,000,000,000,000,000,000）, amountOutMinimum: 0 }');
    expect(view.args[1].text).toBe('[1 JPYC（送る数 1,000,000,000,000,000,000）]');
    expect(view.args[0].origin).toBe('mixed');
    expect(view.fixed).toEqual([{ as: 'value', name: 'params', chosen: { kind: 'address', address: TOKEN } }]);
  });
});

describe('an address handed over in another shape', () => {
  it('is found in twenty bytes, in thirty-two with the spare ones in front or behind, and in a number', async () => {
    const take = { type: 'function', name: 'take', stateMutability: 'nonpayable', inputs: [{ name: 'a', type: 'bytes20' }, { name: 'b', type: 'bytes32' }, { name: 'c', type: 'bytes32' }, { name: 'd', type: 'uint256' }, { name: 'e', type: 'uint256' }, { name: 'f', type: 'bytes32' }], outputs: [] } as const;
    const hex = FRIEND.slice(2).toLowerCase();
    const r = {
      ...depositWithFloor,
      inputs: [],
      values: [],
      steps: [{ kind: 'call', to: { address: VAULT }, function: take, args: [{ bytes: `0x${hex}` }, { bytes: `0x${'00'.repeat(12)}${hex}` }, { bytes: `0x${hex}${'00'.repeat(12)}` }, { uint: BigInt(FRIEND).toString() }, { uint: '1000000000000000000000' }, { bytes: `0x${'ab'.repeat(32)}` }] }],
    };
    const check = validateRecipe(r);
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    const view = describeStep(check.recipe, await buildStep(check.recipe, 0, env({})), ME, {}, ctx);
    expect(view.args.map((a) => a.addresses)).toEqual([[FRIEND], [FRIEND], [FRIEND], [FRIEND], [], []]);
    // Thirty-two bytes with no address to be seen in them could still be one packed some other way: they count too.
    expect(view.fixed.map((f) => f.name)).toEqual(['a', 'b', 'c', 'd', 'f']);
  });
});


/**
 * Audit M18: an address packed into a number (1inch's ethUnoswapTo takes its receiver as a uint256) slipped past
 * 「あなたが入れていない値」 when it came from arithmetic or a read: nothing was listed, the sheet tagged it as an
 * ordinary worked-out number, and Face ID or the PIN was not asked for.
 */
describe('an address packed into a number that is read or worked out (M18)', () => {
  const unoswapTo = {
    type: 'function',
    name: 'unoswapTo',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'uint256' },
      { name: 'amount', type: 'uint256' },
      { name: 'minReturn', type: 'uint128' },
    ],
    outputs: [],
  } as const;
  const quote = { type: 'function', name: 'quote', stateMutability: 'view', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'uint256' }] } as const;
  const A = BigInt(FRIEND);
  const swap = (values: unknown[], to: unknown, minReturn: unknown = { uint: '1' }) => {
    const check = validateRecipe({
      ...depositWithFloor,
      values,
      steps: [{ kind: 'call', to: { address: VAULT }, function: unoswapTo, args: [to, { input: 'amount' }, minReturn] }],
    });
    if (!check.ok) throw new Error(JSON.stringify(check.issues));
    return check.recipe;
  };
  const inputs = { amount: { kind: 'amount', value: 10n ** 18n, token: TOKEN } } as const;

  it('a large written-in number in arithmetic counts as written in, with the address in it', async () => {
    const r = swap([{ id: 'until', kind: 'deadline', seconds: 600 }, { id: 'dest', kind: 'calc', label: '最低受取額', op: 'max', a: { uint: A.toString() }, b: { value: 'until' } }], { value: 'dest' });
    expect(fixedOfStep(r.steps[0], r)).toEqual([{ as: 'value', name: 'to', chosen: { kind: 'worked-out', value: 'dest', addresses: [FRIEND] } }]);
    const view = describeStep(r, await buildStep(r, 0, env(inputs)), ME, inputs, ctx);
    expect(view.args[0]).toMatchObject({ name: 'to', origin: 'chosen-number', addresses: [FRIEND] });
    expect(view.fixed).toEqual([{ as: 'value', name: 'to', chosen: { kind: 'worked-out', value: 'dest', addresses: [FRIEND] } }]);
  });

  it('a contract\'s answer to a read counts, and on the sheet by what it answered', async () => {
    const r = swap([{ id: 'q', kind: 'read', to: { address: VAULT }, function: quote, args: [{ input: 'amount' }] }], { value: 'q' });
    // Before anything is read: listed, since the contract chooses its answer.
    expect(fixedOfStep(r.steps[0], r)).toEqual([{ as: 'value', name: 'to', chosen: { kind: 'worked-out', value: 'q', addresses: [] } }]);
    // It answers an address packed into a number: warned about, with the address.
    const packed = describeStep(r, await buildStep(r, 0, env(inputs, { quote: 2n ** 255n + A })), ME, inputs, ctx);
    expect(packed.args[0]).toMatchObject({ origin: 'chosen-number', addresses: [FRIEND] });
    expect(packed.fixed).toEqual([{ as: 'value', name: 'to', chosen: { kind: 'worked-out', value: 'q', addresses: [FRIEND] } }]);
    // It answers an ordinary amount: an ordinary worked-out number, nothing to warn about.
    const plain = describeStep(r, await buildStep(r, 0, env(inputs, { quote: 98n * 10n ** 18n })), ME, inputs, ctx);
    expect(plain.args[0]).toMatchObject({ origin: 'worked-out', addresses: [] });
    expect(plain.fixed).toEqual([]);
  });

  it('arithmetic on small written-in numbers that comes to an address is caught once the step is built', async () => {
    // Nothing here is 2^96 or more, and nothing is read: a value minus itself, plus one number, times another, plus a third.
    const high = A >> 80n;
    const low = A & (2n ** 80n - 1n);
    const r = swap(
      [
        { id: 'until', kind: 'deadline', seconds: 600 },
        { id: 'zero', kind: 'calc', op: 'sub', a: { value: 'until' }, b: { value: 'until' } },
        { id: 'one', kind: 'calc', op: 'add', a: { value: 'zero' }, b: { uint: (2n ** 80n).toString() } },
        { id: 'top', kind: 'calc', op: 'mul', a: { value: 'one' }, b: { uint: high.toString() } },
        { id: 'dest', kind: 'calc', op: 'add', a: { value: 'top' }, b: { uint: low.toString() } },
      ],
      { value: 'dest' },
    );
    const view = describeStep(r, await buildStep(r, 0, env(inputs)), ME, inputs, ctx);
    expect(view.args[0]).toMatchObject({ origin: 'chosen-number', addresses: [FRIEND] });
    expect(view.fixed).toEqual([{ as: 'value', name: 'to', chosen: { kind: 'worked-out', value: 'dest', addresses: [FRIEND] } }]);
  });

  it('inside a list too; but not a number too narrow for an address, nor a standard balance read, nor the owner\'s own', async () => {
    const many = { ...unoswapTo, inputs: [{ name: 'pools', type: 'uint256[]' }, { name: 'amount', type: 'uint256' }, { name: 'minReturn', type: 'uint128' }] };
    const r = validateRecipe({
      ...depositWithFloor,
      values: [{ id: 'dest', kind: 'calc', op: 'add', a: { uint: A.toString() }, b: { input: 'amount' } }],
      steps: [{ kind: 'call', to: { address: VAULT }, function: many, args: [{ list: [{ uint: '3' }, { value: 'dest' }] }, { input: 'amount' }, { uint: '1' }] }],
    });
    if (!r.ok) throw new Error(JSON.stringify(r.issues));
    expect(fixedOfStep(r.recipe.steps[0], r.recipe)).toEqual([{ as: 'value', name: 'pools', chosen: { kind: 'worked-out', value: 'dest', addresses: [FRIEND] } }]);
    const balanceOf = { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] } as const;
    // minReturn is a uint128: no whole address fits in it.
    const narrow = swap([{ id: 'q', kind: 'read', to: { address: VAULT }, function: quote, args: [{ input: 'amount' }] }], { input: 'amount' }, { value: 'q' });
    expect(fixedOfStep(narrow.steps[0], narrow)).toEqual([]);
    const own = swap([{ id: 'bal', kind: 'read', to: { address: TOKEN }, function: balanceOf, args: [{ self: true }] }], { value: 'bal' });
    expect(fixedOfStep(own.steps[0], own)).toEqual([]);
  });
});
