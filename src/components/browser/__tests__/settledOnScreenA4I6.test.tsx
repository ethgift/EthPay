/**
 * Audit A4-I6: the wait of the request sheet's buttons (SETTLE_MS) starts when the phone has laid the sheet out, not when
 * the app has made it ready: a page that holds the phone's screen in between must not use the wait up unseen.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { RequestSheet, SETTLE_MS, type SheetRequest } from '@/components/browser/RequestSheet';
import { NETWORKS } from '@/core/chain/networks';
import { testClock } from '@/test/testClock';
import { ThemeProvider } from '@/theme';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => {
  const none: never[] = [];
  return { getContactsStore: () => ({ get: () => none, subscribe: () => () => {} }) };
});
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }) }));
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => [] }));

const { later } = testClock();
const connect = { kind: 'connect', host: 'game.example' } as SheetRequest;
const notify = { kind: 'notify', host: 'game.example' } as SheetRequest;

const sheet = (request: SheetRequest, requestKey: number, onApprove: () => void, hidden = false) => (
  <GestureHandlerRootView>
    <ThemeProvider initialPreference="light">
      <RequestSheet request={request} requestKey={requestKey} hidden={hidden} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} />
    </ThemeProvider>
  </GestureHandlerRootView>
);
const press = (label: string) => act(async () => void fireEvent.press(screen.getByText(label)));

it('a tap counts half a second after the sheet is laid out, however long that took', async () => {
  const onApprove = jest.fn();
  await render(sheet(connect, 1, onApprove));
  // The page holds the phone's screen: the app has made the sheet ready, nothing of it is drawn.
  later(10_000, { frozen: true });
  // It is drawn now, and laid out.
  later(SETTLE_MS - 1);
  await press('つなぐ');
  expect(onApprove).not.toHaveBeenCalled();
  later(1);
  await press('つなぐ');
  expect(onApprove).toHaveBeenCalledTimes(1);
});

it('the next request, drawn anew, has a wait of its own from its own layout; so has the sheet shown again', async () => {
  const onApprove = jest.fn();
  const view = await render(sheet(connect, 1, onApprove));
  later(SETTLE_MS);
  await view.rerender(sheet(notify, 2, onApprove));
  later(10_000, { frozen: true });
  later(SETTLE_MS - 1);
  await press('受け取る');
  expect(onApprove).not.toHaveBeenCalled();
  await view.rerender(sheet(notify, 2, onApprove, true));
  later(10_000);
  await view.rerender(sheet(notify, 2, onApprove));
  later(10_000, { frozen: true });
  later(SETTLE_MS - 1);
  await press('受け取る');
  expect(onApprove).not.toHaveBeenCalled();
  later(1);
  await press('受け取る');
  expect(onApprove).toHaveBeenCalledTimes(1);
});

it('a phone that never says so leaves no dead buttons: the first tap shows that the sheet is up, and starts the wait', async () => {
  const onApprove = jest.fn();
  await render(sheet(connect, 1, onApprove));
  later(10_000, { frozen: true });
  await press('つなぐ');
  expect(onApprove).not.toHaveBeenCalled();
  later(SETTLE_MS, { frozen: true });
  await press('つなぐ');
  expect(onApprove).toHaveBeenCalledTimes(1);
});

it('a later layout of the same content (typing, a line that comes) does not start the wait again', async () => {
  const onApprove = jest.fn();
  await render(sheet(connect, 1, onApprove));
  later(SETTLE_MS);
  await act(async () => void fireEvent(screen.getByTestId('request-box'), 'layout'));
  await press('つなぐ');
  expect(onApprove).toHaveBeenCalledTimes(1);
});
