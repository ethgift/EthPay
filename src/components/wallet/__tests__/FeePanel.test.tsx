/**
 * The fee sheet (audit M12, the owner's shape): three ratios and a slider, every choice a ratio of the current price;
 * the fee it will likely cost; the chosen ratio is the network's default next time (held to 0.5–2× when read); and
 * a site's sheet approves at the ratio its row shows.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { ARM_MS, RequestSheet, type SheetRequest } from '@/components/browser/RequestSheet';
import { priced } from '@/core/chain/feeGuard';
import type { FeeQuote } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { feeRatioFor, setFeeRatio } from '@/wallet/feeRatio';
import { resetPrices } from '@/wallet/prices';

import { CurrencySheet } from '../CurrencySheet';

import { FeePanel, levelWords } from '../FeePanel';
import { FeeRow } from '../FeeRow';

jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
// Ethereum mainnet as the app's own RPC answers it: $2,000 an ETH, ¥1 = $0.0065, €1 = $1.08, all fresh.
jest.mock('@/wallet/chainState', () => {
  const { FEEDS } = jest.requireActual('@/core/chain/priceFeeds');
  const answers: Record<string, bigint> = { [FEEDS.ethUsd.address]: 200_000_000_000n, [FEEDS.jpyUsd.address]: 650_000n, [FEEDS.eurUsd.address]: 108_000_000n };
  const now = () => BigInt(Math.floor(Date.now() / 1000));
  const client = {
    getBlock: async () => ({ timestamp: now() }),
    readContract: async ({ address }: { address: string }) => [1n, answers[address], now() - 60n, now() - 60n, 1n],
  };
  return { getClient: () => client };
});
// No public RPC beside it (audit A2-L34): the prices are used as the RPC above gives them, and nothing is fetched.
jest.mock('@/wallet/opinions', () => ({ opinions: () => [], publicOpinions: () => [] }));
// The 30 days of gas prices: set per test.
const mockHistory = { samples: [] as { t: number; n: number; base: number; tip: number | null }[], short: false };
jest.mock('@/wallet/gasHistory', () => ({ useGasHistory: () => mockHistory }));

const GWEI = 10n ** 9n;
/** 1× of a market of base fee 10 gwei and tip 1 gwei, for 100,000 gas. */
const quote: FeeQuote = priced({ gas: 100_000n, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, maxFee: 0n, likelyFee: 0n, market: { baseFee: 10n * GWEI, tip: 1n * GWEI, tipCap: 2n * GWEI } }, 1);
const ethereum = NETWORKS.ethereum;

/** 30 days of hourly prices from 1 to 720 gwei (base fee, no tip). */
function thirtyDays() {
  const now = Math.floor(Date.now() / 1000);
  return Array.from({ length: 720 }, (_, i) => ({ t: now - i * 3600 - 60, n: 1000 - i, base: (i + 1) * 1e9, tip: 0 }));
}

beforeEach(() => {
  mockHistory.samples = [];
  mockHistory.short = false;
  getSettingsStore().set('feeRatios', {});
  getSettingsStore().set('displayCurrency', 'jpy');
  resetPrices();
});

