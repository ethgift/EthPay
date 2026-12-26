/**
 * The owner's own AI on a site's request (AiCheck.tsx, core/extensions/sigCheck.ts): off unless turned on, nothing
 * sent until tapped, and whatever the AI answers, the sheet's own colour, warning, buttons and swipe stay as they were.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';
import type { Address } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction } from '@/core/decode/decode';
import type { Assessment, SigCheckInput } from '@/core/extensions/sigCheck';
import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';

import { RequestSheet, type SheetRequest } from '../RequestSheet';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockNone: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'never' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [{ id: 'ethereum:USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6 }] }));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
}));
const mockAccounts = { wallets: [], accounts: [], activeId: null };
jest.mock('@/wallet/WalletProvider', () => ({ getAccountsStore: () => ({ get: () => mockAccounts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));
jest.mock('@/wallet/features', () => ({ ...jest.requireActual('@/wallet/features'), AI_EXTENSIONS: true }));
const mockOn = { on: false };
const mockSettingsOn = { provider: 'claude', models: {}, consent: {}, devTab: false, sigCheck: 1 };
const mockSettingsOff = { ...mockSettingsOn, sigCheck: 0 };
jest.mock('@/wallet/aiState', () => ({ useAiSettings: () => (mockOn.on ? mockSettingsOn : mockSettingsOff) }));
const mockKeys = { claude: 'sk-ant-…abcd' };
jest.mock('@/wallet/aiKeys', () => ({ useMaskedAiKeys: () => mockKeys }));
const mockRun: { calls: { input: SigCheckInput; signal?: AbortSignal }[]; answer: (s?: AbortSignal) => Promise<unknown> } = { calls: [], answer: async () => null };
jest.mock('@/wallet/sigCheck', () => ({
  sigCheckProvider: (s: { sigCheck: number }) => (s.sigCheck === 1 ? 'claude' : null),
  runSigCheck: (input: SigCheckInput, opts: { signal?: AbortSignal }) => {
    mockRun.calls.push({ input, signal: opts.signal });
    return mockRun.answer(opts.signal);
  },
}));

// The sheet's buttons take a tap only a moment after what they show has changed (audit L25).
const clock = testClock();

const SELF = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Address;
const SPENDER = '0x2222222222222222222222222222222222222222';
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const data = `0x095ea7b3${SPENDER.slice(2).padStart(64, '0')}${'f'.repeat(64)}` as const;
const unlimited = (): SheetRequest => ({
  kind: 'sign',
  host: 'drain.example',
  decoded: decodeTransaction({ to: USDC, data }),
  isTransaction: true,
  fee,
  feeSymbol: 'ETH',
  self: SELF,
  raw: { method: 'eth_sendTransaction', tx: { to: USDC, value: 0n, data } },
});
const low: Assessment = { level: 'low', summary: 'USDC の許可です。目立つ報告は見つかりませんでした。', concerns: [], checked: ['検証済みのソース'] };
const ok = (a: Assessment) => async () => ({ ok: true, assessment: a, usage: { input: 1, output: 1 }, provider: 'claude', searched: 1 });

async function show(r: SheetRequest, key = 1) {
  const onApprove = jest.fn();
  const view = await renderWithTheme(<RequestSheet request={r} requestKey={key} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} />);
  await act(async () => {});
  clock.later();
  return { onApprove, view };
}

beforeEach(() => {
  mockOn.on = false;
  mockRun.calls = [];
  mockRun.answer = async () => null;
});

describe('the AI check on the request sheet', () => {
  it('is not there while it is off (the default)', async () => {
    await show(unlimited());
    expect(screen.queryByText('Claude に確かめてもらう')).toBeNull();
  });

  it('sends nothing until tapped, then sends the sheet\'s own reading, risk and warning', async () => {
    mockOn.on = true;
    mockRun.answer = ok(low);
    await show(unlimited());
    expect(mockRun.calls).toHaveLength(0);
    await act(async () => fireEvent.press(screen.getByText('Claude に確かめてもらう')));
    clock.later();
    expect(mockRun.calls).toHaveLength(1);
    const input = mockRun.calls[0].input;
    expect(input).toMatchObject({ site: 'drain.example', chainId: 1, method: 'eth_sendTransaction', appRisk: 'danger', self: SELF });
    // The kind of the warning, not the sheet's own sentence (audit A4-I62).
    expect(input.appWarning).toBe('approve-unlimited');
  });

  it('PoC: a "nothing found" answer on a red sheet leaves it red, its warning and its ことわる first', async () => {
    mockOn.on = true;
    mockRun.answer = ok(low);
    await show(unlimited());
    await act(async () => fireEvent.press(screen.getByText('Claude に確かめてもらう')));
    clock.later();
    const warning = '今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。これから入る USDC も同じです。';
    expect(screen.getByText(warning)).toBeTruthy();
    // Under the app's red, "low" is never worded calmer than the app (A4-PI-1, A4-SH-1).
    expect(screen.getByText('アプリの警告のほかに、AI が見つけたことはありません（警告はそのまま有効です）')).toBeTruthy();
    expect(screen.queryByText('目立つ問題は見つからず（安全の保証ではありません）')).toBeNull();
    expect(screen.getByText('Claude の見方（参考・アプリの判定ではありません）')).toBeTruthy();
    // The red sheet's order: ことわる is the button, the swipe is the danger one.
    expect(screen.getByText('ことわる')).toBeTruthy();
    expect(screen.getByText('スワイプで許可する')).toBeTruthy();
  });

  it('opens the whole answer with the app\'s warning beside it, and keeps the answer on the way back', async () => {
    mockOn.on = true;
    mockRun.answer = ok({ ...low, level: 'medium', concerns: ['上限なしの許可です'] });
    await show(unlimited());
    await act(async () => fireEvent.press(screen.getByText('Claude に確かめてもらう')));
    clock.later();
    const warning = '今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。これから入る USDC も同じです。';
    await act(async () => fireEvent.press(screen.getByLabelText(/AI の見方: 気をつけるところがある/)));
    clock.later();
    expect(screen.getByText('アプリの判定（そのまま）: 危ない依頼')).toBeTruthy();
    expect(screen.getByText(warning)).toBeTruthy();
    expect(screen.getByText('・上限なしの許可です')).toBeTruthy();
    // No way to approve from the AI's page.
    expect(screen.queryByText('スワイプで許可する')).toBeNull();
    await act(async () => fireEvent.press(screen.getByText('依頼にもどる')));
    clock.later();
    expect(screen.getByText('気をつけるところがある')).toBeTruthy();
    expect(mockRun.calls).toHaveLength(1);
  });

  it('stops a check under way when another request takes the sheet', async () => {
    mockOn.on = true;
    mockRun.answer = (signal) => new Promise((resolve) => signal?.addEventListener('abort', () => resolve({ ok: false, code: 'aborted' })));
    const host: { next?: (n: number) => void } = {};
    function Host() {
      const [k, setK] = useState(1);
      host.next = setK;
      return <RequestSheet request={unlimited()} requestKey={k} network={NETWORKS.ethereum} onApprove={jest.fn()} onReject={() => {}} />;
    }
    await renderWithTheme(<Host />);
    await act(async () => {});
    clock.later();
    await act(async () => fireEvent.press(screen.getByText('Claude に確かめてもらう')));
    clock.later();
    expect(mockRun.calls[0].signal?.aborted).toBe(false);
    await act(async () => host.next!(2));
    expect(mockRun.calls[0].signal?.aborted).toBe(true);
  });

  it('waits for the sheet\'s own reading (the fee) before it can be asked', async () => {
    mockOn.on = true;
    await show({ ...unlimited(), fee: null } as SheetRequest);
    await act(async () => fireEvent.press(screen.getByText('Claude に確かめてもらう')));
    clock.later();
    expect(mockRun.calls).toHaveLength(0);
  });

  it('is not offered on an extension\'s own step', async () => {
    mockOn.on = true;
    await show({ ...unlimited(), raw: undefined } as SheetRequest);
    expect(screen.queryByText('Claude に確かめてもらう')).toBeNull();
  });
});
