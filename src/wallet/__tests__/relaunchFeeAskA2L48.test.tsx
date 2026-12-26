/**
 * Audit A2-L48 (docs/security/AUDIT_2026-12-11.md; PoC G03-01-code/relaunchStaleReconfirm.test.tsx with its
 * expectations turned). On Android the app's screen (its Activity) is made anew when the font size, the display size
 * or the language is changed: in the same JS a new tree (WalletProvider, TxRunner, AuthProvider) starts, and the old
 * one ends, before it or after it (Expo posts the old one's end). A site's transaction that waited, and whose fee went
 * past what the owner was shown, is asked about in the screen open when its turn comes (authorizeOnScreen, as web.tsx
 * builds it); the old screen's AuthProvider answers no to what it was still asked and draws nothing more; the old
 * TxRunner's late end stops neither the new one's watcher nor its signer; and the old provider's end does not let go
 * of the PIN sheet's guard while the new one's sheet holds it.
 *
 * Real: TxRunner, AuthProvider (BottomSheet, PinPad), protect.ts, txActivity (submitTx, pump, send, inTurn, the 3 s
 * watcher), feeQuote, chainState, nonces, broadcast, gasHistory. Stand-ins: the WalletProvider hook (one per tree,
 * through a context, with throwaway keys made in memory), the native guard (records setProtection), the Keychain
 * (memory), expo-screen-capture, expo-router, fetch (fakeChain / fakeFetch: nothing leaves the test).
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect, type Context, type ReactElement, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { numberToHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { priced } from '@/core/chain/feeGuard';
import type { TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { getSettingsStore } from '@/store/settings';
import { fakeChain, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';
import { ThemeProvider } from '@/theme';
import { setA11yReader } from '@/wallet/a11yGuard';
import { AuthProvider, useAuthorize } from '@/wallet/AuthProvider';
import { grant } from '@/wallet/authGate';
import { authorizeOnScreen, setOnScreenAuthorize } from '@/wallet/authorizeContext';
import { getHistoryStore } from '@/wallet/chainState';
import { feeUpQuestion, guardedQuote } from '@/wallet/feeQuote';
import { setRpcUrl } from '@/wallet/rpcKeys';
import { checkAll, getActivityStore, NotSent, resetTxActivity, submitTx, type FeeReconfirm } from '@/wallet/txActivity';
import { TxRunner } from '@/wallet/TxRunner';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('@/wallet/outcome', () => ({ ...jest.requireActual('@/wallet/outcome'), waitAndSettle: async () => 'pending' }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockApplied: [string, boolean, boolean][] = [];
const mockGuard = {
  setProtection: jest.fn(async (key: string, secure: boolean, overlays: boolean) => void mockApplied.push([key, secure, overlays])),
  reportsObscuredTouches: () => true,
  addListener: jest.fn(() => ({ remove: () => {} })),
  monotonicNow: () => ({ boot: 'a1', ms: performance.now() }),
};
jest.mock('../../../modules/ethpay-guard', () => ({
  __esModule: true,
  get default() {
    return mockGuard;
  },
}));
// Each tree has its own WalletProvider in the app; here each tree gets its own value through a context.
jest.mock('@/wallet/WalletProvider', () => {
  const React = jest.requireActual('react');
  const Ctx = React.createContext(null);
  return { __esModule: true, useWallet: () => React.useContext(Ctx), mockWalletCtx: Ctx };
});
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

const { mockWalletCtx } = jest.requireMock('@/wallet/WalletProvider') as { mockWalletCtx: Context<unknown> };

// Throwaway keys, made in memory for this run only.
const KEY1 = generatePrivateKey();
const KEY2 = generatePrivateKey();
const ME = privateKeyToAccount(KEY1).address;
const ME2 = privateKeyToAccount(KEY2).address;
const SITE = '0x000000000000000000000000000000000000dEaD' as Address;
const GWEI = 10n ** 9n;
const OWN = 'https://own-rpc.example.org/a2l48';
const PUBLIC = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
const SHEET_KEY = 'pin:auth-sheet';

let chain: FakeChain;
let net: { restore(): void };
/** While set, what pricing asks of the RPCs waits for it: the wallet can be locked in the middle of pricing. */
let feeGate: Promise<void> | null = null;
type Says = { base: bigint; tip: bigint; median: bigint; gas: bigint };
const says = new Map<string, Says>();
function answerAs(url: string) {
  const rpc = chain.rpcs.get(url)!;
  const now = () => says.get(url)!;
  rpc.handlers.eth_maxPriorityFeePerGas = () => ({ result: numberToHex(now().tip) });
  rpc.handlers.eth_estimateGas = () => ({ result: numberToHex(now().gas) });
  rpc.handlers.eth_feeHistory = (params) => {
    const count = Number(params[0]);
    return {
      result: {
        oldestBlock: numberToHex(90n),
        baseFeePerGas: Array.from({ length: count + 1 }, () => numberToHex(now().base)),
        gasUsedRatio: Array.from({ length: count }, () => 0.5),
        reward: Array.from({ length: count }, () => [numberToHex(now().median)]),
      },
    };
  };
}
const everyone = (c: Partial<Says>) => [OWN, ...PUBLIC].forEach((u) => says.set(u, { ...says.get(u)!, ...c }));

