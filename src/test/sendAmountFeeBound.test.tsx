/**
 * A2-L18, round 6: the send amount screen keeps the fee back from the coin (useMaxFeePerGas: viem's estimateFeesPerGas,
 * the tip added to 1.2 × the latest block's base fee) and sets the slider's right end and 足りません by what is left.
 * viem took whatever the node answered: a base fee of '-' and 40,000 nines gave a max fee below 0, so the max was more
 * than the balance (40,005 digits, and the slider's amounts with it); a fee of 100,000 digits kept everything back. A
 * fee no chain can charge is now a read that failed: the screen is what it is when the fee read throws (the whole
 * balance; the fee is looked at again on the next screen). Honest fees are kept back as before. The real AmountScreen,
 * useMaxFeePerGas and getClient, with viem's own client over a stand-in transport (the node's raw text); only the
 * balances are stood in for.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { maxUint256, numberToHex, type Address } from 'viem';

import { amountAt, formatAmount, sliderStep, toDecimalString } from '@/core/tokens/amount';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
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
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() }),
}));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const TO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const mockWallet = { accounts: { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: ME }], activeId: 'a1' } };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => jest.fn(), useEndSend: () => jest.fn() }));
// Only the balances are stood in for: useMaxFeePerGas and getClient are the real ones.
const mockBalances = { balances: { 'ethereum:JPYC': 0n, 'ethereum:COINU': 0n, 'ethereum:ETH': 5n * 10n ** 18n } };
jest.mock('@/wallet/chainState', () => ({ ...jest.requireActual('@/wallet/chainState'), useBalances: () => mockBalances }));
/** The latest block's base fee and the tip the node suggests, as raw text ('throws': the read fails). */
const mockNode: { base: string; tip: string; gas: string } = { base: '0x0', tip: '0x0', gas: 'throws' };
jest.mock('@/core/chain/client', () => {
  const actual = jest.requireActual('@/core/chain/client');
  const { custom } = jest.requireActual('viem');
  const said = (v: string) => {
    if (v === 'throws') throw new Error('timeout');
    return v;
  };
  const request = async ({ method }: { method: string }) => {
    if (method === 'eth_maxPriorityFeePerGas') return said(mockNode.tip);
    // What a plain send to the recipient needs (audit A2-L5, D131); 'throws' as before (no answer: 21,000).
    if (method === 'eth_estimateGas') return said(mockNode.gas);
    if (method === 'eth_getBlockByNumber') {
      const zero = `0x${'00'.repeat(32)}`;
      return {
        number: '0x64', hash: `0x${'11'.repeat(32)}`, parentHash: `0x${'22'.repeat(32)}`, baseFeePerGas: said(mockNode.base), gasLimit: '0x1c9c380', gasUsed: '0x0',
        timestamp: '0x6000', transactions: [], difficulty: '0x0', extraData: '0x', logsBloom: `0x${'00'.repeat(256)}`, miner: `0x${'00'.repeat(20)}`, mixHash: zero,
        nonce: '0x0000000000000000', receiptsRoot: zero, sha3Uncles: zero, size: '0x0', stateRoot: zero, totalDifficulty: '0x0', transactionsRoot: zero, uncles: [],
      };
    }
    throw new Error(`Not asked here: ${method}`);
  };
  return { ...actual, createChainClient: (network: unknown, extra: string[]) => actual.createChainClient(network, extra, custom({ request }, { retryCount: 0 })) };
});

// eslint-disable-next-line import/first
import AmountScreen from '@/app/send/amount';

const GWEI = 10n ** 9n;
const ETH = 10n ** 18n;
const HELD = 5n * ETH;
const hex = (v: bigint) => numberToHex(v);

const key = (label: string) => screen.getAllByLabelText(label).find((el) => el.props.accessibilityRole === 'button')!;
/** The amount as the screen draws it (not a key of the number pad). */
const amountShown = () => screen.getAllByLabelText(/^[\d.,]+$/).find((el) => el.props.accessibilityRole !== 'button')?.props.accessibilityLabel ?? null;

/**
 * The ETH send screen over a node that says `base` and `tip`: the amount the slider gives a tenth of the way along, and
 * what the screen says of 9 ETH typed (more than the 5 held).
 */
async function amountScreen(base: string, tip: string) {
  Object.assign(mockNode, { base, tip });
  sendDraft.reset();
  sendDraft.set({ to: TO, tokenId: 'ethereum:ETH' });
  await renderWithTheme(<AmountScreen />);
  // useMaxFeePerGas reads the fee on arrival.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  await act(async () => {
    fireEvent(screen.getByLabelText('もっている額に対する割合で金額を決める'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  });
  const tenth = amountShown();
  while (amountShown() !== '0') {
    await act(async () => {
      fireEvent.press(key('1文字消す'));
    });
  }
  await act(async () => {
    fireEvent.press(key('9'));
  });
  const nine = screen.getByText(/^(足りません|もっている額)/).props.children as string;
  await screen.unmount();
  return { tenth, nine };
}

