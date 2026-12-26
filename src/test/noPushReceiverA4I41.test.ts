/**
 * Audit A4-I41: Firebase's push receiver, open to other apps, is not in the built Android app. Static only: that the
 * merged manifest has none of it, and that the timers' notifications still come, is checked on a build
 * (docs/security/fixes-2026-12-23/NOTES-wallet.md).
 */
// (The project has no type definitions for Node's own modules: these are named here as far as they are used.)
const fs = jest.requireActual('fs') as {
  readFileSync(p: string, e: 'utf8'): string;
  writeFileSync(p: string, d: string): void;
  mkdirSync(p: string, o: { recursive: boolean }): void;
  mkdtempSync(prefix: string): string;
  rmSync(p: string, o: { recursive: boolean; force: boolean }): void;
};
const os = jest.requireActual('os') as { tmpdir(): string };

type Config = { name: string; slug: string; android?: { package?: string }; _internal?: { projectRoot: string } };

const ROOT = expect.getState().testPath!.replace(/\/src\/test\/[^/]+$/, '');
const PLUGIN = './modules/ethpay-guard/plugin/withoutPushReceiver';
const app = JSON.parse(fs.readFileSync(`${ROOT}/app.json`, 'utf8')) as {
  expo: { name: string; slug: string; plugins: unknown[]; android: { package: string } };
};
const PARTS = [
  ['receiver', 'com.google.firebase.iid.FirebaseInstanceIdReceiver'],
  ['service', 'com.google.firebase.messaging.FirebaseMessagingService'],
  ['service', 'expo.modules.notifications.service.ExpoFirebaseMessagingService'],
  ['provider', 'com.google.firebase.provider.FirebaseInitProvider'],
];
const MAIN = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:name=".MainApplication">
    <activity android:name=".MainActivity" android:exported="true"/>
    <service android:name=".Kept" android:exported="false"/>
  </application>
</manifest>
`;

let dir = '';
beforeEach(() => {
  dir = fs.mkdtempSync(`${os.tmpdir()}/ethpay-a4i41-`);
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const names = () => app.expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p) as string);

it('app.json runs the plugin', () => {
  expect(names()).toContain(PLUGIN);
});

it('a prebuild marks the receiver and the parts behind it as removed, once, and keeps the rest', async () => {
  const { withPlugins, compileModsAsync } = jest.requireActual('expo/config-plugins') as {
    withPlugins(config: Config, plugins: unknown[]): Config;
    compileModsAsync(config: Config, props: { projectRoot: string; platforms: string[] }): Promise<Config>;
  };
  const file = `${dir}/android/app/src/main/AndroidManifest.xml`;
  fs.mkdirSync(`${dir}/android/app/src/main/res/values`, { recursive: true });
  fs.writeFileSync(file, MAIN);
  const plugin = jest.requireActual(`${ROOT}/${PLUGIN.slice(2)}`) as (c: Config) => Config;
  for (let k = 0; k < 2; k++) {
    const config = withPlugins({ name: app.expo.name, slug: app.expo.slug, android: { package: app.expo.android.package }, _internal: { projectRoot: dir } }, [plugin]);
    await compileModsAsync(config, { projectRoot: dir, platforms: ['android'] });
  }
  const xml = fs.readFileSync(file, 'utf8');
  expect(xml).toContain('xmlns:tools="http://schemas.android.com/tools"');
  for (const [tag, name] of PARTS) expect(xml.split(`<${tag} android:name="${name}" tools:node="remove"/>`)).toHaveLength(2);
  expect(xml).toContain('<service android:name=".Kept" android:exported="false"/>');
  expect(xml).toContain('.MainActivity');
});

it('names the parts as the libraries do, and leaves the one that shows our own notifications', () => {
  const own = fs.readFileSync(`${ROOT}/node_modules/expo-notifications/android/src/main/AndroidManifest.xml`, 'utf8');
  expect(own).toContain('android:name=".service.ExpoFirebaseMessagingService"');
  expect(own).toContain('android:name=".service.NotificationsService"');
  const { REMOVED } = jest.requireActual(`${ROOT}/${PLUGIN.slice(2)}`) as { REMOVED: Record<string, string[]> };
  expect(JSON.stringify(REMOVED)).not.toContain('NotificationsService');
});
