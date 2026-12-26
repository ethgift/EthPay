/**
 * The AI check on the request sheet after the review of 2026-12-16 (reviewer B, A4-SH-1..4) and the review of the
 * fixes (B5-1), with the settled clock. Written by the fix reviewer from the original PoCs; each asserts the fixed
 * behaviour.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';

import { NETWORKS } from '@/core/chain/networks';
import { checkAssessment, type SigCheckInput } from '@/core/extensions/sigCheck';
import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';
import { addressCheck } from '@/wallet/addressCheck';
import { forgetPairs } from '@/wallet/lookalikeMemory';

import { RequestSheet, type SheetRequest } from '@/components/browser/RequestSheet';

import { ok, poisoned, REAL, sentTo, unlimited } from '@/test/aiCheckFixtures';

jest.mock('@/components/motion/BottomSheet', () => {
  const { Pressable, Text, View } = jest.requireActual('react-native');
  return {
    BottomSheet: ({ visible, onClose, children, accessibilityLabel }: { visible: boolean; onClose(): void; children: unknown; accessibilityLabel?: string }) =>
      visible ? (
        <View>
          <Pressable onPress={onClose}>
            <Text>{`close:${accessibilityLabel}`}</Text>
          </Pressable>
          {children}
        </View>
      ) : null,
  };
});
const mockShake = { count: 0 };
jest.mock('@/components/motion/useShake', () => ({ useShake: () => ({ style: {}, shake: () => void (mockShake.count += 1) }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockNone: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'never' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6 },
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
  ],
}));
const mockHistory: { list: unknown[]; subs: Set<() => void>; set(l: unknown[]): void } = {
  list: [],
  subs: new Set(),
  set(l) {
    this.list = l;
    this.subs.forEach((f) => f());
  },
};
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({
    get: () => mockHistory.list,
    subscribe: (f: () => void) => {
      mockHistory.subs.add(f);
      return () => mockHistory.subs.delete(f);
    },
  }),
}));
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' };
jest.mock('@/wallet/WalletProvider', () => ({ getAccountsStore: () => ({ get: () => mockAccounts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));
jest.mock('@/wallet/features', () => ({ ...jest.requireActual('@/wallet/features'), AI_EXTENSIONS: true }));
const mockSettingsOn = { provider: 'claude', models: {}, consent: {}, devTab: false, sigCheck: 2, sigCheckFor: 'claude', pageConsent: 0 };
jest.mock('@/wallet/aiState', () => ({ useAiSettings: () => mockSettingsOn }));
const mockKeys = { claude: 'sk-ant-…abcd' };
jest.mock('@/wallet/aiKeys', () => ({ useMaskedAiKeys: () => mockKeys }));
const mockRun: { calls: { input: SigCheckInput; signal?: AbortSignal }[]; answer: (s?: AbortSignal) => Promise<unknown> } = { calls: [], answer: async () => null };
jest.mock('@/wallet/sigCheck', () => ({
  sigCheckProvider: (s: { sigCheck: number }) => (s.sigCheck === 2 ? 'claude' : null),
  runSigCheck: (input: SigCheckInput, opts: { signal?: AbortSignal }) => {
    mockRun.calls.push({ input, signal: opts.signal });
    return mockRun.answer(opts.signal);
  },
}));

const clock = testClock();

async function show(r: SheetRequest, key = 1, onReject: () => void = () => {}) {
  const onApprove = jest.fn();
  const view = await renderWithTheme(<RequestSheet request={r} requestKey={key} network={NETWORKS.ethereum} onApprove={onApprove} onReject={onReject} />);
  await act(async () => {});
  clock.later();
  return { onApprove, view };
}
const tap = async (n: Parameters<typeof fireEvent.press>[0]) => act(async () => fireEvent.press(n));

beforeEach(() => {
  forgetPairs();
  addressCheck.reset();
  mockHistory.list = [];
  mockRun.calls = [];
  mockRun.answer = async () => null;
});

describe('A4-SH-1 re-test: red from a look-alike payee row (appWarning null)', () => {
  it('the AI is told the reason by code, "low" is refused on danger, and the panel shows the verdict and the look-alike line', async () => {
    mockHistory.list = [sentTo(REAL)];
    mockRun.answer = ok({ level: 'medium', summary: '送金です。', concerns: [], checked: [] });
    await show(poisoned());
    await tap(screen.getByText('Claude に確かめてもらう'));
    expect(mockRun.calls).toHaveLength(1);
    const input = mockRun.calls[0].input;
    expect(input.appRisk).toBe('danger');
    expect(input.appWarning).toBeNull();
    expect(input.appReasons).toContain('payee-lookalike');
    expect(checkAssessment({ level: 'low', summary: '送金です。', concerns: [], checked: [] }, { appRisk: 'danger' }).ok).toBe(false);
    clock.later();
    await tap(screen.getByLabelText(/AI の見方: 気をつけるところがある/));
    expect(screen.getByText('アプリの判定（そのまま）: 危ない依頼')).toBeTruthy();
    expect(screen.getByText('相手が、あなたの知っているアドレスに似ていますが、別のアドレスです')).toBeTruthy();
  });
});

describe('A4-SH-2 re-test: settled taps on the AI box and around it', () => {
  it('a tap on 確かめてもらう 0 ms after another request took the sheet is ignored', async () => {
    mockRun.answer = () => new Promise(() => {});
    const host: { next?: (n: number) => void } = {};
    function Host() {
      const [k, setK] = useState(1);
      host.next = setK;
      return <RequestSheet request={unlimited()} requestKey={k} network={NETWORKS.ethereum} onApprove={jest.fn()} onReject={() => {}} />;
    }
    await renderWithTheme(<Host />);
    await act(async () => {});
    clock.later();
    await act(async () => host.next!(2));
    await tap(screen.getByText('Claude に確かめてもらう'));
    expect(mockRun.calls).toHaveLength(0);
  });

  it('the box growing with the answer restarts the wait of ことわる below it', async () => {
    let resolve: (v: unknown) => void = () => {};
    mockRun.answer = () => new Promise((r) => (resolve = r));
    const onReject = jest.fn();
    await show(unlimited(), 1, onReject);
    await tap(screen.getByText('Claude に確かめてもらう'));
    clock.later();
    await act(async () => resolve({ ok: true, assessment: { level: 'high', summary: 'x', concerns: [], checked: [] }, usage: { input: 1, output: 1 }, provider: 'claude', searched: 0 }));
    await tap(screen.getByText('ことわる'));
    expect(onReject).not.toHaveBeenCalled();
    clock.later();
    await tap(screen.getByText('ことわる'));
    expect(onReject).toHaveBeenCalledTimes(1);
  });

  it('coming back from the AI panel: ことわる waits again, and a red sheet shakes again', async () => {
    mockRun.answer = ok({ level: 'medium', summary: 'x', concerns: [], checked: [] });
    const onReject = jest.fn();
    await show(unlimited(), 1, onReject);
    await tap(screen.getByText('Claude に確かめてもらう'));
    clock.later();
    await tap(screen.getByLabelText(/AI の見方/));
    clock.later();
    const before = mockShake.count;
    await tap(screen.getByText('依頼にもどる'));
    expect(mockShake.count).toBeGreaterThan(before);
    await tap(screen.getByText('ことわる'));
    expect(onReject).not.toHaveBeenCalled();
  });
});

describe('A4-SH-3 re-test: back on the AI panel', () => {
  it('the panel close returns to the request; it is not a no', async () => {
    mockRun.answer = ok({ level: 'medium', summary: 'x', concerns: [], checked: [] });
    const onReject = jest.fn();
    await show(unlimited(), 1, onReject);
    await tap(screen.getByText('Claude に確かめてもらう'));
    clock.later();
    await tap(screen.getByLabelText(/AI の見方/));
    await tap(screen.getByText('close:AI の見方'));
    expect(onReject).not.toHaveBeenCalled();
    expect(screen.getByText('ことわる')).toBeTruthy();
  });
});

describe('back on the fee panel (owner 2026-12-17, as recommended)', () => {
  it('returns to the request; it is not a no', async () => {
    const onReject = jest.fn();
    await show(unlimited(), 1, onReject);
    clock.later();
    await tap(screen.getByLabelText(/^手数料、ネットワーク、/));
    await tap(screen.getByText('close:手数料'));
    expect(onReject).not.toHaveBeenCalled();
    expect(screen.getByText('ことわる')).toBeTruthy();
  });
});

describe('A4-SH-4 re-test: the fee row while a check runs', () => {
  it('the fee row takes no tap while running: the check is not aborted', async () => {
    mockRun.answer = (signal) => new Promise((resolve) => signal?.addEventListener('abort', () => resolve({ ok: false, code: 'aborted', usage: { input: 5000, output: 100 } })));
    await show(unlimited());
    await tap(screen.getByText('Claude に確かめてもらう'));
    clock.later();
    expect(mockRun.calls[0].signal?.aborted).toBe(false);
    await tap(screen.getByLabelText(/^手数料、ネットワーク、/));
    expect(mockRun.calls[0].signal?.aborted).toBe(false);
    expect(screen.queryByLabelText('もどる')).toBeNull();
  });
});

describe('B5-1: the panel belongs to the reading it was opened for', () => {
  it('the sheet turning red under the open panel closes it and shakes; the next answer does not open the old one', async () => {
    // Yellow at first: a payee never paid ('first').
    const A = { level: 'low' as const, summary: 'はじめての相手への、ふつうのトークン送金に見えます。', concerns: [], checked: ['トークンのソース'] };
    expect(checkAssessment(A, { appRisk: 'caution' }).ok).toBe(true);
    mockRun.answer = ok(A);
    await show(poisoned());
    await tap(screen.getByText('Claude に確かめてもらう'));
    expect(mockRun.calls[0].input.appRisk).toBe('caution');
    clock.later();
    await tap(screen.getByLabelText(/AI の見方/));
    expect(screen.getByText('アプリの判定（そのまま）: 気をつける依頼')).toBeTruthy();

    // While the panel is open, the owner's earlier send to REAL lands in the history: the payee is now a look-alike.
    const shakesBefore = mockShake.count;
    await act(async () => mockHistory.set([sentTo(REAL)]));
    // The panel goes (its reading no longer matches) and the red sheet shakes.
    expect(screen.queryByText('依頼にもどる')).toBeNull();
    expect(screen.getByText('ことわる')).toBeTruthy();
    expect(mockShake.count).toBeGreaterThan(shakesBefore);

    // The owner asks again, on the red sheet. The AI answers "medium" with other words.
    const B = { level: 'medium' as const, summary: '見た目の似たアドレスへの送金です。', concerns: [], checked: [] };
    mockRun.answer = ok(B);
    clock.later();
    await tap(screen.getByText('Claude に確かめてもらう'));
    expect(mockRun.calls).toHaveLength(2);
    expect(mockRun.calls[1].input.appRisk).toBe('danger');
    // The panel stays closed until tapped, and the old answer is gone.
    expect(screen.queryByText('依頼にもどる')).toBeNull();
    expect(screen.queryByText(A.summary)).toBeNull();
  });
});
