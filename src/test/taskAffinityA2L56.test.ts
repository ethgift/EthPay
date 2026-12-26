/**
 * Audit A2-L56: on Android 7 to 10 another app can slip its own screens into EthPay's task (StrandHogg) through the
 * task affinity, which is the package name unless set. Release builds give MainActivity none, through the release
 * build's own manifest; the main manifest, and so development builds (expo-dev-launcher shares MainActivity's task),
 * keep the default. Adapted from the audit's proof of concept
 * (docs/security/poc/2026-12-11/tests/F19-02-code/taskAffinity.test.ts). Static only: how the phone finds the task
 * is checked on a release build (docs/handoff/IMPL.md).
 */
// (The project has no type definitions for Node's own modules: these are named here as far as they are used.)
const fs = jest.requireActual('fs') as {
  existsSync(p: string): boolean;
  readFileSync(p: string, e: 'utf8'): string;
  writeFileSync(p: string, d: string): void;
  mkdirSync(p: string, o: { recursive: boolean }): void;
  mkdtempSync(prefix: string): string;
  rmSync(p: string, o: { recursive: boolean; force: boolean }): void;
};
const os = jest.requireActual('os') as { tmpdir(): string };
const { execFileSync } = jest.requireActual('child_process') as {
  execFileSync(cmd: string, args: string[], o: { encoding: 'utf8' }): string;
};

type Config = { name: string; slug: string; android?: { package?: string }; _internal?: { projectRoot: string } };
type Plugin = ((config: Config) => Config) & {
  releaseManifest(packageName: string): string;
  writeReleaseManifest(platformProjectRoot: string, packageName: string): void;
};

/** The repository's root (this file is src/test/taskAffinityA2L56.test.ts). */
const ROOT = expect.getState().testPath!.replace(/\/src\/test\/[^/]+$/, '');
/** The plugin as app.json names it. */
const PLUGIN = './modules/ethpay-guard/plugin/withReleaseTaskAffinity';
const RELEASE = 'app/src/release/AndroidManifest.xml';
const app = JSON.parse(fs.readFileSync(`${ROOT}/app.json`, 'utf8')) as {
  expo: { name: string; slug: string; plugins: unknown[]; android: { package: string } };
};
const PACKAGE = app.expo.android.package;

// Loaded in each test, so that each one fails on its own while the plugin is missing.
const plugin = () => jest.requireActual(`${ROOT}/${PLUGIN.slice(2)}`) as Plugin;

let dir = '';
beforeEach(() => {
  dir = fs.mkdtempSync(`${os.tmpdir()}/ethpay-a2l56-`);
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('A2-L56: MainActivity has no task affinity in release builds', () => {
  it('app.json runs the plugin', () => {
    expect(app.expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p))).toContain(PLUGIN);
  });

  it("a prebuild with app.json's plugin writes the release manifest, and nothing else", async () => {
    const { withPlugins, compileModsAsync } = jest.requireActual('expo/config-plugins') as {
      withPlugins(config: Config, plugins: string[]): Config;
      compileModsAsync(config: Config, props: { projectRoot: string; platforms: string[] }): Promise<Config>;
    };
    const config = withPlugins({ name: app.expo.name, slug: app.expo.slug, android: { package: PACKAGE }, _internal: { projectRoot: ROOT } }, [PLUGIN]);
    await compileModsAsync(config, { projectRoot: dir, platforms: ['android'] });
    expect(fs.readFileSync(`${dir}/android/${RELEASE}`, 'utf8')).toBe(plugin().releaseManifest(PACKAGE));
    // The main manifest, and with it development builds, is not touched.
    expect(execFileSync('find', [dir, '-type', 'f'], { encoding: 'utf8' }).trim()).toBe(`${dir}/android/${RELEASE}`);
  });

  it('writes MainActivity by its full name with an empty affinity, and nothing else', () => {
    const { releaseManifest, writeReleaseManifest } = plugin();
    writeReleaseManifest(dir, PACKAGE);
    const text = fs.readFileSync(`${dir}/${RELEASE}`, 'utf8');
    expect(text).toBe(releaseManifest(PACKAGE));
    expect(text).toContain('<activity android:name="dev.ethpay.app.MainActivity" android:taskAffinity="" />');
    expect(text.match(/<activity\b/g)).toHaveLength(1);
    expect(text).not.toMatch(/launchMode|exported|intent-filter|permission|tools:|package=/);
    // Again (a prebuild without --clean): the same file, no error.
    writeReleaseManifest(dir, PACKAGE);
    expect(fs.readFileSync(`${dir}/${RELEASE}`, 'utf8')).toBe(text);
  });

  it('never replaces a release manifest with other content', () => {
    fs.mkdirSync(`${dir}/app/src/release`, { recursive: true });
    fs.writeFileSync(`${dir}/${RELEASE}`, '<manifest/>');
    expect(() => plugin().writeReleaseManifest(dir, PACKAGE)).toThrow(/A2-L56/);
    expect(fs.readFileSync(`${dir}/${RELEASE}`, 'utf8')).toBe('<manifest/>');
  });

  it('stops on a missing or malformed package instead of naming an activity that is not there', () => {
    const { writeReleaseManifest } = plugin();
    expect(() => writeReleaseManifest(dir, undefined as unknown as string)).toThrow(/A2-L56/);
    expect(() => writeReleaseManifest(dir, '')).toThrow(/A2-L56/);
    expect(() => writeReleaseManifest(dir, 'dev.ethpay.app" android:exported="true')).toThrow(/A2-L56/);
    expect(fs.existsSync(`${dir}/app`)).toBe(false);
  });

  it('leaves the main manifest alone, so development builds keep the default affinity', () => {
    const source = fs.readFileSync(`${ROOT}/${PLUGIN.slice(2)}.js`, 'utf8');
    expect(source).not.toContain('withAndroidManifest');
    expect(source).toContain("'app', 'src', 'release'");
  });

  it("the template's MainActivity is singleTask with no affinity of its own, and there is no release manifest", () => {
    const template = `${ROOT}/node_modules/expo/template.tgz`;
    const manifest = execFileSync('tar', ['-xzOf', template, 'package/android/app/src/main/AndroidManifest.xml'], { encoding: 'utf8' });
    const main = manifest.split('\n').find((l) => l.includes('android:name=".MainActivity"'))!;
    // singleTask: the icon, links and notifications find EthPay's own task by MainActivity, not by its affinity.
    expect(main).toContain('android:launchMode="singleTask"');
    // The overlay's affinity is the only one, so the manifests merge without a conflict.
    expect(manifest).not.toContain('taskAffinity');
    expect(execFileSync('tar', ['-tzf', template], { encoding: 'utf8' })).not.toContain('package/android/app/src/release/');
  });
});
