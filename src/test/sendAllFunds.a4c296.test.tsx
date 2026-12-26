/**
 * Audit A4, C296: sending all there is of the network's own currency. The amount screen kept back 21,000 gas at 1× of
 * the price of that moment, and nothing for the L1 fee Base takes from the balance beside the gas, so 100% was turned
 * away after the swipe: nearly always on Base, every second time on Ethereum, always with a saved ratio above 1×. The
 * real amount and confirm screens, chainState, feeQuote and sendFunds over a stand-in chain; nothing leaves the test.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { getAddress, type Address } from 'viem';

import AmountScreen from '@/app/send/amount';
import ConfirmScreen from '@/app/send/confirm';
import { setClockSource } from '@/core/guard/clock';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { setFeeRatio } from '@/wallet/feeRatio';
import { sendDraft } from '@/wallet/sendDraft';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
/** Whether the amount screen is the one in view: false while the confirm screen is over it. */
const mockFocus = { on: true, listeners: new Set<() => void>() };
const setInView = (on: boolean) =>
  act(async () => {
    mockFocus.on = on;
    mockFocus.listeners.forEach((l) => l());
  });
jest.mock('expo-router', () => ({
  useIsFocused: () =>
    jest.requireActual<typeof import('react')>('react').useSyncExternalStore(
      (l) => (mockFocus.listeners.add(l), () => mockFocus.listeners.delete(l)),
      () => mockFocus.on,
    ),
  usePreventRemove: jest.fn(),
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }),
}));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('@/wallet/protectedStores', () => {
  const { createJsonStore } = jest.requireActual('@/store/jsonStore');
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const contacts = createJsonStore(memoryDriver(), 'contacts', () => []);
  return { getContactsStore: () => contacts, macOf: () => null, macHolds: () => false };
});
jest.mock('@/wallet/spending', () => ({ needsAuthNow: () => false, sentAt: () => ({ at: 0 }) }));
// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const TO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const mockWallet = { accounts: { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: ME }], activeId: 'a1' }, withSigningKey: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => true) }));
jest.mock('@/wallet/a11yGuard', () => ({ ...jest.requireActual('@/wallet/a11yGuard'), useStrictGuard: () => false }));
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => jest.fn(), useEndSend: () => jest.fn() }));
jest.mock('@/wallet/gasHistory', () => ({ useGasHistory: () => ({ samples: [], short: false }) }));

const GWEI = 10n ** 9n;
const HELD = 10n ** 16n;
const L1_FEE = 854_316_548n;
/** The chain: the base fee of now (a tip of 1 gwei), what the address holds, and the sizes the L1 fee was asked for. */
const mockChain = { base: 10n * 10n ** 9n, held: 10n ** 16n, l1: [] as bigint[], l1Fails: false };
const mockClient = {
  getFeeHistory: async () => ({ baseFeePerGas: Array(11).fill(mockChain.base), reward: Array(10).fill([10n ** 9n]), gasUsedRatio: [], oldestBlock: 1n }),
  estimateMaxPriorityFeePerGas: async () => 10n ** 9n,
  estimateFeesPerGas: async () => ({ maxFeePerGas: (mockChain.base * 12n) / 10n + 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n }),
  estimateGas: async () => 21_000n,
  getBalance: async () => mockChain.held,
  readContract: async ({ address, functionName, args }: { address: string; functionName: string; args: [bigint] }) => {
    if (address !== '0x420000000000000000000000000000000000000F' || functionName !== 'getL1FeeUpperBound' || mockChain.l1Fails) throw new Error('not asked here');
    mockChain.l1.push(args[0]);
    return 854_316_548n;
  },
};
jest.mock('@/wallet/opinions', () => ({ opinions: () => [mockClient], publicOpinions: () => [] }));
jest.mock('@/wallet/chainState', () => ({
  ...jest.requireActual('@/wallet/chainState'),
  getClient: () => mockClient,
  useMaxFeePerGas: () => (mockChain.base * 12n) / 10n + 10n ** 9n,
  useBalances: () => ({ balances: { 'base:ETH': 10n ** 16n, 'ethereum:ETH': 10n ** 16n, 'ethereum:JPYC': 0n, 'ethereum:COINU': 0n }, status: 'ok' }),
}));

