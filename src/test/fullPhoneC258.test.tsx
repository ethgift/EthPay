/**
 * Audit A4, C258: on a phone with no room left (every write of the app's database fails, reads go on) the screens said
 * nothing, said it was done, or blamed the name; the address book showed a person as gone who came back, still
 * 「認証なしOK」, at the next start. Now a list is written first and changed after, and the screens say why.
 * Real: the screens, protectedStores with its signatures, siteNotifyState, chainState (useBalances).
 */
import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import type { Address } from 'viem';

import { renderWithTheme } from '@/test/render';

const mockRows = new Map<string, string>();
const mockDisk = { full: false };
jest.mock('@/wallet/appDriver', () => ({
  appDriver: () => ({
    get: (k: string) => mockRows.get(k) ?? null,
    set: (k: string, v: string) => {
      if (mockDisk.full) throw new Error('Error code 13: database or disk is full');
      mockRows.set(k, v);
    },
    delete: (k: string) => void mockRows.delete(k),
  }),
  driverPersists: () => true,
}));
const mockSecrets = new Map<string, string>();
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => mockSecrets.get(k) ?? null,
    set: async (k: string, v: string) => void mockSecrets.set(k, v),
    delete: async (k: string) => void mockSecrets.delete(k),
  },
}));
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
const mockParams: { value: Record<string, string> } = { value: {} };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  router: mockRouter,
  useLocalSearchParams: () => mockParams.value,
  useFocusEffect: () => {},
  usePreventRemove: () => {},
}));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => '') }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (x: string) => mockToast(x) }) }));
const mockWallet = {
  accounts: { wallets: [], accounts: [{ id: 'a1', name: 'アドレス 1', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' },
  withSigningKey: jest.fn(),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet, getAccountsStore: () => ({ get: () => mockWallet.accounts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('@/wallet/a11yGuard', () => ({ ...jest.requireActual('@/wallet/a11yGuard'), useStrictGuard: () => false }));
jest.mock('@/wallet/tokenPicture', () => ({ ...jest.requireActual('@/wallet/tokenPicture'), useTokenPicture: () => null }));
jest.mock('@/wallet/tokenInfoCheck', () => ({ readTokenInfoChecked: async (_n: string, address: string) => ({ address, symbol: 'JPYC', name: 'JPY Coin', decimals: 18 }) }));
jest.mock('@/wallet/pickRegisterIcon', () => ({ pickRegisterIcon: async () => null }));
jest.mock('@/wallet/extensionState', () => ({ networkOfChain: (id: number) => (id === 1 ? jest.requireActual('@/core/chain/networks').NETWORKS.ethereum : null) }));
const mockNode = { coin: 10n ** 18n };
const mockClient = { getBalance: async () => mockNode.coin, readContract: async () => 0n, getCode: async () => undefined, estimateFeesPerGas: async () => ({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }) };
jest.mock('@/core/chain/client', () => ({ ...jest.requireActual('@/core/chain/client'), createChainClient: () => mockClient }));
jest.mock('@/wallet/phoneNotice', () => ({ ...jest.requireActual('@/wallet/phoneNotice'), scheduleSiteTimer: async () => 'n1', cancelSiteTimer: async () => {}, dismissSiteTimers: async () => {} }));

/* eslint-disable import/first */
import ContactsScreen from '@/app/manage/contacts';
import TokenAddScreen from '@/app/manage/token-add';
import TokenPickScreen from '@/app/manage/token-pick';
import TokensScreen from '@/app/manage/tokens';
import ShopSetupScreen from '@/app/register/setup';
import NetworkPickScreen from '@/app/settings/network-pick';
import NotifySitesScreen from '@/app/settings/notify-sites';
import { addContact } from '@/core/contacts/contacts';
import { addShop, newShop } from '@/core/shop/shop';
import { getSettingsStore } from '@/store/settings';
import { grant } from '@/wallet/authGate';
import { useBalances } from '@/wallet/chainState';
import { addCustomNetwork, getNetworkStore } from '@/wallet/networkState';
import { flushIntegrityVersions, getContactsStore, getShopsStore, loadIntegrityKey } from '@/wallet/protectedStores';
import { loadRpcKeys } from '@/wallet/rpcKeys';
import { allowSite, getNotifySitesStore } from '@/wallet/siteNotifyState';
import { getTokenStore } from '@/wallet/tokenState';

// Public development addresses (Hardhat/Foundry), no real funds.
const SON = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const NEW = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as Address;
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const tick = (ms = 20) => new Promise<void>((r) => setTimeout(r, ms));
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
    await tick();
  });
};
const FULL = '空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。';
const said = () => mockToast.mock.calls.map((c) => c[0] as string);

beforeAll(() => loadIntegrityKey());
beforeEach(() => {
  Object.assign(mockDisk, { full: false });
  jest.clearAllMocks();
  mockParams.value = {};
  getSettingsStore().set('network', 'ethereum');
});

/** The next start of the app: the same rows and Keychain, new modules. */
async function nextStart(): Promise<typeof import('@/wallet/protectedStores')> {
  await flushIntegrityVersions();
  const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };
  const kept = { ...cache };
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  let stores!: typeof import('@/wallet/protectedStores');
  jest.isolateModules(() => {
    stores = jest.requireActual('@/wallet/protectedStores');
  });
  await stores.loadIntegrityKey();
  Object.assign(cache, { __ethpayIntegrityKey: kept.__ethpayIntegrityKey, __ethpayIntegrityVersions: kept.__ethpayIntegrityVersions });
  return stores;
}

it('アドレス帳から消す: the person stays on the screen as in the book, and why is said', async () => {
  getContactsStore().update(() => addContact([], { id: 'son', address: SON, name: '息子', trusted: true, now: 1 }));
  await renderWithTheme(<ContactsScreen />);
  mockDisk.full = true;
  await press(screen.getByText('息子'));
  await press(screen.getByText('アドレス帳から消す'));
  const again = (await nextStart()).getContactsStore();
  expect(said()).toEqual([FULL]);
  expect(getContactsStore().get()).toEqual(again.get());
  expect(again.get()).toMatchObject([{ name: '息子', trusted: true }]);
});

it('アドレス帳に登録: the same reason each time, never 「もう登録されています」', async () => {
  getContactsStore().update(() => []);
  await renderWithTheme(<ContactsScreen />);
  mockDisk.full = true;
  for (let i = 0; i < 2; i++) {
    await press(screen.getByText('アドレスを追加'));
    await act(async () => fireEvent.changeText(screen.getByLabelText('相手のアドレス'), NEW));
    await press(screen.getByText('つぎへ'));
  }
  expect(said()).toEqual([FULL, FULL]);
});

it('サイトの通知を止める: 「止めました」 is not said of a site that may still notify', async () => {
  allowSite('https://chat.example', Date.now());
  await renderWithTheme((<NotifySitesScreen />) as ReactNode as never);
  mockDisk.full = true;
  await press(screen.getByLabelText('chat.example の通知を止める'));
  await press(screen.getByText('すべて止める'));
  expect(said()).toEqual([FULL, FULL]);
  expect(getNotifySitesStore().get().map((s) => s.origin)).toContain('https://chat.example');
});

it('追加したネットワークを消す: it stays in the list, and why is said (J44)', async () => {
  await loadRpcKeys();
  grant('network.add');
  await addCustomNetwork({ chainId: 4242, name: 'Zeta', rpc: 'https://rpc.example.invalid', symbol: 'ZETA', explorer: null });
  await renderWithTheme(<NetworkPickScreen />);
  mockDisk.full = true;
  grant('network.remove');
  await press(screen.getByLabelText('このネットワークを消す'));
  expect(said()).toEqual([FULL]);
  expect(getNetworkStore().get()).toHaveLength(1);
  expect(screen.getByLabelText('このネットワークを消す')).toBeTruthy();
  mockDisk.full = false;
  grant('network.remove');
  await press(screen.getByLabelText('このネットワークを消す'));
  expect(getNetworkStore().get()).toHaveLength(0);
});

it('レジ: made or renamed on a full phone, the name is not blamed, and none is there twice', async () => {
  mockParams.value = { kind: 'till' };
  const made = await renderWithTheme(<ShopSetupScreen />);
  await act(async () => fireEvent.changeText(screen.getByLabelText('レジの名前'), 'ことり珈琲'));
  await press(screen.getByLabelText('ETH'));
  mockDisk.full = true;
  await press(screen.getByText('つくる'));
  const create = said();
  const inMemory = getShopsStore().get().length;
  await press(screen.getByText('つくる'));
  const twice = getShopsStore().get().length;
  await made.unmount();
  mockDisk.full = false;
  getShopsStore().update(() => addShop([], { id: '1111111111111111', shop: newShop({ name: 'ことり珈琲', chainId: 1, token: null }), now: 1 }));
  mockToast.mockClear();
  mockParams.value = { id: '1111111111111111' };
  await renderWithTheme(<ShopSetupScreen />);
  mockDisk.full = true;
  await press(screen.getByLabelText('レジの名前 ことり珈琲 を変える'));
  await act(async () => fireEvent.changeText(screen.getByDisplayValue('ことり珈琲'), 'ことり'));
  await press(screen.getByText(/保存/));
  expect(create).toEqual([FULL]);
  expect([inMemory, twice]).toEqual([0, 0]);
  expect(said()).toEqual([FULL]);
});

describe('トークン (J57)', () => {
  const ID = 'ethereum:JPYC';
  const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
  beforeEach(() => void getTokenStore().update((p) => ({ ...p, hidden: [], removed: [] })));

  it('off Home, and off the list: why is said, never that it is gone', async () => {
    await renderWithTheme(<TokensScreen />);
    mockDisk.full = true;
    await act(async () => void fireEvent(screen.getByLabelText('JPYC をホームに出す'), 'valueChange', false));
    await press(screen.getByLabelText('JPYC の編集'));
    await press(screen.getByText('一覧から消す'));
    await press(screen.getByText('消す'));
    expect(said()).toEqual([FULL, FULL]);
    expect(getTokenStore().get()).toMatchObject({ hidden: [], removed: [] });
    mockDisk.full = false;
    await press(screen.getByText('消す'));
    expect(said().at(-1)).toBe('JPYC を一覧から消しました');
    expect(getTokenStore().get().removed).toEqual([ID]);
  });

  it('its look: the reason, not only that it was not saved', async () => {
    await renderWithTheme(<TokensScreen />);
    await press(screen.getByLabelText('JPYC の編集'));
    await act(async () => void fireEvent(screen.getByLabelText('ロゴを使う'), 'valueChange', false));
    mockDisk.full = true;
    await press(screen.getByText('保存する'));
    expect(said()).toEqual([FULL]);
  });

  it('put back from the list of major tokens, or by its address: said only once it is', async () => {
    getTokenStore().update((p) => ({ ...p, removed: [ID] }));
    const pick = await renderWithTheme(<TokenPickScreen />);
    mockDisk.full = true;
    await press(screen.getByLabelText('JPYC を一覧に戻す'));
    await pick.unmount();
    mockParams.value = { address: JPYC };
    await renderWithTheme(<TokenAddScreen />);
    await press(await screen.findByText('一覧に戻す'));
    expect(said()).toEqual([FULL, FULL]);
    expect(getTokenStore().get().removed).toEqual([ID]);
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    mockDisk.full = false;
    await press(screen.getByText('一覧に戻す'));
    expect(said().at(-1)).toBe('JPYC を一覧に戻しました');
    expect(mockRouter.dismissTo).toHaveBeenCalledTimes(1);
  });
});

it('ホームの残高: the new balance is shown though it cannot be kept', async () => {
  mockNode.coin = 10n ** 18n;
  const hook = await renderHook(() => useBalances(ME));
  await waitFor(() => expect(hook.result.current.status).toBe('ok'));
  mockNode.coin = 5n * 10n ** 18n; // 4 ETH came in
  mockDisk.full = true;
  await act(async () => hook.result.current.refresh());
  expect(hook.result.current.status).toBe('ok');
  expect(hook.result.current.balances?.['ethereum:ETH']).toBe(5n * 10n ** 18n);
});
