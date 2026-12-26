/**
 * 2-3 ② 金額 drawn with the real token list, settings and send draft; stand-ins for the wallet, the balances and the
 * router. The network the send goes out on is always shown (audit L29). A payment request's currency is the one the
 * screen opens with, hidden or never registered, and never another in its place (audit M15; PoC
 * docs/security/poc/tests/ts/browser/m15-hidden-token.test.tsx, expectation reversed).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { formatAmount } from '@/core/tokens/amount';
import { findToken } from '@/core/tokens/registry';
import { LANGUAGES, setLanguage, t } from '@/i18n';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { applyPaymentText } from '@/wallet/applyPayment';
import { sendDraft } from '@/wallet/sendDraft';
import { getTokenStore, NO_TOKEN_PREFS, setTokenShown } from '@/wallet/tokenState';

// Public development addresses (Hardhat/Foundry), no real funds.
const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => mockRouter }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
const mockWallet = { accounts: { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' } };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockClose = jest.fn();
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => mockClose, useEndSend: () => mockClose }));
/** Balances of the tokens shown on Home (read for Home), and what the chain says of any one contract asked on its own. */
const mockBalances: { balances: Record<string, bigint> | null; status?: string; unread?: string[] } = { balances: {} };
const mockChain: { balanceOf: Record<string, bigint>; gas: bigint | null } = { balanceOf: {}, gas: null };
jest.mock('@/wallet/chainState', () => ({
  ...jest.requireActual('@/wallet/chainState'),
  useBalances: () => mockBalances,
  useMaxFeePerGas: () => 1n,
  getClient: () => ({
    readContract: async ({ address }: { address: string }) => {
      const v = mockChain.balanceOf[address.toLowerCase()];
      if (v === undefined) throw new Error('no answer');
      return v;
    },
    // What a send is estimated at; null: no answer.
    estimateGas: async () => {
      if (mockChain.gas === null) throw new Error('no answer');
      return mockChain.gas;
    },
  }),
}));
const mockInfo: Record<string, { address: string; name: string; symbol: string; decimals: number }> = {};
jest.mock('@/core/tokens/info', () => ({ readTokenInfo: async (_client: unknown, address: string) => mockInfo[address.toLowerCase()] ?? null }));

// eslint-disable-next-line import/first
import AmountScreen from '@/app/send/amount';

const open = async () => {
  await renderWithTheme(<AmountScreen />);
  await act(async () => {});
};

beforeEach(() => {
  jest.clearAllMocks();
  getTokenStore().update(() => NO_TOKEN_PREFS);
  getSettingsStore().set('network', 'ethereum');
  sendDraft.reset();
  mockBalances.balances = { 'ethereum:JPYC': 10n ** 22n, 'ethereum:COINU': 10n ** 22n, 'ethereum:ETH': 5n * 10n ** 18n, 'base:ETH': 10n ** 18n };
  mockBalances.status = 'ok';
  mockBalances.unread = undefined;
  mockChain.balanceOf = {};
  mockChain.gas = null;
  getSettingsStore().set('feeRatios', {});
  for (const k of Object.keys(mockInfo)) delete mockInfo[k];
});

const askSwitch = async () => true;
const JPYC = findToken('ethereum:JPYC')!.address!;
const shownSymbol = () => ['JPYC', 'COINU', 'ETH'].find((s) => screen.queryByText(s)) ?? null;
/** The amount as the screen says it (not a key of the number pad). */
const amountShown = (text: string) => screen.queryAllByLabelText(text).filter((el) => el.props.accessibilityRole !== 'button').length > 0;

describe('the network is always on the amount screen (audit L29)', () => {
  it.each([
    ['ethereum', 'Ethereum', 'ethereum:JPYC'],
    ['base', 'Base', 'base:ETH'],
  ] as const)('on %s it says %s', async (id, name, tokenId) => {
    getSettingsStore().set('network', id);
    sendDraft.set({ to: SHOP, tokenId });
    await open();
    expect(screen.getByLabelText(name)).toBeTruthy();
  });
});