type Wallet = ReturnType<typeof makeWallet>;
function makeWallet(status: 'locked' | 'unlocked', biometricsPass = false) {
  return {
    status,
    accounts: {
      accounts: [
        { id: 'acc', address: ME },
        { id: 'acc2', address: ME2 },
      ],
    },
    withSigningKey: <T,>(id: string, fn: (key: Hex) => Promise<T>) => fn(id === 'acc' ? KEY1 : KEY2),
    confirmWithBiometrics: jest.fn(async () => biometricsPass),
    checkPin: jest.fn(async () => ({ ok: true, waitMs: 0 })),
    biometricSupport: jest.fn(async () => 'none'),
    biometricLabel: jest.fn(async () => '指紋'),
  };
}

type Auth = ReturnType<typeof useAuthorize>;
const auths: Record<string, Auth> = {};
function Grab({ name }: { name: string }) {
  const a = useAuthorize();
  useEffect(() => {
    auths[name] = a;
  });
  return null;
}
/** One Activity's React tree, as src/app/_layout.tsx builds it: the wallet, TxRunner beside AuthProvider. */
function Tree({ w, name }: { w: Wallet; name: string }) {
  return (
    <mockWalletCtx.Provider value={w}>
      <TxRunner />
      <AuthProvider>
        <Grab name={name} />
      </AuthProvider>
    </mockWalletCtx.Provider>
  );
}

/** The same providers as renderWithTheme, kept on rerender too. */
function Themed({ children }: { children: ReactNode }) {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider initialPreference="light">{children}</ThemeProvider>
    </GestureHandlerRootView>
  );
}
const mount = (ui: ReactElement) => render(ui, { wrapper: Themed });

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
/** Waits, a little at a time, until `done()` holds (at most `ms`). */
async function until(done: () => boolean, ms = 6000) {
  for (let t = 0; t < ms && !done(); t += 100) await wait(100);
}
const stateOf = (id: string) => getActivityStore().get().find((x) => x.id === id)?.state;
const lastFor = (key: string) => [...mockApplied].reverse().find(([k]) => k === key);
const pinPadUp = () => screen.queryByRole('button', { name: '1' }) !== null;
/** The n-th fee question has been asked and its sheet shows it (one that just closed is drawn while it slides away). */
const asked = (n: number) => () => asks.length === n && screen.queryByText(asks[n - 1].q) !== null;
/** The PIN typed into the sheet (the stand-in wallet takes any) and its done ring let run. */
async function enterPin() {
  for (const d of '135790') {
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: d }));
    });
  }
  await wait(800);
}
/** The sheet closed without the PIN (the scrim): no. */
const closeSheet = () => act(async () => void fireEvent.press(screen.getByLabelText('閉じる', { includeHiddenElements: true })));
const track = (p: Promise<boolean>) => {
  const got: { v: boolean | null } = { v: null };
  void p.then((v) => (got.v = v));
  return got;
};

