import { deadlineTime } from '../extensionState';

jest.mock('../chainState', () => ({ getClient: () => ({}) }));
jest.mock('../protectedStores', () => ({ getContactsStore: () => ({ get: () => [] }), getExtensionsStore: () => ({}) }));
jest.mock('../tokenState', () => ({ allTokens: () => [] }));
jest.mock('../WalletProvider', () => ({ getAccountsStore: () => ({ get: () => ({ accounts: [] }) }) }));

describe('a deadline said as a time', () => {
  const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).getTime();
  const now = at(2026, 12, 5, 23, 50);

  it('today by the clock, tomorrow as あした, any later day by its date', () => {
    expect(deadlineTime(at(2026, 12, 5, 23, 59), now)).toBe('23:59');
    // Ten minutes ahead, across midnight.
    expect(deadlineTime(at(2026, 12, 6, 0, 5), now)).toBe('あした 0:05');
    expect(deadlineTime(at(2026, 12, 7, 9, 30), now)).toBe('12月7日 9:30');
    // A week ahead, into the next year.
    expect(deadlineTime(at(2027, 1, 1, 14, 5), at(2026, 12, 25, 14, 5))).toBe('1月1日 14:05');
  });
});