describe('a payment request for a hidden token (audit M15)', () => {
  const qr = `ethereum:${JPYC}@1/transfer?address=${SHOP}&uint256=1e18`;

  it.each([
    ['JPYC hidden', ['ethereum:JPYC']],
    ['JPYC and COINU hidden', ['ethereum:JPYC', 'ethereum:COINU']],
    ['nothing hidden', []],
  ])('%s: the screen opens with JPYC and 1 of it, never another currency', async (_label, hide) => {
    for (const id of hide) setTokenShown(id, false);
    mockChain.balanceOf[JPYC.toLowerCase()] = 10n ** 22n;
    expect((await applyPaymentText(qr, { askSwitch })).ok).toBe(true);
    await open();
    expect(shownSymbol()).toBe('JPYC');
    expect(amountShown('1')).toBe(true);
    expect(sendDraft.get()).toMatchObject({ tokenId: 'ethereum:JPYC', amount: 10n ** 18n });
    // Shown again only for this send: the owner's list is as it was.
    expect(getTokenStore().get().hidden).toEqual(hide);
  });

  it('moving off the asked currency empties the amount', async () => {
    setTokenShown('ethereum:JPYC', false);
    mockChain.balanceOf[JPYC.toLowerCase()] = 10n ** 22n;
    await applyPaymentText(qr, { askSwitch });
    await open();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('次の通貨'));
    });
    expect(shownSymbol()).toBe('COINU');
    expect(sendDraft.get()).toMatchObject({ tokenId: 'ethereum:COINU', amount: null });
  });

  it('a draft whose currency is not here ends the send instead of falling back to the first one', async () => {
    setTokenShown('ethereum:JPYC', false);
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:JPYC', amount: 10n ** 18n });
    await open();
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(shownSymbol()).toBeNull();
    expect(sendDraft.get().tokenId).toBe('ethereum:JPYC');
  });
});

describe('a payment request for a token that is not registered (audit M15)', () => {
  // A contract the app does not list (a public development address, no real funds).
  const OTHER = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
  const qr = (units: bigint) => `ethereum:${OTHER}@1/transfer?address=${SHOP}&uint256=${units}`;

  beforeEach(() => {
    mockInfo[OTHER.toLowerCase()] = { address: OTHER, name: 'Shop Point', symbol: 'SPT', decimals: 6 };
  });

  it('opens with it, its symbol marked as its own say, its contract named, and the amount in its units', async () => {
    mockChain.balanceOf[OTHER.toLowerCase()] = 10_000_000n;
    await applyPaymentText(qr(2_500_000n), { askSwitch });
    await open();
    expect(screen.getByText('自称「SPT」')).toBeTruthy();
    expect(screen.getByText('0x5FbD ・・ 0aa3 のトークン')).toBeTruthy();
    expect(amountShown('2.5')).toBe(true);
    expect(screen.getByText('もっている額 10')).toBeTruthy();
  });

  it('says 残高がありません with none of it, and 残高が足りません with less than asked', async () => {
    mockChain.balanceOf[OTHER.toLowerCase()] = 0n;
    await applyPaymentText(qr(2_500_000n), { askSwitch });
    await open();
    expect(screen.getByText('残高がありません')).toBeTruthy();
    await screen.unmount();

    mockChain.balanceOf[OTHER.toLowerCase()] = 1_000_000n;
    await open();
    expect(screen.getByText('残高が足りません')).toBeTruthy();
    fireEvent.press(screen.getByText('つぎへ'));
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('with enough of it, goes on without registering it', async () => {
    mockChain.balanceOf[OTHER.toLowerCase()] = 10_000_000n;
    await applyPaymentText(qr(2_500_000n), { askSwitch });
    await open();
    await act(async () => {
      fireEvent.press(screen.getByText('つぎへ'));
    });
    expect(mockRouter.push).toHaveBeenCalledWith('/send/confirm');
    expect(getTokenStore().get().custom).toEqual([]);
  });
});

describe('a request that opens in another currency than the send was begun with is said so (audit A2-L10, D127)', () => {
  const LINE = '通貨が JPYC から ETH に変わりました';

  it('begun on the JPYC card, a QR with an address only: the screen opens in ETH, as before, and says the currency changed', async () => {
    sendDraft.set({ tokenId: 'ethereum:JPYC' });
    expect((await applyPaymentText(`ethereum:${SHOP}@1`, { askSwitch })).ok).toBe(true);
    await open();
    expect(shownSymbol()).toBe('ETH');
    expect(screen.getByText(LINE)).toBeTruthy();
  });

  it('back to JPYC with the arrows: the line goes', async () => {
    sendDraft.set({ tokenId: 'ethereum:JPYC' });
    await applyPaymentText(`ethereum:${SHOP}@1`, { askSwitch });
    await open();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('前の通貨'));
    });
    expect(screen.queryByTestId('currency-switched')).toBeNull();
  });

  it('begun on the ETH card, or with no card (a typed recipient), or a JPYC request on the JPYC card: nothing said', async () => {
    for (const [begun, text] of [
      ['ethereum:ETH', `ethereum:${SHOP}@1`],
      [null, `ethereum:${SHOP}@1`],
      ['ethereum:JPYC', `ethereum:${JPYC}@1/transfer?address=${SHOP}&uint256=1e18`],
    ] as const) {
      sendDraft.reset();
      sendDraft.set({ tokenId: begun });
      await applyPaymentText(text, { askSwitch });
      expect(sendDraft.get().switched).toBeUndefined();
      const view = await renderWithTheme(<AmountScreen />);
      await act(async () => {});
      expect(screen.queryByTestId('currency-switched')).toBeNull();
      await act(async () => view.unmount());
    }
  });

  it('a request for COINU on the JPYC card names both', async () => {
    const COINU = findToken('ethereum:COINU')!.address!;
    sendDraft.set({ tokenId: 'ethereum:JPYC' });
    await applyPaymentText(`ethereum:${COINU}@1/transfer?address=${SHOP}&uint256=1e18`, { askSwitch });
    expect(sendDraft.get().switched).toEqual({ from: 'ethereum:JPYC', to: 'ethereum:COINU' });
    await open();
    expect(screen.getByText('通貨が JPYC から COINU に変わりました')).toBeTruthy();
  });
});

