/**
 * App variants (D151, audit A2-L69; https://docs.expo.dev/tutorial/eas/multiple-app-variants/). app.json is the app.
 * With APP_VARIANT=development (the EAS `development` profile, and `npm run dev` for its dev server) the development
 * build is an app of its own: its own name, application id / bundle id and link scheme. It can then never install over
 * a release EthPay as an update, nor take over its wallet; the two stand side by side. Its first EAS build needs new
 * signing credentials for the new id (the owner's step: docs/EAS.md).
 *
 * Any other value, or none, is the release app as app.json has it (`preview` and `production`), but for withoutDevScheme.
 */

/** What the development build is called and how it is reached. */
const DEV_VARIANT = {
  name: 'EthPay (Dev)',
  id: 'dev.ethpay.app.dev',
  scheme: 'ethpay-dev',
  icloud: 'iCloud.dev.ethpay.app.dev',
};

/**
 * The release app without the development client's own link scheme (exp+ethpay), on both systems: nothing in a release
 * answers to it. The rest of what the client puts into Info.plist it takes out of a Release build itself
 * (expo-dev-launcher's build phase).
 */
const withoutDevScheme = (config) => ({
  ...config,
  plugins: config.plugins?.map((p) => (Array.isArray(p) && p[0] === 'expo-dev-client' ? [p[0], { ...p[1], addGeneratedScheme: false }] : p)),
});

module.exports = ({ config }) => {
  if (process.env.APP_VARIANT !== 'development') return withoutDevScheme(config);
  return {
    ...config,
    name: DEV_VARIANT.name,
    scheme: DEV_VARIANT.scheme,
    // The development build keeps its encrypted backups in an iCloud container of its own, as it keeps its wallet
    // apart: the container's name goes into the entitlement and into Info.plist together (modules/ethpay-cloud).
    ios: {
      ...config.ios,
      bundleIdentifier: DEV_VARIANT.id,
      infoPlist: { ...config.ios?.infoPlist, EthPayCloudContainer: DEV_VARIANT.icloud },
      entitlements: { ...config.ios?.entitlements, 'com.apple.developer.icloud-container-identifiers': [DEV_VARIANT.icloud] },
    },
    android: { ...config.android, package: DEV_VARIANT.id },
  };
};

module.exports.DEV_VARIANT = DEV_VARIANT;
