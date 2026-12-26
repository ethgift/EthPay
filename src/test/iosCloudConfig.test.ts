/**
 * The iPhone build's iCloud settings (docs/IOS_FIRST_BUILD.md). The container in the entitlement and the one in
 * Info.plist go together (EthpayCloudModule reads the second; CloudKit stops an app without the first), and the
 * container's environment is written: an internal (ad hoc) build with CloudKit and no environment stops when it is
 * exported (https://github.com/expo/eas-cli/issues/693). It is Production for both apps, each in a container of its own.
 */
const { getConfig } = jest.requireActual('@expo/config') as {
  getConfig(root: string, o: { skipSDKVersionRequirement: boolean }): {
    exp: { ios?: { infoPlist?: Record<string, unknown>; entitlements?: Record<string, unknown> } };
  };
};

const ROOT = expect.getState().testPath!.replace(/\/src\/test\/[^/]+$/, '');

function iosFor(variant: string | undefined) {
  const before = process.env.APP_VARIANT;
  if (variant === undefined) delete process.env.APP_VARIANT;
  else process.env.APP_VARIANT = variant;
  try {
    return getConfig(ROOT, { skipSDKVersionRequirement: true }).exp.ios;
  } finally {
    if (before === undefined) delete process.env.APP_VARIANT;
    else process.env.APP_VARIANT = before;
  }
}

describe('the iPhone build says which iCloud it uses', () => {
  it.each([
    [undefined, 'iCloud.dev.ethpay.app'],
    ['production', 'iCloud.dev.ethpay.app'],
    ['development', 'iCloud.dev.ethpay.app.dev'],
  ])('APP_VARIANT=%s: %s, in the entitlement and in Info.plist, in the Production environment', (variant, container) => {
    const ios = iosFor(variant);
    expect(ios?.infoPlist?.EthPayCloudContainer).toBe(container);
    expect(ios?.entitlements).toEqual({
      'com.apple.developer.icloud-container-identifiers': [container],
      'com.apple.developer.icloud-services': ['CloudKit'],
      'com.apple.developer.icloud-container-environment': 'Production',
    });
  });
});