/** Every fee question asked again, with its answer once it has one. */
let asks: { q: string; answer: boolean | null }[] = [];
/** The ask as web.tsx hands it to the queue: in the screen open when the transaction's turn comes. */
const reconfirm: FeeReconfirm = ({ shown, now, site }) => {
  const ask = { q: feeUpQuestion('Ethereum', site, shown, now, 'ETH'), answer: null as boolean | null };
  asks.push(ask);
  return authorizeOnScreen(ask.q, undefined, { high: true, sheetFirst: true }).then((a) => (ask.answer = a));
};

jest.setTimeout(30_000);

beforeAll(async () => {
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  const answered = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (feeGate && /eth_feeHistory|eth_estimateGas/.test(String(init?.body ?? ''))) await feeGate;
    return answered(input, init);
  }) as typeof fetch;
  chain = fakeChain({ from: ME, nonce: 7 });
  grant('rpc.set');
  await setRpcUrl('ethereum', OWN);
});
afterAll(() => net.restore());

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(35);
  // No accessibility service on: the strict guard (every version since D94) only in the test that turns it on.
  setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [] }));
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of [OWN, ...PUBLIC]) {
    chain.rpc(url);
    says.set(url, { base: 10n * GWEI, tip: 1n * GWEI, median: 1n * GWEI, gas: 50_000n });
    answerAs(url);
  }
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  getSettingsStore().set('biometrics', false);
  mockApplied.length = 0;
  feeGate = null;
  asks = [];
  for (const k of Object.keys(auths)) delete auths[k];
});
afterEach(() => {
  jest.restoreAllMocks();
});

/** A site's first transaction goes out; its second waits behind it, with the ask web.tsx gives it. */
async function siteTxWaiting(from: Address = ME, site = 'site.example') {
  const first: TxRequest = { from, to: SITE, value: 0n, data: '0x095ea7b3' };
  const a = submitTx({ from, networkId: 'ethereum', tx: first, fee: priced(await guardedQuote(NETWORKS.ethereum, first), 1), decoded: undefined, site });
  await act(async () => void (await a.sent));
  const second: TxRequest = { from, to: SITE, value: 0n, data: '0x38ed1739' };
  const shown = priced(await guardedQuote(NETWORKS.ethereum, second), 1);
  const b = submitTx({ from, networkId: 'ethereum', tx: second, fee: shown, reconfirm, decoded: undefined, site });
  expect(b.waits).toBe(true);
  const outcome: { v: Hex | Error | null } = { v: null };
  void b.sent.then(
    (h) => (outcome.v = h),
    (e: Error) => (outcome.v = e),
  );
  return { a, b, outcome };
}

it("made anew in Expo's order (the new screen first, then the old one ends): the watcher goes on, and the fee is asked and answered in the new screen", async () => {
  const oldW = makeWallet('unlocked');
  const t1 = await mount(<Tree w={oldW} name="old" />);
  const { a, b, outcome } = await siteTxWaiting();

  // The new Activity's screen starts first (its wallet starts locked); then the old one's posted end stops the old
  // screen: its TxRunner's end comes after the new one's start.
  const t2 = await mount(<Tree w={makeWallet('locked')} name="new" />);
  await t1.unmount();
  const newW = makeWallet('unlocked');
  await t2.rerender(<Tree w={newW} name="new" />);

  // The first one is mined, and the site's contract now needs far more gas: the second is past what was shown.
  everyone({ gas: 3_000_000n });
  chain.mine();
  // The watcher (every 3 s) still looks.
  await until(pinPadUp);
  expect(stateOf(a.id)).toBe('done');
  // Asked of the new screen, in its PIN sheet first (audit A2-L11): Face ID / the fingerprint only from its key.
  expect(asks).toHaveLength(1);
  expect(newW.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(oldW.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(screen.getByText(/Ethereum の site\.example の依頼の手数料が上がりました/)).toBeTruthy();
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, true, true]);

  await enterPin();
  await until(() => outcome.v !== null);
  expect(newW.checkPin).toHaveBeenCalledTimes(1);
  expect(asks[0].answer).toBe(true);
  expect(stateOf(b.id)).toBe('sent');
  expect(typeof outcome.v).toBe('string');
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, false, false]);
});

