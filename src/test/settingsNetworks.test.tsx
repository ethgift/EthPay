/**
 * 7-7 (the owner's request of 2026-12-26): the first screen shows only the network and the endpoint in use, one row
 * each, both in view at once; the networks to pick from, 「ネットワークを追加」 and the × of an added one are on the
 * screen its row leads to. Networks that cannot be used any more are said, and removed, on both (D134, C259).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { renderWithTheme } from '@/test/render';

const mockRouter = { push: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
const mockAuthorize = jest.fn(async (..._a: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
type Kept = { chainId: number; name: string; symbol: string; explorer: null; blocked?: true | 'moved' };
const mockKept: { list: Kept[] } = { list: [] };
const mockRemove = jest.fn();
jest.mock('@/wallet/networkState', () => ({
  ...jest.requireActual('@/wallet/networkState'),
  useCustomNetworks: () => mockKept.list,
  removeCustomNetwork: (id: number) => mockRemove(id),
}));

/* eslint-disable import/first */
import NetworkPickScreen from '@/app/settings/network-pick';
import NetworksScreen from '@/app/settings/networks';
import { customNetwork, setCustomNetworks } from '@/core/chain/networks';
import { getSettingsStore } from '@/store/settings';

const press = (el: Parameters<typeof fireEvent.press>[0]) => act(async () => void fireEvent.press(el));
const EDITED = /アプリの外で書き換えられました/;
const MOVED = /前の iPhone で追加したネットワーク/;
const networkRow = () => screen.getByRole('button', { name: /^ネットワーク .+。変える$/ });

beforeEach(() => {
  jest.clearAllMocks();
  mockKept.list = [];
  setCustomNetworks([]);
  getSettingsStore().set('network', 'ethereum');
});

describe('ネットワークと接続先', () => {
  it('shows what is in use now, in two rows of one look, and none of the other networks', async () => {
    getSettingsStore().set('network', 'polygon');
    await renderWithTheme(<NetworksScreen />);
    const row = networkRow();
    const endpoint = screen.getByRole('button', { name: '接続先 標準' });
    expect(screen.getByText('Polygon')).toBeTruthy();
    expect(screen.queryByText('Ethereum')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(StyleSheet.flatten(row.props.style)).toEqual(StyleSheet.flatten(endpoint.props.style));
    expect(screen.queryByText('ネットワークを追加')).toBeNull();
  });

  it('each row leads to where it is changed', async () => {
    await renderWithTheme(<NetworksScreen />);
    await press(networkRow());
    await press(screen.getByRole('button', { name: '接続先 標準' }));
    expect(mockRouter.push.mock.calls).toEqual([['/settings/network-pick'], ['/settings/rpc-guide']]);
  });
});

describe('ネットワークを選ぶ', () => {
  it('a pick goes back, and the row has the new name', async () => {
    const first = await renderWithTheme(<NetworksScreen />);
    expect(screen.getByText('Ethereum')).toBeTruthy();
    await first.unmount();
    const pick = await renderWithTheme(<NetworkPickScreen />);
    await press(screen.getByRole('radio', { name: /^Base/ }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    await pick.unmount();
    await renderWithTheme(<NetworksScreen />);
    expect(screen.getByText('Base')).toBeTruthy();
    expect(screen.queryByText('Ethereum')).toBeNull();
  });

  it('adds one, and removes an added one after the authentication', async () => {
    const zeta = { chainId: 4242, name: 'Zeta', symbol: 'ZETA', explorer: null };
    mockKept.list = [zeta];
    setCustomNetworks([customNetwork({ ...zeta, rpc: 'https://rpc.example.invalid' })]);
    await renderWithTheme(<NetworkPickScreen />);
    await press(screen.getByRole('button', { name: 'ネットワークを追加' }));
    expect(mockRouter.push.mock.calls).toEqual([['/settings/network-add']]);
    mockAuthorize.mockResolvedValueOnce(false);
    await press(screen.getByLabelText('このネットワークを消す'));
    expect(mockRemove).not.toHaveBeenCalled();
    await press(screen.getByLabelText('このネットワークを消す'));
    expect(mockAuthorize).toHaveBeenLastCalledWith(expect.anything(), 'network.remove');
    expect(mockRemove.mock.calls).toEqual([[4242]]);
  });
});

describe.each([
  ['ネットワークと接続先', NetworksScreen],
  ['ネットワークを選ぶ', NetworkPickScreen],
])('networks that cannot be used, on 「%s」', (_title, Of) => {
  it('are said with their name, and removed there', async () => {
    mockKept.list = [{ chainId: 4242, name: 'Zeta', symbol: 'ZETA', explorer: null, blocked: true }];
    await renderWithTheme(<Of />);
    expect(screen.getByText(EDITED)).toBeTruthy();
    await press(screen.getByLabelText('Zetaを消す'));
    expect(mockAuthorize).toHaveBeenLastCalledWith(expect.anything(), 'network.remove');
    expect(mockRemove.mock.calls).toEqual([[4242]]);
  });

  it('from another iPhone: nobody is said to have edited them', async () => {
    mockKept.list = [{ chainId: 4242, name: 'Zeta', symbol: 'ZETA', explorer: null, blocked: 'moved' }];
    await renderWithTheme(<Of />);
    expect(screen.getByText(MOVED)).toBeTruthy();
    expect(screen.queryByText(EDITED)).toBeNull();
  });

  it('nothing while there are none', async () => {
    await renderWithTheme(<Of />);
    expect(screen.queryByTestId('blocked-networks')).toBeNull();
  });
});
