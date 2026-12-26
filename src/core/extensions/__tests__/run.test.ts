import { entropyToMnemonic } from '@scure/bip39';
import { wordlist as english } from '@scure/bip39/wordlists/english.js';
import { decodeFunctionData, erc20Abi, type Abi } from 'viem';

import { BOARD, copy, depositWithFloor, fn, FRIEND, ME, postMessage, sendPicked, sendToken, TOKEN, VAULT } from '../__fixtures__/recipes';
import type { Recipe, Step } from '../recipe';
import { buildStep, buildSteps, guardTransaction, missingInputs, RunError, type InputValue, type RunEnv } from '../run';
import { looksLikeSecret } from '../secretLike';

const env = (inputs: Record<string, InputValue>, read: RunEnv['read'] = async () => 0n): RunEnv => ({ self: ME, inputs, now: 1_800_000_000, read });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof RunError) return e.code;
    throw e;
  }
  return 'ok';
}

describe('building transactions from a recipe', () => {
  it('builds a token transfer from what the screens gathered', async () => {
    const s = await buildStep(sendToken, 0, env({ to: { kind: 'address', address: FRIEND }, amount: { kind: 'amount', value: 1500n, token: TOKEN } }));
    expect(s.tx).toMatchObject({ from: ME, to: TOKEN, value: 0n });
    expect(decodeFunctionData({ abi: erc20Abi, data: s.tx.data! })).toEqual({ functionName: 'transfer', args: [FRIEND, 1500n] });
    expect(s.args.map((a) => [a.name, a.value])).toEqual([['to', FRIEND], ['amount', 1500n]]);
  });

  it('works out reads, arithmetic and the deadline, and makes each read once per pass', async () => {
    const read = jest.fn(async () => 2000n);
    const steps = await buildSteps(depositWithFloor, env({ amount: { kind: 'amount', value: 1000n, token: TOKEN } }, read));
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ to: VAULT, function: fn.previewDeposit, args: [1000n] });
    expect(steps.map((s) => s.kind)).toEqual(['approve', 'call']);
    expect(decodeFunctionData({ abi: erc20Abi, data: steps[0].tx.data! })).toEqual({ functionName: 'approve', args: [VAULT, 1000n] });
    expect(steps[0].to).toBe(TOKEN);
    // 2000 × 995 ÷ 1000, rounded down; ten minutes from now.
    expect(decodeFunctionData({ abi: [fn.deposit] as Abi, data: steps[1].tx.data! }).args).toEqual([1000n, 1990n, 1_800_000_600n]);
    expect(steps[1].values).toEqual([
      { id: 'quote', kind: 'read', label: 'Shares quoted', value: 2000n },
      { id: 'scaled', kind: 'calc', value: 1_990_000n },
      { id: 'floor', kind: 'calc', label: 'Least shares', value: 1990n },
      { id: 'until', kind: 'deadline', value: 1_800_000_600n },
    ]);
    expect(steps[0].values).toEqual([]);
  });

  it('sends the network coin with a payable call', async () => {
    const s = await buildStep(
      postMessage,
      0,
      env({ topic: { kind: 'number', value: 7n }, message: { kind: 'text', value: 'こんにちは' }, tip: { kind: 'amount', value: 10n ** 15n, token: null } }),
    );
    expect(s.tx).toMatchObject({ to: BOARD, value: 10n ** 15n });
    expect(decodeFunctionData({ abi: [fn.post] as Abi, data: s.tx.data! }).args).toEqual([7n, 'こんにちは']);
  });

  it('calls the token picked on a screen', async () => {
    const s = await buildStep(
      sendPicked,
      0,
      env({ token: { kind: 'token', address: TOKEN }, to: { kind: 'address', address: FRIEND }, amount: { kind: 'amount', value: 5n, token: TOKEN } }),
    );
    expect(s.tx.to).toBe(TOKEN);
  });

  it('stops when a screen was skipped or filled for something else', async () => {
    expect(missingInputs(sendToken, {})).toEqual(['to', 'amount']);
    expect(await code(buildStep(sendToken, 0, env({ to: { kind: 'address', address: FRIEND } })))).toBe('input');
    expect(await code(buildStep(sendToken, 0, env({ to: { kind: 'address', address: FRIEND }, amount: { kind: 'number', value: 1n } })))).toBe('input');
    // The amount was typed for another token than the recipe names.
    expect(await code(buildStep(sendToken, 0, env({ to: { kind: 'address', address: FRIEND }, amount: { kind: 'amount', value: 1n, token: VAULT } })))).toBe('input');
    expect(
      await code(
        buildStep(sendPicked, 0, env({ token: { kind: 'token', address: TOKEN }, to: { kind: 'address', address: FRIEND }, amount: { kind: 'amount', value: 5n, token: VAULT } })),
      ),
    ).toBe('input');
  });

  it('stops on arithmetic that cannot be done', async () => {
    const withOp = (op: string, b: string): Recipe => {
      const r = copy(depositWithFloor) as unknown as { values: Record<string, unknown>[] };
      r.values[1] = { id: 'scaled', kind: 'calc', op, a: { value: 'quote' }, b: { uint: b } };
      return r as unknown as Recipe;
    };
    const inputs = { amount: { kind: 'amount', value: 1000n, token: TOKEN } } as const;
    expect(await code(buildStep(withOp('sub', '3000'), 1, env(inputs, async () => 2000n)))).toBe('calc');
    expect(await code(buildStep(withOp('div', '0'), 1, env(inputs, async () => 2000n)))).toBe('calc');
    expect(await code(buildStep(withOp('mul', (2n ** 255n).toString()), 1, env(inputs, async () => 2000n)))).toBe('calc');
    expect(await code(buildStep(withOp('min', '5'), 1, env(inputs, async () => 2000n)))).toBe('ok');
  });

  it('stops when the chain does not answer or answers something else', async () => {
    const inputs = { amount: { kind: 'amount', value: 1000n, token: TOKEN } } as const;
    expect(await code(buildStep(depositWithFloor, 1, env(inputs, async () => Promise.reject(new Error('down')))))).toBe('read');
    expect(await code(buildStep(depositWithFloor, 1, env(inputs, async () => 'lots')))).toBe('read');
  });

  it('stops when a value does not fit its parameter', async () => {
    const small = copy(postMessage) as unknown as { steps: { function: { inputs: { type: string }[] } }[] };
    small.steps[0].function.inputs[0].type = 'uint8';
    const inputs = { topic: { kind: 'number', value: 256n }, message: { kind: 'text', value: 'x' }, tip: { kind: 'amount', value: 0n, token: null } } as const;
    expect(await code(buildStep(small as unknown as Recipe, 0, env(inputs)))).toBe('range');
  });

  it('never puts a private key or a secret phrase into a transaction', async () => {
    const phrase = 'test test test test test test test test test test test junk';
    // A made-up key of a repeated pattern (it opens nothing).
    const key = `0x${'0123456789abcdef'.repeat(4)}`;
    for (const value of [phrase, key, `my words are ${phrase} ok`]) {
      const inputs = { topic: { kind: 'number', value: 1n }, message: { kind: 'text', value }, tip: { kind: 'amount', value: 0n, token: null } } as const;
      expect(await code(buildStep(postMessage, 0, env(inputs)))).toBe('secret');
    }
    // However it is spaced, numbered or capitalised.
    expect(looksLikeSecret('1. Test 2. test 3. test 4. test 5. test 6. test 7. test 8. test 9. test 10. test 11. test 12. junk')).toBe(true);
    expect(looksLikeSecret('abandon,ability,able,about,above,absent,absorb,abstract,absurd,abuse,access,accident')).toBe(true);
    // Ordinary writing is not caught, even long runs of short lowercase words.
    expect(looksLikeSecret('ありがとう、また明日')).toBe(false);
    expect(looksLikeSecret('send it to the usual place please')).toBe(false);
    expect(looksLikeSecret('can you make this for the vault that lets people put their coins into it and take them out again later')).toBe(false);
    // Eleven list words in a row are a piece of a phrase (audit L14): the twelfth could be found by trying.
    expect(looksLikeSecret('これは: test test test test test test test test test test junk')).toBe(true);
    // Seven are not yet.
    expect(looksLikeSecret('これは: test test test test test test junk')).toBe(false);
    expect(looksLikeSecret(FRIEND)).toBe(false);
  });

  it("never puts a phrase written by its words' first four letters into a transaction, also as the recipe's own text (A2-L66)", async () => {
    // The phrase of a published test vector of the standard (public test material), each word by its first four letters.
    const entropy = Uint8Array.from('9e885d952ad362caeb4efe34a8e91bd2'.match(/../g)!.map((b) => parseInt(b, 16)));
    const short = entropyToMnemonic(entropy, english).split(' ').map((w) => w.slice(0, 4)).join(' ');
    const message = (value: string) => ({ topic: { kind: 'number', value: 1n }, message: { kind: 'text', value }, tip: { kind: 'amount', value: 0n, token: null } }) as const;
    expect(await code(buildStep(postMessage, 0, env(message(short))))).toBe('secret');
    // Written into the recipe itself (as an AI could), with an ordinary message typed.
    const fixed = copy(postMessage) as unknown as { steps: { args: unknown[] }[] };
    fixed.steps[0].args[1] = { text: short };
    expect(await code(buildStep(fixed as unknown as Recipe, 0, env(message('hello'))))).toBe('secret');
  });

  it('looks at what was typed on earlier runs of the recipe together with what is typed now (L14)', async () => {
    const message = (value: string) => ({ topic: { kind: 'number', value: 1n }, message: { kind: 'text', value }, tip: { kind: 'amount', value: 0n, token: null } }) as const;
    // Half of the list's first twelve words on an earlier run, the other half now: each half alone passes.
    const halves = ['abandon ability able about above absent', 'absorb abstract absurd abuse access accident'];
    expect(await code(buildStep(postMessage, 0, env(message(halves[1]))))).toBe('ok');
    expect(await code(buildStep(postMessage, 0, { ...env(message(halves[1])), earlier: [halves[0]] }))).toBe('secret');
    expect(await code(buildSteps(postMessage, { ...env(message(halves[1])), earlier: [halves[0]] }))).toBe('secret');
    // An ordinary message after an ordinary one is fine.
    expect(await code(buildStep(postMessage, 0, { ...env(message('see you tomorrow')), earlier: ['hello there'] }))).toBe('ok');
  });

  it('refuses an allowance that is as good as unlimited', async () => {
    const inputs = { amount: { kind: 'amount', value: 2n ** 200n, token: TOKEN } } as const;
    expect(await code(buildStep(depositWithFloor, 0, env(inputs)))).toBe('refused');
  });
});

