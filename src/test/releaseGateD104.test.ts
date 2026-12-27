/**
 * D104 (audit A2-L9): a release build must not ship while a known tool has no signing certificate (every real
 * assistive tool from a store would then count as unknown). scripts/releaseGate.js stops it on EAS
 * (`eas-build-pre-install`); the development build goes ahead.
 */
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const gate = jest.requireActual('../../scripts/releaseGate.js') as {
  unpatchedSystems(pkg: string): string[];
  checkPatchedStore(pkg: string): void;
  toolsWithoutCertificates(source: string): string[];
  isDevelopmentBuild(env: Record<string, string | undefined>): boolean;
  switchesLeftOn(features: string): string[];
  checkReleaseGate(env: Record<string, string | undefined>, source: string, features: string, trial?: boolean): string | null;
};

const CERT = 'ab'.repeat(32);
const source = (talkback: string, reader: string) => `
export const KNOWN_TOOLS: Readonly<Record<string, KnownTool>> = {
  // A comment.
  'com.google.android.marvin.talkback': { name: 'Android Accessibility Suite', sha256: [${talkback}] },
  'com.google.android.accessibility.reader': { name: 'Reading mode', sha256: [${reader}] },
};
`;
const FEATURES = readFileSync('src/wallet/features.ts', 'utf8');
const DEV = { EAS_BUILD_PROFILE: 'development', APP_VARIANT: 'development' };

describe('D104: the release gate', () => {
  it('lists the tools with no certificate', () => {
    expect(gate.toolsWithoutCertificates(source('', ''))).toEqual(['com.google.android.marvin.talkback', 'com.google.android.accessibility.reader']);
    expect(gate.toolsWithoutCertificates(source(`'${CERT}'`, ''))).toEqual(['com.google.android.accessibility.reader']);
    expect(gate.toolsWithoutCertificates(source(`'${CERT}'`, `\n    '${CERT}',\n    '${'cd'.repeat(32)}',\n  `))).toEqual([]);
    // Not a SHA-256 in lowercase hex: still none.
    expect(gate.toolsWithoutCertificates(source(`'${CERT.toUpperCase()}'`, `'AB:CD'`))).toHaveLength(2);
  });

  it('stops preview, production, and any build that is not the development variant; lets the development build go', () => {
    const empty = source(`'${CERT}'`, '');
    for (const env of [
      { EAS_BUILD_PROFILE: 'preview' },
      { EAS_BUILD_PROFILE: 'production' },
      { EAS_BUILD_PROFILE: 'development' },
      { EAS_BUILD_PROFILE: 'preview', APP_VARIANT: 'development' },
      {},
    ]) {
      expect(() => gate.checkReleaseGate(env, empty, FEATURES)).toThrow(/com\.google\.android\.accessibility\.reader/);
    }
    expect(() => gate.checkReleaseGate(DEV, empty, FEATURES)).not.toThrow();
    // Every certificate filled: release builds go ahead.
    expect(() => gate.checkReleaseGate({ EAS_BUILD_PROFILE: 'production' }, source(`'${CERT}'`, `'${CERT}'`), FEATURES)).not.toThrow();
  });

  it('an iPhone build needs no Android certificate, but its switches must be off all the same', () => {
    const empty = source('', '');
    const ios = { EAS_BUILD_PROFILE: 'production', EAS_BUILD_PLATFORM: 'ios' };
    expect(gate.checkReleaseGate(ios, empty, FEATURES)).toBeNull();
    expect(() => gate.checkReleaseGate({ ...ios, EAS_BUILD_PLATFORM: 'android' }, empty, FEATURES)).toThrow(/releaseGate \(D104\)/);
    const on = FEATURES.replace('export const SHOP: boolean = __DEV__;', 'export const SHOP: boolean = true;');
    expect(() => gate.checkReleaseGate(ios, empty, on)).toThrow(/A4-I40/);
  });

  it('refuses to guess when it cannot read the list', () => {
    expect(() => gate.checkReleaseGate({ EAS_BUILD_PROFILE: 'production' }, 'export const OTHER = {};', FEATURES)).toThrow(/KNOWN_TOOLS not found/);
  });

  it('reads the real list, where every tool has its certificate, and runs before install on EAS', () => {
    const real = readFileSync('src/wallet/a11yGuard.ts', 'utf8');
    const { KNOWN_TOOLS } = jest.requireActual('@/wallet/a11yGuard') as { KNOWN_TOOLS: Record<string, { sha256: readonly string[] }> };
    expect(Object.keys(KNOWN_TOOLS).filter((k) => KNOWN_TOOLS[k].sha256.length === 0)).toEqual([]);
    expect(gate.toolsWithoutCertificates(real)).toEqual([]);
    expect(() => gate.checkReleaseGate({ EAS_BUILD_PROFILE: 'production' }, real, FEATURES)).not.toThrow();
    // The same list with one certificate taken away stops the build: the gate reads the entries as they are written.
    const taken = real.replace(/(com\.google\.android\.marvin\.talkback': \{\s*name: '[^']*',\s*sha256: \[)[^\]]*/, '$1');
    expect(taken).not.toBe(real);
    expect(gate.toolsWithoutCertificates(taken)).toEqual(['com.google.android.marvin.talkback']);
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['eas-build-pre-install']).toBe('node scripts/releaseGate.js');
  });

  it('reads a package name with capitals too', () => {
    expect(gate.toolsWithoutCertificates(source('', '').replace('com.google.android.accessibility.reader', 'com.example.TalkReader'))).toContain('com.example.TalkReader');
  });
});

