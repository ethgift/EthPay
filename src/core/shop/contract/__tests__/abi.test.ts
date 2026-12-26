import { shopAbi, shopFactoryAbi } from '../abi';

// (The project has no type definitions for Node's own modules: these two are named here as far as they are used.)
const { existsSync, readFileSync } = jest.requireActual('fs') as { existsSync(path: string): boolean; readFileSync(path: string, encoding: 'utf8'): string };
const here = expect.getState().testPath!.replace(/\/[^/]+$/, '');

/**
 * The app's copy of the interfaces against what the compiler wrote. The
 * compiler's output is not in the repository, so this only compares where
 * Foundry has built the contracts (`npm run test:contracts` does).
 */
const out = `${here.replace(/\/src\/core\/shop\/contract\/__tests__$/, '')}/contracts/out`;
const built = (file: string) => (existsSync(`${out}/${file}`) ? (JSON.parse(readFileSync(`${out}/${file}`, 'utf8')) as { abi: unknown }).abi : null);

describe('the interfaces the app calls', () => {
  it('are the ones the contracts have (run scripts/contracts.sh abi after changing a contract)', () => {
    const shop = built('Shop.sol/ShopClone.json');
    const factory = built('ShopFactory.sol/ShopFactory.json');
    if (shop) expect(shopAbi).toEqual(shop);
    if (factory) expect(shopFactoryAbi).toEqual(factory);
  });

  it('hold what the app needs', () => {
    const names = new Set<string>(shopAbi.flatMap((x) => ('name' in x ? [x.name] : [])));
    for (const n of ['pay', 'payWithPermit', 'orders', 'tillSigner', 'kinds', 'rulesOf', 'balanceOfBatch', 'safeTransferFrom', 'setTill', 'addKind', 'setRules', 'give', 'publishMenu', 'Paid', 'Menu']) {
      expect(names.has(n)).toBe(true);
    }
    expect(shopFactoryAbi.some((x) => 'name' in x && x.name === 'isShop')).toBe(true);
  });
});
