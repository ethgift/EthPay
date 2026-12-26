import { DEV_CONTRACTS, DEV_FRIEND, DEV_RECIPES, devContract, DEV_VAULT } from '../devFixture';
import { fixedAddresses, validateRecipe } from '../recipe';

describe('the development chain fixture', () => {
  it('holds recipes that pass the checks unchanged', () => {
    for (const recipe of DEV_RECIPES) expect(validateRecipe(JSON.parse(JSON.stringify(recipe)))).toEqual({ ok: true, recipe });
  });

  it('uses every input screen between them', () => {
    const kinds = new Set(DEV_RECIPES.flatMap((r) => r.inputs.map((i) => i.kind)));
    expect([...kinds].sort()).toEqual(['address', 'amount', 'number', 'text', 'token']);
  });

  it('has one sample with an address written into it, and only one', () => {
    expect(DEV_RECIPES.map((r) => fixedAddresses(r))).toEqual([[], [], [], [], [], [DEV_FRIEND]]);
  });

  it('finds a contract by its address in any case', () => {
    expect(devContract(DEV_VAULT.toLowerCase())?.name).toBe('MockVault');
    expect(devContract('0x0000000000000000000000000000000000000001')).toBeUndefined();
    expect(DEV_CONTRACTS.every((c) => c.abi.length > 0)).toBe(true);
  });
});
