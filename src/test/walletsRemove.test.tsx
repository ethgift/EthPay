import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import WalletsScreen from '@/app/manage/wallets';
import { setLanguage, t } from '@/i18n';
import { renderWithTheme } from '@/test/render';
import { light } from '@/theme/colors';
import { getActivityStore, submitTx } from '@/wallet/txActivity';

/**
 * Audit R2-L8: each address on the wallets screen says when it was added and how; 「このアドレスを使うのをやめる」
 * says what it will do, then asks for the PIN for that one change. The last address cannot be taken out of use.
 */
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (t: string) => mockToast(t) }) }));
let mockOwnerSays = true;
const mockAuthorize = jest.fn(async (_prompt: string, _action?: unknown, _opts?: unknown) => mockOwnerSays);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
// No RPC is asked whether an address is delegated (D97: walletsDelegatedD97.test.tsx).
jest.mock('@/wallet/delegation', () => ({ useDelegated: () => false }));

// Public development addresses (Hardhat/Foundry), no real funds.
const A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const K = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
const account = (id: string, walletId: string, address: string, name: string, addedAt?: number) => ({ id, walletId, index: walletId === 'wk' ? null : 0, address, name, icon: 'user', color: 'blue', ...(addedAt ? { addedAt } : null) });
const mockRemove = jest.fn(async (_id: string) => {});
const mockRepair = jest.fn(async (_id: string): Promise<'fixed' | 'removed'> => 'fixed');
let mockTwin = false;
let mockUnverified: ReturnType<typeof account>[] = [];
let mockState = {
  wallets: [
    { id: 'wp', kind: 'mnemonic', backup: 'none', createdAt: at(2026, 12, 1), origin: 'created' },
    { id: 'wk', kind: 'privateKey', backup: 'imported', createdAt: at(2026, 12, 9) },
  ],
  accounts: [account('a', 'wp', A, '貯金'), account('b', 'wp', B, 'おこづかい', at(2026, 12, 5)), account('k', 'wk', K, 'もらった鍵')],
  activeId: 'a',
};
jest.mock('@/wallet/WalletProvider', () => {
  class LastAddress extends Error {}
  return { LastAddress, useWallet: () => ({ accounts: mockState, unverified: mockUnverified, removeAccount: (id: string) => mockRemove(id), repairAccount: (id: string) => mockRepair(id), editAccount: jest.fn(), setActiveAccount: jest.fn(), addAddress: jest.fn(), startBackup: jest.fn(), phraseElsewhere: async () => mockTwin }) };
});

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
const open = (name: string) => press(screen.getByLabelText(new RegExp(`^${name} `)));

beforeEach(() => {
  jest.clearAllMocks();
  mockOwnerSays = true;
  mockUnverified = [];
});

