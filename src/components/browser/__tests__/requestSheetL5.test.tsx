/**
 * Audit L5: the sheet started afresh whenever its request object changed (a transaction's fee arriving closed the
 * details and dropped an amount typed there), and an answer did not say which request it was for.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect, useState } from 'react';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction } from '@/core/decode/decode';
import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';

import { RequestSheet, type SheetRequest } from '../RequestSheet';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));
jest.mock('@/wallet/tokenState', () => ({
  allTokens: () => [{ id: 'local:JPYC', address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', symbol: 'JPYC', decimals: 18 }],
}));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }) }));

const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const SPENDER = '0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35';
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const approveData = `0x095ea7b3${SPENDER.slice(2).toLowerCase().padStart(64, '0')}${(2n ** 256n - 1n).toString(16)}`;
// The amount field (its floating label is hidden from the reader: the field carries the label itself).
const capField = () => screen.queryAllByLabelText('許可する量（JPYC）', { includeHiddenElements: true }).find((n) => n.props.onChangeText);
const sheet = (withFee: boolean): SheetRequest => ({
  kind: 'sign',
  host: 'app.example',
  decoded: decodeTransaction({ to: TOKEN, data: approveData }),
  isTransaction: true,
  fee: withFee ? fee : null,
  feeSymbol: 'ETH',
});

const { later } = testClock();

// The screen's side: what it shows, set from the test.
let mockShow: ((x: { r: SheetRequest; key: number }) => void) | null = null;
function Host() {
  const [shown, setShown] = useState({ r: sheet(false), key: 1 });
  useEffect(() => {
    mockShow = setShown;
  }, []);
  return <RequestSheet request={shown.r} requestKey={shown.key} network={NETWORKS.local} onApprove={() => {}} onReject={() => {}} />;
}

describe('L5: the sheet follows the app\'s number for the request', () => {
  it('the fee arriving for the same request keeps the details open and the amount typed; a new request starts afresh', async () => {
    await renderWithTheme(<Host />);
    await act(async () => {});
    await act(async () => fireEvent.press(screen.getByText('くわしく見る・上限を決める')));
    await act(async () => fireEvent.changeText(capField()!, '5'));
    await act(async () => mockShow!({ r: sheet(true), key: 1 }));
    expect(screen.getByText('とじる')).toBeTruthy();
    expect(capField()!.props.value).toBe('5');
    await act(async () => mockShow!({ r: sheet(true), key: 2 }));
    expect(screen.queryByText('とじる')).toBeNull();
    expect(capField()).toBeUndefined();
  });

  it('the next request is not drawn at the place the one before was scrolled to; the same one stays where it is (audit A4-L61)', async () => {
    await renderWithTheme(<Host />);
    await act(async () => {});
    const first = screen.getByTestId('sheet-scroll');
    const sheetView = () => screen.getByLabelText('サイトからの依頼');
    const before = sheetView();
    await act(async () => mockShow!({ r: sheet(true), key: 1 }));
    expect(screen.getByTestId('sheet-scroll')).toBe(first);
    await act(async () => mockShow!({ r: sheet(true), key: 2 }));
    // A list of its own, which starts at its top; the sheet round it is the same one and does not come up again.
    expect(screen.getByTestId('sheet-scroll')).not.toBe(first);
    expect(sheetView()).toBe(before);
  });

  it('an answer carries the number of the request it was given for', async () => {
    const onApprove = jest.fn();
    await renderWithTheme(
      <RequestSheet request={{ kind: 'connect', host: 'app.example', accountName: 'メイン' }} requestKey={7} network={NETWORKS.local} onApprove={onApprove} onReject={() => {}} />,
    );
    later();
    fireEvent.press(screen.getByLabelText('つなぐ'));
    expect(onApprove).toHaveBeenCalledWith({ requestKey: 7 });
  });
});

describe('D119: hidden while another wallet screen lies over the browser, the sheet keeps what the owner did', () => {
  let mockHide: ((hidden: boolean) => void) | null = null;
  function Covered() {
    const [hidden, setHidden] = useState(false);
    useEffect(() => {
      mockHide = setHidden;
    }, []);
    return <RequestSheet request={sheet(true)} requestKey={1} hidden={hidden} network={NETWORKS.local} onApprove={() => {}} onReject={() => {}} />;
  }

  it('an amount typed and the details opened are there again when it comes back', async () => {
    await renderWithTheme(<Covered />);
    await act(async () => {});
    await act(async () => fireEvent.press(screen.getByText('くわしく見る・上限を決める')));
    await act(async () => fireEvent.changeText(capField()!, '5'));
    await act(async () => mockHide!(true));
    expect(capField()).toBeUndefined();
    expect(screen.queryByText('とじる')).toBeNull();
    await act(async () => mockHide!(false));
    expect(screen.getByText('とじる')).toBeTruthy();
    expect(capField()!.props.value).toBe('5');
  });
});
