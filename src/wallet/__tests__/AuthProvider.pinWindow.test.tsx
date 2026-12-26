/**
 * Audit A2-L4: a PIN typed for one confirmation (A) answered another (B) opened in the second after it was typed: the
 * pad's done ring then called finish(true), which resolved whatever the sheet held by then. Now the pad answers only
 * the opening it was shown for, and a pad that has gone answers nothing: B waits for a PIN of its own. And B no longer
 * takes A's place (D103): questions wait in the order they came, so A keeps its sheet and its answer, and B comes
 * after it, in a sheet of its own.
 * From the audit's PoCs (docs/security/poc/2026-12-11/tests/G01-01-code, G01-01-impact). Biometrics off.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';

import type { PinResult } from '@/components/wallet/PinPad';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';

import { AuthProvider, NEXT_SHEET_MS, useAskPin, useAuthorize } from '../AuthProvider';

jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = {
  confirmWithBiometrics: jest.fn(async () => false),
  // About the time the vault's key derivation takes on a phone.
  checkPin: jest.fn(async () => {
    await new Promise((r) => setTimeout(r, 300));
    return { ok: true, waitMs: 0 };
  }),
  biometricSupport: jest.fn(async () => 'ok'),
  biometricLabel: jest.fn(async () => '指紋'),
};
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

// Real timers: the pad waits 50 ms, the PIN check 300 ms and the done ring 650 ms.
jest.setTimeout(20_000);

let authorize: ReturnType<typeof useAuthorize> | null = null;
let askPin: ReturnType<typeof useAskPin> | null = null;
function Grab() {
  const a = useAuthorize();
  const p = useAskPin();
  useEffect(() => {
    authorize = a;
    askPin = p;
  });
  return null;
}
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function typeDigits(digits: string) {
  for (const d of digits) {
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: d }));
    });
  }
}
function track(p: Promise<boolean>) {
  const s: { settled: boolean; value: boolean | null } = { settled: false, value: null };
  void p.then((v) => Object.assign(s, { settled: true, value: v }));
  return s;
}
const A_TEXT = 'サイトの依頼を確認します。';
// Asked by the app itself (a waiting site transaction whose fee went up), not by a tap: it can come at any moment.
const B_TEXT = 'Ethereum の dex.example の依頼の手数料が上がりました。このまま送りますか？';

beforeEach(async () => {
  jest.clearAllMocks();
  getSettingsStore().set('biometrics', false);
  await renderWithTheme(
    <AuthProvider>
      <Grab />
    </AuthProvider>,
  );
});

/** A's PIN is typed; B is asked `offset` ms after the last digit, or ('ring') as soon as A's done ring shows. */
async function aThenB(offset: number | 'ring', bText = B_TEXT) {
  let a!: ReturnType<typeof track>;
  await act(async () => {
    a = track(authorize!(A_TEXT));
  });
  await wait(20);
  await typeDigits('135790');
  if (offset === 'ring') {
    await waitFor(() => expect(screen.getByLabelText('確認しました', { includeHiddenElements: true })).toBeTruthy());
    expect(a.settled).toBe(false);
  } else {
    await wait(offset);
  }
  let b!: ReturnType<typeof track>;
  await act(async () => {
    b = track(authorize!(bText, undefined, { high: true }));
  });
  await wait(1500);
  return { a, b };
}

describe('A2-L4: a PIN answers only the confirmation it was typed for', () => {
  it.each([
    ['while the PIN is checked', 200],
    ['during the done ring', 'ring'],
  ] as const)('B asked %s: A is passed by its PIN, and B waits for its own', async (_when, offset) => {
    const { a, b } = await aThenB(offset);
    expect(a).toEqual({ settled: true, value: true });
    expect(b.settled).toBe(false);
    expect(screen.getByText(B_TEXT)).toBeTruthy();
    expect(screen.getByLabelText('6桁のうち0桁入力済み')).toBeTruthy();
    expect(mockWallet.checkPin).toHaveBeenCalledTimes(1);
    // Its own PIN passes it.
    await typeDigits('135790');
    await wait(50 + 300 + 650 + 100);
    expect(b).toEqual({ settled: true, value: true });
    expect(mockWallet.checkPin).toHaveBeenCalledTimes(2);
  });

  it('also when B says the same words as A', async () => {
    const { a, b } = await aThenB('ring', A_TEXT);
    expect(a).toEqual({ settled: true, value: true });
    expect(b.settled).toBe(false);
    expect(mockWallet.checkPin).toHaveBeenCalledTimes(1);
  });

  it('a PIN typed for the biometric switch (askPin) does not answer a confirmation asked while its change runs', async () => {
    // Like setBiometrics with the phone's own prompt: the change takes a while.
    const onPin = jest.fn(async (): Promise<PinResult> => {
      await new Promise((r) => setTimeout(r, 800));
      return { kind: 'ok' };
    });
    let a!: ReturnType<typeof track>;
    await act(async () => {
      a = track(askPin!('指紋・顔での解除をオンにします。', onPin));
    });
    await wait(20);
    await typeDigits('135790');
    await wait(300);
    let b!: ReturnType<typeof track>;
    await act(async () => {
      b = track(authorize!(B_TEXT, undefined, { high: true }));
    });
    await wait(2000);
    expect(onPin).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ settled: true, value: true });
    expect(b.settled).toBe(false);
    expect(screen.getByText(B_TEXT)).toBeTruthy();
    expect(mockWallet.checkPin).not.toHaveBeenCalled();
  });

  it('control: B asked after the ring has ended waits for its own PIN, A passed', async () => {
    const { a, b } = await aThenB(50 + 300 + 650 + 200);
    expect(a).toEqual({ settled: true, value: true });
    expect(b.settled).toBe(false);
    expect(screen.getByText(B_TEXT)).toBeTruthy();
  });
});

