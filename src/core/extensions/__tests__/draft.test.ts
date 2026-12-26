import { fakeSourcify, IMPL, PLAIN, PROXY, UNKNOWN } from '../__fixtures__/sourcify';
import { DEV_RECIPES } from '../devFixture';
import { resolveDraft, toDraft } from '../draft';
import { signatureOf } from '../recipe';
import { createSourceBook } from '../source';

const book = () => createSourceBook({ fetcher: fakeSourcify().fetcher, chainId: 1 });

const vote = (to: string, fn = 'vote(uint256,bool)') => ({
  name: '賛成に投票する',
  description: '番号の提案に賛成の票を入れます。',
  inputs: [{ id: 'proposal', kind: 'number', label: '提案の番号' }],
  values: [],
  steps: [{ kind: 'call', to: { address: to }, function: fn, args: [{ input: 'proposal' }, { bool: true }] }],
});

async function problems(draft: unknown, b = book()): Promise<string> {
  const r = await resolveDraft(draft, b, 5);
  if (r.ok) throw new Error('Expected the draft to be refused.');
  return r.problems.join('\n');
}

describe('a draft from the AI becomes a recipe', () => {
  it('takes the ABI from the published source and lists the contract with how it was verified', async () => {
    const r = await resolveDraft(vote(PLAIN), book(), 1234);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.recipe.chainId).toBe(1);
    expect(r.recipe.contracts).toEqual([{ address: PLAIN, name: 'Vault', verified: 'exact', checkedAt: 1234 }]);
    const step = r.recipe.steps[0];
    expect(step.kind === 'call' && step.function).toEqual({
      type: 'function',
      name: 'vote',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'proposal', type: 'uint256' },
        { name: 'support', type: 'bool' },
      ],
      outputs: [],
    });
  });

  it('ignores an ABI the AI wrote itself: only a signature is accepted', async () => {
    const d = vote(PLAIN) as { steps: Record<string, unknown>[] };
    d.steps[0].function = { type: 'function', name: 'vote', stateMutability: 'nonpayable', inputs: [], outputs: [] };
    expect(await problems(d)).toContain("give the function's signature as text");
  });

  it('refuses a contract without published source', async () => {
    expect(await problems(vote(UNKNOWN))).toContain('no published, verified source');
    const offline = createSourceBook({ fetcher: async () => Promise.reject(new Error('x')), chainId: 1 });
    expect(await problems(vote(PLAIN), offline)).toContain('could not be reached');
    const other = createSourceBook({ fetcher: fakeSourcify().fetcher, chainId: 5 });
    expect(await problems(vote(PLAIN), other)).toContain('does not cover this chain');
  });

  it('refuses a function the published ABI does not have, naming the ones it has', async () => {
    const said = await problems(vote(PLAIN, 'vote(uint256)'));
    expect(said).toContain('has no function "vote(uint256)"');
    expect(said).toContain('vote(uint256,bool)');
  });

  it('uses a proxy with the functions of its implementation', async () => {
    const r = await resolveDraft(vote(PROXY), book(), 9);
    expect(r.ok && r.recipe.contracts).toEqual([{ address: PROXY, name: 'TransparentProxy', verified: 'partial', implementation: IMPL, checkedAt: 9 }]);
  });

  it('still holds the draft to every rule of the recipe shape', async () => {
    // The published ABI does have approve(address,uint256), but a plain call may not use it.
    const sneaky = {
      ...vote(PLAIN),
      inputs: [{ id: 'amount', kind: 'amount', label: '額', token: { address: PLAIN } }],
      steps: [{ kind: 'call', to: { address: PLAIN }, function: 'approve(address,uint256)', args: [{ address: UNKNOWN }, { input: 'amount' }] }],
    };
    expect(await problems(sneaky)).toContain('Use a step of kind "approve"');
    expect(await problems({ ...vote(PLAIN), steps: [{ kind: 'sign', message: 'x' }] })).toContain('Must be "call" or "approve"');
    expect(await problems({ ...vote(PLAIN), html: '<script>' })).toContain('Unknown field "html"');
    expect(await problems('recipe')).toContain('must be an object');
  });

  it('gives standard ERC-20 functions to a token the user picks, and nothing else', async () => {
    const send = {
      name: '送る',
      description: '',
      inputs: [
        { id: 'token', kind: 'token', label: 'トークン' },
        { id: 'to', kind: 'address', label: '送り先' },
        { id: 'amount', kind: 'amount', label: '額', token: { input: 'token' } },
      ],
      values: [],
      steps: [{ kind: 'call', to: { input: 'token' }, function: 'transfer(address to, uint256 amount)', args: [{ input: 'to' }, { input: 'amount' }] }],
    };
    const r = await resolveDraft(send, book(), 1);
    expect(r.ok && r.recipe.contracts).toEqual([]);
    const bad = JSON.parse(JSON.stringify(send)) as typeof send;
    bad.steps[0].function = 'mint(address,uint256)';
    expect(await problems(bad)).toContain('only the standard ERC-20 functions');
  });

  it('writes a registered recipe back as a draft that resolves to the same recipe', async () => {
    const dev = createSourceBook({ fetcher: fakeSourcify().fetcher, chainId: 31337, fixture: true });
    for (const recipe of DEV_RECIPES) {
      const draft = toDraft(recipe);
      expect(JSON.stringify(draft)).not.toContain('"stateMutability"');
      const r = await resolveDraft(draft, dev, 0);
      expect(r).toEqual({ ok: true, recipe });
    }
    const step = DEV_RECIPES[1].steps[1];
    expect(step.kind === 'call' && signatureOf(step.function)).toBe('deposit(uint256,uint256,uint256)');
  });
});
