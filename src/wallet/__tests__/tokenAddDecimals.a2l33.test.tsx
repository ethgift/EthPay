/**
 * A2-L33 (docs/security/AUDIT_2026-12-11.md): 7-8 トークンの追加 keeps what it reads for good (the token's decimals, so
 * every amount of it and the sends that ask for the PIN). It read one RPC's answer, so an RPC that says decimals() = 18
 * for USDC (6) would have USDC kept with 18. The network's public RPCs are now asked alongside; when one answers
 * otherwise, the screen says what it says of an address with no token. The real TokenAddScreen, opened with the
 * address (as after a payment in a token that is not registered, audit M15), over viem custom transports behind the
 * real createChainClient: nothing reaches the network.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { custom, decodeFunctionData, encodeFunctionResult, erc20Abi } from 'viem';

import TokenAddScreen from '@/app/manage/token-add';
import { createChainClient, type ChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';

import { tokenDraft } from '../tokenDraft';
import { getTokenStore, NO_TOKEN_PREFS } from '../tokenState';

// USDC's public contract on Ethereum. Nothing is sent.
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

/** One RPC, and the decimals it says USDC has. */
const rpc = (decimals: number): ChainClient =>
  createChainClient(
    NETWORKS.ethereum,
    [],
    custom(
      {
        async request({ method, params }: { method: string; params?: unknown }) {
          if (method === 'eth_chainId') return '0x1';
          if (method === 'eth_getCode') return '0x6080604052';
          if (method === 'eth_call') {
            const [{ data }] = params as [{ data: `0x${string}` }];
            const { functionName } = decodeFunctionData({ abi: erc20Abi, data });
            if (functionName === 'name') return encodeFunctionResult({ abi: erc20Abi, functionName: 'name', result: 'USD Coin' });
            if (functionName === 'symbol') return encodeFunctionResult({ abi: erc20Abi, functionName: 'symbol', result: 'USDC' });
            if (functionName === 'decimals') return encodeFunctionResult({ abi: erc20Abi, functionName: 'decimals', result: decimals });
          }
          throw new Error(`unexpected ${method}`);
        },
      },
      { retryCount: 0 },
    ),
  );

const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
const mockParams = { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' };
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: (...a: unknown[]) => mockRouter.push(...a),
    back: () => mockRouter.back(),
    dismissTo: (...a: unknown[]) => mockRouter.dismissTo(...a),
    canGoBack: () => true,
  }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => mockParams,
  Redirect: () => null,
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: () => {} }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
// No picture is looked for.
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
/** The wallet's RPC (getClient) and the public RPCs (publicOpinions). */
const mockRpc: { wallet: ChainClient | null; pub: ChainClient[] } = { wallet: null, pub: [] };
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [{ id: 'ethereum', name: 'Ethereum' }, jest.fn()], getClient: () => mockRpc.wallet }));
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => mockRpc.pub, opinions: () => mockRpc.pub }));

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  getTokenStore().update(() => NO_TOKEN_PREFS);
  tokenDraft.clear();
});

describe('7-8 トークンの追加, a token the app does not know (A2-L33)', () => {
  it('says no token is found when the public RPCs give other decimals than the wallet RPC, and offers nothing to keep', async () => {
    mockRpc.wallet = rpc(18);
    mockRpc.pub = [rpc(6), rpc(6)];
    await renderWithTheme(<TokenAddScreen />);
    expect(await screen.findByText('Ethereum では、このアドレスのトークンが見つかりません')).toBeTruthy();
    expect(screen.getByDisplayValue(USDC)).toBeTruthy();
    expect(screen.queryByText('USD Coin')).toBeNull();
    await press(screen.getByText('つぎへ'));
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(tokenDraft.get()).toBeNull();
  });

  it('shows the token as before when every RPC gives the same, and goes on with its 6 decimals', async () => {
    mockRpc.wallet = rpc(6);
    mockRpc.pub = [rpc(6), rpc(6)];
    await renderWithTheme(<TokenAddScreen />);
    expect(await screen.findByText('USD Coin')).toBeTruthy();
    expect(screen.getByText('USDC')).toBeTruthy();
    expect(screen.queryByText(/見つかりません/)).toBeNull();
    await press(screen.getByText('つぎへ'));
    expect(mockRouter.push).toHaveBeenCalledWith('/manage/token-look');
    expect(tokenDraft.get()).toMatchObject({ symbol: 'USDC', name: 'USD Coin', decimals: 6, address: USDC });
  });
});