describe('D103 (A2-L4): questions wait in the order they came', () => {
  /** The words on the PIN sheet now (its small line): only one sheet's are drawn. */
  const shownNow = () => [A_TEXT, B_TEXT].filter((x) => screen.queryByText(x) !== null);

  it('B asked while A waits for its PIN: A keeps its sheet and words, is not told no, and B comes after it in a sheet of its own', async () => {
    let a!: ReturnType<typeof track>;
    await act(async () => {
      a = track(authorize!(A_TEXT));
    });
    await wait(20);
    await typeDigits('13');
    let b!: ReturnType<typeof track>;
    await act(async () => {
      b = track(authorize!(B_TEXT, undefined, { high: true }));
    });
    await wait(500);
    // A's sheet is as it was: its words, its two digits; B is not drawn, and A is not answered.
    expect(a.settled).toBe(false);
    expect(b.settled).toBe(false);
    expect(shownNow()).toEqual([A_TEXT]);
    expect(screen.getByLabelText('6桁のうち2桁入力済み')).toBeTruthy();
    // The rest of A's PIN answers A.
    await typeDigits('5790');
    await wait(50 + 300 + 100);
    expect(a).toEqual({ settled: false, value: null });
    await wait(650);
    expect(a).toEqual({ settled: true, value: true });
    // A's sheet goes; B's comes once it has gone, not in its place.
    expect(screen.queryByText(B_TEXT)).toBeNull();
    await wait(NEXT_SHEET_MS + 100);
    expect(shownNow()).toEqual([B_TEXT]);
    expect(screen.getByLabelText('6桁のうち0桁入力済み')).toBeTruthy();
    expect(b.settled).toBe(false);
    await typeDigits('135790');
    await wait(50 + 300 + 650 + 100);
    expect(b).toEqual({ settled: true, value: true });
  });

  it('A closed by the owner: only A is no; B is asked after it', async () => {
    let a!: ReturnType<typeof track>;
    await act(async () => {
      a = track(authorize!(A_TEXT));
    });
    await wait(20);
    let b!: ReturnType<typeof track>;
    await act(async () => {
      b = track(authorize!(B_TEXT, undefined, { high: true }));
    });
    await wait(100);
    expect(shownNow()).toEqual([A_TEXT]);
    await act(async () => void fireEvent.press(screen.getAllByLabelText('閉じる', { includeHiddenElements: true })[0]));
    await wait(NEXT_SHEET_MS + 100);
    expect(a).toEqual({ settled: true, value: false });
    expect(b.settled).toBe(false);
    expect(shownNow()).toEqual([B_TEXT]);
  });

  it('one whose subject has gone by its turn (stillWanted false) is answered no without drawing anything; the next comes', async () => {
    let wanted = true;
    let a!: ReturnType<typeof track>;
    let b!: ReturnType<typeof track>;
    let c!: ReturnType<typeof track>;
    await act(async () => {
      a = track(authorize!(A_TEXT));
      b = track(authorize!(B_TEXT, undefined, { high: true, sheetFirst: true, stillWanted: () => wanted }));
      c = track(authorize!('三つ目の確認です。', undefined, { high: true }));
    });
    await wait(50);
    expect(shownNow()).toEqual([A_TEXT]);
    // While A's sheet is up, what B asks about ends (its network removed, say).
    wanted = false;
    await typeDigits('135790');
    await wait(50 + 300 + 650 + 100);
    expect(a).toEqual({ settled: true, value: true });
    // B's turn, once A's sheet has gone: answered no, never drawn; C comes in its place.
    expect(screen.queryByText(B_TEXT)).toBeNull();
    await waitFor(() => expect(b).toEqual({ settled: true, value: false }), { timeout: 3000 });
    await waitFor(() => expect(screen.getByText('三つ目の確認です。')).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByText(B_TEXT)).toBeNull();
    expect(c.settled).toBe(false);
  });

  it('control: one still wanted by its turn is asked as usual', async () => {
    let a!: ReturnType<typeof track>;
    let b!: ReturnType<typeof track>;
    await act(async () => {
      a = track(authorize!(A_TEXT));
      b = track(authorize!(B_TEXT, undefined, { high: true, sheetFirst: true, stillWanted: () => true }));
    });
    await wait(50);
    await typeDigits('135790');
    await waitFor(() => expect(shownNow()).toEqual([B_TEXT]), { timeout: 3000 });
    expect(a.value).toBe(true);
    expect(b.settled).toBe(false);
  });

  it('three in a row come one after another, in the order they were asked', async () => {
    const texts = ['一つ目の確認です。', '二つ目の確認です。', '三つ目の確認です。'];
    const got: ReturnType<typeof track>[] = [];
    await act(async () => {
      for (const x of texts) got.push(track(authorize!(x)));
    });
    for (let i = 0; i < texts.length; i++) {
      await wait(i === 0 ? 50 : NEXT_SHEET_MS + 100);
      expect(texts.filter((x) => screen.queryByText(x) !== null)).toEqual([texts[i]]);
      await typeDigits('135790');
      await wait(50 + 300 + 650 + 100);
      expect(got.map((g) => g.value)).toEqual(texts.map((_x, j) => (j <= i ? true : null)));
    }
  });
});
