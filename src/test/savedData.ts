/**
 * The app's database for a test with the real WalletProvider: rows in memory that count as saved. Without a database the
 * wallet does not start (audits A4-L27, A4-L28), and Jest has no SQLite. Use:
 * `jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));`
 */
const rows = new Map<string, string>();
export const appDriver = () => ({
  get: (k: string) => rows.get(k) ?? null,
  set: (k: string, v: string) => void rows.set(k, v),
  delete: (k: string) => void rows.delete(k),
});
export const driverPersists = () => true;
