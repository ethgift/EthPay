import { act, screen } from '@testing-library/react-native';

import ConfirmScreen from '@/app/send/confirm';
import type { TxRecord } from '@/core/activity/activity';
import { TokenGasTooHigh } from '@/core/chain/feeGuard';
import type { SendRecord } from '@/core/history/history';
import { parseHistory } from '@/core/history/history';
import { createJsonStore } from '@/store/jsonStore';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';

/**
 * D168 (audit A3-L6): a plain ETH send to a recipient whose code would use more gas to take it than the ceiling is not
 * sent. The send screen shows one line instead of the fee, and its swipe cannot send; there is no "send anyway".
 */
const mockPush = jest.fn();
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ usePreventRemove: jest.fn(), useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }) }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { activeId: 'a1', accounts: [{ id: 'a1', name: 'アドレス 1', address: '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' }] }, withSigningKey: jest.fn() }),
}));
jest.mock('@/core/accounts/accounts', () => ({ activeAccount: (s: { accounts: { id: string }[] }) => s.accounts[0] }));
const mockAuthorize = jest.fn(async (_q: string, _a?: unknown, _o?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/wallet/a11yGuard', () => ({ ...jest.requireActual('@/wallet/a11yGuard'), useStrictGuard: () => false }));
jest.mock('@/wallet/rpcTrust', () => ({ useRpcDisagreed: () => false }));
jest.mock('@/components/wallet/RpcBadge', () => ({ RpcBadge: () => null }));
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => jest.fn(), useEndSend: () => jest.fn() }));
jest.mock('@/wallet/sendDraft', () => ({ ...jest.requireActual('@/wallet/sendDraft'), useSendDraft: () => ({ tokenId: 'ethereum:native', to: '0x00000000000000000000000000000000000000bB', amount: 10n ** 15n }) }));
jest.mock('@/wallet/tokenState', () => ({ findAnyToken: () => ({ id: 'ethereum:native', network: 'ethereum', symbol: 'ETH', note: '', decimals: 18, mark: 'E' }) }));
// What the quote says: set per test.
const mockQuote = jest.fn();
jest.mock('@/wallet/feeQuote', () => ({ ...jest.requireActual('@/wallet/feeQuote'), guardedQuote: (...a: unknown[]) => mockQuote(...a) }));
jest.mock('@/wallet/gasHistory', () => ({ useGasHistory: () => ({ samples: [], short: false }) }));
const mockStores = {
  history: null as unknown as ReturnType<typeof createJsonStore<SendRecord[]>>,
  contacts: null as unknown as ReturnType<typeof createJsonStore<never[]>>,
};
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({}),
  getHistoryStore: () => mockStores.history,
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, explorer: 'https://etherscan.io', rpcs: [] }, () => {}],
}));
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => mockStores.contacts }));
jest.mock('@/wallet/spending', () => ({ needsAuthNow: () => false, sentAt: () => ({ at: Date.now() }) }));
const mockSendNow = jest.fn();
const mockActivity = { value: [] as TxRecord[] };
jest.mock('@/wallet/txActivity', () => ({ sendNow: (...a: unknown[]) => mockSendNow(...a), useActivity: () => mockActivity.value }));
jest.mock('@/wallet/outcome', () => ({ waitAndSettle: async () => 'confirmed' }));

const { RecipientGasTooHigh } = jest.requireActual('@/wallet/feeQuote') as typeof import('@/wallet/feeQuote');
const LINE = 'この相手は受け取る時に多くの手数料を使うため、送れません。';

beforeEach(() => {
  jest.clearAllMocks();
  mockStores.history = createJsonStore(memoryDriver(), 'history.v1', parseHistory);
  mockStores.contacts = createJsonStore(memoryDriver(), 'contacts', () => [] as never[]);
  mockActivity.value = [];
});

const open = async () => {
  await renderWithTheme(<ConfirmScreen />);
  await act(async () => {});
};

describe('D168: a recipient past the plain send gas ceiling', () => {
  it('shows the one line instead of the fee, and the swipe sends nothing', async () => {
    mockQuote.mockImplementation(() => Promise.reject(new RecipientGasTooHigh(30_000_000n, 121_000n)));
    await open();
    expect(screen.getByTestId('recipient-gas-line')).toHaveTextContent(LINE);
    expect(screen.queryByTestId('fee-row')).toBeNull();
    expect(screen.queryByText('見積もれませんでした')).toBeNull();
    // No "send anyway".
    expect(screen.queryByText('それでも送る')).toBeNull();
    expect(screen.getByLabelText('スワイプで送る')).toHaveProp('aria-disabled', true);
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSendNow).not.toHaveBeenCalled();
  });

  it('a token that needs more gas than a transfer may: its own line, and no way to send it (audit A4-M10)', async () => {
    mockQuote.mockImplementation(() => Promise.reject(new TokenGasTooHigh(900_000n)));
    await open();
    expect(screen.getByTestId('token-gas-line')).toHaveTextContent('このトークンは送る時に多くの手数料を使うため、送れません。');
    expect(screen.queryByTestId('recipient-gas-line')).toBeNull();
    expect(screen.queryByTestId('fee-row')).toBeNull();
    expect(screen.getByLabelText('スワイプで送る')).toHaveProp('aria-disabled', true);
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSendNow).not.toHaveBeenCalled();
  });

  it('another failed quote still says 見積もれませんでした, without the line', async () => {
    mockQuote.mockImplementation(() => Promise.reject(new Error('execution reverted')));
    await open();
    expect(screen.queryByTestId('recipient-gas-line')).toBeNull();
    expect(screen.getByText('見積もれませんでした')).toBeTruthy();
  });

  it('an ordinary recipient: the fee row, no line, and the swipe sends', async () => {
    mockQuote.mockImplementation(async () => ({ gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 21000n, likelyFee: 21000n }));
    mockSendNow.mockImplementation(async () => ({ id: 'x', hash: `0x${'ab'.repeat(32)}`, raw: '0x02', nonce: 7, outcome: 'accepted', errors: [] }));
    await open();
    expect(screen.queryByTestId('recipient-gas-line')).toBeNull();
    expect(screen.getByTestId('fee-row')).toBeTruthy();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockSendNow).toHaveBeenCalledTimes(1);
  });
});
