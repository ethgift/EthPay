// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { validateRecipe, type Recipe } from './recipe';

/**
 * The owner's extensions as they are kept on the phone. The list is saved
 * with a tamper check (wallet/protectedStores.ts, like the address book):
 * a recipe decides what a transaction will be, so a list edited outside the
 * app is not run.
 */
export type Extension = {
  id: string;
  recipe: Recipe;
  createdAt: number;
  updatedAt: number;
  /** Set when the saved list failed its check: shown, but it cannot be run. It can only be removed. */
  disabled?: true;
  /** Set once the owner has given it a name of their own: changing the recipe with the AI keeps that name. */
  named?: true;
};

export const MAX_EXTENSIONS = 30;

export class ExtensionsError extends Error {
  constructor(public readonly code: 'full' | 'missing' | 'name' | 'recipe') {
    super(code);
  }
}

/**
 * Reads a saved list. Every recipe is checked again against the shape (the
 * rules may have become stricter since it was saved); one that no longer
 * passes is dropped rather than run.
 */
export function parseExtensions(v: unknown): Extension[] {
  if (!Array.isArray(v)) return [];
  const out: Extension[] = [];
  for (const x of v.slice(0, MAX_EXTENSIONS)) {
    if (!x || typeof x !== 'object') continue;
    const e = x as Record<string, unknown>;
    if (typeof e.id !== 'string' || !/^[0-9a-f]{8,32}$/.test(e.id) || out.some((o) => o.id === e.id)) continue;
    const check = validateRecipe(e.recipe);
    if (!check.ok) continue;
    out.push({
      id: e.id,
      recipe: check.recipe,
      createdAt: typeof e.createdAt === 'number' ? e.createdAt : 0,
      updatedAt: typeof e.updatedAt === 'number' ? e.updatedAt : 0,
      ...(e.disabled === true ? { disabled: true as const } : null),
      ...(e.named === true ? { named: true as const } : null),
    });
  }
  return out;
}

/** What a list that failed its tamper check becomes: the same extensions, none of which can be run. */
export function disableAll(list: Extension[]): Extension[] {
  return list.map((e) => ({ ...e, disabled: true as const }));
}

export function findExtension(list: Extension[], id: string): Extension | undefined {
  return list.find((e) => e.id === id);
}

function checked(recipe: unknown): Recipe {
  const check = validateRecipe(recipe);
  if (!check.ok) throw new ExtensionsError('recipe');
  return check.recipe;
}

/** Registers a recipe. It is checked here too: nothing reaches the list unchecked. */
export function addExtension(list: Extension[], e: { id: string; recipe: unknown; now: number }): Extension[] {
  if (list.length >= MAX_EXTENSIONS) throw new ExtensionsError('full');
  return [{ id: e.id, recipe: checked(e.recipe), createdAt: e.now, updatedAt: e.now }, ...list.filter((x) => x.id !== e.id)];
}

/** Puts an edited recipe in the place of the old one. */
export function replaceRecipe(list: Extension[], id: string, recipe: unknown, now: number): Extension[] {
  const old = findExtension(list, id);
  if (!old || old.disabled) throw new ExtensionsError('missing');
  const next = checked(recipe);
  // A name the owner chose stays; a name the AI gave is replaced by the AI's new one.
  return list.map((e) => (e.id === id ? { ...e, recipe: e.named ? { ...next, name: e.recipe.name } : next, updatedAt: now } : e));
}

export function renameExtension(list: Extension[], id: string, name: string, now: number): Extension[] {
  const old = findExtension(list, id);
  if (!old || old.disabled) throw new ExtensionsError('missing');
  // The same check a recipe's name gets when it is registered or read back: a name saved here must still be accepted at the next start.
  const check = validateRecipe({ ...old.recipe, name });
  if (!check.ok) throw new ExtensionsError('name');
  const renamed = check.recipe;
  return list.map((e) => (e.id === id ? { ...e, recipe: renamed, updatedAt: now, named: true as const } : e));
}

export function removeExtension(list: Extension[], id: string): Extension[] {
  return list.filter((e) => e.id !== id);
}
