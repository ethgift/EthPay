/**
 * D161 (audit A3B-L12): a change to a shop that geth holds behind the account's earlier transaction (a delegated
 * account) is said as 「前の取引が入るのを待っています」, not 「送れませんでした」: it is kept and goes in after the earlier one.
 * Replaced: the transaction hook (its phase is shopTx.test's).
 */
import { screen } from '@testing-library/react-native';
import type { Address } from 'viem';

import type { Network } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';
import type { TxPhase } from '@/wallet/shopTx';

import { TxSheet, type TxAction } from '../TxSheet';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), router: { push: jest.fn() }, usePathname: () => '/' }));
const mockPhase: { value: TxPhase } = { value: { kind: 'idle' } };
jest.mock('@/wallet/shopTx', () => ({
  txBusy: () => false,
  useFeeQuote: () => ({ fee: null, error: false }),
  useShopTx: () => ({ phase: mockPhase.value, run: jest.fn() }),
}));

const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const network = { id: 'local', name: 'ローカル', chain: { id: 31337 } } as unknown as Network;
const action: TxAction = { title: 'メニューを出す', lines: [], tx: { from: ME, to: ME, value: 0n, data: '0x01' }, ask: 'q', swipe: 'スワイプで出す', done: '出しました' };

it.each([
  [{ kind: 'failed', reason: 'send', turn: true } as TxPhase, '前の取引が入るのを待っています', /送れませんでした/],
  [{ kind: 'failed', reason: 'send' } as TxPhase, /送れませんでした/, '前の取引が入るのを待っています'],
])('%j', async (phase, shown, notShown) => {
  mockPhase.value = phase;
  await renderWithTheme(<TxSheet action={action} network={network} account={{ id: 'a1', address: ME }} onClose={jest.fn()} />);
  expect(screen.getByText(shown)).toBeTruthy();
  expect(screen.queryByText(notShown)).toBeNull();
});
