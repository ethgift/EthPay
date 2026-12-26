/**
 * D159 (audit A3B-L7): where the register keeps the fees lost on 「手数料はお店」 sends that brought no money. In the
 * Keychain, per chain and paying account, on the clock nobody can set; a record that cannot be read makes it ask.
 */
import { getAddress } from 'viem';

import { setClockSource } from '@/core/guard/clock';
import { WINDOW_MS } from '@/core/limits/limits';
import { UNREADABLE_WEI } from '@/core/sponsored/lostFees';

import { lostToday, recordLost } from '../lostFees';

const mockStore = new Map<string, string>();
const mockFail = { get: false, set: false };
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => {
      if (mockFail.get) throw new Error('keychain');
      return mockStore.get(k) ?? null;
    },
    set: async (k: string, v: string) => {
      if (mockFail.set) throw new Error('keychain');
      mockStore.set(k, v);
    },
    delete: async (k: string) => void mockStore.delete(k),
  },
}));

// Made-up addresses: no real funds.
const SHOP = getAddress('0x5110000000000000000000000000000000000005');
const OTHER = getAddress('0xbad0000000000000000000000000000000000bad');
const H = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const FEE = 10n ** 14n;

const clock = { wall: 1_900_000_000_000, boot: 'b1', ms: 1_000 };
beforeEach(() => {
  mockStore.clear();
  mockFail.get = false;
  mockFail.set = false;
  clock.wall = 1_900_000_000_000;
  clock.boot = 'b1';
  clock.ms = 1_000;
  setClockSource({ wall: () => clock.wall, mono: () => ({ boot: clock.boot, ms: clock.ms }) });
});
afterEach(() => setClockSource(null));

describe('D159: the register’s record of fees lost', () => {
  it('counts each lost fee once, per chain and paying account, kept in the Keychain', async () => {
    expect(await lostToday(1, SHOP)).toBe(0n);
    await recordLost(1, SHOP, H(1), FEE);
    await recordLost(1, SHOP, H(1), FEE);
    await recordLost(1, SHOP, H(2), 2n * FEE);
    expect(await lostToday(1, SHOP)).toBe(3n * FEE);
    expect(await lostToday(11_155_111, SHOP)).toBe(0n);
    expect(await lostToday(1, OTHER)).toBe(0n);
    expect([...mockStore.keys()]).toEqual([`sponsoredLost.v1.1.${SHOP.toLowerCase()}`]);
  });

  it('a lying clock: the phone’s clock set forward a day takes nothing off; 24 hours on the monotonic clock do', async () => {
    await recordLost(1, SHOP, H(1), FEE);
    clock.wall += 2 * WINDOW_MS;
    clock.ms += 60_000;
    expect(await lostToday(1, SHOP)).toBe(FEE);
    clock.ms += WINDOW_MS;
    expect(await lostToday(1, SHOP)).toBe(0n);
  });

  it('closing the app takes nothing off: what is kept is read again', async () => {
    await recordLost(1, SHOP, H(1), FEE);
    let again: typeof import('../lostFees') | undefined;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh copy of the module, as after a restart
      again = require('../lostFees') as typeof import('../lostFees');
    });
    expect(again!.lostToday).not.toBe(lostToday);
    expect(await again!.lostToday(1, SHOP)).toBe(FEE);
  });

  it('a Keychain that cannot be read: unknown (the register asks), and a fee lost then counts as more than any cap', async () => {
    await recordLost(1, SHOP, H(1), FEE);
    mockFail.get = true;
    expect(await lostToday(1, SHOP)).toBeNull();
    await recordLost(1, SHOP, H(2), FEE);
    mockFail.get = false;
    expect(await lostToday(1, SHOP)).toBe(UNREADABLE_WEI + FEE);
  });

  it('a record that is not one asks for 24 hours, then clears', async () => {
    mockStore.set(`sponsoredLost.v1.1.${SHOP.toLowerCase()}`, '{"not":"a list"}');
    expect(await lostToday(1, SHOP)).toBe(UNREADABLE_WEI);
    clock.ms += WINDOW_MS - 1;
    expect(await lostToday(1, SHOP)).toBe(UNREADABLE_WEI);
    clock.ms += 1;
    expect(await lostToday(1, SHOP)).toBe(0n);
  });

  it('a write that fails is not the sale’s to carry', async () => {
    mockFail.set = true;
    await expect(recordLost(1, SHOP, H(1), FEE)).resolves.toBeUndefined();
  });

  it('a reading waits for a fee being written', async () => {
    const write = recordLost(1, SHOP, H(1), FEE);
    const read = lostToday(1, SHOP);
    await write;
    expect(await read).toBe(FEE);
  });
});
