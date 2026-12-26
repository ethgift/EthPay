/**
 * Audit A4-I41: expo-notifications brings Firebase Cloud Messaging into the Android app, although EthPay takes no push
 * messages (`enableRemoteNotifications: false` in app.json is for iOS only). One part of it, FirebaseInstanceIdReceiver,
 * is open to other apps and guarded by a permission that Google's services define. On a phone without them another app
 * can define that permission itself and have a notification of its own text shown as EthPay's.
 *
 * Taken out of the built app: the open receiver, the two services behind it, and the provider that starts Firebase.
 * Notifications made on the phone (the timers, a transaction's end) go through expo-notifications' own
 * NotificationsService, which stays.
 *
 * As `tools:node="remove"` marks in the main manifest: Gradle's merge then leaves out what the libraries declare.
 */
const REMOVED = {
  receiver: ['com.google.firebase.iid.FirebaseInstanceIdReceiver'],
  service: ['com.google.firebase.messaging.FirebaseMessagingService', 'expo.modules.notifications.service.ExpoFirebaseMessagingService'],
  provider: ['com.google.firebase.provider.FirebaseInitProvider'],
};

/** Marks the push parts as removed in a parsed AndroidManifest.xml (xml2js). Marking twice changes nothing. */
function removePushParts(manifest) {
  const app = manifest.manifest.application?.[0];
  if (!app) throw new Error('AndroidManifest.xml has no <application>: the push receiver cannot be taken out (audit A4-I41)');
  manifest.manifest.$ = { ...manifest.manifest.$, 'xmlns:tools': 'http://schemas.android.com/tools' };
  for (const [tag, names] of Object.entries(REMOVED)) {
    const others = (app[tag] ?? []).filter((x) => !names.includes(x.$?.['android:name']));
    app[tag] = [...others, ...names.map((name) => ({ $: { 'android:name': name, 'tools:node': 'remove' } }))];
  }
  return manifest;
}

function withoutPushReceiver(config) {
  const { withAndroidManifest } = require('expo/config-plugins');
  return withAndroidManifest(config, (c) => {
    c.modResults = removePushParts(c.modResults);
    return c;
  });
}

module.exports = withoutPushReceiver;
module.exports.removePushParts = removePushParts;
module.exports.REMOVED = REMOVED;
