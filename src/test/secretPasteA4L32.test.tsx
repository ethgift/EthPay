/**
 * Secret words or a private key put into a field from the clipboard do not stay on it (audit A4-L32): the screen for
 * the connection key said 「（消しました）」 of what it had dropped, while the copied words were still there for the next
 * app or the next paste; the import screen emptied the clipboard only after its own button, not after the phone's own
 * paste menu. (Since D9 that menu does not reach the fields of the import screen: they only show what EthPay's own keys
 * typed, and its button is the one way to paste.) Real screens; the clipboard is a stand-in that keeps its text.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import RpcPasteScreen from '@/app/settings/rpc-paste';
import { pressButton, shownField, typeOnKeys } from '@/test/ownKeys';
import { renderWithTheme } from '@/test/render';
import ImportScreen from '@/wallet/screens/ImportScreen';

// Public development phrase and key (Hardhat/Foundry), no real funds.
const WORDS = 'test test test test test test test test test test test junk';
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

const mockClip = { text: '', refuses: false };
jest.mock('expo-clipboard', () => ({
  getStringAsync: async () => mockClip.text,
  setStringAsync: async (s: string) => {
    if (mockClip.refuses) throw new Error('refused');
    mockClip.text = s;
    return true;
  },
}));
const mockRouter = { back: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => ({}), useFocusEffect: () => {}, useIsFocused: () => true, usePreventRemove: () => {}, Stack: { Screen: () => null } }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return { useNetwork: () => [NETWORKS.ethereum, () => {}] };
});
jest.mock('@/wallet/rpcKeys', () => ({ setRpcUrl: jest.fn(), ownRpcAllowed: () => true, OWN_RPC_NOT_HERE: '' }));
jest.mock('@/core/chain/rpcUrl', () => ({ ...jest.requireActual('@/core/chain/rpcUrl'), probeChainId: async () => null }));
const mockWallet = { status: 'new', startImport: jest.fn(), addWallet: jest.fn(async () => {}) };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('expo-camera', () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: true }, jest.fn()] }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
jest.mock('@/wallet/a11yGuard', () => ({
  useA11yGuard: () => ({ screenReader: false, assistOn: false, untrusted: [] }),
  useStrictGuard: () => false,
  serviceNames: () => '',
  openAccessibilitySettings: async () => {},
}));

const field = (label: string) => screen.getAllByLabelText(label).find((x) => x.props.onChangeText)!;
const put = (label: string, text: string) => act(async () => void fireEvent.changeText(field(label), text));

beforeEach(() => {
  mockClip.text = 'something else';
  mockClip.refuses = false;
});

describe('接続用のAPIキー', () => {
  const FIELD = '接続用のAPIキーまたはURL';
  const GONE = '秘密鍵かひみつの言葉のようです。ここには入れません（消しました）。';

  it.each([
    ['the words', WORDS],
    ['a private key', KEY],
  ])('%s by 「貼り付ける」: gone from the field and from the clipboard', async (_what, secret) => {
    mockClip.text = secret;
    await renderWithTheme(<RpcPasteScreen />);
    await act(async () => void fireEvent.press(screen.getByText('貼り付ける')));
    expect(screen.getByText(GONE)).toBeTruthy();
    expect(field(FIELD).props.value).toBe('');
    expect(mockClip.text).toBe('');
  });

  it('by the phone’s own paste menu too', async () => {
    mockClip.text = WORDS;
    await renderWithTheme(<RpcPasteScreen />);
    await put(FIELD, WORDS);
    expect(screen.getByText(GONE)).toBeTruthy();
    expect(mockClip.text).toBe('');
  });

  it('a key for the connection stays copied: it is no secret of the wallet', async () => {
    const url = 'https://eth-mainnet.g.alchemy.com/v2/abcdefghijklmnopqrstuvwxyz012345';
    mockClip.text = url;
    await renderWithTheme(<RpcPasteScreen />);
    await act(async () => void fireEvent.press(screen.getByText('貼り付ける')));
    expect(field(FIELD).props.value).toBe(url);
    expect(mockClip.text).toBe(url);
  });

  it('a phone that will not empty it: the field is emptied and the line is shown all the same', async () => {
    mockClip.text = WORDS;
    mockClip.refuses = true;
    await renderWithTheme(<RpcPasteScreen />);
    await act(async () => void fireEvent.press(screen.getByText('貼り付ける')));
    expect(field(FIELD).props.value).toBe('');
    expect(screen.getByText(GONE)).toBeTruthy();
  });
});

describe('ウォレットの読み込み', () => {
  it('the words, or one of them, by 「言葉を貼り付ける」: the clipboard is emptied', async () => {
    await renderWithTheme(<ImportScreen />);
    mockClip.text = 'junk';
    await pressButton('言葉を貼り付ける');
    expect(shownField('1番目の言葉').props.value).toBe('junk');
    expect(mockClip.text).toBe('');
    mockClip.text = WORDS;
    await pressButton('言葉を貼り付ける');
    expect(mockRouter.push).toHaveBeenCalledWith('/pick-address');
    expect(mockClip.text).toBe('');
  });

  it('a word typed, or taken with 「つぎへ」, leaves the clipboard alone', async () => {
    await renderWithTheme(<ImportScreen />);
    await typeOnKeys('test junk ju');
    expect(shownField('3番目の言葉').props.value).toBe('ju');
    expect(mockClip.text).toBe('something else');
  });

  it('a private key by 「貼り付ける」: the clipboard is emptied; typed, it is left alone', async () => {
    await renderWithTheme(<ImportScreen />);
    await act(async () => void fireEvent.press(screen.getByText('秘密鍵')));
    await typeOnKeys('ac0974');
    expect(shownField('秘密鍵').props.value).toBe('ac0974');
    expect(mockClip.text).toBe('something else');
    mockClip.text = KEY;
    await pressButton('貼り付ける');
    expect(mockWallet.startImport).toHaveBeenCalledWith(expect.objectContaining({ kind: 'privateKey', hex: KEY.slice(2) }));
    expect(mockClip.text).toBe('');
  });
});
