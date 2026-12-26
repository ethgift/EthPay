/**
 * Audit R2-M1: the secret words could be read from the accessibility labels. The word check's four choices
 * carry their word in the label only for someone who listens to the screen.
 */
import { screen } from '@testing-library/react-native';

import WordCheckScreen from '@/app/(onboarding)/word-check';
import { renderWithTheme } from '@/test/render';

// A phrase made up for the tests.
const mockWords = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ');

jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn() }) }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ markBackedUp: jest.fn() }), useBackupTarget: () => 'w1' }));
const mockReady = { status: 'ready', words: mockWords };
jest.mock('@/wallet/useSecretWords', () => ({ useSecretWords: () => mockReady }));
let mockListening = false;
jest.mock('@/wallet/a11yGuard', () => ({ useA11yGuard: () => ({ screenReader: mockListening, assistOn: mockListening }) }));

beforeEach(() => {
  mockListening = false;
});

describe('R2-M1: the word check', () => {
  it('names the choices by their place, not their word, when no one listens to the screen', async () => {
    await renderWithTheme(<WordCheckScreen />);
    for (const n of [1, 2, 3, 4]) expect(screen.getByRole('button', { name: `${n}番目の候補` })).toBeTruthy();
    for (const w of mockWords) expect(screen.queryByRole('button', { name: w })).toBeNull();
  });

  it('says the word to someone who listens to the screen', async () => {
    mockListening = true;
    await renderWithTheme(<WordCheckScreen />);
    expect(screen.queryByRole('button', { name: '1番目の候補' })).toBeNull();
    // One of the four is the phrase's own word.
    expect(mockWords.some((w) => screen.queryByRole('button', { name: w }))).toBe(true);
  });
});
