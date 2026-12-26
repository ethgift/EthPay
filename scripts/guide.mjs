#!/usr/bin/env node
/**
 * Writes the usage guide the app carries for the owner's AI (docs/guide/README.md):
 *
 *   docs/guide/NN-*.md  →  src/core/guide/guide.json
 *
 * Run it after changing the guide, and commit both. A test (src/core/guide/__tests__) fails while the JSON is older
 * than the Markdown. Needs node 22.18 or later (it runs the parser's TypeScript as is).
 *
 *   npm run guide
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseGuide } from '../src/core/guide/parse.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'docs/guide');
const files = readdirSync(dir)
  .filter((n) => /^\d\d-[a-z0-9-]+\.md$/.test(n))
  .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }));
const { sections, problems } = parseGuide(files);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
writeFileSync(join(root, 'src/core/guide/guide.json'), JSON.stringify({ sections }, null, 1) + '\n');
const size = sections.reduce((n, s) => n + s.body.length, 0);
console.log(`${sections.length} sections from ${files.length} files, ${size} characters.`);
