/**
 * D116 (audit A2-L11): the fee re-ask of a site transaction that waited (audit M12) went straight to the phone's own
 * Face ID / fingerprint prompt, which shows the question cut short (Android 13–14) or not at all (Face ID passes by a
 * look). Now it is asked as the screen rules say: the PIN sheet with the question and both fees comes first, and Face ID
 * / the fingerprint starts from the sheet's key (AuthOptions.sheetFirst, the shape of a confirmation with a warning).
 * While the strict guard keeps the PIN away, its sheet says the question too. The wording carries the network's name
 * (D99).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import type { FeeQuote } from '@/core/chain/fees';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';

import { setA11yReader } from '../a11yGuard';
import { AuthProvider, useAuthorize } from '../AuthProvider';
import { feeUpQuestion } from '../feeQuote';

jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = {
  confirmWithBiometrics: jest.fn(async (_p: string) => true),
  checkPin: jest.fn(async () => ({ ok: true, waitMs: 0 })),
  biometricSupport: jest.fn(async () => 'ok'),
  biometricLabel: jest.fn(async () => '指紋'),
};
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

const UNKNOWN = { id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false };
const fee = (likelyFee: bigint) => ({ likelyFee }) as FeeQuote;
const Q = feeUpQuestion('Base', 'dex.example', fee(600_000_000_000_000n), fee(36_000_000_000_000_000n), 'ETH');

let authorize: ReturnType<typeof useAuthorize> | null = null;
function Grab() {
  const a = useAuthorize();
  useEffect(() => {
    authorize = a;
  });
  return null;
}
async function ask(opts: { high?: boolean; sheetFirst?: boolean }) {
  const got: { v: boolean | null } = { v: null };
  await act(async () => {
    void authorize!(Q, undefined, opts).then((v) => (got.v = v));
    await new Promise((r) => setTimeout(r, 30));
  });
  return got;
}
const press = (name: string) =>
  act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await new Promise((r) => setTimeout(r, 30));
  });

beforeEach(async () => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'android');
  // The strict guard off: an accessibility state the app reads, with no service it does not know. (Not by the Android
  // version: with D94 the red band keeps the PIN away on every version.)
  setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [] }));
  getSettingsStore().set('biometrics', true);
  await renderWithTheme(
    <AuthProvider>
      <Grab />
    </AuthProvider>,
  );
});
afterEach(() => {
  setA11yReader(null);
  jest.restoreAllMocks();
});

it('the question names the network, the site, the fee approved and the fee now (D99)', () => {
  expect(Q).toBe('Base の dex.example の依頼の手数料が上がりました。承認した時は約 0.0006 ETH、今は約 0.036 ETH です。このまま送りますか？');
  expect(feeUpQuestion('Ethereum', null, fee(1n), fee(2n), 'ETH')).toMatch(/^Ethereum の依頼の手数料が上がりました。/);
});

it('with Face ID / the fingerprint on: the PIN sheet with the question comes first, and nothing is asked of the phone until its key is pressed', async () => {
  const got = await ask({ high: true, sheetFirst: true });
  expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(screen.getByText('パスワード認証')).toBeTruthy();
  expect(screen.getByText(Q)).toBeTruthy();
  expect(got.v).toBeNull();
  await press('指紋');
  expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledWith(Q);
  expect(got.v).toBe(true);
  expect(mockWallet.checkPin).not.toHaveBeenCalled();
});

it('the PIN answers it too', async () => {
  const got = await ask({ high: true, sheetFirst: true });
  for (const d of '135790') await act(async () => void fireEvent.press(screen.getByRole('button', { name: d })));
  await act(async () => void (await new Promise((r) => setTimeout(r, 800))));
  expect(got.v).toBe(true);
  expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
});

it('control: a confirmation right after the owner’s own swipe still asks the phone first, with no sheet', async () => {
  const got = await ask({ high: true });
  expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledWith(Q);
  expect(got.v).toBe(true);
  expect(screen.queryByText('パスワード認証')).toBeNull();
});

it('while the strict guard keeps the PIN away: its sheet says the question, and the phone is asked only from もう一度', async () => {
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
  setA11yReader(() => ({ checked: true, sdk: 33, screenReader: false, services: [UNKNOWN] }));
  const got = await ask({ high: true, sheetFirst: true });
  expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(screen.getByText('指紋で確かめてください')).toBeTruthy();
  expect(screen.getByTestId('hold-question')).toHaveTextContent(Q);
  await press('もう一度');
  expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledWith(Q);
  expect(got.v).toBe(true);
});

it('while the strict guard keeps the PIN away and the phone cannot be asked: the refusal still says the question it turns down (cross-lane review)', async () => {
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
  setA11yReader(() => ({ checked: true, sdk: 33, screenReader: false, services: [UNKNOWN] }));
  mockWallet.biometricSupport.mockResolvedValueOnce('none');
  const got = await ask({ high: true, sheetFirst: true });
  expect(screen.getByText('いまはできません')).toBeTruthy();
  expect(screen.getByTestId('hold-question')).toHaveTextContent(Q);
  expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
  await press('閉じる');
  expect(got.v).toBe(false);
  // The next question opens 400 ms after a sheet closes (D103): let it pass before the next test.
  await act(async () => void (await new Promise((r) => setTimeout(r, 500))));
});

it('control: the refusal for an ordinary high confirmation says no question', async () => {
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
  setA11yReader(() => ({ checked: true, sdk: 33, screenReader: false, services: [UNKNOWN] }));
  mockWallet.confirmWithBiometrics.mockResolvedValueOnce(false);
  mockWallet.biometricSupport.mockResolvedValueOnce('none');
  const got = await ask({ high: true });
  expect(screen.getByText('いまはできません')).toBeTruthy();
  expect(screen.queryByTestId('hold-question')).toBeNull();
  await press('閉じる');
  expect(got.v).toBe(false);
  // The next question opens 400 ms after a sheet closes (D103): let it pass before the next test.
  await act(async () => void (await new Promise((r) => setTimeout(r, 500))));
});

it('control: the strict guard’s sheet for an ordinary high confirmation says no question', async () => {
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
  setA11yReader(() => ({ checked: true, sdk: 33, screenReader: false, services: [UNKNOWN] }));
  mockWallet.confirmWithBiometrics.mockResolvedValueOnce(false);
  await ask({ high: true });
  expect(screen.getByText('指紋で確かめてください')).toBeTruthy();
  expect(screen.queryByTestId('hold-question')).toBeNull();
});

it('the browser hands the queue this ask: the network the transaction is for, and the sheet first', () => {
  // The wiring in src/app/web.tsx (the screen test harnesses replace txActivity, so it is read here).
  const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
  const web = readFileSync('src/app/web.tsx', 'utf8');
  const at = web.indexOf('reconfirm: (');
  const ask = web.slice(at, web.indexOf('decoded,', at));
  expect(ask).toContain('feeUpQuestion(findNetwork(networkId)?.name');
  expect(ask).toContain('sheetFirst: true');
  expect(ask).toContain('high: true');
  // Not asked when, by its turn, the transaction has ended or its network has gone (D99, D103).
  expect(ask).toContain('stillWanted: live');
});
