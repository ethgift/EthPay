/**
 * A phone with no room left, whose list of Web apps is from an older version of the app: the list is brought up to date
 * and written back as it is read, and the write that failed kept both screens of the browser from being drawn.
 */
import type { BrowserData } from '@/core/browser/bookmarks';

const mockRows = new Map<string, string>();
const mockDisk = { full: false };
jest.mock('@/wallet/appDriver', () => ({
  appDriver: () => ({
    get: (k: string) => mockRows.get(k) ?? null,
    set: (k: string, v: string) => {
      if (mockDisk.full) throw new Error('Error code 13: database or disk is full');
      mockRows.set(k, v);
    },
    delete: (k: string) => void mockRows.delete(k),
  }),
  driverPersists: () => true,
}));

/** The next start of the app: the same rows, new modules. */
function start(): BrowserData {
  let read: BrowserData | null = null;
  jest.isolateModules(() => {
    const { getBrowserStore } = jest.requireActual('@/wallet/browserState') as { getBrowserStore(): { get(): BrowserData } };
    read = getBrowserStore().get();
  });
  return read!;
}

it('is read all the same, with what the owner kept, and written at the next start with room', () => {
  const mine = { url: 'https://mine.example/', title: '自分の', at: 1 };
  // A page seen, as kept before D118: with the sign-in token after its "?" (audit A2-L28).
  const old = JSON.stringify({ defaults: 2, favorites: [mine], recent: [{ url: 'https://seen.example/in?token=abc', title: 's', at: 1 }] });
  mockRows.set('browser.v1', old);
  mockDisk.full = true;
  const titles = start().favorites.map((f) => f.title);
  expect(titles).toContain('自分の');
  expect(titles).toContain('EthPay公式');
  expect(mockRows.get('browser.v1')).toBe(old);
  mockDisk.full = false;
  expect(start().favorites.map((f) => f.title)).toEqual(titles);
  expect(mockRows.get('browser.v1')).toContain('EthPay公式');
  expect(mockRows.get('browser.v1')).not.toContain('token=abc');
});
