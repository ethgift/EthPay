/**
 * ウォレットの管理: every phrase has the one row 「バックアップ」 (owner, 2026-12-22), in red as 「バックアップする」 while it is not
 * backed up (2026-12-23), brought in or made
 * here, to the ways to back it up (6-2) for that phrase; also where the phone has no cloud. A private key has none.
 */
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { processColor, StyleSheet } from 'react-native';

import WalletsScreen from '@/app/manage/wallets';
import { renderWithTheme } from '@/test/render';
import { light } from '@/theme/colors';
import { setCloudStoreForTest } from '@/wallet/cloudBackup';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useRouter: () => ({ back: jest.fn(), push: (to: string) => mockPush(to) }) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => true) }));
jest.mock('@/wallet/delegation', () => ({ useDelegated: () => false }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

// Public development addresses (Hardhat/Foundry), no real funds.
const A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const C = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const D = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
const account = (id: string, walletId: string, address: string, name: string) => ({ id, walletId, index: 0, address, name, icon: 'user', color: 'blue' });
let mockState: { wallets: object[]; accounts: ReturnType<typeof account>[]; activeId: string } = {
  wallets: [
    { id: 'w1', kind: 'mnemonic', backup: 'none', createdAt: 1, origin: 'created' },
    { id: 'w2', kind: 'mnemonic', backup: 'paper', createdAt: 2, origin: 'created' },
    { id: 'w3', kind: 'mnemonic', backup: 'imported', createdAt: 3, origin: 'words' },
    { id: 'k1', kind: 'privateKey', backup: 'imported', createdAt: 4, origin: 'key' },
  ],
  accounts: [account('a', 'w1', A, '貯金'), account('b', 'w2', B, 'おこづかい'), account('c', 'w3', C, 'むかし'), account('d', 'k1', D, 'かぎ')],
  activeId: 'a',
};
const mockStartBackup = jest.fn();
jest.mock('@/wallet/WalletProvider', () => {
  class LastAddress extends Error {}
  return { LastAddress, useWallet: () => ({ accounts: mockState, unverified: [], removeAccount: jest.fn(), repairAccount: jest.fn(), editAccount: jest.fn(), setActiveAccount: jest.fn(), addAddress: jest.fn(), startBackup: (id: string) => mockStartBackup(id) }) };
});

beforeEach(() => {
  jest.clearAllMocks();
  // No cloud on this phone: the row leads to 6-2 all the same, where the words can be written down.
  setCloudStoreForTest(null);
});
afterEach(() => setCloudStoreForTest(undefined));

it('one row for each phrase, none for a private key; each opens the ways to back up that phrase', async () => {
  await renderWithTheme(<WalletsScreen />);
  expect(screen.getAllByText('バックアップする')).toHaveLength(1);
  const rows = screen.getAllByText(/^バックアップ(する)?$/);
  expect(rows).toHaveLength(3);
  for (const [i, id] of ['w1', 'w2', 'w3'].entries()) {
    await act(async () => {
      fireEvent.press(rows[i]);
    });
    expect(mockStartBackup).toHaveBeenLastCalledWith(id);
    expect(mockPush).toHaveBeenLastCalledWith('/backup-method');
  }
  // The two rows it took the place of.
  expect(screen.queryByText('ひみつの言葉を見る')).toBeNull();
  expect(screen.queryByText('クラウドに保存')).toBeNull();
});

it('the badges stay as they were, and the red one can still be pressed', async () => {
  await renderWithTheme(<WalletsScreen />);
  expect(screen.getByText('紙のメモで保管済')).toBeTruthy();
  expect(screen.getAllByText('外から読み込み')).toHaveLength(2);
  await act(async () => {
    fireEvent.press(screen.getByText('バックアップ未完了'));
  });
  expect(mockStartBackup.mock.calls).toEqual([['w1']]);
  expect(mockPush).toHaveBeenCalledWith('/backup-method');
});

type Host = ReturnType<typeof screen.getByText>;
/** The colours the icons under an element are drawn in. */
function strokes(el: Host): unknown[] {
  const own = (el.props.stroke as { payload?: unknown } | undefined)?.payload;
  const under = el.children.flatMap((c) => (typeof c === 'string' ? [] : strokes(c)));
  return [...new Set(own === undefined ? under : [own, ...under])];
}

describe('the tags of the backups made (owner, 2026-12-23)', () => {
  const whole = mockState;
  afterEach(() => void (mockState = whole));
  const show = async (w: object) => {
    mockState = { ...whole, wallets: [{ id: 'w1', kind: 'mnemonic', createdAt: 1, origin: 'created', ...w }], accounts: [whole.accounts[0]] };
    await renderWithTheme(<WalletsScreen />);
    return within(screen.getByTestId('badges')).getAllByText(/./).map((x) => x.props.children);
  };

  it.each([
    [{ backup: 'none' }, ['バックアップ未完了']],
    [{ backup: 'paper' }, ['紙のメモで保管済']],
    [{ backup: 'google' }, ['Googleに保存済']],
    [{ backup: 'icloud' }, ['iCloudに保存済']],
    [{ backup: 'google', paper: true }, ['Googleに保存済', '紙のメモで保管済']],
    [{ backup: 'icloud', paper: true }, ['iCloudに保存済', '紙のメモで保管済']],
    [{ backup: 'imported', origin: 'words' }, ['外から読み込み']],
    [{ backup: 'google', paper: true, origin: 'words' }, ['Googleに保存済', '紙のメモで保管済']],
  ])('%j: %j', async (w, tags) => {
    expect(await show(w)).toEqual(tags);
  });

  it('side by side, on a second line where there is no room, and never cut off with a large text size', async () => {
    await show({ backup: 'google', paper: true });
    const row = screen.getByTestId('badges');
    expect(StyleSheet.flatten(row.props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    for (const text of within(row).getAllByText(/./)) {
      expect(text.props.numberOfLines).toBeUndefined();
      expect(StyleSheet.flatten(text.parent!.props.style)).toMatchObject({ minHeight: 24, maxWidth: '100%' });
      expect(StyleSheet.flatten(text.parent!.props.style).height).toBeUndefined();
    }
  });

  it.each([
    [{ backup: 'none' }, 'バックアップする', light.danger],
    [{ backup: 'paper' }, 'バックアップ', light.accent],
    [{ backup: 'google' }, 'バックアップ', light.accent],
    [{ backup: 'google', paper: true }, 'バックアップ', light.accent],
    [{ backup: 'imported', origin: 'words' }, 'バックアップ', light.accent],
  ])('the row under %j: %s', async (w, text, color) => {
    await show(w);
    const row = screen.getByText(/^バックアップ(する)?$/);
    expect(row.props.children).toBe(text);
    expect(StyleSheet.flatten(row.props.style).color).toBe(color);
    // The icon in the same colour.
    expect(strokes(row.parent!)).toEqual([processColor(color)]);
  });
});
