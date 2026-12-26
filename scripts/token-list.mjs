#!/usr/bin/env node
/**
 * Writes the major-token list the app carries (docs/TOKEN_LIST.md):
 *
 *   src/core/tokens/majorList.json     the tokens of each network, with where they came from
 *   assets/tokens/list/<network>/…webp their pictures, 96 px, small WebP
 *   src/core/tokens/majorIcons.ts      the pictures as the bundler wants them (one require each)
 *   src/core/tokens/majorColours.json  the average colour of each picture (token-list-colours.mjs)
 *
 * The source is Trust Wallet's public assets list (github.com/trustwallet/assets, MIT), read at one commit (the
 * newest of master unless one is given), so the same run gives the same list. Ethereum, Polygon and Base take the
 * chain's tokenlist.json, the list Trust Wallet picks. Arbitrum's tokenlist.json has six tokens (no USDC, no ARB)
 * and Robinhood Chain has none, so theirs is every token folder of the chain whose info.json says "active", the
 * tokenized shares too (the owner's decision of 2026-12-16); two tokens of one ticker there are both left out, as
 * the list cannot tell which one is meant. Every token is then asked on the chain itself, through the app's public RPCs: one that has no
 * code, does not answer symbol() and decimals() as an ERC-20 does (the app could not add it), or whose
 * decimals differ from the list's is left out and named in the output. So is one that cannot be sent (tried with
 * eth_call from an address that holds it: token-list-send.mjs), and one that token-list-left-out.json names, by its
 * address and with the reason: replaced by another contract, made without end since, or one of two real tokens of a
 * ticker (audit A4-I7, A4-I8). So is a share token of which one is far from one share (D19, audit A4-I34:
 * token-list-shares.mjs). So is a picture that is not a PNG.
 *
 * Before anything is written it says which rows are new, gone or changed, and which have letters that are not plain,
 * and stops when two rows of a network read the same or a network has more rows than the app reads (audit A4-I33,
 * token-list-check.js): two real tokens of one ticker go into its SAME_TICKER or into token-list-left-out.json.
 *
 * The list changes only with an app release: run this, read what it says and the diff, and commit
 * it. The app never fetches the list itself (decision in docs/TOKEN_LIST.md).
 *
 * Needs node 22.18 or later (it reads the app's own lookalike.ts), network, macOS `sips`, `cwebp` and `dwebp` (brew install webp).
 *
 *   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/token-list.mjs [commit]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createPublicClient, erc20Abi, fallback, getAddress, http, isAddress } from 'viem';
import { arbitrum, base, mainnet, polygon, robinhood } from 'viem/chains';

import { cleanTokenText, readsAs } from '../src/core/tokens/lookalike.ts';
import { review } from './token-list-check.js';
import { writeColours } from './token-list-colours.mjs';
import { notOneShare } from './token-list-shares.mjs';
import { cannotBeSent } from './token-list-send.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** The tokens never to take, by network and address, with the reason (audit A4-I7). A new one is added here. */
const LEFT_OUT = JSON.parse(readFileSync(join(ROOT, 'scripts', 'token-list-left-out.json'), 'utf8'));
const REPO = 'trustwallet/assets';