describe('the wallets screen', () => {
  it('says of each address when it was added and how', async () => {
    await renderWithTheme(<WalletsScreen />);
    expect(screen.getByText('2026/12/1 追加・ここで作った')).toBeTruthy();
    expect(screen.getByText('2026/12/5 追加・ここで作った')).toBeTruthy();
    // Saved before the way was kept: told by its kind.
    expect(screen.getByText('2026/12/9 追加・鍵から読み込み')).toBeTruthy();
  });

  it('says which one of its secret words an address is, for reading them in again; a key has no number (C339)', async () => {
    await renderWithTheme(<WalletsScreen />);
    await open('貯金');
    expect(screen.getByText('1番目')).toBeTruthy();
    await screen.unmount();
    await renderWithTheme(<WalletsScreen />);
    await open('もらった鍵');
    expect(screen.queryByText(/番目$/)).toBeNull();
  });

  it('says what stopping does before it asks for the PIN: an imported key is erased from the phone', async () => {
    await renderWithTheme(<WalletsScreen />);
    await open('もらった鍵');
    await press(screen.getByText('このアドレスを使うのをやめる'));
    expect(screen.getByText('「もらった鍵」を使うのをやめますか？')).toBeTruthy();
    expect(screen.getByText('読み込んだ鍵も、この電話から消します。')).toBeTruthy();
    expect(screen.getByText('鍵の控えがなければ、このアドレスのお金は、もう動かせません。')).toBeTruthy();
    expect(screen.getByText('このアドレスにつないだサイトは、切れます。')).toBeTruthy();
    await press(screen.getByText('使うのをやめる'));
    expect(mockAuthorize).toHaveBeenCalledWith('読み込んだ鍵も、この電話から消します。「もらった鍵」（0x3C44CdDd…FA4293BC）を使うのをやめます。', 'account.remove', { high: true });
    expect(mockRemove).toHaveBeenCalledWith('k');
    expect(mockToast).toHaveBeenCalledWith('使うのをやめました');
  });

  it('what a site had waiting to go from it is taken back at once, and said (audit C287)', async () => {
    const waits = (from: string) => {
      const fee = { gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 1n, likelyFee: 1n };
      const w = submitTx({ from: from as never, networkId: 'ethereum', tx: { from, to: A, value: 1n } as never, fee, decoded: undefined, site: 'dex.example', origin: 'https://dex.example' });
      w.sent.catch(() => {});
      return w.id;
    };
    const [mine, other] = [waits(K), waits(B)];
    await renderWithTheme(<WalletsScreen />);
    await open('もらった鍵');
    await press(screen.getByText('このアドレスを使うのをやめる'));
    await press(screen.getByText('使うのをやめる'));
    const stateOf = (id: string) => getActivityStore().get().find((x) => x.id === id)?.state;
    expect([stateOf(mine), stateOf(other)]).toEqual(['cancelled', 'waiting']);
    expect(mockToast).toHaveBeenCalledWith('使うのをやめました\n発信待ちの取引 1 件を取り消しました');
  });

  it('nothing is removed when the owner does not confirm; the phrase stays while it has another address', async () => {
    mockOwnerSays = false;
    await renderWithTheme(<WalletsScreen />);
    await open('貯金');
    await press(screen.getByText('このアドレスを使うのをやめる'));
    expect(screen.getByText('ひみつの言葉は残ります。あとで、また加えられます。')).toBeTruthy();
    expect(screen.getByText('使用中のアドレスです。やめると「おこづかい」を使います。')).toBeTruthy();
    await press(screen.getByText('使うのをやめる'));
    expect(mockAuthorize).toHaveBeenCalledWith('「貯金」（0xf39Fd6e5…fFb92266）を使うのをやめます。', 'account.remove', { high: true });
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it.each(['en', 'de', 'fr', 'it', 'zh-Hant', 'zh-Hans'] as const)('in %s, the red button does not say "cancel" (audit A4-M12)', async (lang) => {
    setLanguage(lang);
    try {
      await renderWithTheme(<WalletsScreen />);
      await open('もらった鍵');
      await press(screen.getByText(t('このアドレスを使うのをやめる')));
      const labels = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
      expect(labels).toContain(t('使うのをやめる'));
      for (const cancel of ['やめる', 'キャンセル', '取り消す', '閉じる']) expect(labels).not.toContain(t(cancel));
      await press(screen.getByText(t('もどる')));
      expect(mockAuthorize).not.toHaveBeenCalled();
    } finally {
      setLanguage('ja');
    }
  });

  it('warns when the last address of a phrase not backed up would erase it', async () => {
    mockState = { ...mockState, accounts: [mockState.accounts[0], mockState.accounts[2]] };
    await renderWithTheme(<WalletsScreen />);
    await open('貯金');
    await press(screen.getByText('このアドレスを使うのをやめる'));
    expect(screen.getByText('このひみつの言葉のアドレスは、ほかにありません。ひみつの言葉も、この電話から消します。')).toBeTruthy();
    expect(screen.getByText('ひみつの言葉のバックアップが、まだです。消すと、このアドレスのお金は、もう動かせません。')).toBeTruthy();
    // The question says it too, before what else it does (C337).
    await press(screen.getByText('使うのをやめる'));
    expect(mockAuthorize).toHaveBeenCalledWith('ひみつの言葉も、この電話から消します。「貯金」（0xf39Fd6e5…fFb92266）を使うのをやめます。', 'account.remove', { high: true });
  });

  it.each(['paper', 'google', 'icloud', 'imported'])('warns also when the phrase to be erased counts as backed up: %s (audit A4-L25)', async (backup) => {
    const [words, key] = mockState.wallets;
    mockState = { ...mockState, wallets: [{ ...words, backup }, key] };
    await renderWithTheme(<WalletsScreen />);
    await open('貯金');
    await press(screen.getByText('このアドレスを使うのをやめる'));
    const line = screen.getByText('バックアップがなければ、このアドレスのお金は、もう動かせません。クラウドのバックアップには、パスワードも要ります。');
    expect(StyleSheet.flatten(line.props.style).color).toBe(light.danger);
    expect(screen.queryByText(/バックアップが、まだです/)).toBeNull();
  });

  it('the last address cannot be stopped', async () => {
    mockState = { ...mockState, wallets: [mockState.wallets[0]], accounts: [mockState.accounts[0]] };
    await renderWithTheme(<WalletsScreen />);
    await open('貯金');
    expect(screen.queryByText('このアドレスを使うのをやめる')).toBeNull();
    expect(screen.getByText('最後のアドレスなので、やめられません。')).toBeTruthy();
  });
});

describe('an address the vault did not give (audit L31)', () => {
  const PLANTED = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

  it('is shown in full and put right from the stored secret, with the PIN', async () => {
    mockUnverified = [account('x', 'wp', PLANTED, 'へんなアドレス')];
    await renderWithTheme(<WalletsScreen />);
    expect(screen.getByText('確かめられなかったアドレス')).toBeTruthy();
    // The button is not inside a part read as one: VoiceOver could not press it (audit A4, C322).
    const who = screen.getByLabelText(`へんなアドレス ${PLANTED} 確かめられませんでした`);
    expect(within(who).queryByLabelText('へんなアドレス を正しいアドレスに戻す')).toBeNull();
    await press(screen.getByLabelText('へんなアドレス を正しいアドレスに戻す'));
    expect(mockAuthorize).toHaveBeenCalledWith('「へんなアドレス」のアドレスを、保管しているひみつの言葉や鍵から作り直します。', 'account.repair', { high: true });
    expect(mockRepair).toHaveBeenCalledWith('x');
    expect(mockToast).toHaveBeenCalledWith('正しいアドレスに戻しました');
  });

  it('nothing changes when the PIN is not given', async () => {
    mockUnverified = [account('x', 'wp', PLANTED, 'へんなアドレス')];
    mockOwnerSays = false;
    await renderWithTheme(<WalletsScreen />);
    await press(screen.getByLabelText('へんなアドレス を正しいアドレスに戻す'));
    expect(mockRepair).not.toHaveBeenCalled();
  });
});

describe('addresses brought in from outside (audit R2-L9)', () => {
  beforeEach(() => {
    mockState = {
      wallets: [
        { id: 'wp', kind: 'mnemonic', backup: 'paper', createdAt: at(2026, 12, 1), origin: 'created' },
        { id: 'wi', kind: 'mnemonic', backup: 'imported', createdAt: at(2026, 12, 2), origin: 'words' },
        { id: 'wk', kind: 'privateKey', backup: 'imported', createdAt: at(2026, 12, 9) },
      ],
      accounts: [account('a', 'wp', A, '貯金'), account('b', 'wi', B, 'もらった言葉'), account('k', 'wk', K, 'もらった鍵')],
      activeId: 'a',
    };
  });

  it.each([true, false])('the last address of a phrase that is in another card too (%s): the words are not said to be erased (C338)', async (twin) => {
    mockTwin = twin;
    await renderWithTheme(<WalletsScreen />);
    await open('もらった言葉');
    await press(screen.getByText('このアドレスを使うのをやめる'));
    expect(!!screen.queryByText(/ひみつの言葉も、この電話から消します。/)).toBe(!twin);
    expect(!!screen.queryByText('ひみつの言葉は残ります。あとで、また加えられます。')).toBe(twin);
    expect(!!screen.queryByText(/もう動かせません/)).toBe(!twin);
    await press(screen.getByText('使うのをやめる'));
    expect(mockAuthorize.mock.calls[0][0].startsWith('ひみつの言葉も')).toBe(!twin);
    mockTwin = false;
  });

  it('are marked 「外から読み込み」 in the caution colour, words and keys alike', async () => {
    await renderWithTheme(<WalletsScreen />);
    const marks = screen.getAllByText('外から読み込み');
    expect(marks).toHaveLength(2);
    for (const m of marks) expect(StyleSheet.flatten(m.props.style).color).toBe(light.warn);
  });
});
