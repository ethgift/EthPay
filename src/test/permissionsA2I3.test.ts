/**
 * What the app asks the phone for, as a prebuild writes it.
 *
 * Android (audit A2-I3, D16). A build carries every permission that Expo's template, a library or
 * app.json names, used or not, and shows them to the person and to Google Play. app.json takes out what nothing in
 * EthPay uses (`blockedPermissions`): a prebuild marks it as removed, and Gradle then drops it from the libraries too.
 * Adapted from the audit's proof of concept (docs/security/poc/2026-12-11/tests/F19-05-code/manifestPermissions.test.ts).
 *
 * Static: the main manifest as a prebuild writes it, and the manifests of the installed packages, so that an update that
 * brings a new permission is noticed here. What Gradle fetches by itself (Firebase, WorkManager) is not among them: the
 * whole list is read from a built APK, with `aapt dump permissions` (docs/store/PRIVACY_NOTES.md 「権限」).
 *
 * The iPhone asks with a sentence of the app's for each thing, and ends an app that reaches for one without a sentence.
 */
// (The project has no type definitions for Node's own modules: these are named here as far as they are used.)
const { existsSync, readdirSync, readFileSync } = jest.requireActual('fs') as {
  existsSync(path: string): boolean;
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { execFileSync } = jest.requireActual('child_process') as {
  execFileSync(cmd: string, args: string[], o: { encoding: 'utf8'; cwd?: string; env?: Record<string, string | undefined> }): string;
};
const ROOT = expect.getState().testPath!.replace(/\/src\/test\/[^/]+$/, '');
const inOrder = (names: string[]) => names.map((n) => `android.permission.${n}`).sort();

const USED = inOrder([
  'INTERNET', // the chain, prices, sites
  'ACCESS_NETWORK_STATE', // whether the phone is online (expo-network, with the next one)
  'ACCESS_WIFI_STATE',
  'CAMERA', // QR codes
  'USE_BIOMETRIC', // unlocking and confirming (with the next one)
  'USE_FINGERPRINT',
  'POST_NOTIFICATIONS', // how a payment ended, and the timers of sites (with the next two)
  'RECEIVE_BOOT_COMPLETED',
  'SCHEDULE_EXACT_ALARM',
  'VIBRATE',
  'HIDE_OVERLAY_WINDOWS', // no other app's window over EthPay (modules/ethpay-guard)
  'DETECT_SCREEN_CAPTURE', // Android 14 and later: without it the system refuses what expo-screen-capture does at start
]);

const BLOCKED = inOrder([
  // Up to Android 12, from the template and two libraries. A photo for a register's icon comes from the system's own
  // picker, one at a time, and what the app writes is in its own folders.
  'READ_EXTERNAL_STORAGE',
  'WRITE_EXTERNAL_STORAGE',
  // Android 13, from expo-screen-capture, for telling an app of a screenshot. EthPay does not ask to be told. Google
  // Play wants it out of every app whose core is not people's photos (docs/TECH.md).
  'READ_MEDIA_IMAGES',
  // 「ほかのアプリの上に表示」, from the template, for React Native's developer tools.
  'SYSTEM_ALERT_WINDOW',
  // From the plugin of expo-image-picker, with the sentence for the iPhone's microphone (below).
  'RECORD_AUDIO',
]);

/** Expo's own prebuild on app.json, in a Node of its own as its command runs it, only looking: nothing is written. */
const prebuild = (platform: 'android' | 'ios') =>
  JSON.parse(execFileSync(process.execPath, ['-e', PREBUILD, platform], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, APP_VARIANT: '' } }));
const PREBUILD = `
const platform = process.argv[1];
const req = (m) => require(require.resolve(m, { paths: [process.cwd()] }));
(async () => {
  const { exp } = await req('@expo/prebuild-config').getPrebuildConfigAsync(process.cwd(), { platforms: [platform] });
  const out = await req('@expo/config-plugins').compileModsAsync(exp, { projectRoot: process.cwd(), platforms: [platform], introspect: true });
  const done = out._internal.modResults[platform];
  process.stdout.write(JSON.stringify(platform === 'ios' ? done.infoPlist : done.manifest.manifest['uses-permission'].map((p) => p.$)));
})().catch((e) => { console.error(e); process.exit(1); });
`;

