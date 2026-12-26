/**
 * The app has no donation menu, button or word (the owner's decision, 2026-12-16): Google Play takes
 * donations only for tax-exempt bodies or through Play's billing, and the App Store wants in-app
 * purchase for tips. Donations live on the website, which the app opens in the phone's browser only (D17, 2026-12-24).
 * Tests are left out: they may name a contract function "donate".
 */

// (The project has no type definitions for Node's own modules: these are named here as far as they are used.)
const { existsSync, readdirSync, readFileSync, statSync } = jest.requireActual('fs') as {
  existsSync(path: string): boolean;
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean; isFile(): boolean };
};
const ROOT = expect.getState().testPath!.replace(/\/src\/test\/[^/]+$/, '');

const SCAN = ['src', 'locales', 'modules', 'app.json', 'app.config.js'];
const TEXT = /\.(ts|tsx|js|json|kt|swift|java|xml|strings)$/;
const SKIP = /(^|\/)(__tests__|__fixtures__|test|node_modules|build)(\/|$)/;
const WORDS = /donat|寄付|捐款|捐赠|捐贈|投げ銭|\bspenden?\b/i;

function files(rel: string): string[] {
  const abs = `${ROOT}/${rel}`;
  if (!existsSync(abs)) return [];
  if (statSync(abs).isFile()) return [rel];
  return readdirSync(abs).flatMap((name) => {
    const child = `${rel}/${name}`;
    if (SKIP.test(child)) return [];
    return statSync(`${ROOT}/${child}`).isDirectory() ? files(child) : TEXT.test(name) ? [child] : [];
  });
}

describe('no donation in the app', () => {
  it("names no donation anywhere in the app's code, words or native config", () => {
    const scanned = SCAN.flatMap(files);
    expect(scanned.length).toBeGreaterThan(100);
    const found = scanned.flatMap((f) =>
      readFileSync(`${ROOT}/${f}`, 'utf8')
        .split('\n')
        .flatMap((line, i) => (WORDS.test(line) ? [`${f}:${i + 1}`] : [])),
    );
    expect(found).toEqual([]);
  });

  it('would notice one', () => {
    expect(WORDS.test('Donate to the developer')).toBe(true);
    expect(WORDS.test('開発者への寄付')).toBe(true);
    expect(WORDS.test('Spende')).toBe(true);
    expect(WORDS.test('the spender of an allowance')).toBe(false);
  });
});
