/**
 * Audit A4-L38 on the screens: a token whose balance could not be read while others could was drawn as 0 on Home and
 * in the browser's wallet sheet, with nothing said. It keeps the number from before, grey, with 「更新できませんでした
 * もう一度」 under its card only; with no number from before it is 「—」. The fee is said to be short only by a balance
 * that was read. The real Home, card, sheet and useBalances; the node's answers stand in.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import HomeScreen from '@/app/(tabs)/index';
import { WalletSheet } from '@/components/browser/WalletSheet';
import { ToastProvider } from '@/components/motion/Toast';
import type { Account } from '@/core/accounts/accounts';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';

const mockAccount = (address: string) => ({ id: 'a', walletId: 'w', index: 0, address, name: 'おさいふ', icon: 'user', color: 'blue' });
const mockState = { wallets: [{ id: 'w', kind: 'mnemonic', backup: 'paper', createdAt: 1, origin: 'created' }], accounts: [mockAccount('0x')], activeId: 'a' };
jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('@/wallet/appDriver', () => {
  const driver = jest.requireActual('@/store/settings/drivers').memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
/** What the node answers for each: a number, or null for a read that fails; and the gas price. */
const mockNode: { coin: bigint | null; jpyc: bigint | null; coinu: bigint | null; gas: string } = { coin: 0n, jpyc: 0n, coinu: 0n, gas: '0x1' };
jest.mock('@/core/chain/client', () => {
  const actual = jest.requireActual('@/core/chain/client');
  const { custom, encodeAbiParameters, numberToHex } = jest.requireActual('viem');
  const { findToken: find } = jest.requireActual('@/core/tokens/registry');
  const request = async ({ method, params }: { method: string; params: { to: string }[] }) => {
    if (method === 'eth_gasPrice') return mockNode.gas;
    if (method === 'eth_getBalance') {
      if (mockNode.coin === null) throw new Error('429 Too Many Requests');
      return numberToHex(mockNode.coin);
    }
    if (method === 'eth_call') {
      const held = params[0].to.toLowerCase() === find('ethereum:JPYC').address.toLowerCase() ? mockNode.jpyc : mockNode.coinu;
      if (held === null) throw new Error('429 Too Many Requests');
      return encodeAbiParameters([{ type: 'uint256' }], [held]);
    }
    throw new Error(`not asked here: ${method}`);
  };
  return { ...actual, createChainClient: (network: unknown, extra: string[]) => actual.createChainClient(network, extra, custom({ request }, { retryCount: 0 })) };
});
jest.mock('@/wallet/networkState', () => ({ ...jest.requireActual('@/wallet/networkState'), takeNetworksNotice: () => false }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() }), useFocusEffect: () => {} }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ accounts: mockState, startBackup: jest.fn() }), getAccountsStore: () => ({ takeRenamed: () => null }) }));
jest.mock('@/wallet/txActivity', () => {
  const none: never[] = [];
  return { useActivity: () => none };
});
jest.mock('@/wallet/majorState', () => ({ useMajorBalances: () => ({ balances: null, status: 'ok', refresh: jest.fn() }), useMajorTokens: () => [] }));
jest.mock('@/wallet/sponsoredWatch', () => ({ useWaitingPayments: () => [] }));
jest.mock('@/wallet/tokenPicture', () => ({ useTokenPicture: () => null }));
jest.mock('@/components/wallet/MajorTokens', () => ({ MAJOR_COLOR: 'blue', MajorListCard: () => null, MajorTokenList: () => null }));
jest.mock('@/components/wallet/WeakPinSheet', () => ({ WeakPinSheet: () => null }));
jest.mock('@/components/wallet/BioChangedSheet', () => ({ BioChangedSheet: () => null }));
jest.mock('@/components/wallet/ActiveChangedSheet', () => ({ ActiveChangedSheet: () => null }));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/components/wallet/TokenHalo', () => ({ TokenHalo: () => null }));
jest.mock('@/components/wallet/A11yNotice', () => ({ A11yBand: () => null, A11ySheet: () => null }));
type MockCarouselProps = { items: unknown[]; index: number; onIndexChange: (n: number) => void; itemLabel: (x: unknown) => string; renderItem: (x: unknown, i: number) => React.ReactNode };
jest.mock('@/components/motion/Carousel', () => {
  const { Pressable: P, View: V } = jest.requireActual('react-native');
  return {
    ...jest.requireActual('@/components/motion/Carousel'),
    Carousel: (p: MockCarouselProps) => (
      <V>
        {p.items.map((item, i) => (
          <P key={i} accessibilityRole="button" accessibilityLabel={`page ${p.itemLabel(item)}`} onPress={() => p.onIndexChange(i)} />
        ))}
        {p.renderItem(p.items[p.index], p.index)}
      </V>
    ),
  };
});