describe('FeePanel', () => {
  it('標準 is the price of now; 安価 and 高価 are 0.8× and 1.5×; the fee is the likely cost; under and over 1× say what happens', async () => {
    const onDone = jest.fn();
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={1} onDone={onDone} />);
    expect(screen.getByText('ガス価格 11 gwei（いまの 1 倍）')).toBeTruthy();
    expect(screen.getByTestId('fee-amount').props.children.join('')).toBe('約 0.0011 ETH');
    expect(screen.queryByText('値段が下がるまで待つことがあります')).toBeNull();
    expect(screen.queryByText(/多くても/)).toBeNull();

    await act(async () => fireEvent.press(screen.getByRole('radio', { name: '安価（遅い）' })));
    expect(screen.getByText('ガス価格 8.8 gwei（いまの 0.8 倍）')).toBeTruthy();
    // 0.8 × (1.2 × 10 + 1) gwei = 10.4 gwei, under the price of now: it waits for it.
    expect(screen.getByTestId('fee-amount').props.children.join('')).toBe('約 0.00104 ETH');
    expect(screen.getByText('値段が下がるまで待つことがあります')).toBeTruthy();

    await act(async () => fireEvent.press(screen.getByRole('radio', { name: '高価（速い）' })));
    expect(screen.getByText('ガス価格 16.5 gwei（いまの 1.5 倍）')).toBeTruthy();
    // The likely cost: base fee 10 + a tip of 1.5 gwei.
    expect(screen.getByTestId('fee-amount').props.children.join('')).toBe('約 0.00115 ETH');
    expect(screen.getByText('値段が上がっても、すぐに入ります')).toBeTruthy();

    await act(async () => fireEvent.press(screen.getByText('この手数料にする')));
    expect(onDone).toHaveBeenCalledWith(1.5);
  });

  it('near 1× it only may wait: the cap still covers the price of now (D12, audit A4-I78)', async () => {
    const { baseFee, tip } = quote.market!;
    expect(priced(quote, 0.9).maxFeePerGas).toBeGreaterThan(baseFee + tip);
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={0.9} onDone={jest.fn()} />);
    expect(screen.getByText('値段が下がるまで待つことがあります')).toBeTruthy();
  });

  it('the slider is a log scale from 0.5× to 2×, its middle 1×', async () => {
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={1} onDone={() => {}} />);
    const slider = screen.getByLabelText('いまのガス価格に対する倍率');
    expect(slider.props['aria-valuenow']).toBe(50);
    await act(async () => fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } }));
    // 0.5 × 4^0.4 ≈ 0.87 → 0.85.
    expect(screen.getByText(/いまの 0\.85 倍/)).toBeTruthy();
  });

  it('the meter says where the price of now sits once 30 days are read, and how far it has read until then', async () => {
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={1} onDone={() => {}} />);
    expect(screen.getByText('過去 30 日の記録を読んでいます（0%）')).toBeTruthy();
    mockHistory.samples = thirtyDays();
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={1} onDone={() => {}} />);
    // 10 gwei among 1..720 gwei: the quietest few.
    expect(screen.getByText('30 日の中で空いている方（下から 1%）')).toBeTruthy();
  });

  it('the meter: the price of now in gwei in the middle, read out with where it sits', async () => {
    mockHistory.samples = thirtyDays();
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={1} onDone={() => {}} />);
    // Base fee and tip: 11 gwei.
    expect(screen.getByLabelText('いまのガス価格 11 gwei。30 日の中で空いている方（下から 1%）')).toBeTruthy();
  });

  it('when the history has no tips, the meter compares base fees alone', async () => {
    mockHistory.samples = thirtyDays().map((x) => ({ ...x, tip: null }));
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={1} onDone={() => {}} />);
    expect(screen.getByLabelText(/^いまのガス価格 10 gwei。/)).toBeTruthy();
  });

  it('a network younger than 30 days says so; くわしく見る waits for a day of records', async () => {
    mockHistory.short = true;
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={1} onDone={() => {}} />);
    expect(screen.getByText('このネットワークには 30 日分の記録がありません')).toBeTruthy();
    expect(screen.queryByText('くわしく見る')).toBeNull();
  });

  it('くわしく見る: the 30-day chart and the weekday-by-hour table (Monday first), and back to the fee', async () => {
    mockHistory.samples = thirtyDays();
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={1} onDone={() => {}} />);
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText('過去 30 日のガス価格')).toBeTruthy();
    expect(screen.getByText('曜日と時刻ごとの混み具合')).toBeTruthy();
    expect(screen.getAllByTestId(/^heat-/).map((n) => n.props.testID)).toEqual(['heat-月', 'heat-火', 'heat-水', 'heat-木', 'heat-金', 'heat-土', 'heat-日']);
    expect(screen.getByTestId('heat-月').children.length).toBe(2);
    await act(async () => fireEvent.press(screen.getByLabelText('もどる')));
    expect(screen.getByText('この手数料にする')).toBeTruthy();
  });

  it('levelWords: busy, quiet and the middle', () => {
    const cuts = [0, 0, 0, 0] as [number, number, number, number];
    expect(levelWords({ rank: 0.82, band: 4, fromTop: 18, fromBottom: 82, cuts })).toBe('30 日の中で混んでいる方（上から 18%）');
    expect(levelWords({ rank: 0.1, band: 0, fromTop: 90, fromBottom: 10, cuts })).toBe('30 日の中で空いている方（下から 10%）');
    expect(levelWords({ rank: 0.5, band: 2, fromTop: 50, fromBottom: 50, cuts })).toBe('30 日の中でふつう（上から 50%）');
  });
});

describe('FeeRow', () => {
  const row = () => renderWithTheme(<FeeRow network={ethereum} quote={quote} ratio={1} symbol="ETH" onPress={() => {}} />);
  const style = () => {
    const s = screen.getByText('約 0.0011 ETH').props.style as object[];
    return Object.assign({}, ...s.flat()) as { color: string; fontSize: number };
  };

  it('no colour until the 30 days are read', async () => {
    await row();
    expect(style().fontSize).toBe(16);
  });

  it('red and larger in the busiest fifth, green in the quietest', async () => {
    // Now (11 gwei) against 30 days of 0.001..0.72 gwei: higher than every hour.
    mockHistory.samples = thirtyDays().map((s) => ({ ...s, base: s.base / 1000 }));
    await row();
    const busy = style();
    expect(busy.fontSize).toBe(20);
    // Said as well as drawn (audit A4, C322).
    expect(screen.getByTestId('fee-row').props.accessibilityLabel).toMatch(/^手数料 約 0\.0011 ETH.*\n手数料が高い時間です$/);
    mockHistory.samples = thirtyDays();
    await row();
    expect(style().fontSize).toBe(16);
    expect(style().color).not.toBe(busy.color);
    expect(screen.getByTestId('fee-row').props.accessibilityLabel).not.toContain('高い');
  });
});

