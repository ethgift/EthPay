/**
 * Audit A3-L18 (docs/security/AUDIT_2026-12-13.md; PoC docs/security/poc/2026-12-13/gap2/recipeDiffGaps.poc.test.ts,
 * first case, expectations reversed): 「AIと直す」's list of changes (D150) did not look at a number input's decimals.
 * A change from 18 to 21 made the same typed "5" send 1000 times as much, and the review screen said nothing changed.
 * Now what a number typed is multiplied by is one of the things compared, as every value written in is (D150).
 */
import { copy, sendToken } from '../__fixtures__/recipes';
import { validateRecipe, type Recipe } from '../recipe';
import { diffRecipes } from '../recipeDiff';

/** sendToken, with the amount typed on a number pad with `decimals` (as an AI may write it); none when undefined. */
function withNumber(decimals?: number): Recipe {
  const r = copy(sendToken) as unknown as Recipe & { inputs: unknown[] };
  r.inputs = [r.inputs[0], { id: 'amount', kind: 'number', label: 'Amount (JPYC)', ...(decimals === undefined ? null : { decimals }) }];
  const check = validateRecipe(r);
  if (!check.ok) throw new Error(JSON.stringify(check.issues));
  return check.recipe;
}

describe('A3-L18: a number input’s decimals are compared', () => {
  it('18 → 21 is a line, before and after', () => {
    expect(diffRecipes(withNumber(18), withNumber(21))).toEqual({
      lines: [{ kind: 'value', where: '入力「Amount (JPYC)」の 倍率', before: '10の18乗', after: '10の21乗', address: false }],
      addresses: 0,
    });
  });

  it('none → 18 is a line too (none is 10の0乗)', () => {
    expect(diffRecipes(withNumber(), withNumber(18)).lines).toEqual([{ kind: 'value', where: '入力「Amount (JPYC)」の 倍率', before: '10の0乗', after: '10の18乗', address: false }]);
  });

  it('the same decimals, or a new label only: no line', () => {
    expect(diffRecipes(withNumber(18), withNumber(18))).toEqual({ lines: [], addresses: 0 });
    const relabelled = withNumber(18);
    relabelled.inputs[1] = { ...relabelled.inputs[1], label: 'How much' };
    expect(diffRecipes(withNumber(18), relabelled)).toEqual({ lines: [], addresses: 0 });
  });

  it('an amount input turned into a number input shows the kind, the token and the multiplier', () => {
    const lines = diffRecipes(copy(sendToken) as unknown as Recipe, withNumber(21)).lines;
    expect(lines.map((l) => (l.kind === 'value' ? l.where : l.kind))).toEqual(['入力「Amount (JPYC)」の 種類', '入力「Amount (JPYC)」の 額のトークン', '入力「Amount (JPYC)」の 倍率']);
  });
});
