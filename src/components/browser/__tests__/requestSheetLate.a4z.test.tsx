/**
 * What is read of a request after its sheet is up (audit A4-C283): a token's name and decimals, a call found to pay
 * someone else. The sheet goes back to its top, once no finger is on it, and its swipe takes a finger only 0.7 s after
 * the owner could see what it asks. A fee, the details and the owner's own amount move nothing.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect, useState, type ReactElement } from 'react';
import { AccessibilityInfo } from 'react-native';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { renderWithTheme } from '@/test/render';

import { ARM_MS, RequestSheet, type SheetRequest } from '../RequestSheet';

const mockSources = { contacts: [], history: [], own: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockSources.contacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'never' }),
}));
const mockListed = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [{ id: 'ethereum:JPYC', address: mockListed, symbol: 'JPYC', decimals: 18 }] }));
// The chain answers only when the test says so.
let mockAnswer: (() => void) | null = null;
let mockRead: Promise<void> | null = null;
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({
    readContract: ({ functionName }: { functionName: string }) => {
      mockRead ??= new Promise<void>((ok) => (mockAnswer = ok));
      return mockRead.then(() => (functionName === 'supportsInterface' ? false : functionName === 'symbol' ? 'steakUSDC' : 18));
    },
  }),
  getHistoryStore: () => ({ get: () => [] }),
}));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

const mockScrollTo = jest.fn();
jest.mock('react-native-gesture-handler', () => {
  const real = jest.requireActual('react-native-gesture-handler');
  const React = jest.requireActual('react');
  const { ScrollView } = jest.requireActual('react-native');
  return {
    ...real,
    ScrollView: ({ ref, ...props }: { ref?: unknown }) => {
      React.useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }));
      return React.createElement(ScrollView, props);
    },
  };
});

// Public development addresses, a public contract and a made-up one, no real funds.
const SHOP = getAddress('0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const VAULT = getAddress('0xbeef01735c132ada46aa9aa4c54623caa92a64cb');
const JPYC = getAddress(mockListed);
const E18 = 10n ** 18n;
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi(['function transfer(address,uint256)', 'function approve(address,uint256)', 'function claim()']);
const f = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
const tx = (to: Hex, data: Hex) => decodeTransaction({ to, data });

const sheet = (decoded: Decoded, more: Partial<Extract<SheetRequest, { kind: 'sign' }>> = {}) => (
  <RequestSheet request={{ kind: 'sign', host: 'app.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH', ...more }} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />
);
let mockDraw: ((next: ReactElement) => void) | null = null;
function Host({ first }: { first: ReactElement }) {
  const [ui, setUi] = useState(first);
  useEffect(() => {
    mockDraw = setUi;
  }, []);
  return ui;
}
const show = (first: ReactElement) => renderWithTheme(<Host first={first} />);
const swipe = () => screen.getByLabelText(/^スワイプで/);
const usable = () => !swipe().props['aria-disabled'];
const layOut = () => act(async () => void fireEvent(swipe(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 340, height: 72 } } }));
const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});

beforeEach(() => {
  mockScrollTo.mockClear();
  said.mockClear();
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
});
afterEach(() => jest.useRealTimers());

describe('A4-C283: what is read of a request late', () => {
  it('a token not listed: once its amount is there, back to the top, and 0.7 s before the swipe; not under a finger', async () => {
    await renderWithTheme(sheet(tx(VAULT, f('transfer', THIEF, 100_000n * E18))));
    await layOut();
    await pass(2 * ARM_MS);
    expect(screen.getByRole('header')).toHaveTextContent('… … を送りますか？');
    expect(usable()).toBe(false);
    mockScrollTo.mockClear();
    // The owner is moving the sheet as the answer comes.
    const scroll = screen.getByTestId('sheet-scroll');
    await act(async () => {
      fireEvent(scroll, 'touchStart', { nativeEvent: { touches: [{}] } });
      fireEvent(scroll, 'scrollBeginDrag', { nativeEvent: {} });
      fireEvent(scroll, 'touchCancel', { nativeEvent: { touches: [] } });
    });
    await act(async () => mockAnswer!());
    expect(await screen.findByText('100,000 steakUSDC を送りますか？')).toBeTruthy();
    expect(usable()).toBe(false);
    expect(mockScrollTo).not.toHaveBeenCalled();
    await act(async () => void fireEvent(scroll, 'scrollEndDrag', { nativeEvent: {} }));
    expect(mockScrollTo).toHaveBeenCalledTimes(1);
    expect(mockScrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 0 }));
    await pass(ARM_MS - 50);
    expect(usable()).toBe(false);
    await pass(50);
    expect(usable()).toBe(true);
  });

  it('a call found to pay someone else: back to the top, and the swipe waits again', async () => {
    const call = tx(VAULT, f('claim'));
    await show(sheet(call));
    await layOut();
    await pass(ARM_MS);
    expect(usable()).toBe(true);
    mockScrollTo.mockClear();
    await act(async () => mockDraw!(sheet({ ...(call as Extract<Decoded, { kind: 'contract-call' }>), redFlag: 'payee', payee: THIEF })));
    expect(mockScrollTo).toHaveBeenCalledTimes(1);
    expect(usable()).toBe(false);
  });

  it('the fee, the details and the owner’s own amount: nothing moves, and the swipe does not wait again', async () => {
    const approve = tx(JPYC, f('approve', SHOP, 1000n * E18));
    await show(sheet(approve));
    await layOut();
    await pass(ARM_MS);
    expect(usable()).toBe(true);
    mockScrollTo.mockClear();
    await act(async () => mockDraw!(sheet(approve, { fee: { ...fee, likelyFee: 2n * 10n ** 14n } })));
    await act(async () => void fireEvent.press(screen.getByText('くわしく見る・上限を決める')));
    await act(async () => void fireEvent.changeText(screen.getByLabelText('許可する量（JPYC）'), '5'));
    expect(screen.getByText('このサイトに\n5 JPYC まで使う許可を出しますか？')).toBeTruthy();
    expect(mockScrollTo).not.toHaveBeenCalled();
    expect(usable()).toBe(true);
  });
});

describe('A4-C272, A4-C322: what changes on the sheet by itself is heard', () => {
  it('found to pay someone else: what is asked now and why it is red, once; not as the sheet comes up, nor for a fee', async () => {
    const call = tx(VAULT, f('claim'));
    const red = { ...(call as Extract<Decoded, { kind: 'contract-call' }>), redFlag: 'payee' as const, payee: THIEF };
    await show(sheet(call));
    await pass(ARM_MS);
    await act(async () => mockDraw!(sheet(call, { fee: { ...fee, likelyFee: 2n * 10n ** 14n } })));
    expect(said).not.toHaveBeenCalled();
    await act(async () => mockDraw!(sheet(red)));
    await act(async () => mockDraw!(sheet(red, { fee: { ...fee, likelyFee: 3n * 10n ** 14n } })));
    expect(said).toHaveBeenCalledTimes(1);
    expect(said.mock.calls[0][0]).toMatch(/^このサイトの操作を実行しますか？受け取り先があなたではありません。/);
  });

  it('an amount typed that cannot be read: why the swipe waits, once and not at each digit; the owner’s amount is not said', async () => {
    await show(sheet(tx(JPYC, f('approve', SHOP, 1000n * E18))));
    await layOut();
    await pass(ARM_MS);
    await act(async () => void fireEvent.press(screen.getByText('くわしく見る・上限を決める')));
    const field = () => screen.getByLabelText('許可する量（JPYC）');
    await act(async () => void fireEvent.changeText(field(), '5'));
    expect(said).not.toHaveBeenCalled();
    expect(field().props.accessibilityHint).toBeUndefined();
    for (const typed of ['5,', '5,1', '5,15']) await act(async () => void fireEvent.changeText(field(), typed));
    expect(said.mock.calls).toEqual([['この量は読めません。小数点は「.」で打ってください。']]);
    expect(field().props.accessibilityHint).toBe('この量は読めません。小数点は「.」で打ってください。');
    expect(usable()).toBe(false);
  });
});