it('made anew with the old screen ended first: the question comes in the new screen, closing it takes the transaction back, and later ones of the same account and of another come there too', async () => {
  const oldW = makeWallet('unlocked');
  const t1 = await mount(<Tree w={oldW} name="old" />);
  const { a, b, outcome } = await siteTxWaiting();

  await t1.unmount();
  const t2 = await mount(<Tree w={makeWallet('locked')} name="new" />);
  const newW = makeWallet('unlocked');
  await t2.rerender(<Tree w={newW} name="new" />);

  everyone({ gas: 3_000_000n });
  chain.mine();
  await act(async () => {
    await checkAll();
  });
  await until(asked(1));
  expect(stateOf(a.id)).toBe('done');
  expect(newW.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(oldW.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(screen.getByText(/Ethereum の site\.example の依頼の手数料が上がりました/)).toBeTruthy();

  // The owner's no: closing the sheet takes it back (web.tsx tells the page no), and the guard is let go.
  await closeSheet();
  await until(() => outcome.v !== null);
  expect(outcome.v).toBeInstanceOf(NotSent);
  expect((outcome.v as NotSent).reason).toBe('cancelled');
  expect(stateOf(b.id)).toBe('cancelled');
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, false, false]);

  // The same account's next one that waits and then costs more is asked in the new screen too...
  const c = await siteTxWaiting();
  everyone({ base: 40n * GWEI });
  chain.mine();
  await act(async () => {
    await checkAll();
  });
  await until(asked(2));
  expect(stateOf(c.a.id)).toBe('done');
  expect(asks).toHaveLength(2);
  await enterPin();
  await until(() => c.outcome.v !== null);
  expect(stateOf(c.b.id)).toBe('sent');

  // ...and so is another account's.
  const d = await siteTxWaiting(ME2, 'other.example');
  everyone({ base: 80n * GWEI });
  chain.mine();
  await act(async () => {
    await checkAll();
  });
  await until(asked(3));
  expect(stateOf(d.a.id)).toBe('done');
  expect(screen.getByText(/Ethereum の other\.example の依頼の手数料が上がりました/)).toBeTruthy();
  await enterPin();
  await until(() => d.outcome.v !== null);
  expect(stateOf(d.b.id)).toBe('sent');
  expect(asks.map((x) => x.answer)).toEqual([false, true, true]);
  expect(newW.checkPin).toHaveBeenCalledTimes(2);
  expect(oldW.confirmWithBiometrics).not.toHaveBeenCalled();
});

it('made anew while the fee question is up: the old screen answers no and lets its guard go, the transaction keeps waiting, and the new screen asks it again once unlocked', async () => {
  const oldW = makeWallet('unlocked');
  const t1 = await mount(<Tree w={oldW} name="old" />);
  const { a, b, outcome } = await siteTxWaiting();
  everyone({ gas: 3_000_000n });
  chain.mine();
  await act(async () => {
    await checkAll();
  });
  await until(pinPadUp);
  expect(stateOf(a.id)).toBe('done');
  expect(screen.getByText(/Ethereum の site\.example の依頼の手数料が上がりました/)).toBeTruthy();
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, true, true]);

  const t2 = await mount(<Tree w={makeWallet('locked')} name="new" />);
  await t1.unmount();
  await wait(100);
  // The old screen's question has its answer, and the guard is off; but the owner did not say no: it still waits.
  expect(asks).toHaveLength(1);
  expect(asks[0].answer).toBe(false);
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, false, false]);
  expect(stateOf(b.id)).toBe('waiting');
  expect(outcome.v).toBeNull();

  const newW = makeWallet('unlocked');
  await t2.rerender(<Tree w={newW} name="new" />);
  await until(pinPadUp);
  expect(asks).toHaveLength(2);
  expect(newW.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(screen.getByText(/Ethereum の site\.example の依頼の手数料が上がりました/)).toBeTruthy();
  await enterPin();
  await until(() => outcome.v !== null);
  expect(stateOf(b.id)).toBe('sent');
  expect(typeof outcome.v).toBe('string');
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, false, false]);
});