describe('the fee for a token send is looked at for this recipient (audit A4-M10)', () => {
  // The max fee per gas is 1 wei here, so the ETH held is the gas it can pay for.
  const goOn = async (gas: bigint | null, eth: bigint) => {
    mockChain.gas = gas;
    mockBalances.balances = { 'ethereum:JPYC': 10n ** 22n, 'ethereum:COINU': 0n, 'ethereum:ETH': eth };
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:JPYC', amount: 10n ** 18n });
    await open();
    await act(async () => {
      fireEvent.press(screen.getByText('つぎへ'));
    });
    return mockRouter.push.mock.calls.some(([to]) => to === '/send/confirm');
  };

  it('to someone who holds none after Glamsterdam: stopped here when the ETH held does not pay for it', async () => {
    // 155,087 and the headroom: 186,104. One number for every send (100,000) let this one through.
    expect(await goOn(155_087n, 150_000n)).toBe(false);
    expect(screen.getByLabelText('送れません')).toBeTruthy();
  });

  it('and goes on when it does', async () => {
    expect(await goOn(155_087n, 186_104n)).toBe(true);
  });

  it('a send that needs less than 190,000 is not stopped for want of 190,000', async () => {
    expect(await goOn(64_000n, 76_800n)).toBe(true);
  });

  it('no estimate: 190,000 is kept (audit A4, C297; it was 100,000, less than a new holder needs after Glamsterdam)', async () => {
    expect(await goOn(null, 189_999n)).toBe(false);
    await screen.unmount();
    expect(await goOn(null, 190_000n)).toBe(true);
  });

  it('at the ratio the owner chose last on this network, as the next screen signs it (audit A4, C297)', async () => {
    getSettingsStore().set('feeRatios', { ethereum: 2 });
    expect(await goOn(64_000n, 153_599n)).toBe(false);
    await screen.unmount();
    expect(await goOn(64_000n, 153_600n)).toBe(true);
  });
});

describe('the fee currency could not be read (audit A4-L38)', () => {
  const FEE = '手数料の ETH が足りません';
  const goOn = async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:JPYC', amount: 10n ** 18n });
    await open();
    await act(async () => {
      fireEvent.press(screen.getByText('つぎへ'));
    });
    return mockRouter.push.mock.calls.some(([to]) => to === '/send/confirm');
  };

  it('left out of the balances: the send is not stopped for want of a fee, and goes on to where the fee is worked out', async () => {
    mockBalances.balances = { 'ethereum:JPYC': 10n ** 22n };
    mockBalances.unread = ['ethereum:ETH'];
    expect(await goOn()).toBe(true);
    expect(screen.queryByText(FEE)).toBeNull();
  });

  it.each([
    ['its own read failed', 'ok', ['ethereum:ETH']],
    ['nothing could be read', 'stale', undefined],
  ])('a number from before says nothing of now: %s', async (_label, status, unread) => {
    mockBalances.balances = { 'ethereum:JPYC': 10n ** 22n, 'ethereum:ETH': 0n };
    Object.assign(mockBalances, { status, unread });
    expect(await goOn()).toBe(true);
    expect(screen.queryByText(FEE)).toBeNull();
  });

  it('read, and none held: stopped here, as before', async () => {
    mockBalances.balances = { 'ethereum:JPYC': 10n ** 22n, 'ethereum:ETH': 0n };
    expect(await goOn()).toBe(false);
    expect(screen.getByText(FEE)).toBeTruthy();
  });

  it('a payment request before any balance has come back: not stopped either', async () => {
    setTokenShown('ethereum:JPYC', false);
    mockChain.balanceOf[JPYC.toLowerCase()] = 10n ** 22n;
    mockBalances.balances = null;
    mockBalances.status = 'loading';
    await applyPaymentText(`ethereum:${JPYC}@1/transfer?address=${SHOP}&uint256=1e18`, { askSwitch });
    await open();
    await act(async () => {
      fireEvent.press(screen.getByText('つぎへ'));
    });
    expect(screen.queryByText(FEE)).toBeNull();
    expect(mockRouter.push).toHaveBeenCalledWith('/send/confirm');
  });
});

