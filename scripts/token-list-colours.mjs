#!/usr/bin/env node
/**
 * Writes the average colour of each picture of the major tokens (docs/TOKEN_LIST.md):
 *
 *   assets/tokens/list/<network>/…webp  →  src/core/tokens/majorColours.json
 *
 * A token shown in black takes its hairline and its small marks from the average colour of its logo
 * (wallet/tokenPicture.tokenLogoColour). The app reads that from a PNG; the pictures it carries are WebP, which it does
 * not read itself, so their colours are worked out here, by the same function, and carried with them (audit A4-I92).
 *
 * Run by token-list.mjs; alone, it makes the file again from the pictures in the repository. No network. Needs node
 * 22.18 or later (it runs the app's TypeScript as is) and `dwebp` (brew install webp).
 *
 *   node scripts/token-list-colours.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LISTS = join(ROOT, 'assets/tokens/list');

/** The app's own reader of a PNG's colours. It is TypeScript with the app's `@/` paths, which node does not know. */
async function reader() {
  registerHooks({
    resolve: (name, context, next) => next(name.startsWith('@/') ? pathToFileURL(join(ROOT, 'src', `${name.slice(2)}.ts`)).href : name, context),
  });
  return (await import('../src/core/image/png.ts')).pngAverageColour;
}

/** Reads every picture and writes the file. Returns how many have a colour. */
export async function writeColours() {
  const average = await reader();
  const work = mkdtempSync(join(tmpdir(), 'token-colours-'));
  const colours = {};
  try {
    for (const list of readdirSync(LISTS).sort()) {
      for (const file of readdirSync(join(LISTS, list)).sort()) {
        if (!file.endsWith('.webp')) continue;
        const png = join(work, 'one.png');
        execFileSync('dwebp', ['-quiet', join(LISTS, list, file), '-o', png]);
        const colour = average(new Uint8Array(readFileSync(png)));
        // None: all but clear. The token then keeps the light grey, as one with no logo.
        if (colour) colours[`${list}:${file.slice(0, -'.webp'.length)}`] = colour;
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  writeFileSync(join(ROOT, 'src/core/tokens/majorColours.json'), `${JSON.stringify(colours, null, 0).replace(/,"/g, ',\n"')}\n`);
  return Object.keys(colours).length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(`${await writeColours()} colours`);