it('with Face ID / the fingerprint on: the new screen\'s sheet shows the question first, and its key passes it', async () => {
  getSettingsStore().set('biometrics', true);
  const oldW = makeWallet('unlocked', true);
  oldW.biometricSupport.mockResolvedValue('ok');
  const t1 = await mount(<Tree w={oldW} name="old" />);
  const { a, b, outcome } = await siteTxWaiting();
  await t1.unmount();
  const t2 = await mount(<Tree w={makeWallet('locked', true)} name="new" />);
  const newW = makeWallet('unlocked', true);
  newW.biometricSupport.mockResolvedValue('ok');
  await t2.rerender(<Tree w={newW} name="new" />);
  everyone({ gas: 3_000_000n });
  chain.mine();
  await act(async () => {
    await checkAll();
  });
  // Not the phone's prompt at once (audit A2-L11): the question and both fees are read in the sheet first.
  await until(asked(1));
  expect(stateOf(a.id)).toBe('done');
  expect(newW.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(outcome.v).toBeNull();
  await act(async () => void fireEvent.press(screen.getByRole('button', { name: '指紋' })));
  await until(() => outcome.v !== null);
  expect(newW.confirmWithBiometrics).toHaveBeenCalledTimes(1);
  expect(newW.confirmWithBiometrics).toHaveBeenCalledWith(asks[0].q);
  expect(oldW.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(newW.checkPin).not.toHaveBeenCalled();
  expect(stateOf(b.id)).toBe('sent');
  expect(typeof outcome.v).toBe('string');
});

it('locked in the middle of pricing: with no open screen nothing is asked, that is not taken as a no, and once unlocked it is priced again and asked', async () => {
  const w = makeWallet('unlocked');
  const t = await mount(<Tree w={w} name="one" />);
  const { a, b, outcome } = await siteTxWaiting();
  everyone({ gas: 3_000_000n });
  chain.mine();
  let go!: () => void;
  feeGate = new Promise<void>((r) => (go = r));
  // The first is found mined; the second's turn: its pricing waits at the gate.
  await act(async () => {
    await checkAll();
  });
  expect(stateOf(a.id)).toBe('done');
  // The wallet locks meanwhile (auto-lock), then the pricing ends.
  await t.rerender(<Tree w={makeWallet('locked')} name="one" />);
  feeGate = null;
  await act(async () => go());
  await wait(300);
  expect(asks).toHaveLength(1);
  expect(asks[0].answer).toBe(false);
  expect(w.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(pinPadUp()).toBe(false);
  expect(stateOf(b.id)).toBe('waiting');
  expect(outcome.v).toBeNull();

  // The fee moves while it is locked; unlocked, it is priced at the fee of then and asked in the PIN sheet.
  everyone({ base: 40n * GWEI });
  const w2 = makeWallet('unlocked');
  await t.rerender(<Tree w={w2} name="one" />);
  await until(pinPadUp);
  expect(asks).toHaveLength(2);
  expect(asks[1].q).not.toBe(asks[0].q);
  expect(screen.getByText(asks[1].q)).toBeTruthy();
  await enterPin();
  await until(() => outcome.v !== null);
  expect(stateOf(b.id)).toBe('sent');
  expect(typeof outcome.v).toBe('string');
});

it('a screen that has gone answers no to what it was still asked, lets its guard go, and asks nothing, not even Face ID / the fingerprint, when asked later', async () => {
  const oldW = makeWallet('unlocked');
  const t1 = await mount(<Tree w={oldW} name="old" />);
  let first: Promise<boolean> | null = null;
  await act(async () => {
    first = auths.old('サイトの依頼を確認します。', undefined, { high: true });
  });
  expect(screen.getByText('サイトの依頼を確認します。')).toBeTruthy();
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, true, true]);
  const answered = track(first!);

  await t1.unmount();
  await wait(50);
  expect(answered.v).toBe(false);
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, false, false]);

  // A call that comes late to the provider that went: no prompt of the phone's, no sheet, no guard taken, and the
  // answer is no.
  mockApplied.length = 0;
  const late = track(auths.old('サイトの依頼を確認します。', undefined, { high: true }));
  await wait(50);
  expect(late.v).toBe(false);
  expect(mockApplied).toEqual([]);
  expect(oldW.confirmWithBiometrics).toHaveBeenCalledTimes(1);
});

