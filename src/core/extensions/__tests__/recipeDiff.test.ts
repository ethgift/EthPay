import { BOARD, copy, depositWithFloor, FRIEND, postMessage, sendToken, TOKEN, VAULT } from '../__fixtures__/recipes';
import type { Recipe } from '../recipe';
import { diffRecipes } from '../recipeDiff';

/**
 * 「AIと直す」: what the review screen lists as changing (audit A2-L68, decision D150). Read from the two recipes: the
 * AI's names are not compared, every address and value written in is, in full.
 */
const r = <T,>(v: T) => copy(v) as unknown as Recipe;
const OTHER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

describe('what a changed recipe does otherwise (D150)', () => {
  it('nothing, when only the AI’s names and words changed', () => {
    const after = r(sendToken);
    after.name = 'Send JPYC to a friend';
    after.description = 'Another description.';
    after.inputs[0] = { ...after.inputs[0], label: 'Friend' };
    after.steps[0] = { ...after.steps[0], label: 'Send' };
    expect(diffRecipes(r(sendToken), after)).toEqual({ lines: [], addresses: 0 });
  });

  it('a receiver written in instead of typed: before and after in full, as an address change', () => {
    const after = r(sendToken);
    const step = after.steps[0];
    if (step.kind !== 'call') throw new Error('call');
    step.args[0] = { address: FRIEND };
    const d = diffRecipes(r(sendToken), after);
    expect(d.lines).toEqual([{ kind: 'value', where: '手順 1（transfer）の to', before: '入力「Recipient」', after: FRIEND, address: true }]);
    expect(d.addresses).toBe(1);
  });

  it('one address written in for another, the 40 hex digits whole; an address packed in a number counts too', () => {
    const before = r(sendToken);
    const b = before.steps[0];
    if (b.kind !== 'call') throw new Error('call');
    b.args[0] = { address: FRIEND };
    const after = r(before);
    const a = after.steps[0];
    if (a.kind !== 'call') throw new Error('call');
    a.args[0] = { address: OTHER };
    a.args[1] = { uint: BigInt(OTHER).toString() };
    const d = diffRecipes(before, after);
    expect(d.lines).toEqual([
      { kind: 'value', where: '手順 1（transfer）の to', before: FRIEND, after: OTHER, address: true },
      { kind: 'value', where: '手順 1（transfer）の amount', before: '入力「Amount」', after: BigInt(OTHER).toString(), address: true },
    ]);
    expect(d.addresses).toBe(2);
  });

  it('a spender, the token an amount is of, and a contract: the contract list says what was added and removed', () => {
    const after = r(depositWithFloor);
    after.contracts[1] = { ...after.contracts[1], address: OTHER };
    const approve = after.steps[0];
    const deposit = after.steps[1];
    if (approve.kind !== 'approve' || deposit.kind !== 'call') throw new Error('shape');
    approve.spender = { address: OTHER };
    deposit.to = { address: OTHER };
    const d = diffRecipes(r(depositWithFloor), after);
    expect(d.lines).toEqual(
      expect.arrayContaining([
        { kind: 'contract', change: 'added', name: 'MockVault', address: OTHER },
        { kind: 'contract', change: 'removed', name: 'MockVault', address: VAULT },
        { kind: 'value', where: '手順 1（approve）の 使う許可の相手', before: VAULT, after: OTHER, address: true },
        { kind: 'value', where: '手順 2（deposit）の 呼び出す先', before: VAULT, after: OTHER, address: true },
      ]),
    );
    expect(d.addresses).toBe(2);
  });

  it('steps added, removed and put in another order; an added step’s values are said too', () => {
    const before = r(depositWithFloor);
    const swapped = r(depositWithFloor);
    swapped.steps = [swapped.steps[1], swapped.steps[0]];
    expect(diffRecipes(before, swapped)).toEqual({ lines: [{ kind: 'order' }], addresses: 0 });

    const fewer = r(depositWithFloor);
    fewer.steps = [fewer.steps[1]];
    const d = diffRecipes(before, fewer);
    expect(d.lines[0]).toEqual({ kind: 'step', change: 'removed', step: 1, label: 'approve' });
    expect(d.lines).toContainEqual({ kind: 'value', where: '消す手順 1（approve）の 使う許可の相手', before: VAULT, after: null, address: true });

    const more = r(sendToken);
    const first = more.steps[0];
    if (first.kind !== 'call') throw new Error('call');
    more.steps.push({ kind: 'call', to: { address: TOKEN }, function: first.function, args: [{ address: FRIEND }, { uint: '5' }] });
    const added = diffRecipes(r(sendToken), more);
    expect(added.lines).toContainEqual({ kind: 'step', change: 'added', step: 2, label: 'transfer' });
    expect(added.lines).toContainEqual({ kind: 'value', where: '足す手順 2（transfer）の to', before: null, after: FRIEND, address: true });
    expect(added.lines).toContainEqual({ kind: 'value', where: '足す手順 2（transfer）の amount', before: null, after: '5', address: false });
  });

  it('the coin sent with a call, a value written in, an allowance taken back, and what a read asks', () => {
    const before = r(postMessage);
    const after = r(postMessage);
    const post = after.steps[0];
    if (post.kind !== 'call') throw new Error('call');
    post.value = { uint: '1000' };
    const d = diffRecipes(before, after);
    expect(d.lines).toContainEqual(expect.objectContaining({ kind: 'value', where: '手順 1（post）の 一緒に送るコイン', after: '1000', address: false }));

    const back = r(depositWithFloor);
    const approve = back.steps[0];
    if (approve.kind !== 'approve') throw new Error('approve');
    approve.amount = { uint: '0' };
    expect(diffRecipes(r(depositWithFloor), back).lines).toEqual([{ kind: 'value', where: '手順 1（approve）の 許可する量', before: '入力「Amount」の額', after: '0（許可を取り消す）', address: false }]);

    const read = r(depositWithFloor);
    const quote = read.values[0];
    if (quote.kind !== 'read') throw new Error('read');
    quote.to = { address: BOARD };
    read.contracts.push({ ...read.contracts[1], address: BOARD, name: 'MockBoard' });
    expect(diffRecipes(r(depositWithFloor), read).lines).toContainEqual({ kind: 'value', where: '読み取り・計算「Shares quoted」の 読む先', before: VAULT, after: BOARD, address: true });

    const floor = r(depositWithFloor);
    floor.values[1] = { ...floor.values[1], b: { uint: '900' } } as never;
    expect(diffRecipes(r(depositWithFloor), floor).lines).toEqual([{ kind: 'value', where: '読み取り・計算「scaled」の 2つ目', before: '995', after: '900', address: false }]);
  });

  it('two parameters with the same name are two places: an address changed in the first is listed and counted', () => {
    const pair = (first: `0x${string}`) => {
      const x = r(sendToken);
      const step = x.steps[0];
      if (step.kind !== 'call') throw new Error('call');
      step.function = { ...step.function, inputs: [{ name: 'x', type: 'address' }, { name: 'x', type: 'address' }] };
      step.args = [{ address: first }, { address: FRIEND }];
      return x;
    };
    const d = diffRecipes(pair(FRIEND), pair(OTHER));
    expect(d.lines).toEqual([{ kind: 'value', where: '手順 1（transfer）の x', before: FRIEND, after: OTHER, address: true }]);
    expect(d.addresses).toBe(1);
  });

  it('the token an amount is of', () => {
    const after = r(sendToken);
    after.inputs[1] = { id: 'amount', kind: 'amount', label: 'Amount', token: { address: OTHER } };
    expect(diffRecipes(r(sendToken), after).lines).toContainEqual({ kind: 'value', where: '入力「Amount」の 額のトークン', before: TOKEN, after: OTHER, address: true });
  });
});
