/**
 * A2-L53 (docs/security/AUDIT_2026-12-11.md), from its PoC F06-07-code (networkChangeUnderSend). The send screens stay
 * mounted, and keep drawing, while the browser is over them (見る → 履歴 → an explorer link, or a site's notice), and
 * there the wallet can move to another network (a site's wallet_switchEthereumChain, web.tsx, or the browser's wallet
 * sheet). The amount screen wrote the token at the same place in the new network's list into the draft, with the typed
 * number read in that token's decimals, and the confirm screen let it be sent: 1000 COINU on Ethereum became 1000 POL
 * on Polygon. Now the amount screen never puts another currency in the draft's place, so the confirm screen has nothing
 * it may send (audit L29), and coming back to the send screens ends the send (audit L9's close). A network switched back
 * meanwhile keeps the send, and a payment request for another network, which switches the network and writes the draft
 * together, is never closed.
 *
 * The real send layout, amount and confirm screens, send draft, token lists, settings and useCloseSend; stand-ins for
 * the router, the wallet, the chain and the sending. The real router cannot be loaded under this Jest config, so its
 * useFocusEffect is stood in for: run as it is given while the send screens have the focus, and again on coming back.
 */
import { act, screen } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import { customNetwork, setCustomNetworks, type NetworkId } from '@/core/chain/networks';
import type { Contact } from '@/core/contacts/contacts';
import { parseHistory, type SendRecord } from '@/core/history/history';
import { customToken, findToken } from '@/core/tokens/registry';
import { createJsonStore } from '@/store/jsonStore';
import { getSettingsStore } from '@/store/settings';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { applyPaymentText } from '@/wallet/applyPayment';
import { sendDraft, type SendDraft } from '@/wallet/sendDraft';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

// Public development addresses (Hardhat/Foundry), no real funds.
const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
/** A contract the app does not list. */
const OTHER = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const HASH = `0x${'ab'.repeat(32)}` as Hex;

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
/**
 * Whether the send screens have the focus (not while the history, the browser or the scanner is over them), and the
 * last effect the layout gave useFocusEffect. As expo-router's: run as it is given while focused, and on coming back.
 */
const mockFocus: { on: boolean; effect: (() => void) | null } = { on: true, effect: null };
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    Stack: () => null,
    useRouter: () => mockRouter,
    useIsFocused: () => mockFocus.on,
    usePreventRemove: () => {},
    useFocusEffect: (effect: () => void) => {
      mockFocus.effect = effect;
      useEffect(() => {
        if (mockFocus.on) effect();
      }, [effect]);
    },
  };
});
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver: memory } = jest.requireActual('@/store/settings/drivers');
  const driver = memory();
  return { driverPersists: () => false, appDriver: () => driver };
});
const mockWallet = {
  accounts: { wallets: [], accounts: [{ id: 'a1', name: 'アドレス 1', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' },
  withSigningKey: jest.fn(),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet, getAccountsStore: () => ({ get: () => mockWallet.accounts, subscribe: () => () => {} }) }));
const mockAuthorize = jest.fn(async (_q: string, _a?: unknown, _o?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/wallet/a11yGuard', () => ({ ...jest.requireActual('@/wallet/a11yGuard'), useStrictGuard: () => false }));
jest.mock('@/wallet/rpcTrust', () => ({ useRpcDisagreed: () => false }));
jest.mock('@/components/wallet/RpcBadge', () => ({ RpcBadge: () => null }));
jest.mock('@/wallet/feeQuote', () => ({ ...jest.requireActual('@/wallet/feeQuote'), guardedQuote: async () => ({ gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 21000n, likelyFee: 21000n }) }));
const mockStores = {
  history: null as unknown as ReturnType<typeof createJsonStore<SendRecord[]>>,
  contacts: null as unknown as ReturnType<typeof createJsonStore<Contact[]>>,
};
const mockBalances = {
  balances: { 'ethereum:JPYC': 10n ** 24n, 'ethereum:COINU': 10n ** 24n, 'ethereum:ETH': 10n ** 21n, 'polygon:JPYC': 10n ** 24n, 'polygon:POL': 10n ** 22n, 'base:ETH': 10n ** 19n } as Record<string, bigint>,
};
jest.mock('@/wallet/chainState', () => ({
  ...jest.requireActual('@/wallet/chainState'),
  getClient: () => ({ readContract: async () => 0n }),
  getHistoryStore: () => mockStores.history,
  useBalances: () => mockBalances,
  useMaxFeePerGas: () => 1n,
}));
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => mockStores.contacts }));
// Default settings: the amount is 0 for every token, so every send asks.
jest.mock('@/wallet/spending', () => ({ needsAuthNow: () => true, sentAt: () => ({ at: 1 }) }));
const mockSendNow = jest.fn();
jest.mock('@/wallet/txActivity', () => ({ sendNow: (...a: unknown[]) => mockSendNow(...a), useActivity: () => [] }));
jest.mock('@/wallet/outcome', () => ({ waitAndSettle: async () => 'confirmed' }));
jest.mock('@/core/tokens/info', () => ({ readTokenInfo: async () => null }));

