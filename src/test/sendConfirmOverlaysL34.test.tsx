/**
 * Audit L34 on 2-4 送金の確認: other apps' windows are kept off the swipe that sends, while the screen is open.
 * (Which surfaces ask for what, and what the native guard is told, are in core/guard/__tests__/overlaysL34.)
 */
import { act, screen } from '@testing-library/react-native';

import ConfirmScreen from '@/app/send/confirm';
import { parseHistory, type SendRecord } from '@/core/history/history';
import { createJsonStore } from '@/store/jsonStore';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';

const mockSurface = jest.fn();
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('@/core/guard/protect', () => ({
  ...jest.requireActual('@/core/guard/protect'),
  useProtectedSurface: (...a: unknown[]) => mockSurface(...a),
}));
jest.mock('expo-router', () => ({ usePreventRemove: jest.fn(), useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }) }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { activeId: 'a1', accounts: [{ id: 'a1', name: 'アドレス 1', address: '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' }] }, withSigningKey: jest.fn() }),
}));
jest.mock('@/core/accounts/accounts', () => ({ activeAccount: (s: { accounts: { id: string }[] }) => s.accounts[0] }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/a11yGuard', () => ({ ...jest.requireActual('@/wallet/a11yGuard'), useStrictGuard: () => false }));
jest.mock('@/wallet/rpcTrust', () => ({ useRpcDisagreed: () => false }));
jest.mock('@/components/wallet/RpcBadge', () => ({ RpcBadge: () => null }));
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => jest.fn(), useEndSend: () => jest.fn() }));
jest.mock('@/wallet/sendDraft', () => ({ ...jest.requireActual('@/wallet/sendDraft'), useSendDraft: () => ({ tokenId: 'ethereum:native', to: '0x00000000000000000000000000000000000000bB', amount: 14n * 10n ** 17n }) }));
jest.mock('@/wallet/tokenState', () => ({ findAnyToken: () => ({ id: 'ethereum:native', network: 'ethereum', symbol: 'ETH', note: '', decimals: 18, mark: 'E' }) }));
jest.mock('@/core/chain/fees', () => ({ quoteFee: async () => ({ gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 21000n, likelyFee: 21000n }) }));
const mockStores = {
  history: createJsonStore<SendRecord[]>(memoryDriver(), 'history.v1', parseHistory),
  contacts: createJsonStore(memoryDriver(), 'contacts', () => [] as never[]),
};
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({}),
  getHistoryStore: () => mockStores.history,
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, explorer: 'https://etherscan.io', rpcs: [] }, () => {}],
}));
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => mockStores.contacts }));
jest.mock('@/wallet/spending', () => ({ needsAuthNow: () => false, sentAt: () => ({ at: Date.now() }) }));
jest.mock('@/wallet/txActivity', () => ({ sendNow: jest.fn(), useActivity: () => [] }));
jest.mock('@/wallet/outcome', () => ({ waitAndSettle: async () => 'confirmed' }));

describe('L34: the send confirmation', () => {
  it('keeps other apps’ windows off while it is open', async () => {
    await renderWithTheme(<ConfirmScreen />);
    await act(async () => {});
    expect(screen.getAllByText(/ETH/).length).toBeGreaterThan(0);
    expect(mockSurface).toHaveBeenCalledWith('confirm');
  });
});
