/**
 * 7-7 ネットワークの追加 (D138, audit A2-L51): a built-in network's name and a fee currency the app knows as a token
 * are refused with a red line, and 追加する cannot be pressed; a full-width symbol is kept half-width. The endpoint is
 * made up and never asked: its chain ID is stood in for.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';

const mockRouter = { back: jest.fn(), push: jest.fn() };
/** The guard against going back: what `usePreventRemove` was last given. */
const mockGuard: { on: boolean; back: () => void } = { on: false, back: () => {} };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, usePreventRemove: (on: boolean, back: () => void) => void Object.assign(mockGuard, { on, back }) }));
const mockClip = { text: '' };
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => mockClip.text }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
const mockAuthorize = jest.fn(async (_p: string, _a?: unknown, _o?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockChainId: { value: number | 'unreached' } = { value: 7_777_777 };
jest.mock('@/core/chain/rpcUrl', () => ({ ...jest.requireActual('@/core/chain/rpcUrl'), probeChainId: async () => mockChainId.value }));
const mockAdd = jest.fn();
jest.mock('@/wallet/networkState', () => ({ addCustomNetwork: (n: unknown) => mockAdd(n) }));

// eslint-disable-next-line import/first
import NetworkAddScreen from '@/app/settings/network-add';

const type = async (label: string, text: string) => {
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText(label), text);
  });
};
const press = async (text: string) => {
  await act(async () => {
    fireEvent.press(screen.getByText(text));
  });
};
type Node = { props: { accessibilityState?: { disabled?: boolean } }; parent: Node | null };
const disabled = (text: string) => {
  let el = screen.getByText(text) as unknown as Node | null;
  while (el && el.props.accessibilityState === undefined) el = el.parent;
  return !!el?.props.accessibilityState?.disabled;
};

async function toName() {
  await renderWithTheme(<NetworkAddScreen />);
  await type('https:// で始まる URL', 'https://rpc.example.invalid');
  await act(async () => {});
  await press('つぎへ');
}

beforeEach(() => {
  jest.clearAllMocks();
  mockChainId.value = 7_777_777;
});

describe('7-7 ネットワークの追加 (D138)', () => {
  it('J47: an endpoint that could not be reached is asked again when the same URL is pasted again', async () => {
    mockChainId.value = 'unreached';
    mockClip.text = 'https://rpc.example.invalid';
    await renderWithTheme(<NetworkAddScreen />);
    await press('貼り付ける');
    expect(screen.getByText('つながりませんでした')).toBeTruthy();
    expect(disabled('つぎへ')).toBe(true);
    mockChainId.value = 7_777_777;
    await press('貼り付ける');
    expect(screen.queryByText('つながりませんでした')).toBeNull();
    expect(screen.getByText('チェーンID 7777777 につながりました')).toBeTruthy();
    expect(disabled('つぎへ')).toBe(false);
  });

  it('a built-in network\'s name: 「同じ名前のネットワークがあります」, and つぎへ cannot be pressed', async () => {
    await toName();
    await type('名前（たとえば Arbitrum）', 'Ｅthereum');
    expect(screen.getByText('同じ名前のネットワークがあります')).toBeTruthy();
    expect(disabled('つぎへ')).toBe(true);
    await type('名前（たとえば Arbitrum）', 'Arbitrum');
    expect(screen.queryByText('同じ名前のネットワークがあります')).toBeNull();
    expect(disabled('つぎへ')).toBe(false);
  });

  it('JPYC or COINU for the fee currency: 「アプリが知っているトークンの名前なので使えません」, and nothing is added', async () => {
    await toName();
    await type('名前（たとえば Arbitrum）', 'Arbitrum');
    await press('つぎへ');
    await type('通貨の記号（たとえば ETH）', 'ＪＰＹＣ');
    expect(screen.getByText('アプリが知っているトークンの名前なので使えません')).toBeTruthy();
    expect(disabled('追加する')).toBe(true);
    await press('追加する');
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockAdd).not.toHaveBeenCalled();
    await type('通貨の記号（たとえば ETH）', 'COINU');
    expect(screen.getByText('アプリが知っているトークンの名前なので使えません')).toBeTruthy();
  });

  it('a full-width ＥＴＨ is added as ETH', async () => {
    await toName();
    await type('名前（たとえば Arbitrum）', 'Arbitrum');
    await press('つぎへ');
    await type('通貨の記号（たとえば ETH）', 'ＥＴＨ');
    expect(screen.queryByText('アプリが知っているトークンの名前なので使えません')).toBeNull();
    await press('追加する');
    expect(mockAdd).toHaveBeenCalledWith({ chainId: 7_777_777, name: 'Arbitrum', rpc: 'https://rpc.example.invalid', symbol: 'ETH', explorer: null });
  });
});

describe('A4-L65: a number of a well-known network with real money', () => {
  const last = async () => {
    await toName();
    await type('名前（たとえば Arbitrum）', 'テスト');
    await press('つぎへ');
    await type('通貨の記号（たとえば ETH）', 'TEST');
  };

  it('56: the last screen says whose it is; another currency sign does not stop it', async () => {
    mockChainId.value = 56;
    await last();
    expect(screen.getByText('この番号は BNB Smart Chain（本物のお金のネットワーク）のものです')).toBeTruthy();
    await press('追加する');
    expect(mockAdd).toHaveBeenCalledWith(expect.objectContaining({ chainId: 56, name: 'テスト', symbol: 'TEST' }));
    // The question gives the number and the endpoint, and reads the warnings of the screens before again (C290).
    expect(mockAuthorize).toHaveBeenLastCalledWith('チェーンID 56、接続先 example.invalid のネットワーク「テスト」を追加します。', 'network.add', {
      warning: expect.stringMatching(/^この番号は BNB Smart Chain（本物のお金のネットワーク）のものです\n知らないネットワークでは、偽の/),
    });
  });

  it('a number the app does not know: nothing is said', async () => {
    await last();
    expect(screen.queryByText(/本物のお金/)).toBeNull();
  });
});

it('the phone’s own way back goes one step back, with what was typed kept; once added it leaves the screen (C316)', async () => {
  await toName();
  expect(mockGuard.on).toBe(true);
  await type('名前（たとえば Arbitrum）', 'Arbitrum');
  await press('つぎへ');
  await act(async () => mockGuard.back());
  expect(screen.getByLabelText('名前（たとえば Arbitrum）').props.value).toBe('Arbitrum');
  await act(async () => mockGuard.back());
  expect(screen.getByLabelText('https:// で始まる URL').props.value).toBe('https://rpc.example.invalid');
  // On the first step, back is back.
  expect(mockGuard.on).toBe(false);
  await press('つぎへ');
  await press('つぎへ');
  expect(mockRouter.back).not.toHaveBeenCalled();
  await press('追加する');
  expect(mockGuard.on).toBe(false);
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});