it('a screen that goes while its PIN sheet\'s guard is on its way: the answer is no, no sheet comes, and the guard is let go', async () => {
  const oldW = makeWallet('unlocked');
  const t1 = await mount(<Tree w={oldW} name="old" />);
  // The native guard takes its time.
  let applied!: () => void;
  mockGuard.setProtection.mockImplementationOnce(async (key: string, secure: boolean, overlays: boolean) => {
    mockApplied.push([key, secure, overlays]);
    await new Promise<void>((r) => (applied = r));
  });
  let pending: Promise<boolean> | null = null;
  await act(async () => {
    pending = auths.old('サイトの依頼を確認します。', undefined, { high: true });
  });
  const answered = track(pending!);
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, true, true]);
  expect(screen.queryByText('サイトの依頼を確認します。')).toBeNull();

  // The screen is made anew before the guard is on: when it is, no sheet is opened for the screen that went.
  await t1.unmount();
  await act(async () => applied());
  await wait(50);
  expect(answered.v).toBe(false);
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, false, false]);
});

it('below Android 14 with an unknown accessibility service on: a screen that goes while the phone\'s prompt is up answers its high ask no, with no panel to try again', async () => {
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
  const unknown = { id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false };
  setA11yReader(() => ({ checked: true, sdk: 33, screenReader: false, services: [unknown] }));
  try {
    const oldW = makeWallet('unlocked');
    let cancelled!: (ok: boolean) => void;
    oldW.confirmWithBiometrics.mockImplementationOnce(() => new Promise<boolean>((r) => (cancelled = r)));
    const t1 = await mount(<Tree w={oldW} name="old" />);
    let pending: Promise<boolean> | null = null;
    await act(async () => {
      pending = auths.old('サイトの依頼を確認します。', undefined, { high: true });
    });
    const answered = track(pending!);
    expect(oldW.confirmWithBiometrics).toHaveBeenCalledTimes(1);

    // Made anew while the phone's prompt is up; then the prompt is cancelled. The strict guard would draw its panel
    // in place of the PIN pad: a screen that has gone draws none, and says no.
    await t1.unmount();
    await mount(<Tree w={makeWallet('locked')} name="new" />);
    await act(async () => cancelled(false));
    await wait(50);
    expect(answered.v).toBe(false);
    expect(screen.queryByText('いまはできません')).toBeNull();
    expect(mockApplied).toEqual([]);
  } finally {
    setA11yReader(null);
  }
});