/** What the screen shows when `fee` per gas is kept back for `gas` (21,000 for an address without code), and 20 % for a price that goes up (audit A4, C296). */
function keptBack(fee: bigint, gas = 21_000n) {
  const kept = (gas * fee * 120n) / 100n;
  const max = HELD > kept ? HELD - kept : 0n;
  const tenth = amountAt(0.1, max, max ? sliderStep(max, 18) : 1n);
  return { tenth: tenth === 0n ? '0' : toDecimalString(tenth, 18), nine: `足りません（のこり ${formatAmount(max, 18, 6)}）` };
}

beforeEach(() => {
  mockNode.gas = 'throws';
  getTokenStore().update(() => NO_TOKEN_PREFS);
  getSettingsStore().set('network', 'ethereum');
});

describe('A2-L18 round 6: a fee no chain can charge is a read that failed on the send amount screen', () => {
  it('when the fee read throws, the whole balance is the max', async () => {
    expect(await amountScreen('throws', hex(GWEI))).toEqual({ tenth: '0.5', nine: '足りません（のこり 5）' });
  });

  it.each([
    ["a base fee of '-' and 40,000 nines", `-${'9'.repeat(40_000)}`, hex(GWEI)],
    ['a base fee of -5 under a tip of 1 gwei', '-5', hex(GWEI)],
    ['a tip of -5', hex(GWEI), '-5'],
    ['a base fee of 100,000 hex digits', `0x${'f'.repeat(100_000)}`, hex(GWEI)],
    ['a max fee of 2^256', '0x0', hex(2n ** 256n)],
  ])('%s: the slider and 足りません are as when the read throws', async (_label, base, tip) => {
    const failed = await amountScreen('throws', hex(GWEI));
    expect(await amountScreen(base, tip)).toEqual(failed);
  });

  it.each([
    ['0', '0x0', '0x0', 0n],
    ['1 gwei and a tip of 1 gwei', hex(GWEI), hex(GWEI), 2_200_000_000n],
    ['a large one (all of the balance kept back)', hex(10n ** 70n), hex(GWEI), 12n * 10n ** 69n + GWEI],
    ['the most a uint256 holds (all of it tip)', '0x0', hex(maxUint256), maxUint256],
  ])('%s: kept back as before', async (_label, base, tip, fee) => {
    expect(await amountScreen(base, tip)).toEqual(keptBack(fee));
  });
});

describe('A2-L5, D131: the amount screen keeps back the fee the recipient needs', () => {
  const FEE = 2_200_000_000n;

  it('a contract wallet or an EIP-7702 account (35,000 gas): 42,000 gas kept back (35,000 and 20%), so the most is what the confirm screen can send', async () => {
    mockNode.gas = hex(35_000n);
    expect(await amountScreen(hex(GWEI), hex(GWEI))).toEqual(keptBack(FEE, 42_000n));
  });

  it('an address without code (21,000): as before', async () => {
    mockNode.gas = hex(21_000n);
    expect(await amountScreen(hex(GWEI), hex(GWEI))).toEqual(keptBack(FEE));
  });

  it('no estimate (the call would be turned back, or no answer): 21,000, as before', async () => {
    expect(await amountScreen(hex(GWEI), hex(GWEI))).toEqual(keptBack(FEE));
  });
});

describe('J28: the price is read again when the amount screen comes back into view', () => {
  const wait = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

  it('a price that went up under the confirm screen: all there is follows it', async () => {
    Object.assign(mockNode, { base: hex(GWEI), tip: hex(GWEI) });
    sendDraft.reset();
    sendDraft.set({ to: TO, tokenId: 'ethereum:ETH' });
    await renderWithTheme(<AmountScreen />);
    await wait();
    for (let i = 0; i < 12; i++)
      await act(async () => {
        fireEvent(screen.getByLabelText('もっている額に対する割合で金額を決める'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
      });
    const kept = () => HELD - sendDraft.get().amount!;
    expect(kept()).toBe((21_000n * 2_200_000_000n * 120n) / 100n);
    mockNode.base = hex(10n * GWEI);
    await setInView(false);
    await wait();
    expect(kept()).toBe((21_000n * 2_200_000_000n * 120n) / 100n);
    await setInView(true);
    await wait();
    expect(kept()).toBe((21_000n * 13_000_000_000n * 120n) / 100n);
    await screen.unmount();
  });
});
