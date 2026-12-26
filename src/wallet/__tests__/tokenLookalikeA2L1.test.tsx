/**
 * Audit A2-L1 at the screens: a contract whose symbol is "JPY" + U+E0100 (VARIATION SELECTOR-17) + "C". The contract
 * is played by a viem custom transport behind the real createChainClient, so readTokenInfo, cleanTokenText,
 * customToken, imitated, applyPaymentText and TokenAddScreen are the app's own; the router, toasts, the storage driver
 * and the token icon lookup are stood in for, as in the app's other screen tests. Adapted from the PoC
 * docs/security/poc/2026-12-11/tests/F18-01-code/token-add-screen.test.tsx.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { custom, decodeFunctionData, encodeFunctionResult, erc20Abi } from 'viem';

import TokenAddScreen from '@/app/manage/token-add';
import { createChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { applyPaymentText } from '@/wallet/applyPayment';
import { sendDraft, sendSymbol, unregisteredOf } from '@/wallet/sendDraft';
import { tokenDraft } from '@/wallet/tokenDraft';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

const VS17 = String.fromCodePoint(0xe0100);
// Public development addresses (Hardhat/Foundry defaults): nothing real.
const FAKE = '0x5FC8d32690cc91D4c39d9d3abcBD16989F875707';
const PLAIN = '0x0165878A594ca255338adfa4d48449f69242Eb8F';
const PAYEE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const ME = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const CONTRACTS: Record<string, { name: string; symbol: string }> = {
  [FAKE.toLowerCase()]: { name: '日本円のステーブルコイン', symbol: `JPY${VS17}C` },
  [PLAIN.toLowerCase()]: { name: '日本円のステーブルコイン', symbol: 'JPYC' },
};

const mockClient = createChainClient(
  NETWORKS.ethereum,
  [],
  custom({
    async request({ method, params }: { method: string; params?: unknown }) {
      if (method === 'eth_chainId') return '0x1';
      if (method === 'eth_getCode') return '0x6080604052';
      if (method === 'eth_call') {
        const [{ to, data }] = params as [{ to: string; data: `0x${string}` }];
        const c = CONTRACTS[to.toLowerCase()];
        const { functionName } = decodeFunctionData({ abi: erc20Abi, data });
        if (c && functionName === 'name') return encodeFunctionResult({ abi: erc20Abi, functionName: 'name', result: c.name });
        if (c && functionName === 'symbol') return encodeFunctionResult({ abi: erc20Abi, functionName: 'symbol', result: c.symbol });
        if (c && functionName === 'decimals') return encodeFunctionResult({ abi: erc20Abi, functionName: 'decimals', result: 18 });
      }
      throw new Error(`unexpected ${method}`);
    },
  }),
);

const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
let mockParams: { address?: string } = {};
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
jest.mock('@/wallet/chainState', () => ({
  ...jest.requireActual('@/wallet/chainState'),
  useNetwork: () => [jest.requireActual('@/core/chain/networks').NETWORKS.ethereum, jest.fn()],
  getClient: () => mockClient,
}));
// Only the contract above answers: no public RPC is asked, whatever reads a token (tests do not reach the network).
jest.mock('@/wallet/opinions', () => ({ opinions: () => [], publicOpinions: () => [] }));
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null, tokenIconColour: () => null }));

beforeEach(() => {
  getTokenStore().update(() => NO_TOKEN_PREFS);
  getSettingsStore().set('network', 'ethereum');
  sendDraft.reset();
  tokenDraft.clear();
  mockRouter.push.mockClear();
});

it('a payment request for it asks about a token kept as JPYC and marked as not JPYC (the M15 way in)', async () => {
  const r = await applyPaymentText(`ethereum:${FAKE}@1/transfer?address=${PAYEE}&uint256=1`, { self: ME, askSwitch: async () => true });
  expect(r).toEqual({ ok: true });
  const asked = unregisteredOf(sendDraft.get())!;
  expect(asked).toMatchObject({ symbol: 'JPYC', imitates: 'JPYC', note: '偽物の可能性' });
  expect(sendSymbol(asked, sendDraft.get())).toBe('自称「JPYC」');
});

async function openAdd(address: string) {
  mockParams = { address };
  await renderWithTheme(<TokenAddScreen />);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
}

it('control: 7-8 opened with a contract that calls itself JPYC shows the red warning', async () => {
  await openAdd(PLAIN);
  expect(screen.getByText('JPYC')).toBeTruthy();
  expect(screen.getByText('これは JPYC ではありません')).toBeTruthy();
});

it('7-8 opened with it shows the same red warning, and つぎへ passes a marked draft on', async () => {
  await openAdd(FAKE);
  expect(screen.getByText('JPYC')).toBeTruthy();
  expect(screen.queryByText(`JPY${VS17}C`)).toBeNull();
  expect(screen.getByText('これは JPYC ではありません')).toBeTruthy();
  await act(async () => {
    fireEvent.press(screen.getByText('つぎへ'));
  });
  expect(mockRouter.push).toHaveBeenCalledWith('/manage/token-look');
  expect(tokenDraft.get()).toMatchObject({ symbol: 'JPYC', imitates: 'JPYC', note: '偽物の可能性' });
});
