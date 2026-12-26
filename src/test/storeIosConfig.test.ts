/**
 * The iPhone app for the store (the owner, 2026-12-26: iPhone only in the first release; docs/IOS_FIRST_BUILD.md):
 * no iPad, no link scheme of the development client, and an Xcode that is out, not a release candidate.
 */
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const { getConfig } = jest.requireActual('@expo/config') as {
  getConfig(root: string, o: { skipSDKVersionRequirement: boolean }): { exp: { ios?: { supportsTablet?: boolean; infoPlist?: Record<string, unknown> }; plugins?: unknown[] } };
};

const ROOT = expect.getState().testPath!.replace(/\/src\/test\/[^/]+$/, '');

function configFor(variant: string | undefined) {
  const before = process.env.APP_VARIANT;
  if (variant === undefined) delete process.env.APP_VARIANT;
  else process.env.APP_VARIANT = variant;
  try {
    return getConfig(ROOT, { skipSDKVersionRequirement: true }).exp;
  } finally {
    if (before === undefined) delete process.env.APP_VARIANT;
    else process.env.APP_VARIANT = before;
  }
}
const devClient = (plugins: unknown[] = []) => plugins.find((p) => Array.isArray(p) && p[0] === 'expo-dev-client');

describe('the store build for iPhone', () => {
  it('is for iPhone only', () => {
    expect(configFor(undefined).ios?.supportsTablet).toBe(false);
  });

  // docs/store/EXPORT_COMPLIANCE.md: standard ways of encryption alone, and France is not among the countries.
  it('answers the export question', () => {
    expect(configFor(undefined).ios?.infoPlist?.ITSAppUsesNonExemptEncryption).toBe(false);
  });

  it("has no link scheme of the development client's; the development build keeps it", () => {
    expect(devClient(configFor(undefined).plugins)).toEqual(['expo-dev-client', { launchMode: 'launcher', addGeneratedScheme: false }]);
    expect(devClient(configFor('development').plugins)).toEqual(['expo-dev-client', { launchMode: 'launcher' }]);
  });

  // app.json is published with the source and goes into the app; EAS finds the project by extra.eas.projectId (SDK 53 on).
  it('names no Expo account', () => {
    expect(JSON.parse(readFileSync(`${ROOT}/app.json`, 'utf8')).expo.owner).toBeUndefined();
  });

  it('is built with a named image, not with whatever is newest that day', () => {
    const eas = JSON.parse(readFileSync(`${ROOT}/eas.json`, 'utf8')) as { build: { production: { ios?: { image?: string } } } };
    expect(eas.build.production.ios?.image).toMatch(/^macos-.+-xcode-\d+\.\d+$/);
  });
});