describe('A4-I40: a release made on this Mac', () => {
  const full = source(`'${CERT}'`, `'${CERT}'`);
  // The register is one of them since 2026-12-24 (the owner's decision D16): the first release goes without it.
  const DEV_ONLY = ['AI_EXTENSIONS', 'SHOP', 'SHOP_CONTRACT'];

  it('the development-only switches are off in a release, as they stand now', () => {
    expect(gate.switchesLeftOn(FEATURES)).toEqual([]);
  });

  it('one of them left on stops every build but the development one, a trial too, and only that one is named', () => {
    for (const name of DEV_ONLY) {
      const on = FEATURES.replace(`export const ${name}: boolean = __DEV__;`, `export const ${name}: boolean = true;`);
      expect(on).not.toBe(FEATURES);
      expect(gate.switchesLeftOn(on)).toEqual([name]);
      const said = `releaseGate (A4-I40): ${name} must be`;
      expect(() => gate.checkReleaseGate({ EAS_BUILD_PROFILE: 'production' }, full, on)).toThrow(said);
      expect(() => gate.checkReleaseGate({ EAS_BUILD_PROFILE: 'preview' }, full, on)).toThrow(said);
      expect(() => gate.checkReleaseGate({}, full, on, true)).toThrow(said);
      expect(() => gate.checkReleaseGate(DEV, full, on)).not.toThrow();
    }
  });

  it('it looks after every switch that is on in development builds only, and no other', () => {
    const devOnly = [...FEATURES.matchAll(/^export const (\w+): boolean = __DEV__;/gm)].map((m) => m[1]);
    expect(devOnly).toEqual(DEV_ONLY);
    // With all of them on, the gate names each one it looks after.
    expect(gate.switchesLeftOn(FEATURES.replaceAll('= __DEV__;', '= true;'))).toEqual(devOnly);
  });

  it('a trial goes on without the certificates, and says which are missing', () => {
    expect(gate.checkReleaseGate({}, source('', `'${CERT}'`), FEATURES, true)).toMatch(/com\.google\.android\.marvin\.talkback/);
    expect(gate.checkReleaseGate({}, full, FEATURES, true)).toBeNull();
  });

  it('an install stops when a patch does not fit, and the gate can be run by hand', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts.postinstall).toBe('patch-package --error-on-fail');
    expect(pkg.scripts['release:gate']).toBe('node scripts/releaseGate.js');
  });
});

describe('docs/DEVICE_LOCK.md 2.3: the patch of expo-secure-store is in every build', () => {
  const pkg = (autolinking: object) => JSON.stringify({ expo: { autolinking } });
  const built = { buildFromSource: ['expo-secure-store'] };

  it('holds for the real package.json', () => {
    expect(gate.unpatchedSystems(readFileSync('package.json', 'utf8'))).toEqual([]);
  });

  it('stops where Expo would link its precompiled copy', () => {
    expect(gate.unpatchedSystems('{}')).toEqual(['android', 'ios']);
    expect(gate.unpatchedSystems(pkg({ android: built, ios: { buildFromSource: ['expo-notifications'] } }))).toEqual(['ios']);
    expect(() => gate.checkPatchedStore(pkg({ android: built }))).toThrow(/autolinking\.ios\.buildFromSource/);
    expect(() => gate.checkPatchedStore(pkg({ android: built, ios: built }))).not.toThrow();
  });
});
