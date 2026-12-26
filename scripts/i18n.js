#!/usr/bin/env node
/**
 * The app's texts to translate (docs/I18N.md).
 *
 *   node scripts/i18n.js keys            every t('…') / tr('…') / msg('…') key, one JSON array
 *   node scripts/i18n.js left [files…]   Japanese still outside t() / tr(), file:line and the text
 *   node scripts/i18n.js missing <lang>  the keys the catalog src/i18n/catalogs/<lang>.json lacks, with their places
 *   node scripts/i18n.js stale <lang>    the catalog's keys no code uses
 *
 * Read with the TypeScript compiler, so comments never count. A file is skipped with a `// i18n: skip-file` comment
 * (development-only screens); a line with `// i18n: skip` keeps its Japanese (data, not words on a screen).
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const JP = /[぀-ヿ㐀-鿿！-｠]/;
const CALLS = new Set(['t', 'tr', 'msg']);

function sourceFiles(dir = path.join(ROOT, 'src')) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '__tests__' || e.name === '__fixtures__' || e.name === 'test' || e.name === 'catalogs') continue;
      out.push(...sourceFiles(p));
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

/** The literal text of a string or plain template, or null. */
function literal(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

/** The names a file calls t / tr / msg by: as imported from '@/i18n' (`import { t as tl }` where `t` is the theme). */
function callNames(sf) {
  const names = new Map();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== '@/i18n') continue;
    const b = st.importClause?.namedBindings;
    if (b && ts.isNamedImports(b)) for (const el of b.elements) {
      const orig = (el.propertyName ?? el.name).text;
      if (CALLS.has(orig)) names.set(el.name.text, orig);
    }
  }
  // Inside src/i18n itself, the functions are called by their own names.
  if (!names.size) for (const c of CALLS) names.set(c, c);
  return names;
}

function translateCall(node, names) {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) ? names.get(node.expression.text) : undefined;
}

/** Reads one file: the keys it uses and the Japanese left outside them. */
function readFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file);
  const keys = [];
  const left = [];
  const bad = [];
  if (/\/\/ i18n: skip-file/.test(text)) return { rel, keys, left, bad, skipped: true };
  const lines = text.split('\n');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
  const skipped = (node) => /\/\/ i18n: skip\b/.test(lines[lineOf(node)] ?? '');
  const names = callNames(sf);
  const visit = (node, inKey) => {
    const call = translateCall(node, names);
    if (call) {
      const [first, ...rest] = node.arguments;
      const k = first && literal(first);
      if (k !== null && k !== undefined) keys.push({ key: k, at: `${rel}:${lineOf(node) + 1}` });
      // t(x) shows a key kept elsewhere with msg('…'); msg itself must be given the text.
      else if (first && call === 'msg') bad.push({ at: `${rel}:${lineOf(node) + 1}`, why: 'msg() needs a plain string' });
      for (const r of rest) visit(r, false);
      if (first && k === null) visit(first, false);
      return;
    }
    if (!inKey && !skipped(node)) {
      let s = null;
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) s = node.text;
      else if (ts.isTemplateExpression(node)) s = node.head.text + node.templateSpans.map((x) => x.literal.text).join('…');
      else if (ts.isJsxText(node)) s = node.text.trim();
      else if (ts.isRegularExpressionLiteral(node)) s = null;
      if (s && JP.test(s)) left.push({ at: `${rel}:${lineOf(node) + 1}`, text: s.replace(/\s+/g, ' ').slice(0, 120) });
    }
    ts.forEachChild(node, (c) => visit(c, false));
  };
  visit(sf, false);
  return { rel, keys, left, bad, skipped: false };
}

function readAll() {
  return sourceFiles().map(readFile);
}

/** Every key, with the places it is used. */
function allKeys(files = readAll()) {
  const map = new Map();
  for (const f of files) for (const { key, at } of f.keys) map.set(key, [...(map.get(key) ?? []), at]);
  return map;
}

function catalog(lang) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'src/i18n/catalogs', `${lang}.json`), 'utf8'));
}

/** The `{name}` slots of a text, sorted. */
function slots(text) {
  const forms = typeof text === 'string' ? [text] : Object.values(text);
  const all = new Set();
  for (const f of forms) for (const m of String(f).matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)) all.add(m[1]);
  return [...all].sort();
}

module.exports = { readAll, readFile, allKeys, catalog, slots, sourceFiles, ROOT };

if (require.main === module) {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'keys') {
    process.stdout.write(`${JSON.stringify([...allKeys().keys()].sort(), null, 1)}\n`);
  } else if (cmd === 'left') {
    const files = args.length ? args.map((a) => readFile(path.resolve(a))) : readAll();
    let n = 0;
    for (const f of files) {
      for (const l of f.left) console.log(`${l.at}\t${l.text}`), n++;
      for (const b of f.bad) console.log(`${b.at}\t!! ${b.why}`), n++;
    }
    console.error(`${n} left`);
    process.exitCode = n ? 1 : 0;
  } else if (cmd === 'missing' || cmd === 'stale') {
    const lang = args[0];
    const cat = catalog(lang);
    const keys = allKeys();
    const out = {};
    if (cmd === 'missing') for (const [k, at] of keys) if (!(k in cat)) out[k] = at;
    if (cmd === 'stale') for (const k of Object.keys(cat)) if (!keys.has(k)) out[k] = cat[k];
    process.stdout.write(`${JSON.stringify(out, null, 1)}\n`);
    console.error(`${Object.keys(out).length} ${cmd}`);
  } else {
    console.error('usage: node scripts/i18n.js keys | left [files…] | missing <lang> | stale <lang>');
    process.exitCode = 2;
  }
}