const namedIn = (manifest: string) => [...manifest.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<uses-permission\b[^>]*?android:name="([^"]+)"/g)].map((m) => m[1]);
const inTemplate = (build: string) => namedIn(execFileSync('tar', ['-xzOf', `${ROOT}/node_modules/expo/template.tgz`, `package/android/app/src/${build}/AndroidManifest.xml`], { encoding: 'utf8' }));

/** Every package in a folder of packages, and in those that some of them have of their own. */
const packagesIn = (dir: string): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir)
        .filter((name) => !name.startsWith('.'))
        .flatMap((name) => (name.startsWith('@') ? readdirSync(`${dir}/${name}`).map((n) => `${dir}/${name}/${n}`) : [`${dir}/${name}`]))
        .flatMap((p) => [p, ...packagesIn(`${p}/node_modules`)]);

describe('the permissions of the Android app', () => {
  it('are what EthPay uses, in the manifest a prebuild writes, and what it does not use is marked as removed', () => {
    const entries = prebuild('android') as Record<string, string>[];
    const names = (removed: boolean) => entries.filter((e) => (e['tools:node'] === 'remove') === removed).map((e) => e['android:name']);
    expect(names(true).sort()).toEqual(BLOCKED);
    expect(names(false).filter((name) => !USED.includes(name))).toEqual([]);
  });

  it('are all known: the template and the installed packages bring no other', () => {
    const main = [...packagesIn(`${ROOT}/node_modules`), ...packagesIn(`${ROOT}/modules`)].map((p) => `${p}/android/src/main/AndroidManifest.xml`).filter(existsSync);
    const brought = [...new Set([...inTemplate('main'), ...main.flatMap((file) => namedIn(readFileSync(file, 'utf8')))])].sort();
    // The one that app.json itself asks for, and the one of a plugin.
    const ours = inOrder(['SCHEDULE_EXACT_ALARM', 'RECORD_AUDIO']);
    expect(brought).toEqual([...USED, ...BLOCKED].filter((name) => !ours.includes(name)).sort());
  });

  // What the main manifest removes, the manifest of a debug build asks for again, and that one goes first.
  it("leave a development build what React Native's developer tools draw with", () => {
    for (const build of ['debug', 'debugOptimized']) expect(inTemplate(build)).toContain('android.permission.SYSTEM_ALERT_WINDOW');
  });
});

/**
 * The microphone: EthPay has no use for it, but WebKit offers the camera in a site's field for a file, and a video taken
 * there has sound (WKFileUploadPanel.mm in its sources; react-native-webview's guide, "File Upload"; read 2026-12-24).
 * Without the sentence the iPhone would end EthPay as the owner starts to film (Apple, "Requesting authorization to
 * capture and save media"). A site is still given neither camera nor microphone (D57).
 */
describe('the questions of the iPhone', () => {
  const asks = (o: object) => Object.fromEntries(Object.entries(o).filter(([key]) => /UsageDescription$/.test(key)));
  const app = JSON.parse(readFileSync(`${ROOT}/app.json`, 'utf8')) as { expo: { locales: Record<string, string> } };
  const inLanguage = (lang: string) => asks((JSON.parse(readFileSync(`${ROOT}/${app.expo.locales[lang]}`, 'utf8')) as { ios: object }).ios);
  const ASKED = ['NSCameraUsageDescription', 'NSFaceIDUsageDescription', 'NSMicrophoneUsageDescription', 'NSPhotoLibraryUsageDescription'];

  it('have a sentence in what a prebuild writes, the Japanese one, and none is there for anything else', () => {
    // Expo's development client looks for the Mac on the Wi-Fi: its own sentence, for development builds.
    const { NSLocalNetworkUsageDescription: _ofTheDevelopmentClient, ...asked } = asks(prebuild('ios'));
    expect(Object.keys(asked).sort()).toEqual(ASKED);
    expect(asked).toEqual(inLanguage('ja'));
  });

  it('have one in each language of the app', () => {
    expect(Object.keys(app.expo.locales)).toHaveLength(7);
    const said = Object.keys(app.expo.locales).map(inLanguage);
    for (const s of said) expect(Object.keys(s).sort()).toEqual(ASKED);
    for (const key of ASKED) expect(new Set(said.map((s) => s[key])).size).toBe(7);
  });
});
