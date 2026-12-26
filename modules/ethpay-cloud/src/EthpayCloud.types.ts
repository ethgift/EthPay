/** One backup file in the cloud, as the native side says it. `at`: when it was last saved (ms since 1970), 0 if unknown. */
export type NativeCloudEntry = { id: string; name: string; at: number };

/**
 * What a rejected call's `code` can be. The JS side (src/wallet/cloudBackup.ts) turns anything else into 'failed'.
 * `setup`: the build is not set up for the cloud (Android: no OAuth client for this app id and signing key in the
 * operator's Google Cloud project; iOS: no iCloud container). A release build never says it.
 * `account-check`: iPhone, signed in to iCloud, but the account has to be checked in the Settings app first.
 * `outdated`: Google Play services too old. `denied`: Google's sheet closed without the Drive app folder allowed.
 * Android's message is `Google status <n>` when Google gave a status code (src/wallet/cloudBackup.ts reads the number).
 */
export type NativeCloudCode = 'cancelled' | 'no-account' | 'account-check' | 'unavailable' | 'outdated' | 'setup' | 'denied' | 'offline' | 'full' | 'not-found' | 'busy' | 'failed';
