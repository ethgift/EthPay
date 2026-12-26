/**
 * The screens ask for the PIN before a protected change, name the change for the leave (authGate), and change
 * nothing when the owner does not confirm (docs/security fixes auth-gates-rpc 1; audit H3, L32).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';

let mockOwnerSays = false;
const mockAuthorize = jest.fn(async (_prompt: string, _action?: unknown) => mockOwnerSays);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize, useAskPin: () => jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return { useNetwork: () => [NETWORKS.ethereum, () => {}] };
});
const mockClipboard = { text: '' };
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => mockClipboard.text) }));
const mockProbe = jest.fn(async (_url: string): Promise<number | null | 'unreached'> => 1);
jest.mock('@/core/chain/rpcUrl', () => ({ ...jest.requireActual('@/core/chain/rpcUrl'), probeChainId: (url: string) => mockProbe(url) }));
const mockSetRpcUrl = jest.fn(async (_n: string, _url: string | null) => {});
jest.mock('@/wallet/rpcKeys', () => ({ setRpcUrl: (n: string, url: string | null) => mockSetRpcUrl(n, url), ownRpcAllowed: () => true, OWN_RPC_NOT_HERE: '' }));

// eslint-disable-next-line import/first
import RpcPasteScreen from '@/app/settings/rpc-paste';

beforeEach(() => {
  mockAuthorize.mockClear();
  mockSetRpcUrl.mockClear();
  mockProbe.mockClear();
});

describe('H3: 7-6 registering the owner\'s endpoint', () => {
  async function paste() {
    await renderWithTheme(<RpcPasteScreen />);
    await act(async () => fireEvent.changeText(screen.getByLabelText('接続用のAPIキーまたはURL'), 'https://eth-mainnet.g.alchemy.com/v2/abcdefabcdefabcdefabcdefabcdefab'));
    await act(async () => {});
    return screen.getByText('登録する');
  }

  it('asks for the PIN with the host it will use, and registers nothing when the owner does not confirm', async () => {
    mockOwnerSays = false;
    const button = await paste();
    await act(async () => fireEvent.press(button));
    expect(mockAuthorize).toHaveBeenCalledWith('Ethereum の接続先を eth-mainnet.g.alchemy.com にします。', 'rpc.set');
    expect(mockSetRpcUrl).not.toHaveBeenCalled();
  });

  it('registers it once the owner confirms', async () => {
    mockOwnerSays = true;
    const button = await paste();
    await act(async () => fireEvent.press(button));
    expect(mockSetRpcUrl).toHaveBeenCalledWith('ethereum', 'https://eth-mainnet.g.alchemy.com/v2/abcdefabcdefabcdefabcdefabcdefab');
  });
});

describe('H3 / R2-L2 (D80): only the five providers EthPay knows', () => {
  async function type(text: string) {
    await renderWithTheme(<RpcPasteScreen />);
    await act(async () => fireEvent.changeText(screen.getByLabelText('接続用のAPIキーまたはURL'), text));
    await act(async () => {});
  }

  it('a look-alike host is refused, and nothing is sent to it (the key in its URL included)', async () => {
    await type('https://eth-mainnet.g-alchemy.app/v2/abcdefabcdefabcdefabcdefabcdefab');
    expect(screen.getByText(/EthPay が知っている接続先（Alchemy・Infura・QuickNode・Ankr・dRPC）だけ使えます。/)).toBeTruthy();
    expect(screen.queryByText('登録する')).toBeNull();
    expect(mockProbe).not.toHaveBeenCalled();
  });

  it('a local address, an IP, a user name or an odd port is refused with its reason', async () => {
    await type('https://192.168.1.10/rpc');
    expect(screen.getByText('この接続先は使えません。')).toBeTruthy();
    await act(async () => fireEvent.changeText(screen.getByLabelText('接続用のAPIキーまたはURL'), 'https://mainnet.infura.io:8545/v3/abc'));
    expect(screen.getByText('この形の URL は使えません。')).toBeTruthy();
    expect(mockProbe).not.toHaveBeenCalled();
  });

  it('the endpoint could not be reached: the key is not blamed, and pasting it again asks again (C301)', async () => {
    mockProbe.mockResolvedValueOnce('unreached');
    const url = 'https://mainnet.infura.io/v3/0123456789abcdef0123456789abcdef';
    await type(url);
    expect(screen.getByText('ネットワークにつながりませんでした。電波のよいところで、もう一度ためしてください。')).toBeTruthy();
    expect(screen.queryByText(/キーをもう一度/)).toBeNull();
    mockClipboard.text = url;
    await act(async () => fireEvent.press(screen.getByText('貼り付ける')));
    expect(screen.getByText('登録する')).toBeTruthy();
  });

  // Ankr's key is 64 hex characters, as a private key is: its guide has the URL copied (the owner, 2026-12-26).
  it("Ankr's URL is taken, its key in it not taken for a private key and wiped", async () => {
    const url = `https://rpc.ankr.com/eth/${'0123456789abcdef'.repeat(4)}`;
    await type(url);
    expect(screen.queryByText(/秘密鍵かひみつの言葉のようです/)).toBeNull();
    expect(screen.getByLabelText('接続用のAPIキーまたはURL').props.value).toBe(url);
    expect(mockProbe).toHaveBeenCalledWith(url);
    expect(screen.getByText('登録する')).toBeTruthy();
  });

  it("Ankr's key alone cannot be told from a private key: wiped, and nothing is asked", async () => {
    await type('0123456789abcdef'.repeat(4));
    expect(screen.getByText(/秘密鍵かひみつの言葉のようです/)).toBeTruthy();
    expect(mockProbe).not.toHaveBeenCalled();
  });

  it('Infura is taken as before', async () => {
    await type('https://mainnet.infura.io/v3/0123456789abcdef0123456789abcdef');
    expect(mockProbe).toHaveBeenCalledWith('https://mainnet.infura.io/v3/0123456789abcdef0123456789abcdef');
    expect(screen.getByText('登録する')).toBeTruthy();
  });
});