const YEN = 10n ** 18n;
const RETRY = '更新できませんでした　もう一度';
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
  await settle();
};
const home = async () => {
  await renderWithTheme(
    <ToastProvider>
      <HomeScreen />
    </ToastProvider>,
  );
  await settle();
};
/** What the card says to a screen reader: the symbol, the amount and what is wrong with it. */
const card = (symbol: string) => String(screen.getByLabelText(new RegExp(`^${symbol} `)).props.accessibilityLabel);
const faded = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).opacity;

/** A new address for each case, so that no case starts from another's saved numbers. */
let made = 0;
beforeEach(() => {
  mockState.accounts = [mockAccount(`0x${(0xc0c000 + ++made).toString(16).padStart(40, '0')}`)];
  getSettingsStore().set('network', 'ethereum');
  Object.assign(mockNode, { coin: 2n * YEN, jpyc: 100_000n * YEN, coinu: 7n * YEN, gas: '0x1' });
});

describe('Home', () => {
  it('keeps the number from before, grey, and says so under that card only', async () => {
    await home();
    expect(card('JPYC')).toBe('JPYC 100,000');
    expect(faded('100,000')).toBeUndefined();
    expect(screen.queryByText(RETRY)).toBeNull();
    mockNode.jpyc = null;
    await screen.unmount();
    await home();
    expect(card('JPYC')).toBe('JPYC 100,000 更新できませんでした');
    expect(faded('100,000')).toBeLessThan(1);
    expect(screen.getAllByText(RETRY)).toHaveLength(1);
    // The next card was read: nothing under it.
    await press(screen.getByLabelText('page ETH'));
    expect(card('ETH')).toBe('ETH 2');
    expect(screen.queryByText(RETRY)).toBeNull();
    // Back on JPYC, もう一度 reads it again.
    await press(screen.getByLabelText('page JPYC'));
    mockNode.jpyc = 3n * YEN;
    await press(screen.getByText(RETRY));
    await waitFor(() => expect(card('JPYC')).toBe('JPYC 3'));
    expect(screen.queryByText(RETRY)).toBeNull();
  });

  it('with no number from before it is 「—」, never 0 and never still loading', async () => {
    mockNode.jpyc = null;
    await home();
    expect(card('JPYC')).toBe('JPYC — 更新できませんでした');
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getAllByText(RETRY)).toHaveLength(1);
  });

  it('the same when nothing at all could be read, under every card', async () => {
    Object.assign(mockNode, { coin: null, jpyc: null, coinu: null });
    await home();
    expect(card('JPYC')).toBe('JPYC — 更新できませんでした');
    await press(screen.getByLabelText('page ETH'));
    expect(card('ETH')).toBe('ETH — 更新できませんでした');
    expect(screen.getAllByText(RETRY)).toHaveLength(1);
  });

  it('says that the fee is short only by a balance that was read', async () => {
    // 1 wei held, and a gas price that asks for more: short.
    Object.assign(mockNode, { coin: 1n });
    await home();
    await press(screen.getByLabelText('page ETH'));
    expect(card('ETH')).toBe('ETH < 0.0001 手数料が足りません');
    await screen.unmount();
    mockNode.coin = null;
    await home();
    await press(screen.getByLabelText('page ETH'));
    expect(card('ETH')).toBe('ETH < 0.0001 更新できませんでした');
  });
});

describe("the browser's wallet sheet", () => {
  const sheet = async () => {
    await renderWithTheme(
      <ToastProvider>
        <WalletSheet
          visible
          onClose={() => {}}
          host="chat.example"
          connected={null}
          account={mockState.accounts[0] as Account}
          onSelect={() => {}}
          onConnect={async () => true}
          onDisconnect={() => 0}
          onQuit={() => {}}
          onOpenLink={() => {}}
        />
      </ToastProvider>,
    );
    await settle();
  };

  it('keeps the number from before in grey, says so once, and reads it again', async () => {
    await sheet();
    expect(faded('100,000')).toBeUndefined();
    expect(screen.queryByText(RETRY)).toBeNull();
    mockNode.jpyc = null;
    await screen.unmount();
    await sheet();
    expect(faded('100,000')).toBeLessThan(1);
    expect(faded('2')).toBeUndefined();
    expect(screen.getAllByText(RETRY)).toHaveLength(1);
    mockNode.jpyc = 3n * YEN;
    await press(screen.getByText(RETRY));
    await waitFor(() => expect(screen.getByText('3')).toBeTruthy());
    expect(screen.queryByText(RETRY)).toBeNull();
  });

  it('with no number from before it is 「—」', async () => {
    mockNode.jpyc = null;
    await sheet();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getAllByText(RETRY)).toHaveLength(1);
  });
});