describe('the last check on the bytes', () => {
  const call: Step = { kind: 'call', to: { address: TOKEN }, function: fn.transfer, args: [] };
  const approve: Step = { kind: 'approve', token: { address: TOKEN }, spender: { address: VAULT }, amount: { input: 'amount' } };
  const data = (name: 'approve' | 'transfer', who: string, amount: bigint) =>
    `0x${name === 'approve' ? '095ea7b3' : 'a9059cbb'}${who.slice(2).toLowerCase().padStart(64, '0')}${amount.toString(16).padStart(64, '0')}` as const;
  const refusedBy = (step: Step, tx: Parameters<typeof guardTransaction>[1]) => {
    try {
      guardTransaction(step, tx);
    } catch (e) {
      return (e as RunError).code;
    }
    return 'ok';
  };

  it('lets a plain call and a bounded allowance through', () => {
    expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: data('transfer', FRIEND, 1n) })).toBe('ok');
    expect(refusedBy(approve, { from: ME, to: TOKEN, value: 0n, data: data('approve', VAULT, 1000n) })).toBe('ok');
  });

  it('refuses what an extension may not make, whatever the recipe said', () => {
    // No destination, no call data.
    expect(refusedBy(call, { from: ME, to: '0x0000000000000000000000000000000000000000', value: 0n, data: data('transfer', FRIEND, 1n) })).toBe('refused');
    expect(refusedBy(call, { from: ME, to: TOKEN, value: 1n })).toBe('refused');
    // An allowance hidden in a call step.
    expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: data('approve', VAULT, 1n) })).toBe('refused');
    // Unlimited, or for someone else, in an approve step.
    expect(refusedBy(approve, { from: ME, to: TOKEN, value: 0n, data: data('approve', VAULT, 2n ** 256n - 1n) })).toBe('refused');
    expect(refusedBy(approve, { from: ME, to: TOKEN, value: 0n, data: data('approve', FRIEND, 1n) })).toBe('refused');
    expect(refusedBy(approve, { from: ME, to: TOKEN, value: 0n, data: data('transfer', VAULT, 1n) })).toBe('refused');
    // setApprovalForAll(operator, true)
    const all = `0xa22cb465${VAULT.slice(2).toLowerCase().padStart(64, '0')}${'1'.padStart(64, '0')}` as const;
    expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: all })).toBe('refused');
  });

  it('refuses an allowance hidden in a multicall, at any depth (audit H2)', () => {
    const mc = (calls: string[]) => {
      // multicall(bytes[]) by hand: offset, count, offsets, then each call padded to words.
      const body = calls.map((c) => c.slice(2));
      const heads: string[] = [];
      let at = calls.length * 32;
      for (const b of body) {
        heads.push(at.toString(16).padStart(64, '0'));
        at += 32 + Math.ceil(b.length / 2 / 32) * 32;
      }
      const tails = body.map((b) => (b.length / 2).toString(16).padStart(64, '0') + b.padEnd(Math.ceil(b.length / 64) * 64, '0'));
      return `0xac9650d8${'20'.padStart(64, '0')}${calls.length.toString(16).padStart(64, '0')}${heads.join('')}${tails.join('')}` as `0x${string}`;
    };
    const all = `0xa22cb465${VAULT.slice(2).toLowerCase().padStart(64, '0')}${'1'.padStart(64, '0')}`;
    expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: mc([data('transfer', FRIEND, 1n), data('approve', VAULT, 1n)]) })).toBe('refused');
    expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: mc([mc([all])]) })).toBe('refused');
    expect(refusedBy(approve, { from: ME, to: TOKEN, value: 0n, data: mc([data('approve', VAULT, 1n)]) })).toBe('refused');
    expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: mc([data('transfer', FRIEND, 1n)]) })).toBe('ok');
  });

  it('tells an allowance by its first four bytes, in every form', () => {
    const words = (selector: string, who: string, amount: bigint) => `${selector}${who.slice(2).toLowerCase().padStart(64, '0')}${amount.toString(16).padStart(64, '0')}` as `0x${string}`;
    // A "true" that is not written as 1: contracts built before Solidity 0.8 still take it as true.
    expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: words('0xa22cb465', VAULT, 2n) })).toBe('refused');
    expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: words('0xa22cb465', VAULT, 0n) })).toBe('ok');
    // The "increase" forms, an allowance by signature, and Permit2's allowance, offered as ordinary calls.
    for (const selector of ['0x39509351', '0xd73dd623', '0xd505accf', '0x8fcbaf0c', '0x87517c45', '0x2b67b570', '0x2a2d80d1']) {
      expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: words(selector, VAULT, 1n) })).toBe('refused');
    }
    // An allowance step is the plain approve and nothing else: an "increase" adds to what is already allowed.
    expect(refusedBy(approve, { from: ME, to: TOKEN, value: 0n, data: words('0x39509351', VAULT, 1n) })).toBe('refused');
    expect(refusedBy(approve, { from: ME, to: TOKEN, value: 0n, data: words('0xd73dd623', VAULT, 1n) })).toBe('refused');
    // "This address may act for me": only the "no" may leave, for every listed switch.
    for (const [selector, words] of [['0x558a7297', 2], ['0x110496e5', 2], ['0x30ff3140', 3]] as const) {
      const body = (last: bigint) => `${selector}${VAULT.slice(2).toLowerCase().padStart(64, '0')}${words === 3 ? '0'.repeat(64) : ''}${last.toString(16).padStart(64, '0')}` as `0x${string}`;
      expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: body(1n) })).toBe('refused');
      expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: body(2n) })).toBe('refused');
      expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: body(0n) })).toBe('ok');
      // Cut short, so that the word is not all there: refused.
      expect(refusedBy(call, { from: ME, to: TOKEN, value: 0n, data: body(0n).slice(0, -2) as `0x${string}` })).toBe('refused');
    }
    // One byte short: read as a contract without a length check reads it, which makes it "everything".
    expect(refusedBy(approve, { from: ME, to: TOKEN, value: 0n, data: `0x095ea7b3${VAULT.slice(2).toLowerCase().padStart(64, '0')}${'ff'.repeat(31)}` })).toBe('refused');
  });
});