describe('A4-L70: a request of 1,000 and more, in every language', () => {
  afterEach(() => setLanguage('ja'));
  it.each(LANGUAGES)('%s: the amount asked for is in the draft, and つぎへ goes on with it', async (lang) => {
    setLanguage(lang);
    mockChain.balanceOf[JPYC.toLowerCase()] = 10n ** 22n;
    expect((await applyPaymentText(`ethereum:${JPYC}@1/transfer?address=${SHOP}&uint256=1234.5e18`, { askSwitch })).ok).toBe(true);
    await open();
    expect(amountShown(formatAmount(12345n * 10n ** 17n, 18))).toBe(true);
    expect(sendDraft.get().amount).toBe(12345n * 10n ** 17n);
    await act(async () => fireEvent.press(screen.getByText(t('つぎへ'))));
    expect(mockRouter.push).toHaveBeenCalledWith('/send/confirm');
    expect(sendDraft.get().amount).toBe(12345n * 10n ** 17n);
  });
});

describe('a short phone or large text: nothing of the amount is drawn over (audit A4, C268)', () => {
  type Json = { type: string; props: Record<string, unknown>; children: (Json | string)[] | null };
  const all = (n: unknown, out: Json[] = []): Json[] => {
    if (Array.isArray(n)) n.forEach((x) => all(x, out));
    else if (n && typeof n === 'object') {
      out.push(n as Json);
      all((n as Json).children, out);
    }
    return out;
  };
  const inside = (testID: string) => all(all(screen.toJSON()).find((n) => n.props.testID === testID));
  const words = (nodes: Json[]) => nodes.flatMap((n) => (n.children ?? []).filter((c): c is string => typeof c === 'string'));
  /** Hands the page its height and the parts above the keys theirs, as the phone does. */
  const lay = (page: number, top: number) =>
    act(async () => {
      const height = (h: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 332, height: h } } });
      const nodes = inside('amount-room').filter((n) => typeof n.props.onLayout === 'function');
      const slider = nodes.find((n) => n.props['aria-label'])!;
      const [scroll, amount, row] = nodes.filter((n) => n !== slider);
      (scroll.props.onLayout as (e: unknown) => void)(height(page + 18));
      (amount.props.onLayout as (e: unknown) => void)(height(top));
      (row.props.onLayout as (e: unknown) => void)(height(52));
    });
  const keyHeight = () => {
    const key = all(screen.toJSON()).find((n) => n.props.accessibilityLabel === '5' && n.props.accessibilityRole === 'button')!;
    return ([key.props.style].flat(Infinity) as { height?: number }[]).reduce((h, s) => s?.height ?? h, 0);
  };
  const HELD = 'もっている額 10,000';

  it('the network stands beside the steps, not over the amount', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:JPYC' });
    await open();
    expect(screen.getByLabelText('Ethereum')).toBeTruthy();
    expect(words(inside('amount-page'))).not.toContain('Ethereum');
  });

  it('iPhone SE: lower keys, and the page does not move', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:JPYC' });
    await open();
    expect(keyHeight()).toBe(64);
    await lay(423, 158);
    expect(keyHeight()).toBeGreaterThanOrEqual(44);
    expect(keyHeight()).toBeLessThan(64);
    expect(inside('amount-page')[0].props.scrollEnabled).toBe(false);
    expect(words(inside('amount-page'))).toContain(HELD);
  });

  it('less room still: the page scrolls, and what is held stands outside it, once', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:JPYC' });
    await open();
    await lay(344, 162);
    expect(inside('amount-page')[0].props.scrollEnabled).toBe(true);
    expect(words(inside('amount-page'))).not.toContain(HELD);
    expect(screen.getAllByText(HELD)).toHaveLength(1);
  });

  it.each([
    ['too low for the keys', 344, 162, true, false],
    ['with room for all', 423, 158, false, true],
    ['too low for the amount and two rows of keys', 119, 162, true, true],
  ])('J32: %s: whether the amount goes with what scrolls', async (_n, page, top, scrolls, goes) => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:JPYC' });
    await open();
    await lay(page, top);
    await act(async () => void fireEvent.press(screen.getAllByLabelText('7').find((el) => el.props.accessibilityRole === 'button')!));
    const shown = (testID: string) => inside(testID).some((n) => n.props.accessibilityLabel === '7' && n.props.accessibilityRole !== 'button');
    expect(inside('amount-page')[0].props.scrollEnabled).toBe(scrolls);
    expect(shown('amount-page')).toBe(goes);
    expect(shown('amount-room')).toBe(true);
  });
});