// eslint-disable-next-line import/first
import SendLayout from '@/app/send/_layout';
// eslint-disable-next-line import/first
import AmountScreen from '@/app/send/amount';
// eslint-disable-next-line import/first
import ConfirmScreen from '@/app/send/confirm';

beforeEach(() => {
  jest.clearAllMocks();
  mockFocus.on = true;
  mockFocus.effect = null;
  mockStores.history = createJsonStore(memoryDriver(), 'history.v1', parseHistory);
  mockStores.contacts = createJsonStore(memoryDriver(), 'contacts', () => [] as Contact[]);
  // SHOP was paid before (an ordinary known shop).
  mockStores.history.update(() => [{ hash: `0x${'cd'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: ME, to: SHOP, amount: '1', at: 1, status: 'confirmed' }]);
  getTokenStore().update(() => NO_TOKEN_PREFS);
  getSettingsStore().set('network', 'ethereum');
  sendDraft.reset();
  mockSendNow.mockImplementation(async (p: { record: (h: Hex) => void }) => {
    p.record(HASH);
    return { id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome: 'accepted', errors: [] };
  });
});

/** amount → confirm under the send layout, as the stack has them while 見る → 履歴 → /web sit above. */
const openSend = async (draft: Partial<SendDraft>) => {
  sendDraft.set(draft);
  await renderWithTheme(
    <>
      <SendLayout />
      <AmountScreen />
      <ConfirmScreen />
    </>,
  );
  await act(async () => {});
};
/** The history, the browser or the scanner over the send screens: they keep drawing, without the focus. */
const leave = () => {
  mockFocus.on = false;
};
/** web.tsx setNetwork(to.id) after the switch-chain sheet's yes (the browser's wallet sheet does the same). */
const switchTo = async (id: NetworkId) => {
  await act(async () => {
    getSettingsStore().set('network', id);
  });
  await act(async () => {});
};
/** Back to the send screens: the router runs the layout's focus effect again. */
const comeBack = async () => {
  await act(async () => {
    mockFocus.on = true;
    mockFocus.effect?.();
  });
  await act(async () => {});
};
const swipe = () => screen.queryByLabelText('スワイプで送る');
type SendArg = { networkId: string; tx: { to: Address; value: bigint; data?: Hex } };

describe('the wallet moved to another network while the browser was over the send screens (audit A2-L53)', () => {
  it.each([
    ['1000 COINU on Ethereum, the wallet moved to Polygon (it became 1000 POL)', 'ethereum:COINU', 1000n * 10n ** 18n, 'polygon'],
    ["5000 JPYC on Ethereum, the wallet moved to Polygon (it became Polygon's JPYC)", 'ethereum:JPYC', 5000n * 10n ** 18n, 'polygon'],
    ['2 JPYC on Ethereum, the wallet moved to Base (it became 2 ETH)', 'ethereum:JPYC', 2n * 10n ** 18n, 'base'],
  ] as const)('%s: the draft keeps its currency, nothing can be sent, and coming back ends the send', async (_label, tokenId, amount, to) => {
    await openSend({ to: SHOP, tokenId, amount });
    expect(swipe()).toBeTruthy();
    leave();
    await switchTo(to);
    // Never another currency in its place (audit M15), so the confirm screen has nothing it may send (audit L29).
    expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId, amount });
    expect(swipe()).toBeNull();
    // Nothing is closed under the browser.
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    await comeBack();
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');
    expect(sendDraft.get()).toMatchObject({ to: null, tokenId: null, amount: null });
    expect(mockSendNow).not.toHaveBeenCalled();
  });

  it('a requested token the owner has not registered: the same, and the draft is left for the register question (audit M15)', async () => {
    const token = customToken('ethereum', OTHER, 'SPT', 6, { noImage: true });
    await openSend({ to: SHOP, tokenId: token.id, amount: 2_500_000n, requested: true, asked: { token, registered: false } });
    expect(swipe()).toBeTruthy();
    leave();
    await switchTo('polygon');
    expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId: token.id, amount: 2_500_000n });
    expect(swipe()).toBeNull();
    await comeBack();
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');
    // The layout asks whether to register it as the screens go, and clears the draft then (sendLayout.test).
    expect(sendDraft.get().asked?.token.id).toBe(token.id);
    expect(mockSendNow).not.toHaveBeenCalled();
  });

  describe('begun from the amount screen (a notice opened the browser over it, no confirm screen on top)', () => {
    const openAmount = async () => {
      sendDraft.set({ to: SHOP, tokenId: 'ethereum:COINU', amount: 1000n * 10n ** 18n });
      await renderWithTheme(
        <>
          <SendLayout />
          <AmountScreen />
        </>,
      );
      await act(async () => {});
    };
    const title = () => screen.queryByText('いくら送りますか？');

    it('stays blank while the send ends: never drawn for a moment in the new network’s currency', async () => {
      await openAmount();
      expect(title()).toBeTruthy();
      leave();
      await switchTo('polygon');
      expect(title()).toBeNull();
      await comeBack();
      expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');
      expect(sendDraft.get()).toMatchObject({ to: null, tokenId: null, amount: null });
      // Still mounted as the send screens slide away: the draft is empty now, and the screen stays blank.
      expect(title()).toBeNull();
      expect(screen.queryByText('POL')).toBeNull();
    });

    describe("an added network's own currency (tokensFor makes it; findAnyToken does not know it): cross-lane review", () => {
      const ARBITRUM = customNetwork({ chainId: 42161, name: 'Arbitrum', rpc: 'https://rpc.example.invalid', symbol: 'ETH', explorer: null });
      const OPTIMISM = customNetwork({ chainId: 10, name: 'Optimism', rpc: 'https://rpc2.example.invalid', symbol: 'ETH', explorer: null });
      const openOwn = async () => {
        await switchTo(ARBITRUM.id);
        sendDraft.set({ to: SHOP, tokenId: 'custom:42161:ETH', amount: 10n ** 17n });
        await renderWithTheme(
          <>
            <SendLayout />
            <AmountScreen />
          </>,
        );
        await act(async () => {});
      };
      beforeEach(() => setCustomNetworks([ARBITRUM, OPTIMISM]));
      afterEach(() => setCustomNetworks([]));

      it.each([
        ['to Ethereum', 'ethereum'],
        ['to another added network', OPTIMISM.id],
      ] as const)('moved %s: blank while away, and coming back ends the send (it stayed blank for good)', async (_label, to) => {
        await openOwn();
        expect(title()).toBeTruthy();
        leave();
        await switchTo(to);
        expect(title()).toBeNull();
        expect(mockRouter.dismissTo).not.toHaveBeenCalled();
        await comeBack();
        expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');
        expect(sendDraft.get()).toMatchObject({ to: null, tokenId: null, amount: null });
      });

      it('switched back before coming back: drawn again, and the send is kept', async () => {
        await openOwn();
        leave();
        await switchTo('ethereum');
        await switchTo(ARBITRUM.id);
        expect(title()).toBeTruthy();
        await comeBack();
        expect(mockRouter.dismissTo).not.toHaveBeenCalled();
        expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId: 'custom:42161:ETH', amount: 10n ** 17n });
      });

      it('never ended while its own network is on', async () => {
        await openOwn();
        await comeBack();
        expect(mockRouter.dismissTo).not.toHaveBeenCalled();
      });
    });

    it('switched back before coming back: drawn again in its own currency, and the send is kept', async () => {
      await openAmount();
      leave();
      await switchTo('polygon');
      expect(title()).toBeNull();
      await switchTo('ethereum');
      expect(title()).toBeTruthy();
      expect(screen.getAllByText('COINU').length).toBeGreaterThan(0);
      await comeBack();
      expect(mockRouter.dismissTo).not.toHaveBeenCalled();
      expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId: 'ethereum:COINU', amount: 1000n * 10n ** 18n });
    });
  });

  it('switched back before coming back: the send is kept, and goes out on Ethereum as it was', async () => {
    await openSend({ to: SHOP, tokenId: 'ethereum:JPYC', amount: 5000n * 10n ** 18n });
    leave();
    await switchTo('polygon');
    await switchTo('ethereum');
    await comeBack();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId: 'ethereum:JPYC', amount: 5000n * 10n ** 18n });
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize.mock.calls[0][0]).toBe('5,000 JPYC を送金します。');
    const arg = mockSendNow.mock.calls[0][0] as SendArg;
    expect(arg.networkId).toBe('ethereum');
    expect(arg.tx.to.toLowerCase()).toBe(findToken('ethereum:JPYC')!.address!.toLowerCase());
  });
});

describe('a payment request for another network switches the network and writes the draft together: never closed', () => {
  const REQUEST = `ethereum:${SHOP}@137?value=1000`;
  const askSwitch = async () => true;
  /** Home's 送る: a new send, from the currency whose card is showing. */
  const startFromHome = () => {
    sendDraft.reset();
    sendDraft.set({ tokenId: 'ethereum:JPYC' });
  };
  const paid = async () => {
    await act(async () => {
      expect((await applyPaymentText(REQUEST, { askSwitch })).ok).toBe(true);
    });
  };

  it('pasted on 送り先, where the send screens have the focus', async () => {
    startFromHome();
    await renderWithTheme(<SendLayout />);
    await paid();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId: 'polygon:POL', amount: 1000n });
  });

  it('read with the QR from Home, the send screens opened after it', async () => {
    startFromHome();
    await paid();
    await renderWithTheme(
      <>
        <SendLayout />
        <AmountScreen />
      </>,
    );
    await act(async () => {});
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId: 'polygon:POL', amount: 1000n });
    expect(screen.getAllByText('POL').length).toBeGreaterThan(0);
  });

  it('read with the QR from 送り先, the scanner over the send screens', async () => {
    startFromHome();
    await renderWithTheme(<SendLayout />);
    leave();
    await paid();
    await comeBack();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId: 'polygon:POL', amount: 1000n });
  });
});
