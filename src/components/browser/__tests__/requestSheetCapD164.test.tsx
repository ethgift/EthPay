/**
 * D164 (audit A3-L11): the approval-limit field reads a "," the same in every language. "0,5" (the decimal key of a
 * phone whose region writes decimals with ",") is refused: the field shows red, and the swipe waits until it is typed
 * again ("0.5") or cleared. It is never taken as 5, nor is the site's own amount approved in its place. "1,000" is a
 * thousands mark, as before. While the field is red the details stay open, so the reason stays in view.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction } from '@/core/decode/decode';
import { clockNow } from '@/core/guard/clock';
import { setLanguage, t } from '@/i18n';
import { renderWithTheme } from '@/test/render';
import { layOutSwipe, swipeToConfirm } from '@/test/swipe';
import { markUnlocked } from '@/wallet/unlockClock';

import { ARM_MS, RequestSheet, type SheetRequest } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'never' }),
}));
jest.mock('@/wallet/tokenState', () => ({
  allTokens: () => [{ id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 }],
}));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => [] }),
}));

const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const SPENDER = getAddress('0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35');
const E18 = 10n ** 18n;
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi(['function approve(address,uint256)']);
// Unlimited: a red sheet, whose swipe says スワイプで許可する.
const decoded = decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi, functionName: 'approve', args: [SPENDER, 2n ** 256n - 1n] }) });
// In the language of the test.
const swipe = () => t('スワイプで許可する');
const capField = () => screen.queryAllByLabelText(t('許可する量（{symbol}）', { symbol: 'JPYC' }), { includeHiddenElements: true }).find((n) => n.props.onChangeText);
const swipeOff = () => screen.getByLabelText(swipe()).props['aria-disabled'];

async function open() {
  const onApprove = jest.fn();
  const r: SheetRequest = { kind: 'sign', host: 'app.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH' };
  await renderWithTheme(<RequestSheet request={r} requestKey={1} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} />);
  await act(async () => {});
  await act(async () => fireEvent.press(screen.getByText(t('くわしく見る・上限を決める'))));
  await layOutSwipe(swipe(), ARM_MS);
  return onApprove;
}
const type = (text: string) => act(async () => fireEvent.changeText(capField()!, text));

beforeEach(() => markUnlocked(clockNow()));
afterEach(() => setLanguage('ja'));

describe.each(['en', 'ja', 'zh-Hans', 'de'] as const)('in %s', (lang) => {
  beforeEach(() => setLanguage(lang));

  it('「0,5」: refused, the swipe waits, the details stay open; 「0.5」 then approves 0.5', async () => {
    const onApprove = await open();
    await waitFor(() => expect(swipeOff()).toBe(false));
    await type('0,5');
    expect(swipeOff()).toBe(true);
    // とじる does not hide the red field.
    await act(async () => fireEvent.press(screen.getByText(t('とじる'))));
    expect(capField()).toBeTruthy();
    await type('0.5');
    await waitFor(() => expect(swipeOff()).toBe(false));
    await swipeToConfirm(swipe(), { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ approveAmount: E18 / 2n }));
  });

  it('「1,000」 is a thousands mark, as before', async () => {
    const onApprove = await open();
    await type('1,000');
    await waitFor(() => expect(swipeOff()).toBe(false));
    await swipeToConfirm(swipe(), { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ approveAmount: 1000n * E18 }));
  });

  it('a red field never approves the site’s own (unlimited) amount in its place', async () => {
    const onApprove = await open();
    await type('1,000.5');
    expect(swipeOff()).toBe(true);
    await swipeToConfirm(swipe(), { armMs: ARM_MS });
    expect(onApprove).not.toHaveBeenCalled();
    // Cleared: the site's amount, which the title then says, as before.
    await type('');
    await waitFor(() => expect(swipeOff()).toBe(false));
    await swipeToConfirm(swipe(), { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onApprove.mock.calls[0][0].approveAmount).toBeUndefined();
  });
});
