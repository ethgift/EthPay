/**
 * The part of expo-sqlite's synchronous API that the stores use. Keeping it
 * small lets tests pass a fake instead of the native module.
 */
export type SqlDatabase = {
  execSync(source: string): void;
  getFirstSync<T>(source: string, ...params: (string | number | null)[]): T | null;
  runSync(source: string, ...params: (string | number | null)[]): unknown;
  withTransactionSync(task: () => void): void;
};
