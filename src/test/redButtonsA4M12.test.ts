/**
 * Audit A4-M12: the red button that stops an address said 「やめる」, and the other six languages have it as "Cancel": who
 * meant to stop pressed it and lost the key. No red button may carry a word for calling something off, in any language.
 */
import { catalogOf, LANGUAGES, type Language } from '@/i18n';

// The app's tsconfig has no Node types; jest runs from the project root.
const { readdirSync, readFileSync } = jest.requireActual('fs') as {
  readdirSync(path: string, options: { recursive: true; encoding: 'utf8' }): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const others = LANGUAGES.filter((l): l is Exclude<Language, 'ja'> => l !== 'ja');
/** What a button that does nothing says. */
const CANCEL = ['やめる', 'キャンセル', 'もどる', '戻る', '閉じる', 'とじる', 'あとで'];

/** Every label of a `variant="danger"` button, with its file. */
const red: { file: string; key: string }[] = [];
for (const rel of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
  if (!rel.endsWith('.tsx') || rel.includes('test')) continue;
  for (const [, props] of readFileSync(`src/${rel}`, 'utf8').matchAll(/<Button\b([\s\S]*?)\/>/g)) {
    if (!/variant="danger"/.test(props)) continue;
    const label = /label=\{([\s\S]*?)\}\s/.exec(props)?.[1] ?? '';
    for (const [, key] of label.matchAll(/'([^']*[ぁ-んァ-ヶ一-龠][^']*)'/g)) red.push({ file: rel, key });
  }
}

it('finds the red buttons', () => {
  expect(red.length).toBeGreaterThan(12);
  expect(red.map((r) => r.key)).toContain('使うのをやめる');
});

it.each(['ja', ...others] as const)('%s: none says "cancel", but the one that cancels a transaction not sent yet', (lang) => {
  const say = (key: string) => (lang === 'ja' ? key : (catalogOf(lang)[key] ?? key));
  const words = new Set(CANCEL.map((k) => say(k)));
  const wrong = red.filter((r) => words.has(say(r.key)) && !(r.file === 'components/browser/TxActionDialog.tsx' && r.key === 'キャンセル'));
  expect(wrong).toEqual([]);
});