/** The app's networks that the list has, with its folder for each and the app's own public RPCs (core/chain/networks.ts). */
const NETWORKS = [
  { id: 'ethereum', folder: 'ethereum', chain: mainnet, rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'] },
  { id: 'polygon', folder: 'polygon', chain: polygon, rpcs: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org', 'https://polygon.gateway.tenderly.co'] },
  { id: 'base', folder: 'base', chain: base, rpcs: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org', 'https://base.drpc.org'] },
  // Networks the owner adds by hand (7-7); the app gives them the list by their chain number (core/tokens/majorList.ts).
  {
    id: 'arbitrum',
    folder: 'arbitrum',
    folders: true,
    chain: arbitrum,
    rpcs: ['https://arbitrum-one-rpc.publicnode.com', 'https://arbitrum.drpc.org', 'https://arb1.arbitrum.io/rpc'],
  },
  { id: 'robinhood', folder: 'robinhoodchain', folders: true, chain: robinhood, rpcs: ['https://rpc.mainnet.chain.robinhood.com'] },
];

/** Multicall3, which the app's balance reads use (core/tokens/majorBalances.ts): checked to be there on every chain. */
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';

/** Sizes the app takes (core/tokens/majorList.ts checks them again). */
const MAX_TOKENS = 400;
const ICON_SIDE = 96;

/** As lookalike.cleanTokenText does it, roughly: one line, NFKC, no hidden or control characters. The app cleans again. */
const clean = (s, max) =>
  Array.from(
    String(s ?? '')
      .normalize('NFKC')
      .replace(/[\u0000-\u001f\u007f-\u009f­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, max)
    .join('');

async function get(url, as = 'json') {
  const res = await fetch(url, { headers: { 'user-agent': 'token-list-script' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return as === 'json' ? res.json() : new Uint8Array(await res.arrayBuffer());
}

/** Runs `work` on each item, `width` at a time, keeping the order. */
async function pool(items, width, work) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i]);
      }
    }),
  );
  return out;
}

/**
 * A chain with no list of its own: every token folder whose info.json says "active", as a tokenlist.json would
 * have it. A ticker that two of them use is left out (named in the output).
 */
async function fromFolders(network, commit) {
  const top = await get(`https://api.github.com/repos/${REPO}/contents/blockchains/${network.folder}?ref=${commit}`);
  const assets = top.find((e) => e.name === 'assets' && e.type === 'dir');
  if (!assets) throw new Error(`${network.id}: no assets folder`);
  const tree = await get(`https://api.github.com/repos/${REPO}/git/trees/${assets.sha}`);
  if (tree.truncated) throw new Error(`${network.id}: the folder list was cut short`);
  const folders = tree.tree.filter((e) => e.type === 'tree' && isAddress(e.path, { strict: false })).map((e) => e.path);
  const infos = await pool(folders, 16, (f) =>
    get(`https://raw.githubusercontent.com/${REPO}/${commit}/blockchains/${network.folder}/assets/${f}/info.json`).catch(() => null),
  );
  const active = [];
  infos.forEach((info, i) => {
    if (!info || info.status !== 'active') return;
    if (typeof info.id === 'string' && info.id.toLowerCase() !== folders[i].toLowerCase()) return;
    active.push({ address: folders[i], symbol: info.symbol, name: info.name, decimals: info.decimals });
  });
  const tokens = fromList({ tokens: active });
  const count = new Map();
  for (const t of tokens) count.set(t.symbol.toUpperCase(), (count.get(t.symbol.toUpperCase()) ?? 0) + 1);
  for (const t of tokens) if (count.get(t.symbol.toUpperCase()) > 1) console.log(`  left out: ${t.symbol} ${t.address}: another token has its ticker`);
  console.log(`${network.id}: ${folders.length} folders, ${active.length} active`);
  return tokens.filter((t) => count.get(t.symbol.toUpperCase()) === 1);
}

async function headCommit() {
  const c = await get(`https://api.github.com/repos/${REPO}/commits/master`);
  return c.sha;
}

/** Each token as the list has it, if it is usable at all. */
function fromList(raw) {
  const out = [];
  const seen = new Set();
  for (const t of raw.tokens ?? []) {
    if (typeof t.address !== 'string' || !isAddress(t.address, { strict: false })) continue;
    const address = getAddress(t.address);
    if (seen.has(address)) continue;
    const decimals = t.decimals;
    const symbol = clean(t.symbol, 12);
    const name = clean(t.name, 40);
    if (!symbol || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) continue;
    seen.add(address);
    out.push({ address, symbol, name: name || symbol, decimals });
  }
  return out;
}

/** The tokens the table does not name (LEFT_OUT); the others are named in the output. */
function notLeftOut(network, tokens) {
  const why = new Map(Object.entries(LEFT_OUT[network.id] ?? {}).map(([a, reason]) => [getAddress(a), reason]));
  for (const t of tokens) if (why.has(t.address)) console.log(`  left out by the table: ${t.address} ${why.get(t.address)}`);
  return tokens.filter((t) => !why.has(t.address));
}

/** Asks each token's contract, as the app's readTokenInfo does: code, symbol() and decimals() as an ERC-20, whether it can be sent, and whether one is one share. */
async function onChain(network, tokens) {
  const client = createPublicClient({
    chain: network.chain,
    // A web address a contract answers with is not followed, as in the app (createChainClient, audit A4-M11).
    ccipRead: false,
    transport: fallback(network.rpcs.map((u) => http(u, { timeout: 20_000, batch: { wait: 16 } }))),
  });
  const calls = tokens.flatMap((t) => [
    { address: t.address, abi: erc20Abi, functionName: 'symbol' },
    { address: t.address, abi: erc20Abi, functionName: 'decimals' },
  ]);
  const answers = await client.multicall({ contracts: calls, allowFailure: true, batchSize: 16_384 });
  const codes = await pool(tokens, 16, (t) => client.getCode({ address: t.address }).catch(() => undefined));
  const multicall = await client.getCode({ address: MULTICALL3 });
  if (!multicall || multicall === '0x') throw new Error(`${network.id}: no Multicall3 at ${MULTICALL3}`);
  const kept = [];
  const dropped = [];
  tokens.forEach((t, i) => {
    const symbol = answers[i * 2];
    const decimals = answers[i * 2 + 1];
    const code = codes[i];
    if (!code || code === '0x') return dropped.push(`${t.symbol} ${t.address}: no code`);
    if (symbol.status !== 'success' || decimals.status !== 'success') return dropped.push(`${t.symbol} ${t.address}: not read as an ERC-20 (symbol or decimals)`);
    if (Number(decimals.result) !== t.decimals) return dropped.push(`${t.symbol} ${t.address}: decimals ${decimals.result} on chain, ${t.decimals} on the list`);
    const said = clean(symbol.result, 12);
    if (!said) return dropped.push(`${t.symbol} ${t.address}: no symbol on chain`);
    // As the app reads it (core/tokens/info.ts): kept beside the list's spelling where it is another one, so that the app
    // can say when the contract calls itself something else later (audit A4-I35).
    const now = cleanTokenText(String(symbol.result), 12);
    // The row keeps the list's spelling, which tells apart what the contracts may not (Polygon's USDC.e and USDC both
    // say USDC). The screen that adds a token shows what its contract says, as for one added by its address.
    // Only the capitals apart (Arbitrum's xStocks: the list's AAPLX is AAPLx on chain): the contract's spelling.
    if (said !== t.symbol && said.toUpperCase() === t.symbol.toUpperCase()) return kept.push({ ...t, symbol: said, now });
    if (said !== t.symbol) console.log(`  ${network.id}: ${t.symbol} says ${said} on chain (${t.address})`);
    kept.push({ ...t, now });
  });
  const { refused, untried } = await cannotBeSent(client, kept, pool);
  for (const t of kept) if (refused.has(t.address)) dropped.push(`${t.symbol} ${t.address}: cannot be sent: ${refused.get(t.address)}`);
  const shares = await notOneShare(client, network, kept);
  for (const t of kept) if (shares.off.has(t.address)) dropped.push(`${t.symbol} ${t.address}: one of it is ${shares.off.get(t.address)} shares`);
  if (shares.silent.length) console.log(`  ${network.id}: say nothing of shares (no share token should be here): ${shares.silent.join(' ')}`);
  const open = kept.filter((t) => untried.includes(t.address)).map((t) => t.symbol);
  if (open.length) console.log(`  ${network.id}: not tried whether they can be sent (no holder found, or no answer): ${open.join(' ')}`);
  return { kept: kept.filter((t) => !refused.has(t.address) && !shares.off.has(t.address)), dropped };
}

/** The token's picture: 96 px WebP, or null when the list has none or it is not a PNG. */
async function picture(network, commit, address, work) {
  let bytes;
  try {
    bytes = await get(`https://raw.githubusercontent.com/${REPO}/${commit}/blockchains/${network.folder}/assets/${address}/logo.png`, 'bytes');
  } catch {
    return null;
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length > 400_000 || !png.every((v, i) => bytes[i] === v)) return null;
  const src = join(work, `${address}.png`);
  const small = join(work, `${address}-s.png`);
  const out = join(work, `${address}.webp`);
  writeFileSync(src, bytes);
  execFileSync('sips', ['-s', 'format', 'png', '-Z', String(ICON_SIDE), src, '--out', small], { stdio: 'ignore' });
  execFileSync('cwebp', ['-quiet', '-q', '80', '-alpha_q', '90', '-metadata', 'none', small, '-o', out]);
  return out;
}

async function main() {
  const commit = process.argv[2] ?? (await headCommit());
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`Not a commit: ${commit}`);
  console.log(`${REPO}@${commit}`);
  const work = mkdtempSync(join(tmpdir(), 'token-list-'));
  const out = { source: `github.com/${REPO}@${commit}`, made: new Date().toISOString().slice(0, 10), networks: {} };
  const icons = [];
  const before = JSON.parse(readFileSync(join(ROOT, 'src/core/tokens/majorList.json'), 'utf8')).networks;
  const row = (t) => [t.address, t.symbol, t.name, t.decimals, ...(t.now && t.now !== t.symbol ? [t.now] : [])];
  try {
    const lists = new Map();
    const stops = [];
    for (const network of NETWORKS) {
      const listed = (
        network.folders
          ? await fromFolders(network, commit)
          : fromList(await get(`https://raw.githubusercontent.com/${REPO}/${commit}/blockchains/${network.folder}/tokenlist.json`))
      );
      const { kept, dropped } = await onChain(network, notLeftOut(network, listed));
      kept.sort((a, b) => a.symbol.localeCompare(b.symbol, 'en', { sensitivity: 'base' }) || a.address.localeCompare(b.address));
      console.log(`${network.id}: ${listed.length} on the list, ${kept.length} kept`);
      for (const d of dropped) console.log(`  left out: ${d}`);
      const said = review(network.id, before[network.id] ?? [], kept.map(row), { readsAs, max: MAX_TOKENS });
      for (const l of said.lines) console.log(`  ${l}`);
      stops.push(...said.stops.map((s) => `${network.id}: ${s}`));
      lists.set(network, kept);
    }
    // Nothing is written, no picture either, until every network's list may stand.
    if (stops.length) throw new Error(`Stopped, nothing written:\n  ${stops.join('\n  ')}`);

    for (const [network, kept] of lists) {
      const dir = join(ROOT, 'assets/tokens/list', network.id);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      let pictured = 0;
      const files = await pool(kept, 8, (t) => picture(network, commit, t.address, work));
      for (const [i, t] of kept.entries()) {
        const file = files[i];
        if (!file) continue;
        const name = `${t.address.toLowerCase()}.webp`;
        execFileSync('cp', [file, join(dir, name)]);
        icons.push({ key: `${network.id}:${t.address.toLowerCase()}`, path: `../../../assets/tokens/list/${network.id}/${name}` });
        pictured++;
      }
      console.log(`${network.id}: ${pictured} pictures`);
      out.networks[network.id] = kept.map(row);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  writeFileSync(join(ROOT, 'src/core/tokens/majorList.json'), `${JSON.stringify(out, null, 0).replace(/\],\[/g, '],\n[')}\n`);
  const lines = icons.sort((a, b) => a.key.localeCompare(b.key)).map((i) => `  '${i.key}': require('${i.path}'),`);
  writeFileSync(
    join(ROOT, 'src/core/tokens/majorIcons.ts'),
    [
      '// Written by scripts/token-list.mjs: do not edit by hand.',
      "import type { ImageSourcePropType } from 'react-native';",
      '',
      '/** The pictures of the major tokens, carried in the app: `${network}:${lowercase address}` to the file. */',
      'export const MAJOR_ICONS: Readonly<Record<string, ImageSourcePropType>> = {',
      ...lines,
      '};',
      '',
    ].join('\n'),
  );
  const bytes = readdirSync(join(ROOT, 'assets/tokens/list'), { recursive: true })
    .filter((f) => String(f).endsWith('.webp'))
    .reduce((n, f) => n + execFileSync('stat', ['-f', '%z', join(ROOT, 'assets/tokens/list', String(f))]).toString().trim() * 1, 0);
  console.log(`pictures: ${icons.length}, ${(bytes / 1024).toFixed(0)} KiB, ${await writeColours()} colours`);
}

await main();