/** The slider moved to the right end: the draft's amount then. */
async function all(network: 'base' | 'ethereum'): Promise<bigint> {
  getSettingsStore().set('network', network);
  sendDraft.reset();
  sendDraft.set({ to: getAddress(TO), tokenId: `${network}:ETH` });
  await renderWithTheme(<AmountScreen />);
  await act(async () => {});
  for (let i = 0; i < 12; i++) {
    await act(async () => {
      fireEvent(screen.getByLabelText('もっている額に対する割合で金額を決める'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    });
  }
  expect(screen.getByText('100%')).toBeTruthy();
  await screen.unmount();
  return sendDraft.get().amount!;
}
const confirm = async () => {
  await renderWithTheme(<ConfirmScreen />);
  await act(async () => {});
  return !screen.queryByTestId('short-line');
};
/** 21,000 gas at the most it is signed with. */
const most = (ratio = 1000n) => (21_000n * ((((mockChain.base * 12n) / 10n + GWEI) * ratio) / 1000n));

beforeEach(() => {
  mockFocus.on = true;
  getTokenStore().update(() => NO_TOKEN_PREFS);
  getSettingsStore().set('feeRatios', {});
  Object.assign(mockChain, { base: 10n * GWEI, held: HELD, l1: [], l1Fails: false });
});

describe('all there is (audit A4, C296)', () => {
  it('left open for minutes, the price a little up: goes with the fee shown and kept back for it (audits A4-J194, A4-J195)', async () => {
    let ms = 1_000_000;
    setClockSource({ wall: () => 0, mono: () => ({ boot: 'a', ms }) });
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
    try {
      const amount = await all('ethereum');
      // Exactly the fee of now is left beside it.
      mockChain.held = amount + most();
      expect(await confirm()).toBe(true);
      mockChain.base = (mockChain.base * 105n) / 100n;
      ms += 65_000;
      await act(async () => {
        jest.advanceTimersByTime(5_000);
      });
      await act(async () => {});
      expect(screen.queryByTestId('short-line')).toBeNull();
      expect(screen.getByLabelText('スワイプで送る')).toHaveProp('aria-disabled', false);
      // Up past what that fee pays for: now it is said.
      mockChain.base *= 2n;
      ms += 65_000;
      await act(async () => {
        jest.advanceTimersByTime(5_000);
      });
      await act(async () => {});
      expect(screen.getByTestId('short-line')).toBeTruthy();
    } finally {
      jest.useRealTimers();
      setClockSource(null);
    }
  });

  it('on Base the L1 fee is kept back too, and the confirm screen takes it', async () => {
    const amount = await all('base');
    expect(HELD - amount).toBe(((most() + L1_FEE) * 120n) / 100n);
    expect(amount + most() + L1_FEE).toBeLessThanOrEqual(HELD);
    expect(await confirm()).toBe(true);
  });

  it('on Ethereum: at the saved ratio, and enough also when the price goes up a block’s worth before the confirm screen', async () => {
    getSettingsStore().set('feeRatios', { ethereum: 1.5 });
    const amount = await all('ethereum');
    expect(HELD - amount).toBe((most(1500n) * 120n) / 100n);
    expect(mockChain.l1).toEqual([]);
    mockChain.base = (mockChain.base * 1125n) / 1000n;
    expect(await confirm()).toBe(true);
  });

  it('more than there is with the fee: said before the swipe, which does not send', async () => {
    const amount = await all('ethereum');
    sendDraft.set({ amount: amount + most() });
    expect(await confirm()).toBe(false);
    expect(screen.getByText('手数料をふくめると、残高が足りません。')).toBeTruthy();
    expect(screen.getByLabelText('スワイプで送る')).toHaveProp('aria-disabled', true);
  });

  it('a token, with less of the fee’s currency than the fee: said so in its name; a balance that cannot be read says nothing', async () => {
    getSettingsStore().set('network', 'ethereum');
    sendDraft.reset();
    sendDraft.set({ to: getAddress(TO), tokenId: 'ethereum:JPYC', amount: 10n ** 18n });
    mockChain.held = 1n;
    expect(await confirm()).toBe(false);
    expect(screen.getByText('手数料の ETH が足りません')).toBeTruthy();
    await screen.unmount();
    mockChain.held = -1n;
    expect(await confirm()).toBe(true);
  });

  it('the L1 fee cannot be read: the send goes on without it', async () => {
    mockChain.l1Fails = true;
    expect(HELD - (await all('base'))).toBe((most() * 120n) / 100n);
    expect(await confirm()).toBe(true);
  });
});

describe('J28: back from the confirm screen, where the fee was raised', () => {
  const step = async (actionName: 'increment' | 'decrement', times = 1) => {
    for (let i = 0; i < times; i++)
      await act(async () => {
        fireEvent(screen.getByLabelText('もっている額に対する割合で金額を決める'), 'accessibilityAction', { nativeEvent: { actionName } });
      });
  };
  const open = async () => {
    getSettingsStore().set('network', 'ethereum');
    sendDraft.reset();
    sendDraft.set({ to: getAddress(TO), tokenId: 'ethereum:ETH' });
    await renderWithTheme(<AmountScreen />);
    await act(async () => {});
  };
  const kept = () => HELD - sendDraft.get().amount!;
  const at = (ratio: bigint) => (most(ratio) * 120n) / 100n;

  it('all there is stays all, at the new ratio; never while the confirm screen is over it', async () => {
    await open();
    await step('increment', 12);
    expect(kept()).toBe(at(1000n));
    await setInView(false);
    await act(async () => setFeeRatio('ethereum', 2));
    expect(kept()).toBe(at(1000n));
    await setInView(true);
    expect(kept()).toBe(at(2000n));
    expect(screen.getByText('100%')).toBeTruthy();
    await screen.unmount();
    expect(await confirm()).toBe(true);
  });

  it('A4-I185: opened anew from the recipient after the price went up, all there is is still all', async () => {
    await open();
    await step('increment', 12);
    expect(kept()).toBe(at(1000n));
    // Back at 送り先: the amount screen is gone, the draft is not.
    await screen.unmount();
    await act(async () => setFeeRatio('ethereum', 2));
    await renderWithTheme(<AmountScreen />);
    await act(async () => {});
    expect(screen.getByText('100%')).toBeTruthy();
    expect(screen.queryByText(/足りません/)).toBeNull();
    expect(kept()).toBe(at(2000n));
    // Less than all, chosen then, is less than all when it is opened again.
    await step('decrement');
    const less = sendDraft.get().amount;
    expect(sendDraft.get().all).toBeUndefined();
    await screen.unmount();
    await act(async () => setFeeRatio('ethereum', 1));
    await renderWithTheme(<AmountScreen />);
    await act(async () => {});
    expect(sendDraft.get().amount).toBe(less);
    await screen.unmount();
  });

  it('any other amount stands as it was, and the slider reaches the new end', async () => {
    await open();
    await step('increment', 5);
    const half = sendDraft.get().amount;
    await setInView(false);
    await act(async () => setFeeRatio('ethereum', 2));
    await setInView(true);
    expect(sendDraft.get().amount).toBe(half);
    await step('increment', 7);
    expect(kept()).toBe(at(2000n));
    await screen.unmount();
  });
});
