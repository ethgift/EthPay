/**
 * Audit A2-L70: the development band followed the bundle's __DEV__ alone. A development client running a bundle made
 * with `npx expo start --no-dev` has __DEV__ false, so it showed no band, though the native client still loads
 * JavaScript from wherever a link says (L35). Now a debuggable native build (Android FLAG_DEBUGGABLE, iOS DEBUG)
 * counts too: modules/ethpay-guard's isDebuggableBuild, read by isDevelopmentBuild().
 *
 * Adapted from the audit's PoC G04-02-code (path (a), and the check that the band is drawn in one place). The report's
 * first fix, the rule in docs/EAS.md, came with A2-L69 (src/components/dev/__tests__/devBuildRulesA2L69.test.ts).
 */
import { isDevelopmentBuild } from '../devBuild';

const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const { createRequire } = jest.requireActual('module') as { createRequire(path: string): { resolve(id: string): string } };

/** The repository's root (this file is src/core/guard/__tests__/devBuildA2L70.test.ts). */
const ROOT = expect.getState().testPath!.replace(/\/src\/core\/guard\/__tests__\/[^/]+$/, '');
const read = (path: string) => readFileSync(`${ROOT}/${path}`, 'utf8');

// The native guard as a build has it: debuggable or not, a build made before the answer, or no module at all. Read
// when used (devBuild is loaded before this file's own lines run).
let mockGuard: { isDebuggableBuild?: () => boolean } | null = null;
jest.mock('../../../../modules/ethpay-guard', () => ({
  __esModule: true,
  get default() {
    return mockGuard;
  },
}));

const g = globalThis as unknown as { __DEV__: boolean };
const DEV = g.__DEV__;
afterEach(() => {
  g.__DEV__ = DEV;
  mockGuard = null;
});

describe('A2-L70: a development build is told by the native build too', () => {
  it('a bundle made in production mode, as `expo start --no-dev` makes it, starts with __DEV__ false (the real @expo/cli and Metro), so __DEV__ alone misses it', () => {
    // That `--no-dev` picks this mode is shown by the audit's PoC G04-02-code against @expo/cli's compiled source; it is
    // not pinned here, where any update of @expo/cli could change that text and stop every commit (A2-L70 review).
    // Found the way `npx expo` finds them, wherever npm put them.
    const cliPackage = createRequire(`${ROOT}/node_modules/expo/package.json`).resolve('@expo/cli/package.json');
    const cli = cliPackage.replace(/\/package\.json$/, '');
    const metro = createRequire(cliPackage).resolve('metro/package.json').replace(/\/package\.json$/, '');
    const { createBundleUrlPath } = jest.requireActual(`${cli}/build/src/start/server/middleware/metroOptions.js`) as {
      createBundleUrlPath(o: object): string;
    };
    const url = (mode: string) => createBundleUrlPath({ platform: 'android', mainModuleName: 'node_modules/expo-router/entry', mode, lazy: true });
    expect(new URLSearchParams(url('production').split('?')[1]).get('dev')).toBe('false');
    expect(new URLSearchParams(url('development').split('?')[1]).get('dev')).toBe('true');
    const getPreludeCode = (jest.requireActual(`${metro}/src/lib/getPreludeCode.js`) as { default(o: object): string }).default;
    const prelude = { extraVars: {}, globalPrefix: '', requireCycleIgnorePatterns: [], unstable_forceFullRefreshPatterns: [] };
    expect(getPreludeCode({ ...prelude, isDev: false })).toContain('__DEV__=false');
  });

  it('a debuggable build running such a bundle (__DEV__ false) is a development build', () => {
    g.__DEV__ = false;
    mockGuard = { isDebuggableBuild: () => true };
    expect(isDevelopmentBuild()).toBe(true);
  });

  it('a release build, a build made before the answer, a failing answer, no module: the bundle alone decides, read at each call', () => {
    g.__DEV__ = false;
    const builds = [
      { isDebuggableBuild: () => false },
      {},
      {
        isDebuggableBuild: () => {
          throw new Error('no answer');
        },
      },
      null,
    ];
    for (const build of builds) {
      mockGuard = build;
      expect(isDevelopmentBuild()).toBe(false);
    }
    g.__DEV__ = true;
    for (const build of [{ isDebuggableBuild: () => false }, null]) {
      mockGuard = build;
      expect(isDevelopmentBuild()).toBe(true);
    }
  });

  it('the root layout draws the band in one place, behind isDevelopmentBuild() rather than __DEV__ alone', () => {
    const lines = read('src/app/_layout.tsx')
      .split('\n')
      .filter((l) => l.includes('<DevBand'));
    expect(lines.map((l) => l.trim())).toEqual(['{isDevelopmentBuild() ? <DevBand /> : null}']);
  });

  it('the native guard answers at once: Android from FLAG_DEBUGGABLE, iOS from the DEBUG configuration', () => {
    // A synchronous Function (an AsyncFunction's promise is never `true`), on both platforms. The JS side mocks the
    // module, so only these lines show that a build has the answer at all.
    const kotlin = read('modules/ethpay-guard/android/src/main/java/expo/modules/ethpayguard/EthpayGuardModule.kt');
    expect(kotlin).toContain('import android.content.pm.ApplicationInfo');
    expect(kotlin).toMatch(/(?<![A-Za-z])Function\("isDebuggableBuild"\)\s*\{[^}]*\.applicationInfo\b[^}]*\band ApplicationInfo\.FLAG_DEBUGGABLE\) != 0\s*\}/);
    const swift = read('modules/ethpay-guard/ios/EthpayGuardModule.swift');
    expect(swift).toMatch(/(?<![A-Za-z])Function\("isDebuggableBuild"\)\s*\{\s*\(\)\s*->\s*Bool\s+in\s+#if DEBUG\s+return true\s+#else\s+return false\s+#endif\s+\}/);
  });
});
