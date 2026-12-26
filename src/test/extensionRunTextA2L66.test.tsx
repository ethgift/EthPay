import { act, fireEvent, screen } from '@testing-library/react-native';

import RunStepScreen from '@/app/extension/run';
import { copy, postMessage } from '@/core/extensions/__fixtures__/recipes';
import type { Recipe } from '@/core/extensions/recipe';
import type { Extension } from '@/core/extensions/store';
import { renderWithTheme } from '@/test/render';
import { runDraft } from '@/wallet/runDraft';
import { typedTexts } from '@/wallet/typedTexts';

/**
 * The text screen of a run, drawn with stand-ins for the saved list and the
 * wallet: what is typed there is looked at together with what was typed on
 * earlier runs of any recipe that sent a step (audits L14, A2-L66).
 */
const ID = 'ffeeddccbbaa9988';
const mockSaved: { list: Extension[] } = { list: [] };
const mockAccount = { id: 'a1', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', name: 'わたし' };
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  // The recipe's second screen: its text.
  useLocalSearchParams: () => ({ id: 'ffeeddccbbaa9988', step: '1' }),
}));
jest.mock('@/wallet/extensionState', () => ({
  useExtensions: () => mockSaved.list,
  networkOfChain: () => jest.requireActual('@/core/chain/networks').NETWORKS.local,
  useTokenFacts: () => null,
  useBalanceOf: () => null,
  readTokenAgain: () => {},
}));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { accounts: [mockAccount], activeId: 'a1', wallets: [] } }),
  getAccountsStore: () => ({ get: () => ({ accounts: [mockAccount] }) }),
}));
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}) }));
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => [], subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ shownTokens: () => [] }));
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => '' }));

beforeEach(() => {
  typedTexts.forget();
  runDraft.reset();
  mockSaved.list = [{ id: ID, recipe: copy(postMessage) as Recipe, createdAt: 1, updatedAt: 1 }];
  runDraft.start(ID);
});

it('drops the second half of a phrase whose first half another recipe put on the chain (A2-L66)', async () => {
  // Kept after a run of another recipe sent a step: the first six words of the list (public test material).
  typedTexts.keep(['abandon ability able about above absent']);
  await renderWithTheme(<RunStepScreen />);
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('Message'), 'absorb abstract absurd abuse access accident');
  });
  expect(runDraft.get().inputs.message).toBeUndefined();
  expect(screen.getByText(/秘密鍵かひみつの言葉のようです/)).toBeTruthy();
  // An ordinary message beside it is kept.
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('Message'), 'see you tomorrow');
  });
  expect(runDraft.get().inputs.message).toEqual({ kind: 'text', value: 'see you tomorrow' });
});
