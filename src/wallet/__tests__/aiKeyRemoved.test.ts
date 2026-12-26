import { secureStorage } from '@/core/vault/secureStorage';

import { setAiKey } from '../aiKeys';
import { getAiStore, removeAiKey, SIG_CHECK_CONSENT } from '../aiState';
import { sigCheckProvider } from '../sigCheck';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('../appDriver', () => {
  const driver = jest.requireActual('@/store/settings').memoryDriver();
  return { appDriver: () => driver };
});
jest.mock('../features', () => ({ ...jest.requireActual('../features'), AI_EXTENSIONS: true }));

const keys = async () => ({ claude: await secureStorage.get('ai.key.claude'), openai: await secureStorage.get('ai.key.openai') });

// Found 2026-12-17: with the key of the company the check was agreed for removed, the switch showed off, but the yes
// stayed in the store; the same company's key set again turned the check on without the sheet being shown.
describe("removing a key takes the yes to the check of sites' requests with it", () => {
  beforeEach(() => getAiStore().update((s) => ({ ...s, sigCheck: 0, sigCheckFor: null })));

  it('the key of the company the check goes to: off, and still off when that key is set again', async () => {
    await setAiKey('claude', 'sk-ant-placeholder');
    getAiStore().update((s) => ({ ...s, sigCheck: SIG_CHECK_CONSENT, sigCheckFor: 'claude' }));
    expect(sigCheckProvider(getAiStore().get(), await keys())).toBe('claude');

    await removeAiKey('claude');
    expect(await secureStorage.get('ai.key.claude')).toBeNull();
    expect(getAiStore().get()).toMatchObject({ sigCheck: 0, sigCheckFor: null });

    await setAiKey('claude', 'sk-ant-placeholder-2');
    expect(sigCheckProvider(getAiStore().get(), await keys())).toBeNull();
  });

  it("another company's key: the yes stays as it is", async () => {
    await setAiKey('claude', 'sk-ant-placeholder');
    await setAiKey('openai', 'sk-placeholder');
    getAiStore().update((s) => ({ ...s, sigCheck: SIG_CHECK_CONSENT, sigCheckFor: 'claude' }));
    await removeAiKey('openai');
    expect(await secureStorage.get('ai.key.openai')).toBeNull();
    expect(getAiStore().get()).toMatchObject({ sigCheck: SIG_CHECK_CONSENT, sigCheckFor: 'claude' });
  });
});
