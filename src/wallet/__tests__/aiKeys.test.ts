import { aiKeyFor, forgetAiKeys, loadAiKeys, setAiKey } from '../aiKeys';

/** The owner's AI keys: kept in the Keychain only, handed out whole to nobody but the call that sends them. */
const mockSecrets = new Map<string, string>();
/** When set, a read of the Keychain waits for it after taking its value: what a slow Keychain does. */
const mockSlow: { gate: Promise<void> | null } = { gate: null };
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => {
      const v = mockSecrets.get(k) ?? null;
      if (mockSlow.gate) await mockSlow.gate;
      return v;
    },
    set: async (k: string, v: string) => void mockSecrets.set(k, v),
    delete: async (k: string) => void mockSecrets.delete(k),
  },
}));

// A made-up string in the shape of a key. It opens nothing.
const KEY = `sk-ant-api03-${'k'.repeat(40)}`;

beforeEach(async () => {
  mockSlow.gate = null;
  mockSecrets.clear();
  await forgetAiKeys();
});

describe('the AI keys', () => {
  it('are kept in the Keychain under the provider\'s name, and found again at the next start', async () => {
    await setAiKey('claude', `  ${KEY}\n`);
    expect([...mockSecrets.entries()]).toEqual([['ai.key.claude', KEY]]);
    await loadAiKeys();
    expect(aiKeyFor('claude')).toBe(KEY);
    expect(aiKeyFor('openai')).toBeUndefined();
  });

  it('taking one away removes it from the Keychain and from memory', async () => {
    await setAiKey('claude', KEY);
    await setAiKey('claude', null);
    expect(mockSecrets.size).toBe(0);
    expect(aiKeyFor('claude')).toBeUndefined();
  });

  it('forgetting removes every one, also one this build would not use', async () => {
    mockSecrets.set('ai.key.openai', 'sk-proj-left-by-another-build-000000000000');
    await setAiKey('claude', KEY);
    await forgetAiKeys();
    expect(mockSecrets.size).toBe(0);
    expect(aiKeyFor('claude')).toBeUndefined();
  });

  it('a key erased while the keys were being read is not taken into memory after all', async () => {
    // The first start of an install: a key left by an earlier install is read and erased at the same time.
    mockSecrets.set('ai.key.claude', KEY);
    let open = () => {};
    mockSlow.gate = new Promise<void>((r) => (open = r));
    const reading = loadAiKeys();
    mockSlow.gate = null;
    await forgetAiKeys();
    open();
    await reading;
    expect(mockSecrets.size).toBe(0);
    expect(aiKeyFor('claude')).toBeUndefined();
    // Reading works as before afterwards.
    await setAiKey('claude', KEY);
    await loadAiKeys();
    expect(aiKeyFor('claude')).toBe(KEY);
  });
});
