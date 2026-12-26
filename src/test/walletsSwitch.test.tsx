/**
 * Switching the address in use from ウォレットの管理 asks for no PIN or fingerprint (owner, 2026-12-23; it did since audit
 * R2-M3, D79), and goes straight back to Home when the screen was opened from there. The address's name, icon and
 * colour are still confirmed, and an address brought in from outside carries its caution in the sheet (R2-L9).
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import WalletsScreen from '@/app/manage/wallets';
import { renderWithTheme } from '@/test/render';
import { IMPORT_WARNING } from '@/wallet/importWarning';

let mockParams: { from?: string } = {};
const mockRouter = { back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, useRouter: () => mockRouter }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (t: string) => mockToast(t) }) }));
const mockAuthorize = jest.fn(async (..._a: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/wallet/delegation', () => ({ useDelegated: () => false }));

// Public development addresses (Hardhat/Foundry), no real funds.
const account = (id: string, walletId: string, address: string, name: string) => ({ id, walletId, index: 0, address, name, icon: 'user', color: 'blue' });
const mockState = {
  wallets: [
    { id: 'wp', kind: 'mnemonic', backup: 'paper', createdAt: 1, origin: 'created' },
    // Backed up here since: still brought in from outside.
    { id: 'wi', kind: 'mnemonic', backup: 'google', createdAt: 2, origin: 'words' },
    { id: 'wk', kind: 'privateKey', backup: 'imported', createdAt: 3 },
  ],
  accounts: [
    account('a', 'wp', '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', '貯金'),
    account('b', 'wp', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 'おこづかい'),
    account('c', 'wi', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', 'もらった言葉'),
    account('d', 'wk', '0x90F79bf6EB2c4f870365E785982E1f101E93b906', 'もらった鍵'),
  ],
  activeId: 'a',
};
const mockUse = jest.fn((_id: string) => {});
const mockEdit = jest.fn((_id: string, _patch: object) => {});
jest.mock('@/wallet/WalletProvider', () => {
  class LastAddress extends Error {}
  return { LastAddress, useWallet: () => ({ phraseElsewhere: async () => false, accounts: mockState, unverified: [], editAccount: mockEdit, setActiveAccount: mockUse, addAddress: jest.fn(), startBackup: jest.fn() }) };
});

const press = async (text: string) => {
  await act(async () => {
    fireEvent.press(screen.getByText(text));
  });
};
const open = async (name: string) => {
  await act(async () => {
    fireEvent.press(screen.getByLabelText(new RegExp(`^${name} `)));
  });
};
const rename = async (name: string) => {
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('アドレスの名前'), name);
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
});

describe('switching', () => {
  it.each(['おこづかい', 'もらった言葉', 'もらった鍵'])('asks for nothing: %s', async (name) => {
    await renderWithTheme(<WalletsScreen />);
    await open(name);
    await press('これを使う');
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockUse.mock.calls).toEqual([[mockState.accounts.find((a) => a.name === name)!.id]]);
    expect(mockEdit).not.toHaveBeenCalled();
  });

  it('with a new name too: one confirmation, for the name only; both are done', async () => {
    await renderWithTheme(<WalletsScreen />);
    await open('もらった鍵');
    await rename('お店');
    await press('これを使う');
    expect(mockAuthorize.mock.calls).toEqual([['名前を「お店」に変えます。いまの名前は「もらった鍵」（0x90F79bf6…1E93b906）です。', 'account.edit']]);
    expect(mockUse.mock.calls).toEqual([['d']]);
    expect(mockEdit.mock.calls).toEqual([['d', { name: 'お店' }]]);
  });

  it('with a new name whose confirmation is cancelled: the name is dropped, the switch stays', async () => {
    mockAuthorize.mockResolvedValueOnce(false);
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    await rename('お店');
    await press('これを使う');
    expect(mockEdit).not.toHaveBeenCalled();
    expect(mockUse.mock.calls).toEqual([['b']]);
  });

  it("with another address's name: the toast, and nothing changes", async () => {
    mockParams = { from: 'home' };
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    await rename('貯金');
    await press('これを使う');
    expect(mockToast).toHaveBeenCalledWith('同じ名前のアドレスがあります。ほかの名前にしてください');
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockUse).not.toHaveBeenCalled();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    // The screen still works: the next one goes through.
    await open('おこづかい');
    await press('これを使う');
    expect(mockUse.mock.calls).toEqual([['b']]);
  });
});

describe('the caution about a key or words somebody gave stands in the sheet', () => {
  it.each([
    ['もらった鍵', () => IMPORT_WARNING.key],
    ['もらった言葉', () => IMPORT_WARNING.words],
  ])('%s', async (name, text) => {
    await renderWithTheme(<WalletsScreen />);
    await open(name);
    expect(screen.getByTestId('use-warning')).toHaveTextContent(text());
  });

  it('not for a phrase made here', async () => {
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    expect(screen.getByText('これを使う')).toBeTruthy();
    expect(screen.queryByTestId('use-warning')).toBeNull();
  });
});

describe('back to Home', () => {
  it('opened from Home: after a switch, once, with the sheet gone, however often it is pressed', async () => {
    mockParams = { from: 'home' };
    // The sheet must have gone by then: nothing is left over Home.
    mockRouter.dismissTo.mockImplementation(() => expect(screen.queryByLabelText('アドレスの編集')).toBeNull());
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    const use = screen.getByText('これを使う');
    await act(async () => {
      fireEvent.press(use);
      fireEvent.press(use);
    });
    await waitFor(() => expect(mockRouter.dismissTo).toHaveBeenCalled());
    expect(mockRouter.dismissTo.mock.calls).toEqual([['/']]);
    expect(mockUse.mock.calls).toEqual([['b']]);
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('with a new name: only once the confirmation is answered, also with no', async () => {
    mockParams = { from: 'home' };
    let answer: (ok: boolean) => void = () => {};
    mockAuthorize.mockImplementationOnce(() => new Promise<boolean>((r) => (answer = r)));
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    await rename('お店');
    await press('これを使う');
    expect(mockUse).toHaveBeenCalledWith('b');
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    await act(async () => answer(false));
    await waitFor(() => expect(mockRouter.dismissTo.mock.calls).toEqual([['/']]));
  });

  it('the screen has gone meanwhile (swiped back, or the app locked): nothing is navigated', async () => {
    mockParams = { from: 'home' };
    let answer: (ok: boolean) => void = () => {};
    mockAuthorize.mockImplementationOnce(() => new Promise<boolean>((r) => (answer = r)));
    const view = await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    await rename('お店');
    await press('これを使う');
    await view.unmount();
    await act(async () => answer(false));
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  it('stays after a name change alone, after closing the sheet, and on the address already in use', async () => {
    mockParams = { from: 'home' };
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    await rename('お店');
    await press('とじる');
    expect(mockEdit).toHaveBeenCalledWith('b', { name: 'お店' });
    await open('おこづかい');
    await press('とじる');
    await open('貯金');
    await press('これを使う');
    expect(mockUse).not.toHaveBeenCalled();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  it('opened from Settings, the receive screen or a register: stays', async () => {
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    await press('これを使う');
    expect(mockUse).toHaveBeenCalledWith('b');
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });
});

describe('no room left on the phone (audit A4, C258, J44)', () => {
  const FULL = '空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。';
  const full = () => {
    throw new Error('Error code 13: database or disk is full');
  };

  it('switching: why is said, and Home is not gone to as if it were done', async () => {
    mockParams = { from: 'home' };
    mockUse.mockImplementationOnce(full);
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    await press('これを使う');
    await act(async () => {});
    expect(mockToast.mock.calls).toEqual([[FULL]]);
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  it('a new name: why, and not only that it was not saved', async () => {
    mockEdit.mockImplementationOnce(full);
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    await rename('お店');
    await press('これを使う');
    await act(async () => {});
    expect(mockToast.mock.calls).toEqual([[FULL]]);
  });
});