describe('表示する通貨 (fees only)', () => {
  it('円 by default: the fee in yen under it, on the sheet and on the row', async () => {
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={1} onDone={() => {}} />);
    // 0.0011 ETH × $2,000 ÷ $0.0065.
    expect(await screen.findByText('約 338 円')).toBeTruthy();
    await renderWithTheme(<FeeRow network={ethereum} quote={quote} ratio={1} symbol="ETH" onPress={() => {}} />);
    expect(await screen.findByText('約 338 円')).toBeTruthy();
    expect(screen.getByLabelText('手数料 約 0.0011 ETH（約 338 円）')).toBeTruthy();
  });

  it('chosen in the sheet: ドル and ユーロ; ETH shows no conversion', async () => {
    await renderWithTheme(<CurrencySheet visible onClose={() => {}} />);
    await act(async () => fireEvent.press(screen.getByRole('radio', { name: 'ドル' })));
    expect(getSettingsStore().get('displayCurrency')).toBe('usd');
    await renderWithTheme(<FeePanel network={ethereum} quote={quote} ratio={1} onDone={() => {}} />);
    expect(await screen.findByText('約 2.20 ドル')).toBeTruthy();
    getSettingsStore().set('displayCurrency', 'eur');
    expect(await screen.findByText('約 2.04 ユーロ')).toBeTruthy();
    getSettingsStore().set('displayCurrency', 'eth');
    await act(async () => {});
    expect(screen.queryByText(/ユーロ|ドル|円/)).toBeNull();
  });

  it('no conversion on a test network, nor on Polygon', async () => {
    await renderWithTheme(<FeePanel network={NETWORKS.sepolia} quote={quote} ratio={1} onDone={() => {}} />);
    await act(async () => {});
    expect(screen.queryByText(/円/)).toBeNull();
    await renderWithTheme(<FeePanel network={NETWORKS.polygon} quote={quote} ratio={1} onDone={() => {}} />);
    await act(async () => {});
    expect(screen.queryByText(/円/)).toBeNull();
  });
});

describe('the ratio is the network’s default next time', () => {
  it('saved per network, and held to 0.5–2× when read back (a tampered value)', () => {
    setFeeRatio('ethereum', 1.5);
    expect(feeRatioFor('ethereum')).toBe(1.5);
    expect(feeRatioFor('base')).toBe(1);
    getSettingsStore().set('feeRatios', { ethereum: 40, base: -2 });
    expect(feeRatioFor('ethereum')).toBe(2);
    expect(feeRatioFor('base')).toBe(0.5);
  });
});

describe("a site's request sheet", () => {
  const request: Extract<SheetRequest, { kind: 'sign' }> = {
    kind: 'sign',
    host: 'dex.example',
    decoded: { kind: 'contract-call', to: '0x000000000000000000000000000000000000dEaD', value: 0n, selector: '0xa694fc3a' } as never,
    isTransaction: true,
    fee: quote,
    feeSymbol: 'ETH',
  };

  it('opens the fee sheet from the row, and the swipe approves at the ratio chosen (saved for next time)', async () => {
    const onApprove = jest.fn();
    await renderWithTheme(<RequestSheet request={request} requestKey={1} network={ethereum} onApprove={onApprove} onReject={() => {}} />);
    await act(async () => fireEvent.press(screen.getByTestId('fee-row')));
    await act(async () => fireEvent.press(screen.getByRole('radio', { name: '高価（速い）' })));
    await act(async () => fireEvent.press(screen.getByText('この手数料にする')));
    expect(screen.getByText('約 0.00115 ETH')).toBeTruthy();
    expect(feeRatioFor('ethereum')).toBe(1.5);
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ feeRatio: 1.5, requestKey: 1 }));
  });

  it('the saved ratio is where the next request starts', async () => {
    setFeeRatio('ethereum', 0.8);
    await renderWithTheme(<RequestSheet request={request} requestKey={2} network={ethereum} onApprove={() => {}} onReject={() => {}} />);
    expect(screen.getByText('約 0.00104 ETH')).toBeTruthy();
  });
});
