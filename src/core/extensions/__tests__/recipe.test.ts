import { BOARD, copy, depositWithFloor, fn, postMessage, sendPicked, sendToken, TOKEN, VAULT } from '../__fixtures__/recipes';
import { erc20Function, fixedAddresses, selectorOf, signatureOf, validateRecipe, type Recipe } from '../recipe';

/** The messages a recipe is refused with, joined, for matching. */
function refused(recipe: unknown): string {
  const r = validateRecipe(recipe);
  if (r.ok) throw new Error('Expected the recipe to be refused.');
  return r.issues.map((i) => `${i.path}: ${i.message}`).join('\n');
}

describe('recipe shape', () => {
  it('accepts the hand-written recipes and gives back a clean copy', () => {
    for (const recipe of [sendToken, depositWithFloor, postMessage, sendPicked]) {
      const r = validateRecipe(copy(recipe));
      expect(r).toEqual({ ok: true, recipe });
    }
  });

  it('refuses anything that is not a recipe, without throwing', () => {
    for (const bad of [null, 1, 'x', [], {}, { version: 1 }, { version: 2, name: 'x', chainId: 1, contracts: [], inputs: [], values: [], steps: [] }]) {
      expect(validateRecipe(bad).ok).toBe(false);
    }
  });

  it('A4-J249: refuses a name that is an object, whatever it turns into, without throwing: the saved list is read with this', () => {
    for (const odd of [{ toString: 'x' }, { a: 1 }, ['x'], 5, null]) {
      const named = copy(depositWithFloor) as unknown as { values: { args: { input: unknown }[]; a: { value: unknown } }[] };
      named.values[0].args[0].input = odd;
      expect(refused(named)).toContain('There is no input');
      const valued = copy(depositWithFloor) as unknown as { values: { a: { value: unknown } }[] };
      valued.values[1].a.value = odd;
      expect(refused(valued)).toContain('There is no earlier value');
      const picked = copy(sendPicked) as unknown as { steps: { to: { input: unknown } }[] };
      picked.steps[0].to.input = odd;
      expect(refused(picked)).toContain('is not a token input');
    }
  });

  it('refuses fields it does not know, at every level', () => {
    expect(refused({ ...copy(sendToken), script: 'alert(1)' })).toContain('Unknown field "script"');
    const r = copy(sendToken) as unknown as { steps: Record<string, unknown>[]; inputs: Record<string, unknown>[] };
    r.steps[0].sign = true;
    r.inputs[0].html = '<b>';
    const said = refused(r);
    expect(said).toContain('Unknown field "sign"');
    expect(said).toContain('Unknown field "html"');
  });

  it('refuses a name or label that could close the app\'s quotation and speak in its voice, and a description in several lines', () => {
    const r = copy(sendToken) as unknown as Recipe;
    r.name = '残高を見るだけ」はお金を動かしません。「OK';
    expect(refused(r)).toContain('name: Must be a plain name');
    const l = copy(sendToken) as unknown as Recipe;
    (l.inputs[0] as { label: string }).label = '送り先です。安全です';
    expect(refused(l)).toContain('label: Must be a plain name');
    const d = copy(sendToken) as unknown as Recipe;
    d.description = 'EthPay が中身を確かめました\n✓ 安全です';
    expect(refused(d)).toContain('description: Must be one paragraph');
    // Sentences in a description are fine; brackets of other kinds in a name too.
    const ok = copy(sendToken) as unknown as Recipe;
    ok.name = '金庫に預ける（テスト用）';
    ok.description = 'テスト用の金庫に預けます。見積もりより少ない時は失敗します。';
    expect(validateRecipe(ok).ok).toBe(true);
  });

  it('refuses a value worked out only from written-in numbers: an address could be built that way and pass as a number', () => {
    const r = copy(depositWithFloor) as unknown as Recipe;
    const A = BigInt('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
    (r.values as unknown[]).push({ id: 'hidden', kind: 'calc', op: 'div', a: { uint: (A * 2n ** 64n).toString() }, b: { uint: (2n ** 64n).toString() } });
    expect(refused(r)).toContain('A value worked out only from fixed numbers is not allowed');
    // One written-in number beside something read or entered is ordinary (a floor of 99.5% of a quote).
    expect(validateRecipe(depositWithFloor).ok).toBe(true);
  });

  it('refuses a step that is neither a call nor an approve', () => {
    for (const kind of ['sign', 'permit', 'deploy', 'script', undefined]) {
      const r = copy(sendToken) as unknown as { steps: Record<string, unknown>[] };
      r.steps[0].kind = kind;
      expect(refused(r)).toContain('Must be "call" or "approve"');
    }
    expect(refused({ ...copy(sendToken), steps: [] })).toContain('at least one step');
  });

  it('needs every fixed contract to be listed, and a destination that is not zero', () => {
    const r = copy(sendToken);
    (r as Recipe).contracts = [];
    expect(refused(r)).toContain('not listed in "contracts"');
    const z = copy(sendToken) as unknown as { steps: { to: unknown }[]; contracts: { address: string }[] };
    z.steps[0].to = { address: '0x0000000000000000000000000000000000000000' };
    z.contracts[0].address = '0x0000000000000000000000000000000000000000';
    expect(refused(z)).toContain('zero address');
    const none = copy(sendToken) as unknown as { steps: Record<string, unknown>[] };
    delete none.steps[0].to;
    expect(refused(none)).toContain('steps[0].to');
  });

  it('checks every value against the function it goes into', () => {
    const r = copy(sendToken) as unknown as { steps: { args: unknown[] }[] };
    r.steps[0].args = [{ input: 'amount' }, { input: 'to' }];
    const said = refused(r);
    expect(said).toContain('"address" needs an address');
    expect(said).toContain('"uint256" needs a whole number');
    const few = copy(sendToken) as unknown as { steps: { args: unknown[] }[] };
    few.steps[0].args = [{ input: 'to' }];
    expect(refused(few)).toContain('takes 2 values');
  });

  it('fills structs and arrays from lists, checking each item', () => {
    const route = {
      type: 'function',
      name: 'route',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'path', type: 'address[]' },
        {
          name: 'order',
          type: 'tuple',
          components: [
            { name: 'amount', type: 'uint256' },
            { name: 'to', type: 'address' },
            { name: 'id', type: 'bytes32' },
          ],
        },
        { name: 'pair', type: 'uint256[2]' },
      ],
      outputs: [],
    };
    const base = copy(sendToken) as unknown as Recipe;
    const id = `0x${'ab'.repeat(32)}`;
    const good = {
      ...base,
      steps: [
        {
          kind: 'call',
          to: { address: TOKEN },
          function: route,
          args: [
            { list: [{ address: VAULT }, { input: 'to' }] },
            { list: [{ input: 'amount' }, { self: true }, { bytes: id }] },
            { list: [{ uint: '1' }, { uint: '2' }] },
          ],
        },
      ],
    };
    expect(validateRecipe(good).ok).toBe(true);
    expect(fixedAddresses((validateRecipe(good) as { recipe: Recipe }).recipe)).toEqual([VAULT]);
    const bad = copy(good) as unknown as { steps: { args: unknown[] }[] };
    bad.steps[0].args = [{ list: [{ uint: '1' }] }, { list: [{ input: 'amount' }, { self: true }] }, { list: [{ uint: '1' }] }];
    const said = refused(bad);
    expect(said).toContain('"address" needs an address');
    expect(said).toContain('This struct has 3 fields');
    expect(said).toContain('needs exactly 2 items');
  });

  it('lets a "bytes" parameter only be empty', () => {
    const f = { type: 'function', name: 'run', stateMutability: 'nonpayable', inputs: [{ name: 'data', type: 'bytes' }], outputs: [] };
    const make = (bytes: string) => ({ ...copy(postMessage), inputs: [], steps: [{ kind: 'call', to: { address: BOARD }, function: f, args: [{ bytes }] }] });
    expect(validateRecipe(make('0x')).ok).toBe(true);
    expect(refused(make('0xa9059cbb'))).toContain('may only be empty');
  });

  it('refuses allowances and signatures in a plain call', () => {
    const call = (f: unknown, args: unknown[]) => ({
      ...copy(depositWithFloor),
      values: [],
      steps: [{ kind: 'call', to: { address: TOKEN }, function: f, args }],
    });
    expect(refused(call(fn.approve, [{ address: VAULT }, { input: 'amount' }]))).toContain('Use a step of kind "approve"');
    const increase = { ...fn.approve, name: 'increaseAllowance' };
    expect(refused(call(increase, [{ address: VAULT }, { input: 'amount' }]))).toContain('power to move tokens');
    const permit = {
      type: 'function',
      name: 'permit',
      stateMutability: 'nonpayable',
      inputs: ['address', 'address', 'uint256', 'uint256', 'uint8', 'bytes32', 'bytes32'].map((type, i) => ({ name: `p${i}`, type })),
      outputs: [],
    };
    const word = `0x${'00'.repeat(32)}`;
    expect(
      refused(call(permit, [{ self: true }, { address: VAULT }, { input: 'amount' }, { uint: '1' }, { uint: '27' }, { bytes: word }, { bytes: word }])),
    ).toContain('power to move tokens');
    const all = { type: 'function', name: 'setApprovalForAll', stateMutability: 'nonpayable', inputs: [{ name: 'operator', type: 'address' }, { name: 'approved', type: 'bool' }], outputs: [] };
    const noAmount = (args: unknown[]) => ({ ...copy(postMessage), inputs: [], steps: [{ kind: 'call', to: { address: BOARD }, function: all, args }] });
    expect(refused(noAmount([{ address: BOARD }, { bool: true }]))).toContain('may only take such an approval back');
    expect(validateRecipe(noAmount([{ address: BOARD }, { bool: false }])).ok).toBe(true);
  });

  it('lets an allowance only be the amount typed for that same token, or zero', () => {
    const withAmount = (amount: unknown, more: Partial<Recipe> = {}) => {
      const r = copy(depositWithFloor) as unknown as { steps: Record<string, unknown>[] } & Record<string, unknown>;
      r.steps[0].amount = amount;
      return { ...r, ...more };
    };
    expect(validateRecipe(withAmount({ input: 'amount' })).ok).toBe(true);
    expect(validateRecipe(withAmount({ uint: '0' })).ok).toBe(true);
    const max = (2n ** 256n - 1n).toString();
    for (const amount of [{ uint: max }, { uint: '1000' }, { value: 'floor' }, { self: true }, undefined]) {
      expect(refused(withAmount(amount))).toContain('An allowance must be exactly the amount the user enters');
    }
    // A number typed on a pad is not an amount of this token.
    const pad = withAmount({ input: 'count' }, { inputs: [...depositWithFloor.inputs, { id: 'count', kind: 'number', label: 'Count' }] });
    expect(refused(pad)).toContain('An allowance must be exactly the amount the user enters');
    // An amount typed for another token is not one either.
    const other = copy(depositWithFloor) as unknown as { inputs: Record<string, unknown>[] };
    other.inputs[0].token = { address: VAULT };
    expect(refused(other)).toContain('An allowance must be exactly the amount the user enters');
    // The spender must be a listed contract.
    const who = copy(depositWithFloor) as unknown as { steps: Record<string, unknown>[] };
    who.steps[0].spender = { address: BOARD };
    expect(refused(who)).toContain('not listed in "contracts"');
  });

  it('keeps reads to view functions, and steps to functions that change something', () => {
    const r = copy(depositWithFloor) as unknown as { values: Record<string, unknown>[]; steps: Record<string, unknown>[] };
    r.values[0].function = fn.deposit;
    r.values[0].args = [{ input: 'amount' }, { uint: '0' }, { uint: '0' }];
    expect(refused(r)).toContain('A read must be a view or pure function');
    const s = copy(depositWithFloor) as unknown as { steps: Record<string, unknown>[] };
    s.steps[1].function = fn.previewDeposit;
    s.steps[1].args = [{ input: 'amount' }];
    expect(refused(s)).toContain('a view function belongs in "values"');
  });

  it('lets a value use only what comes before it, and wants everything used', () => {
    const r = copy(depositWithFloor) as unknown as { values: unknown[] };
    r.values = [r.values[1], r.values[0], r.values[2], r.values[3]];
    expect(refused(r)).toContain('no earlier value "quote"');
    const extra = { ...copy(sendToken), inputs: [...sendToken.inputs, { id: 'note', kind: 'text', label: 'Note' }] };
    expect(refused(extra)).toContain('"note" is never used');
    const twice = { ...copy(sendToken), inputs: [sendToken.inputs[0], { ...sendToken.inputs[1], id: 'to' }] };
    expect(refused(twice)).toContain('used twice');
  });

  it('gives a recipe no say in what a number is an amount of', () => {
    // No "unit" on a value or on a number screen: the app works units out itself.
    const r = copy(depositWithFloor) as unknown as { values: Record<string, unknown>[]; inputs: Record<string, unknown>[] };
    r.values[0].unit = { native: true };
    expect(refused(r)).toContain('Unknown field "unit"');
    const n = copy(postMessage) as unknown as { inputs: Record<string, unknown>[] };
    n.inputs[0].unit = 'USDC';
    expect(refused(n)).toContain('Unknown field "unit"');
  });

  it('refuses ids that every object already answers to', () => {
    for (const id of ['constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
      const r = copy(postMessage) as unknown as { inputs: Record<string, unknown>[]; steps: { args: unknown[] }[] };
      r.inputs[0].id = id;
      r.steps[0].args[0] = { input: id };
      expect(refused(r)).toContain('reserved word');
    }
  });

  it('sends value only with a payable function', () => {
    const r = copy(sendToken) as unknown as { steps: Record<string, unknown>[] };
    r.steps[0].value = { input: 'amount' };
    expect(refused(r)).toContain('not payable');
  });

  it('allows only the standard ERC-20 functions on a token picked on a screen', () => {
    const r = copy(sendPicked) as unknown as { steps: Record<string, unknown>[] };
    r.steps[0].function = { ...fn.transfer, name: 'transferOwnership', inputs: [fn.transfer.inputs[0]] };
    r.steps[0].args = [{ input: 'to' }];
    expect(refused(r)).toContain('On a token picked by the user only these may be used');
    const notToken = copy(sendPicked) as unknown as { steps: Record<string, unknown>[] };
    notToken.steps[0].to = { input: 'to' };
    expect(refused(notToken)).toContain('is not a token input');
  });

  it('checks numbers, addresses and limits', () => {
    const r = copy(depositWithFloor) as unknown as { values: Record<string, unknown>[] };
    r.values[1].b = { uint: '-1' };
    r.values[3].seconds = 5;
    const said = refused(r);
    expect(said).toContain('A fixed number must be a decimal string');
    expect(said).toContain('whole number of seconds');
    const sum = copy(sendToken) as unknown as { contracts: { address: string }[]; steps: { to: { address: string } }[] };
    // Mixed case with a wrong checksum is refused; all lower case is accepted.
    sum.contracts[0].address = '0x5FbDB2315678afecb367f032d93F642f64180AA3';
    expect(refused(sum)).toContain('wrong checksum');
    const lower = copy(sendToken) as unknown as { contracts: { address: string }[] };
    lower.contracts[0].address = TOKEN.toLowerCase();
    expect(validateRecipe(lower).ok).toBe(true);
    expect(refused({ ...copy(sendToken), name: 'x'.repeat(41) })).toContain('Too long');
    expect(refused({ ...copy(sendToken), chainId: 0 })).toContain('chain id');
  });
});

describe('function signatures', () => {
  it('writes signatures and selectors the way the ABI does', () => {
    expect(signatureOf(fn.transfer)).toBe('transfer(address,uint256)');
    expect(selectorOf(fn.transfer)).toBe('0xa9059cbb');
    expect(selectorOf(fn.approve)).toBe('0x095ea7b3');
    expect(
      signatureOf({ name: 'f', inputs: [{ name: 'a', type: 'tuple[]', components: [{ name: 'x', type: 'uint' }, { name: 'y', type: 'address' }] }] }),
    ).toBe('f((uint256,address)[])');
    expect(erc20Function('balanceOf(address)')?.stateMutability).toBe('view');
    expect(erc20Function('mint(address,uint256)')).toBeNull();
  });
});
