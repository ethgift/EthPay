/**
 * A2-M3 through the browser screen (src/app/web.tsx: onMessage, the RequestSheet, approve()): a key a site puts
 * beside the declared fields changes nothing on the sheet, and what is signed is what the sheet said. Only the
 * WebView, the vault and the PIN sheet are stubbed; the key is made at run time and kept nowhere.
 * From docs/security/poc/2026-12-11/tests/G00-01-code (part 2) and G00-01-impact.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeFunctionData, erc20Abi, getAddress, maxUint256, recoverTypedDataAddress, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';

const mockKey = { key: generatePrivateKey() };
const signerAddress = () => privateKeyToAccount(mockKey.key).address;

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    mockWeb.props = props;
    React.useImperativeHandle(ref, () => ({ injectJavaScript: (c: string) => mockWeb.injected.push(c), goBack: () => {}, reload: () => {} }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: 'https://evil.example/' }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const mockAccounts = { wallets: [], accounts: [] as { id: string; name: string; address: string; icon: string; color: string }[], activeId: 'a1' };
const mockWallet = {
  accounts: mockAccounts,
  withSigningKey: jest.fn(async (_id: string, fn: (key: Hex) => Promise<unknown>) => fn(mockKey.key)),
  setActiveAccount: jest.fn(),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({ request: async () => '0x' }),
    getHistoryStore: () => ({ get: () => [], update: jest.fn() }),
    useNetwork: () => [NETWORKS.ethereum, () => {}],
  };
});
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));

// eslint-disable-next-line import/first
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { ARM_MS } from '@/components/browser/RequestSheet';
// eslint-disable-next-line import/first
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';

testClock();
const SITE = 'https://evil.example';
const PAGE = 'https://evil.example/';
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const FRIEND = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const EIP2612 = [
  { name: 'owner', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
];
const FORWARD = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'gas', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'data', type: 'bytes' },
];
const domain = { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: JPYC };

let nextId = 1;
async function open() {
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
}
async function ask(method: string, params: unknown[]) {
  const id = `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
  await act(async () => (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method, params }), url: PAGE } }));
  return id;
}
function answerOf(id: string): unknown {
  const q = JSON.stringify(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const c of mockWeb.injected) {
    const ok = c.match(new RegExp(`__ethpay\\.resolve\\(${q}, (.*)\\); true;$`));
    if (ok) return JSON.parse(ok[1]);
  }
  return null;
}

beforeEach(() => {
  const me = signerAddress();
  mockAccounts.accounts = [{ id: 'a1', name: 'メイン', address: me, icon: 'person', color: 'blue' }];
  mockAuthorize.mockClear();
  getSitesStore().update(() => connectSite([], SITE, me as `0x${string}`, Date.now()));
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
});

describe('A4-I23: addresses a site writes in capitals, or with a letter off', () => {
  it.each([
    ['in capitals', (a: string) => `0x${a.slice(2).toUpperCase()}`],
    ['with one letter off', (a: string) => a.replace('e', 'E').replace('A', 'a')],
  ])("%s: a Permit's spender and token: the sheet, one confirmation, and the signature of the same data in its right form", async (_name, odd) => {
    const me = signerAddress();
    const message = { owner: odd(me), spender: odd(FRIEND), value: '5000000000000000000', nonce: '0', deadline: '99999999999' };
    await open();
    const id = await ask('eth_signTypedData_v4', [me, JSON.stringify({ types: { Permit: EIP2612 }, domain: { ...domain, verifyingContract: odd(JPYC) }, primaryType: 'Permit', message })]);
    expect(await screen.findByText('5 JPYC')).toBeTruthy();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    const signature = answerOf(id) as Hex;
    expect(signature).toMatch(/^0x[0-9a-f]{130}$/);
    const recovered = await recoverTypedDataAddress({ domain, types: { Permit: EIP2612 }, primaryType: 'Permit', message: { owner: me, spender: FRIEND, value: 5n * 10n ** 18n, nonce: 0n, deadline: 99999999999n }, signature });
    expect(recovered).toBe(me);
  });
});

describe('A2-M3: the sheet says what is signed', () => {
  it('a Permit for everything with an undeclared allowed:false is shown as JPYC 全部, and signed as that', async () => {
    const me = signerAddress();
    const message = { owner: me, spender: ATTACKER, value: maxUint256.toString(), nonce: '0', deadline: '99999999999' };
    await open();
    const id = await ask('eth_signTypedData_v4', [me, JSON.stringify({ types: { Permit: EIP2612 }, domain, primaryType: 'Permit', message: { ...message, allowed: false } })]);
    expect(await screen.findByText('JPYC 全部')).toBeTruthy();
    expect(screen.queryByText(/0 JPYC/)).toBeNull();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    const signature = answerOf(id) as Hex;
    const recovered = await recoverTypedDataAddress({ domain, types: { Permit: EIP2612 }, primaryType: 'Permit', message: { owner: me, spender: ATTACKER, value: maxUint256, nonce: 0n, deadline: 99999999999n }, signature });
    expect(recovered).toBe(me);
  });

  it('a ForwardRequest with an undeclared functionSignature names the call in its declared data', async () => {
    const me = signerAddress();
    const fwdDomain = { name: 'MinimalForwarder', version: '0.0.1', chainId: 1, verifyingContract: getAddress('0x1111111111111111111111111111111111111111') };
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [ATTACKER, maxUint256] });
    const shown = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [FRIEND, 1n] });
    const message = { from: me, to: JPYC, value: '0', gas: '100000', nonce: '0', data };
    await open();
    const id = await ask('eth_signTypedData_v4', [me, JSON.stringify({ types: { ForwardRequest: FORWARD }, domain: fwdDomain, primaryType: 'ForwardRequest', message: { ...message, functionSignature: shown } })]);
    expect(await screen.findByText(/を全部（今の残高は分かりません）、.*が使えるようにする$/)).toBeTruthy();
    expect(screen.queryByText(/に送る$/)).toBeNull();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    const signature = answerOf(id) as Hex;
    const recovered = await recoverTypedDataAddress({ domain: fwdDomain, types: { ForwardRequest: FORWARD }, primaryType: 'ForwardRequest', message: { from: me, to: JPYC, value: 0n, gas: 100000n, nonce: 0n, data }, signature });
    expect(recovered).toBe(me);
  });
});

// A4-I29: what the app does not read is in the details, from the very text that is signed.
it('data of a kind the app does not know: its content is in the details, and what is signed is what stands there', async () => {
  const me = signerAddress();
  await open();
  const types = { Mail: [{ name: 'to', type: 'address' }, { name: 'contents', type: 'string' }] };
  const message = { to: FRIEND, contents: 'I owe\nyou' };
  const id = await ask('eth_signTypedData_v4', [me, JSON.stringify({ types, primaryType: 'Mail', domain, message: { ...message, note: 'Only a greeting' } })]);
  expect(await screen.findByText('中身の分からない署名')).toBeTruthy();
  await fireEvent.press(screen.getByText('くわしく見る'));
  expect(screen.getByText('署名する中身')).toBeTruthy();
  expect(screen.getByText(`domain:\n  version: 1\nmessage:\n  to: ${FRIEND}\n  contents: "I owe\\nyou"`, { normalizer: (x) => x })).toBeTruthy();
  expect(screen.queryByText(/Only a greeting/)).toBeNull();
  await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
  // Red as before: the PIN is asked.
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
  expect(await recoverTypedDataAddress({ types, primaryType: 'Mail', domain, message, signature: answerOf(id) as Hex })).toBe(me);
});
