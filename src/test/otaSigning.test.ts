// (The project has no type definitions for Node's own modules: these two are named here as far as they are used.)
const { existsSync, readFileSync } = jest.requireActual('fs') as { existsSync(path: string): boolean; readFileSync(path: string, encoding: 'utf8'): string };

/**
 * Audit R2-I4: there is no over-the-air update path today. If expo-updates
 * is ever added without code signing, anyone who can publish to the EAS
 * project (a team member, a leaked EXPO_TOKEN, a taken-over Expo account)
 * can ship JavaScript to every phone, and that JavaScript can use the keys
 * once the wallet is unlocked. This check, run by `npm run check` and so by
 * every commit, fails as soon as expo-updates comes in without
 * `updates.codeSigningCertificate` and `updates.codeSigningMetadata`
 * (docs/EAS.md 無線の更新).
 */
type Json = Record<string, unknown>;
/** The repository's root (this file is src/test/otaSigning.test.ts). */
const ROOT = expect.getState().testPath!.replace(/\/src\/test\/[^/]+$/, '');
const join = (...parts: string[]) => parts.join('/');
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** What is wrong with the update settings, for these package.json and Expo config (empty: nothing). */
function otaProblems(pkg: Json, expo: Json, installed: boolean, readFile: (path: string) => string | null): string[] {
  const deps = { ...(isObject(pkg.dependencies) ? pkg.dependencies : {}), ...(isObject(pkg.devDependencies) ? pkg.devDependencies : {}) };
  const plugins = Array.isArray(expo.plugins) ? expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p)) : [];
  if (!('expo-updates' in deps) && !installed && !plugins.includes('expo-updates')) return [];
  const problems: string[] = [];
  const updates = isObject(expo.updates) ? expo.updates : {};
  const cert = updates.codeSigningCertificate;
  const meta = isObject(updates.codeSigningMetadata) ? updates.codeSigningMetadata : null;
  if (typeof cert !== 'string' || !cert) problems.push('expo-updates is in, but updates.codeSigningCertificate is not set');
  else {
    const text = readFile(cert);
    if (text === null) problems.push(`updates.codeSigningCertificate: ${cert} is not in the repository`);
    else {
      if (!text.includes('BEGIN CERTIFICATE')) problems.push(`updates.codeSigningCertificate: ${cert} is not a certificate`);
      if (/PRIVATE KEY/.test(text)) problems.push(`updates.codeSigningCertificate: ${cert} holds a private key: keep it offline, never in the repository`);
    }
  }
  if (!meta) problems.push('expo-updates is in, but updates.codeSigningMetadata is not set');
  else {
    if (meta.alg !== 'rsa-v1_5-sha256') problems.push('updates.codeSigningMetadata.alg must be "rsa-v1_5-sha256"');
    if (typeof meta.keyid !== 'string' || !meta.keyid) problems.push('updates.codeSigningMetadata.keyid must be set');
  }
  // A runtime version by a fixed policy, so an update only ever lands on the native build it was made for.
  const runtime = expo.runtimeVersion;
  if (!(typeof runtime === 'string' && runtime) && !(isObject(runtime) && (runtime.policy === 'appVersion' || runtime.policy === 'fingerprint'))) {
    problems.push('expo-updates is in, but runtimeVersion is not a fixed policy ("appVersion" or "fingerprint") or a fixed version');
  }
  return problems;
}

/** The Expo config as the build sees it: app.json, run through app.config.js or .ts when there is one. */
function expoConfig(): Json {
  const app = JSON.parse(readFileSync(join(ROOT, 'app.json'), 'utf8')) as { expo: Json };
  for (const name of ['app.config.js', 'app.config.ts']) {
    const path = join(ROOT, name);
    if (!existsSync(path)) continue;
    const mod = jest.requireActual<{ default?: unknown } | ((p: { config: Json }) => Json) | Json>(path);
    const made = typeof mod === 'function' ? mod : isObject(mod) && 'default' in mod ? mod.default : mod;
    const out = typeof made === 'function' ? (made as (p: { config: Json }) => Json)({ config: app.expo }) : (made as Json);
    return isObject(out) && isObject(out.expo) ? out.expo : (out as Json);
  }
  return app.expo;
}

const readInRepo = (path: string): string | null => {
  const full = join(ROOT, path);
  return existsSync(full) ? readFileSync(full, 'utf8') : null;
};

describe('over-the-air updates (R2-I4)', () => {
  it('this repository: no expo-updates, or expo-updates with code signing', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Json;
    const installed = existsSync(join(ROOT, 'node_modules', 'expo-updates', 'package.json'));
    expect(otaProblems(pkg, expoConfig(), installed, readInRepo)).toEqual([]);
  });

  it('refuses expo-updates without code signing, however it comes in', () => {
    const none = () => null;
    expect(otaProblems({ dependencies: { 'expo-updates': '~29.0.0' } }, {}, false, none)).toEqual(
      expect.arrayContaining(['expo-updates is in, but updates.codeSigningCertificate is not set', 'expo-updates is in, but updates.codeSigningMetadata is not set']),
    );
    expect(otaProblems({}, {}, true, none).length).toBeGreaterThan(0);
    expect(otaProblems({}, { plugins: [['expo-updates', {}]] }, false, none).length).toBeGreaterThan(0);
    expect(otaProblems({ devDependencies: { 'expo-updates': '*' } }, { updates: { url: 'https://u.expo.dev/x' } }, false, none).length).toBeGreaterThan(0);
  });

  it('takes expo-updates with a certificate in the repository, its metadata and a fixed runtime version', () => {
    const files: Record<string, string> = {
      'certs/certificate.pem': '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
      'certs/both.pem': '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----\n',
    };
    const read = (p: string) => files[p] ?? null;
    const signed = (cert: string, alg = 'rsa-v1_5-sha256') => ({
      updates: { url: 'https://u.expo.dev/x', checkAutomatically: 'NEVER', codeSigningCertificate: cert, codeSigningMetadata: { keyid: 'main', alg } },
      runtimeVersion: { policy: 'appVersion' },
    });
    const pkg = { dependencies: { 'expo-updates': '~29.0.0' } };
    expect(otaProblems(pkg, signed('certs/certificate.pem'), true, read)).toEqual([]);
    expect(otaProblems(pkg, signed('certs/both.pem'), true, read).join('\n')).toMatch(/private key/);
    expect(otaProblems(pkg, signed('certs/missing.pem'), true, read).join('\n')).toMatch(/not in the repository/);
    expect(otaProblems(pkg, signed('certs/certificate.pem', 'none'), true, read).join('\n')).toMatch(/alg/);
    expect(otaProblems(pkg, { ...signed('certs/certificate.pem'), runtimeVersion: { policy: 'nativeVersion' } }, true, read).join('\n')).toMatch(/runtimeVersion/);
  });
});
