/**
 * D141 (audit A2-L56): EthPay supports Android 11 and later only (minSdk 30), set through expo-build-properties in
 * the app config. Android 11 is where the system itself stops another app's screens from slipping into EthPay's task
 * (StrandHogg); the release build's empty task affinity (withReleaseTaskAffinity) stays as a second layer.
 *
 * Static: the evaluated app config asks for minSdk 30. What the APK says is checked on a release-like (EAS preview)
 * build, after the owner's OK (docs/EAS.md).
 */
const { getConfig } = jest.requireActual('@expo/config') as {
  getConfig(root: string, o: { skipSDKVersionRequirement: boolean }): { exp: { plugins?: unknown[] } };
};

const ROOT = expect.getState().testPath!.replace(/\/src\/test\/[^/]+$/, '');
const MIN_SDK = 30;

function buildProperties(): { android?: { minSdkVersion?: number } } | null {
  const { exp } = getConfig(ROOT, { skipSDKVersionRequirement: true });
  for (const p of exp.plugins ?? []) {
    if (Array.isArray(p) && p[0] === 'expo-build-properties') return p[1] as { android?: { minSdkVersion?: number } };
    if (p === 'expo-build-properties') return {};
  }
  return null;
}

describe('D141: Android 11 and later only', () => {
  it('the app config asks expo-build-properties for minSdk 30', () => {
    expect(buildProperties()?.android?.minSdkVersion).toBe(MIN_SDK);
  });

  it('expo-build-properties is a dependency, so the plugin resolves at prebuild', () => {
    const pkg = jest.requireActual(`${ROOT}/package.json`) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['expo-build-properties']).toMatch(/^~58\./);
  });
});
