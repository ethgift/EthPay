/**
 * The own currency of a network the owner added (Arbitrum's ETH, say) could not be sent at all (known since the fixes of
 * A2-L53, and left to be asked of the owner; found again and closed with audit A4): 「つぎへ」 led
 * back to Home without a word, as the confirmation found no token by its id. Real: the amount's draft, the token list and
 * the confirmation. The tests of that screen had a stand-in for the lookup, so none of them saw it.
 */
import { act, screen } from '@testing-library/react-native';
import type { Hex } from 'viem';

import ConfirmScreen from '@/app/send/confirm';
import { customNetwork, setCustomNetworks } from '@/core/chain/networks';
import { tokensFor } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { sendDraft } from '@/wallet/sendDraft';

const TO = '0x00000000000000000000000000000000000000bB';
const mockArbitrum = customNetwork({ chainId: 42161, name: 'Arbitrum', rpc: 'https://rpc.example.invalid', symbol: 'ETH', explorer: null });
const mockClosed = jest.fn();
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }), usePreventRemove: () => () => {}, useFocusEffect: () => {} }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { activeId: 'a1', accounts: [{ id: 'a1', name: 'アドレス 1', address: '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' }] }, withSigningKey: jest.fn() }),
}));
jest.mock('@/core/accounts/accounts', () => ({ activeAccount: (s: { accounts: { id: string }[] }) => s.accounts[0] }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/a11yGuard', () => ({ ...jest.requireActual('@/wallet/a11yGuard'), useStrictGuard: () => false }));
jest.mock('@/wallet/rpcTrust', () => ({ useRpcDisagreed: () => false }));
jest.mock('@/components/wallet/RpcBadge', () => ({ RpcBadge: () => null }));
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => mockClosed, useEndSend: () => mockClosed }));
jest.mock('@/wallet/feeQuote', () => ({
  ...jest.requireActual('@/wallet/feeQuote'),
  guardedQuote: async () => ({ gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 21000n, likelyFee: 21000n }),
}));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/chainState', () => {
  const { createJsonStore } = jest.requireActual('@/store/jsonStore');
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const history = createJsonStore(memoryDriver(), 'history.v1', () => []);
  return { getClient: () => ({}), getHistoryStore: () => history, useNetwork: () => [mockArbitrum, () => {}] };
});
jest.mock('@/wallet/protectedStores', () => {
  const { createJsonStore } = jest.requireActual('@/store/jsonStore');
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const contacts = createJsonStore(memoryDriver(), 'contacts', () => []);
  return { ...jest.requireActual('@/wallet/protectedStores'), getContactsStore: () => contacts };
});
jest.mock('@/wallet/spending', () => ({ needsAuthNow: () => false, sentAt: () => ({ at: Date.now() }) }));
const mockSendNow = jest.fn();
jest.mock('@/wallet/txActivity', () => ({ sendNow: (...a: unknown[]) => mockSendNow(...a), useActivity: () => [] }));
jest.mock('@/wallet/elsewhere', () => ({ ...jest.requireActual('@/wallet/elsewhere'), useWaitsElsewhere: () => false }));
jest.mock('@/wallet/outcome', () => ({ waitAndSettle: async () => 'confirmed' }));

it('the confirmation is drawn, and the swipe sends that currency on that network', async () => {
  setCustomNetworks([mockArbitrum]);
  const [own] = tokensFor('custom:42161');
  expect(own).toMatchObject({ id: 'custom:42161:ETH', address: null });
  sendDraft.reset();
  sendDraft.set({ tokenId: own.id, to: TO, amount: 10n ** 18n });
  mockSendNow.mockImplementation(async (p: { record: (h: Hex) => void }) => {
    p.record(`0x${'ab'.repeat(32)}`);
    return { id: 'x', hash: `0x${'ab'.repeat(32)}`, raw: '0x02', nonce: 7, outcome: 'accepted', errors: [] };
  });
  await renderWithTheme(<ConfirmScreen />);
  await act(async () => {});
  expect(mockClosed).not.toHaveBeenCalled();
  expect(screen.getAllByText('ETH', { exact: false }).length).toBeGreaterThan(0);
  await swipeToConfirm('スワイプで送る');
  await act(async () => {});
  expect(mockSendNow).toHaveBeenCalledTimes(1);
  expect(mockSendNow.mock.calls[0][0]).toMatchObject({ networkId: 'custom:42161', tx: { to: TO, value: 10n ** 18n } });
  setCustomNetworks([]);
});
