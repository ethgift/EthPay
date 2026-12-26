/**
 * Audit A2-L56: on Android 7 to 10 another app can slip its own screens into EthPay's task (StrandHogg) through the
 * task affinity, which is the package name unless set. In release builds MainActivity has none (""), so no other
 * app's task can take it in; singleTask still finds EthPay's own task by its component, from the icon, a link or a
 * notification. Development builds keep the default: expo-dev-launcher's screens share MainActivity's task through it.
 * Since D141 (2026-12-13) the app installs on Android 11 and later only (minSdk 30, expo-build-properties in
 * app.json), where the system itself keeps other apps out of the task; this stays as a second layer.
 *
 * Written as the release build's own manifest (android/app/src/release), which Gradle merges over the main one.
 * MainActivity is named in full (android.package in app.json, which prebuild also makes the namespace and the class's
 * package), so it is the same activity as the main manifest's .MainActivity in a manifest with no package of its own.
 */
const fs = require('fs');
const path = require('path');

/** The release manifest for the app with this package. */
function releaseManifest(packageName) {
  return `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application>
    <activity android:name="${packageName}.MainActivity" android:taskAffinity="" />
  </application>
</manifest>
`;
}

/** Writes the release manifest under the generated android/ folder. One already there with other content is never replaced. */
function writeReleaseManifest(platformProjectRoot, packageName) {
  if (typeof packageName !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) {
    throw new Error('android.package in app.json is missing or not a package name: MainActivity cannot be named (audit A2-L56)');
  }
  const text = releaseManifest(packageName);
  const dir = path.join(platformProjectRoot, 'app', 'src', 'release');
  const file = path.join(dir, 'AndroidManifest.xml');
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') !== text) {
    throw new Error(
      `${file} is already there with other content (audit A2-L56). If an older prebuild wrote it, run npx expo prebuild --clean; ` +
        `if the template or another plugin writes it now, change modules/ethpay-guard/plugin/withReleaseTaskAffinity.js ` +
        `to add android:taskAffinity="" to MainActivity in it. Do not edit android/ by hand.`
    );
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, text);
}

function withReleaseTaskAffinity(config) {
  const { withDangerousMod } = require('expo/config-plugins');
  return withDangerousMod(config, [
    'android',
    async (c) => {
      writeReleaseManifest(c.modRequest.platformProjectRoot, c.android?.package);
      return c;
    },
  ]);
}

module.exports = withReleaseTaskAffinity;
module.exports.releaseManifest = releaseManifest;
module.exports.writeReleaseManifest = writeReleaseManifest;
