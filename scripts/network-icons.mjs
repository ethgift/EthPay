#!/usr/bin/env node
/**
 * The pictures of the networks (the owner's request of 2026-12-18: Home's network button shows the network's picture,
 * and the networks sheet shows every one's), carried in the app and never fetched by it.
 *
 * From Trust Wallet's public assets list (github.com/trustwallet/assets, MIT), at the commit the major token list was
 * made from (src/core/tokens/majorList.json `source`): blockchains/<folder>/info/logo.png, made 144 px (a 44 pt mark
 * at 3x) small WebP, written to assets/networks/<chain id>.webp, and src/core/chain/networkIcons.ts listing them.
 *
 * Run with `node scripts/network-icons.mjs`. Needs network, macOS `sips` and `cwebp` (brew install webp).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = 'trustwallet/assets';
const SIDE = 144;
/** Chain id → Trust Wallet's folder. Arbitrum and Robinhood Chain are pictured for when the owner adds them. */
const CHAINS = [
  [1, 'ethereum', 'Ethereum'],
  [137, 'polygon', 'Polygon'],
  [8453, 'base', 'Base'],
  [11155111, 'sepolia', 'Sepolia'],
  [42161, 'arbitrum', 'Arbitrum One'],
  [4663, 'robinhoodchain', 'Robinhood Chain'],
];

const root = new URL('..', import.meta.url).pathname;
const source = JSON.parse(readFileSync(join(root, 'src/core/tokens/majorList.json'), 'utf8')).source;
const commit = source.split('@')[1];
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`No commit in ${source}`);

const work = mkdtempSync(join(tmpdir(), 'network-icons-'));
const out = join(root, 'assets/networks');
mkdirSync(out, { recursive: true });
const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
for (const [id, folder] of CHAINS) {
  const res = await fetch(`https://raw.githubusercontent.com/${REPO}/${commit}/blockchains/${folder}/info/logo.png`);
  if (!res.ok) throw new Error(`${folder}: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > 400_000 || !png.every((v, i) => bytes[i] === v)) throw new Error(`${folder}: not a small PNG`);
  const src = join(work, `${id}.png`);
  const small = join(work, `${id}-s.png`);
  writeFileSync(src, bytes);
  execFileSync('sips', ['-s', 'format', 'png', '-Z', String(SIDE), src, '--out', small], { stdio: 'ignore' });
  execFileSync('cwebp', ['-quiet', '-q', '85', '-alpha_q', '90', '-metadata', 'none', small, '-o', join(out, `${id}.webp`)]);
}

const lines = CHAINS.map(([id, , name]) => `  // ${name}\n  ${id}: require('../../../assets/networks/${id}.webp'),`);
writeFileSync(
  join(root, 'src/core/chain/networkIcons.ts'),
  `// Written by scripts/network-icons.mjs: do not edit by hand.
import type { ImageSourcePropType } from 'react-native';

/** Where the network pictures come from: Trust Wallet's public assets list (MIT), at this commit. */
export const NETWORK_ICON_SOURCE = 'github.com/${REPO}@${commit}';

/** The pictures of the networks, carried in the app, by chain id. A network not here shows its letter. */
export const NETWORK_ICONS: Readonly<Record<number, ImageSourcePropType>> = {
${lines.join('\n')}
};
`,
);
console.log(`${CHAINS.length} network pictures from ${REPO}@${commit.slice(0, 7)}`);
