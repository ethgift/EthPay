import { sign, verify } from '@/core/integrity/signed';

import { copy, depositWithFloor, sendToken } from '../__fixtures__/recipes';
import { addExtension, disableAll, ExtensionsError, MAX_EXTENSIONS, parseExtensions, removeExtension, renameExtension, replaceRecipe } from '../store';

const key = new Uint8Array(32).fill(3);

describe('the saved list of extensions', () => {
  it('adds, renames, replaces and removes', () => {
    let list = addExtension([], { id: 'aaaaaaaa', recipe: copy(sendToken), now: 10 });
    list = addExtension(list, { id: 'bbbbbbbb', recipe: copy(depositWithFloor), now: 20 });
    expect(list.map((e) => e.id)).toEqual(['bbbbbbbb', 'aaaaaaaa']);
    list = renameExtension(list, 'aaaaaaaa', '  友だちに送る  ', 30);
    expect(list[1].recipe.name).toBe('友だちに送る');
    expect(list[1].updatedAt).toBe(30);
    list = replaceRecipe(list, 'aaaaaaaa', copy(depositWithFloor), 40);
    expect(list[1].recipe.steps).toHaveLength(2);
    expect(removeExtension(list, 'aaaaaaaa').map((e) => e.id)).toEqual(['bbbbbbbb']);
  });

  it('takes nothing that is not a checked recipe', () => {
    const bad = { ...copy(sendToken), steps: [{ kind: 'sign' }] };
    expect(() => addExtension([], { id: 'aaaaaaaa', recipe: bad, now: 1 })).toThrow(ExtensionsError);
    const list = addExtension([], { id: 'aaaaaaaa', recipe: copy(sendToken), now: 1 });
    expect(() => replaceRecipe(list, 'aaaaaaaa', bad, 2)).toThrow(ExtensionsError);
    expect(() => renameExtension(list, 'aaaaaaaa', '   ', 2)).toThrow(ExtensionsError);
    expect(() => renameExtension(list, 'zzzzzzzz', 'x', 2)).toThrow(ExtensionsError);
    const full = Array.from({ length: MAX_EXTENSIONS }, (_, i) => ({ id: i.toString(16).padStart(8, '0'), recipe: copy(sendToken), now: i })).reduce(
      (l, e) => addExtension(l, e),
      [] as ReturnType<typeof parseExtensions>,
    );
    expect(() => addExtension(full, { id: 'ffffffff', recipe: copy(sendToken), now: 99 })).toThrow(ExtensionsError);
  });

  it('reads back what it saved, and drops whatever no longer passes the checks', () => {
    const list = addExtension(addExtension([], { id: 'aaaaaaaa', recipe: copy(sendToken), now: 1 }), { id: 'bbbbbbbb', recipe: copy(depositWithFloor), now: 2 });
    const saved = JSON.parse(JSON.stringify(list)) as { recipe: { steps: unknown[] } }[];
    expect(parseExtensions(saved)).toEqual(list);
    saved[0].recipe.steps = [{ kind: 'sign' }];
    expect(parseExtensions(saved).map((e) => e.id)).toEqual(['aaaaaaaa']);
    for (const junk of [null, 'x', {}, [null, 1, { id: 'short', recipe: {} }]]) expect(parseExtensions(junk)).toEqual([]);
  });

  it('stops every extension when the saved list was edited outside the app', () => {
    const list = addExtension([], { id: 'aaaaaaaa', recipe: copy(sendToken), now: 1 });
    const raw = sign(key, 'extensions.v1', list, 1);
    // Someone swaps the recipient's contract in the saved recipe.
    const edited = raw.replace(/5FbDB2315678afecb367f032d93F642f64180aa3/g, '1111111111111111111111111111111111111111');
    expect(edited).not.toBe(raw);
    expect(verify(key, 'extensions.v1', edited)).toEqual({ ok: false, reason: 'tampered' });
    const stopped = disableAll(parseExtensions((JSON.parse(edited) as { v: unknown }).v));
    expect(stopped).toHaveLength(1);
    expect(stopped.every((e) => e.disabled)).toBe(true);
    // A stopped extension stays stopped once saved again; it cannot be renamed or replaced, only removed.
    expect(parseExtensions(JSON.parse(JSON.stringify(stopped)))[0].disabled).toBe(true);
    expect(() => replaceRecipe(stopped, 'aaaaaaaa', copy(sendToken), 2)).toThrow(ExtensionsError);
    expect(removeExtension(stopped, 'aaaaaaaa')).toEqual([]);
  });
});
