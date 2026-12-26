#!/usr/bin/env node
/**
 * The release gate (D104, audit A2-L9). EAS runs it before it installs anything (`eas-build-pre-install` in
 * package.json). A build that is not the development build (the `preview` and `production` profiles, or any build
 * without APP_VARIANT=development) stops while any tool in src/wallet/a11yGuard.ts's KNOWN_TOOLS has no certificate:
 * shipped like that, every real assistive tool installed from a store would count as unknown, and its users would get
 * the strict guard and the red band for as long as it is on. How to fill the certificates: a11yGuard.ts.
 *
 * The certificates are Android's alone (a11yGuard.ts's list is read there only), so an iPhone build on EAS goes ahead without
 * them (EAS_BUILD_PLATFORM); everything else below stops it as it does Android's.
 *
 * It stops, too, while one of the three development-only switches in src/wallet/features.ts is anything but `__DEV__`
 * (audit A4-I40): switched on for an APK to try and left so, the feature would be in the app that is given out. The
 * register (SHOP) is one of them since the first release goes without it (the owner's decision D16 of 2026-12-24); the
 * release that brings it takes it out of the list below (docs/SHOP.md 「レジを出す時」).
 *
 * And it stops every build, the development one too, while package.json does not have expo-secure-store built from source
 * on both systems (docs/DEVICE_LOCK.md 2.3): Expo links its precompiled copy otherwise, and the patch, with what keeps
 * the wallet's key, would be left out without a word.
 *
 * EAS is not the only way a release is made: a release built on this Mac (expo prebuild and Gradle) runs the gate by
 * hand first, `npm run release:gate`. With `-- --trial`, for an APK on the owner's own phones only, the missing
 * certificates are said and do not stop it (without them the guard is only stricter); the switches still do.
 *
 * Read as text, not run: the sources are TypeScript, and the gate runs before node_modules exist.
 */
/* global __dirname */
const { readFileSync } = require('fs');
const { join } = require('path');

const SOURCE = join(__dirname, '..', 'src', 'wallet', 'a11yGuard.ts');
const FEATURES = join(__dirname, '..', 'src', 'wallet', 'features.ts');
const PACKAGE = join(__dirname, '..', 'package.json');

/** The systems whose build would leave the patch of expo-secure-store out, from package.json's text. */
function unpatchedSystems(pkg) {
  const autolinking = JSON.parse(pkg).expo?.autolinking ?? {};
  return ['android', 'ios'].filter((os) => !autolinking[os]?.buildFromSource?.includes('expo-secure-store'));
}

/** Throws when a build, of any profile, would leave the patch of expo-secure-store out. */
function checkPatchedStore(pkg) {
  const left = unpatchedSystems(pkg);
  if (left.length === 0) return;
  throw new Error(`releaseGate (docs/DEVICE_LOCK.md 2.3): expo-secure-store must be in expo.autolinking.${left.join('/')}.buildFromSource in package.json.`);
}

/** The switches of features.ts that are on in development builds only. */
const DEV_ONLY = ['AI_EXTENSIONS', 'SHOP', 'SHOP_CONTRACT'];

/** The packages in KNOWN_TOOLS whose sha256 list is empty, from a11yGuard.ts's text. */
function toolsWithoutCertificates(source) {
  const start = source.indexOf('export const KNOWN_TOOLS');
  if (start < 0) throw new Error('releaseGate: KNOWN_TOOLS not found in a11yGuard.ts');
  const end = source.indexOf('\n};', start);
  if (end < 0) throw new Error('releaseGate: the end of KNOWN_TOOLS not found in a11yGuard.ts');
  const block = source.slice(start, end);
  const entries = [...block.matchAll(/'([A-Za-z0-9_.]+)':\s*\{[^}]*?sha256:\s*\[([^\]]*)\]/g)];
  if (entries.length === 0) throw new Error('releaseGate: no tools read from KNOWN_TOOLS');
  return entries.filter(([, , certs]) => !/'[0-9a-f]{64}'/.test(certs)).map(([, pkg]) => pkg);
}

/** Whether this build is the development build: the EAS `development` profile with its own app variant. */
function isDevelopmentBuild(env) {
  return env.EAS_BUILD_PROFILE === 'development' && env.APP_VARIANT === 'development';
}

/** The development-only switches that are not `= __DEV__;` in features.ts's text. */
function switchesLeftOn(features) {
  return DEV_ONLY.filter((name) => !new RegExp(`^export const ${name}: boolean = __DEV__;`, 'm').test(features));
}

/**
 * Throws when this build must not go ahead. `trial`: not for a store; returns what a store build would still stop at
 * (null when nothing).
 */
function checkReleaseGate(env, source, features, trial = false) {
  if (isDevelopmentBuild(env)) return null;
  const on = switchesLeftOn(features);
  if (on.length > 0) {
    throw new Error(`releaseGate (A4-I40): ${on.join(', ')} must be "= __DEV__;" in src/wallet/features.ts for a release build.`);
  }
  const missing = toolsWithoutCertificates(source);
  if (env.EAS_BUILD_PLATFORM === 'ios') return null;
  if (missing.length === 0) return null;
  const says =
    `releaseGate (D104): KNOWN_TOOLS has no signing certificate for ${missing.join(', ')}. ` +
    `A ${env.EAS_BUILD_PROFILE ?? 'release'} build needs them all: see src/wallet/a11yGuard.ts.`;
  if (trial) return says;
  throw new Error(says);
}

module.exports = { unpatchedSystems, checkPatchedStore, toolsWithoutCertificates, switchesLeftOn, isDevelopmentBuild, checkReleaseGate };

if (require.main === module) {
  try {
    checkPatchedStore(readFileSync(PACKAGE, 'utf8'));
    const trial = process.argv.includes('--trial');
    const left = checkReleaseGate(process.env, readFileSync(SOURCE, 'utf8'), readFileSync(FEATURES, 'utf8'), trial);
    if (left) console.warn(`${left}\nGoing on: --trial, an APK that is not for a store.`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