it("both screens open for a moment (the new one already unlocked): the old one's end lets go neither of the new one's sheet guard nor of its signer, and questions go to the new one", async () => {
  const oldW = makeWallet('unlocked');
  const t1 = await mount(<Tree w={oldW} name="old" />);
  const newW = makeWallet('unlocked');
  await mount(<Tree w={newW} name="new" />);
  // The new screen's PIN sheet is up.
  let pending: Promise<boolean> | null = null;
  await act(async () => {
    pending = auths.new('サイトの依頼を確認します。', undefined, { high: true });
  });
  expect(screen.getByText('サイトの依頼を確認します。')).toBeTruthy();
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, true, true]);
  const answered = track(pending!);

  await t1.unmount();
  // The guard the new screen's sheet holds stays on.
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, true, true]);
  // The new screen's signer stays: a site's transaction with nothing before it goes out at once.
  const tx: TxRequest = { from: ME, to: SITE, value: 0n, data: '0x095ea7b3' };
  const a = submitTx({ from: ME, networkId: 'ethereum', tx, fee: priced(await guardedQuote(NETWORKS.ethereum, tx), 1), decoded: undefined, site: 'site.example' });
  await until(() => stateOf(a.id) === 'sent', 2000);
  expect(stateOf(a.id)).toBe('sent');

  await closeSheet();
  await wait(50);
  expect(answered.v).toBe(false);
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, false, false]);

  // What waits asks the new screen, not the old one.
  const again = track(authorizeOnScreen('もう一度、サイトの依頼を確認します。', undefined, { high: true }));
  await until(() => screen.queryByText('もう一度、サイトの依頼を確認します。') !== null);
  expect(newW.confirmWithBiometrics).toHaveBeenCalledTimes(2);
  expect(oldW.confirmWithBiometrics).not.toHaveBeenCalled();
  await closeSheet();
  await wait(50);
  expect(again.v).toBe(false);
});

it("an old screen's Face ID / fingerprint that answers no after it has gone opens no sheet there and leaves the new sheet's guard on (cross-lane review)", async () => {
  getSettingsStore().set('biometrics', true);
  const oldW = makeWallet('unlocked');
  oldW.biometricSupport.mockResolvedValue('ok');
  let late: (ok: boolean) => void = () => {};
  oldW.confirmWithBiometrics.mockImplementationOnce(() => new Promise<boolean>((r) => (late = r)));
  const t1 = await mount(<Tree w={oldW} name="old" />);
  let first: Promise<boolean> | null = null;
  await act(async () => {
    first = auths.old('前の画面で、サイトの依頼を確認します。', undefined, { high: true });
  });
  await until(() => oldW.confirmWithBiometrics.mock.calls.length === 1);
  const before = track(first!);
  // The new screen's PIN sheet is up (no Face ID / fingerprint on its wallet).
  await mount(<Tree w={makeWallet('unlocked')} name="new" />);
  let pending: Promise<boolean> | null = null;
  await act(async () => {
    pending = auths.new('サイトの依頼を確認します。', undefined, { high: true });
  });
  expect(screen.getByText('サイトの依頼を確認します。')).toBeTruthy();
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, true, true]);
  const answered = track(pending!);

  await t1.unmount();
  // The old screen's prompt answers no after it has gone: it would have opened its PIN sheet in its place.
  await act(async () => late(false));
  await wait(50);
  expect(before.v).toBe(false);
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, true, true]);
  expect(screen.getByText('サイトの依頼を確認します。')).toBeTruthy();
  expect(answered.v).toBeNull();

  await closeSheet();
  await wait(50);
  expect(answered.v).toBe(false);
  expect(lastFor(SHEET_KEY)).toEqual([SHEET_KEY, false, false]);
});

it('authorizeOnScreen: no at once with no open wallet screen; else the one set last, until it takes itself back', async () => {
  await expect(authorizeOnScreen('q')).resolves.toBe(false);
  const one = jest.fn(async () => true);
  const two = jest.fn(async () => true);
  const offOne = setOnScreenAuthorize(one);
  const offTwo = setOnScreenAuthorize(two);
  // No longer its own: taking it back changes nothing.
  offOne();
  await expect(authorizeOnScreen('q', undefined, { high: true })).resolves.toBe(true);
  expect(two).toHaveBeenCalledWith('q', undefined, { high: true });
  expect(one).not.toHaveBeenCalled();
  offTwo();
  await expect(authorizeOnScreen('q')).resolves.toBe(false);
  expect(two).toHaveBeenCalledTimes(1);
});
