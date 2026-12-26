/**
 * The card for a transaction in progress with large text or on a short phone (audit A4, C269): never taller than the safe
 * area, its content scrolls from the title and the word not to send again, and 「閉じる」 stays outside what scrolls.
 */
import { act, screen, within } from '@testing-library/react-native';
import { StyleSheet, type ViewStyle } from 'react-native';

import type { TxRecord } from '@/core/activity/activity';
import { renderWithTheme } from '@/test/render';

import { TxActionDialog } from '../TxActionDialog';

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context/jest/mock').default,
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => true) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), router: { push: jest.fn() } }));
jest.mock('@/wallet/txActivity', () => ({
  cancelWaiting: () => true,
  keptCall: () => null,
  quoteReplacement: async () => ({ gas: 21_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 21_000n }),
  replaceTx: jest.fn(async () => 'ok'),
  sendSameAgain: async () => 'accepted',
}));

const H = `0x${'1'.repeat(64)}` as const;
const record: TxRecord = { id: 't1', network: 'ethereum', from: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', fn: '送金', site: null, at: Date.UTC(2026, 11, 14, 9), state: 'sent', nonce: 5, hashes: [H], delivery: 'unknown', raws: { [H]: '0x02f8aa' } };

it('scrolls inside the safe area, 「閉じる」 fixed, the word not to send again first under the title', async () => {
  await renderWithTheme(<TxActionDialog record={record} feeSymbol="ETH" onClose={jest.fn()} />);
  await act(async () => new Promise((r) => setTimeout(r, 10)));
  const scroll = screen.getByTestId('tx-card-scroll');
  const inside = within(scroll);
  expect(inside.queryByRole('button', { name: '閉じる' })).toBeNull();
  expect(screen.getByRole('button', { name: '閉じる' })).toBeTruthy();
  const words = inside.getAllByText(/./).map((n) => String(n.props.children));
  expect(words[0]).toBe('送金');
  expect(words[2]).toBe('もう一度送らないでください。届いていることがあります。');
  // The card gives way to the window's height less the safe area, and what scrolls gives way to the card.
  const styles = (n: typeof scroll) => StyleSheet.flatten(n.props.style as ViewStyle)!;
  expect(styles(scroll).flexShrink).toBe(1);
  expect(styles(scroll.parent!).flexShrink).toBe(1);
  expect(styles(scroll.parent!.parent!).paddingVertical).toBeGreaterThanOrEqual(59);
});
