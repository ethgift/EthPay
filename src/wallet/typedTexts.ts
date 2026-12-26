import type { Recipe } from '@/core/extensions/recipe';
import type { InputValue } from '@/core/extensions/run';

/**
 * What the owner typed on the text screens of every recipe, for runs that
 * sent a step (and so put the text on the chain), since the app started
 * (audit L14). A secret typed in pieces, half on one run and half on the
 * next, also of another recipe (audit A2-L66), is still a secret: each new
 * run is looked at together with these. Memory only, never written to the
 * phone; the last few.
 */
let kept: string[] = [];
const KEPT = 12;

/** The texts typed on a run's text screens, in the recipe's order. */
export function textsOf(recipe: Recipe, inputs: Record<string, InputValue>): string[] {
  return recipe.inputs.flatMap((d) => {
    const v = inputs[d.id];
    return d.kind === 'text' && v?.kind === 'text' ? [v.value] : [];
  });
}

export const typedTexts = {
  /** What was typed on earlier runs, of any recipe, that sent something. */
  of(): string[] {
    return kept;
  },
  /** Keeps what was typed for a run that sent a step (the same text twice is kept once). */
  keep(texts: string[]): void {
    if (!texts.length) return;
    kept = [...kept.filter((t) => !texts.includes(t)), ...new Set(texts)].slice(-KEPT);
  },
  /** For tests starting clean. */
  forget(): void {
    kept = [];
  },
};
