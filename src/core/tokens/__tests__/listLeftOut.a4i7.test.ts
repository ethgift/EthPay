/**
 * Audit A4-I7: the bundled list of major tokens had tokens that cannot be sent (AGIX, FX, sUSD…), ones made without end
 * since (LEASH, XOR) and first versions replaced by another contract (OHM, TBTC, RBC), each with its picture and nothing
 * said. scripts/token-list-left-out.json names them, scripts/token-list.mjs leaves them out, and neither the list nor
 * its pictures have them.
 */
import { getAddress } from 'viem';

import LEFT_OUT from '../../../../scripts/token-list-left-out.json';
import { MAJOR_ICONS } from '../majorIcons';
import LIST from '../majorList.json';
import { passesForMajor } from '../majorList';

const { existsSync, readFileSync } = jest.requireActual('fs') as { existsSync(path: string): boolean; readFileSync(path: string, as: 'utf8'): string };
const rows = LIST.networks as unknown as Record<string, [string, string, string, number][]>;
const leftOut = Object.entries(LEFT_OUT as Record<string, Record<string, string>>).flatMap(([list, tokens]) =>
  Object.entries(tokens).map(([address, why]) => ({ list, address, why, symbol: why.split(':')[0] })),
);

describe('A4-I7: what the list of major tokens leaves out', () => {
  it('names the tokens of the audit by their full address, each with the reason', () => {
    expect(leftOut.map((t) => t.symbol)).toEqual(expect.arrayContaining(['AGIX', 'AXN', 'FX', 'ID', 'LEASH', 'MATTER', 'OHM', 'PAID', 'RBC', 'sUSD', 'TBTC', 'XOR']));
    for (const t of leftOut) {
      expect(getAddress(t.address)).toBe(t.address);
      expect(Object.keys(rows)).toContain(t.list);
      expect(t.why.length).toBeGreaterThan(t.symbol.length + 5);
    }
  });

  it.each(leftOut)('$symbol ($address) is not on the list, and has no picture in the app', ({ list, address }) => {
    expect(rows[list].some(([a]) => a.toLowerCase() === address.toLowerCase())).toBe(false);
    expect(MAJOR_ICONS[`${list}:${address.toLowerCase()}`]).toBeUndefined();
    expect(existsSync(`assets/tokens/list/${list}/${address.toLowerCase()}.webp`)).toBe(false);
  });

  it('the script that makes the list reads the table, and tries a transfer of each token', () => {
    const script = readFileSync('scripts/token-list.mjs', 'utf8');
    expect(script).toContain("'token-list-left-out.json'");
    expect(script).toContain('cannotBeSent(');
  });

  it('keeps GALA, whose stop may be for a time, and STG, which says it is paused but is sent', () => {
    expect(rows.ethereum.map(([, symbol]) => symbol)).toEqual(expect.arrayContaining(['GALA', 'STG']));
  });

});

/**
 * Audit A4-I8: a token typed by its address was said to be 「偽物かもしれません」 (token-add.tsx) when it is the one in use now
 * and the list had a first version of it, or another project's token of the same ticker. Addresses read on chain 2026-12-23.
 */
describe('A4-I8: the caution of the list of major tokens', () => {
  it.each([
    ['Olympus', '0x64aa3364F17a4D01c6f1751Fd97C2BD3D7e7f1D5', 'OHM'],
    ['Threshold tBTC', '0x18084fbA666a33d37592fA2633fD49a74DD93a88', 'tBTC'],
    ['Rubic', '0x3330BFb7332cA23cd071631837dC289B09C33333', 'RBC'],
    ['SPACE ID', '0x2dfF88A56767223A5529eA5960Da7A3F5f766406', 'ID'],
    ['Memecoin', '0xb131f4A55907B10d1F0A50d8ab8FA09EC342cd74', 'MEME'],
    ['the pineapple MEME', '0xD5525D397898e5502075Ea5E830d8914f6F0affe', 'MEME'],
    ['BarnBridge', '0x0391D2021f89DC339F60Fff84546EA23E337750f', 'BOND'],
    ['Bonded Finance', '0x5Dc02Ea99285E17656b8350722694c35154DB1E8', 'BOND'],
  ])('is not shown for %s (%s, %s), a real token', (_name, address, symbol) => {
    expect(passesForMajor('ethereum', address, symbol)).toBeUndefined();
  });

  it('is shown as before for a USDC or a USDT at another address', () => {
    // A public development address (Hardhat/Foundry): no token there.
    const fake = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
    expect(passesForMajor('ethereum', fake, 'USDC')?.address).toBe('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
    expect(passesForMajor('ethereum', fake, 'ＵＳＤＴ')?.address).toBe('0xdAC17F958D2ee523a2206206994597C13D831ec7');
  });
});
