/**
 * D16 (the owner, 2026-12-24): the first release goes without お店のレジ. With the three switches of
 * src/wallet/features.ts as a release has them, nothing of the register shows or opens, also on a phone where an
 * earlier build left its option on (settings.shop): no 「お店」 tab, no row in Settings, no word of it at home, in
 * Settings or in the scanner, none of its screens, and its QR gets the answer of any that only a later version reads.
 *
 * The app's own folder of screens, its root and its real router; home, Settings and the scanner as they are. Stand-ins:
 * the wallet (one address), Face ID and the PIN, the chain, the camera and the phone's Keychain.
 */
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import type { ReactNode } from 'react';

// As in a release. (Under Jest __DEV__ is true, and features.ts has all three on.)
jest.mock('@/wallet/features', () => ({ ...jest.requireActual('@/wallet/features'), SHOP: false, SHOP_CONTRACT: false, AI_EXTENSIONS: false }));

const mockWallet = {
  status: 'unlocked',
  activeStatus: 'ok',
  accounts: {
    wallets: [{ id: 'w', kind: 'mnemonic', backup: 'google', createdAt: 1, origin: 'created' }],
    accounts: [{ id: 'a1', walletId: 'w', index: 0, name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', icon: 'user', color: 'blue' }],
    activeId: 'a1',
  },
  withSigningKey: jest.fn(),
  biometricSupport: async () => 'none',
  biometricLabel: async () => '',
};
jest.mock('@/wallet/WalletProvider', () => ({
  WalletProvider: (p: { children: ReactNode }) => p.children,
  useWallet: () => mockWallet,
  getAccountsStore: () => ({ get: () => mockWallet.accounts, subscribe: () => () => {}, takeRenamed: () => null }),
}));
jest.mock('@/wallet/AuthProvider', () => {
  const { AskPinContext, AuthContext, useAskPin, useAuthorize } = jest.requireActual('@/wallet/authorizeContext');
  const yes = async () => true;
  const AuthProvider = (p: { children: ReactNode }) => (
    <AuthContext.Provider value={yes}>
      <AskPinContext.Provider value={yes}>{p.children}</AskPinContext.Provider>
    </AuthContext.Provider>
  );
  return { AuthProvider, useAskPin, useAuthorize };
});
// No chain here: a read never ends, and nothing leaves this machine.
jest.mock('@/core/chain/client', () => ({
  ...jest.requireActual('@/core/chain/client'),
  createChainClient: () => new Proxy({}, { get: () => () => new Promise(() => {}) }),
}));
const mockSecrets = new Map<string, string>();
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => mockSecrets.get(k) ?? null,
    set: async (k: string, v: string) => void mockSecrets.set(k, v),
    delete: async (k: string) => void mockSecrets.delete(k),
  },
}));
/** What the camera calls when it sees a QR. */
const mockCamera: { see: (text: string) => void } = { see: () => {} };
jest.mock('expo-camera', () => ({
  CameraView: (p: { onBarcodeScanned: (e: { data: string }) => void }) => {
    mockCamera.see = (data) => p.onBarcodeScanned({ data });
    return null;
  },
  useCameraPermissions: () => [{ granted: true }, jest.fn()],
}));
jest.mock('@/wallet/TxRunner', () => ({ TxRunner: () => null }));
jest.mock('@/store/db/database', () => ({ ...jest.requireActual('@/store/db/database'), prepareDatabase: async () => {} }));
jest.mock('@expo-google-fonts/outfit', () => ({ useFonts: () => [true] }));
jest.mock('@/core/guard/protect', () => ({ ...jest.requireActual('@/core/guard/protect'), useAppSwitcherCover: () => {} }));
// The sheets said once after an unlock, and the screen a payment QR leads to, have nothing to do with the register.
jest.mock('@/components/wallet/OneTimeSheets', () => ({ OneTimeSheets: () => null }));
jest.mock('@/app/send/amount', () => ({ __esModule: true, default: () => null }));

/* eslint-disable import/first */
import { NO_CLEANUP } from '@/core/sponsored/payment';
import { encodeSponsoredAnswer, encodeSponsorRequest } from '@/core/sponsored/qr';
import { getSettingsStore } from '@/store/settings';
import { loadIntegrityKey } from '@/wallet/protectedStores';
import { sendDraft } from '@/wallet/sendDraft';
import { sponsorDraft } from '@/wallet/sponsoredPay';
/* eslint-enable import/first */

const { readdirSync } = jest.requireActual('fs') as { readdirSync(path: string): string[] };
const ROOT = expect.getState().testPath!.replace(/\/src\/test\/[^/]+$/, '');

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const PAYEE = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';

/** 「手数料はお店」: what a register shows, and what a customer's phone answers it with. */
const REGISTER_QR = encodeSponsorRequest({ chainId: 1, token: JPYC, amount: 850n * 10n ** 18n, shop: PAYEE, name: 'さくら堂' });
const ANSWER_QR = encodeSponsoredAnswer({ chainId: 1, from: ME, nonce: 0n, deadline: 2_000_000_000n, signature: `0x${'11'.repeat(65)}`, cleanup: NO_CLEANUP });
const UPDATE = 'この版の EthPay では読めないQRです。アプリを新しくすると、読めることがあります。';

type State = { type?: string; index?: number; routes: { name: string; state?: State }[] };
type App = Awaited<ReturnType<typeof renderRouter>>;
/** The screens that are open: those under another one too, and of the tabs the one that is chosen. */
const openScreens = (app: App): string[] => {
  const names = (s?: State): string[] => (s?.routes ?? []).flatMap((r, i) => (s?.type === 'tab' && i !== s.index ? [] : [r.name, ...names(r.state)]));
  return names(app.getRouterState() as State);
};
const settle = () => act(async () => void (await jest.advanceTimersByTimeAsync(500)));

async function start(): Promise<App> {
  const app = await renderRouter(`${ROOT}/src/app`, { initialUrl: '/' });
  await settle();
  return app;
}
async function go(path: string) {
  await act(async () => router.push(path as never));
  await settle();
}
async function see(text: string) {
  await act(async () => mockCamera.see(text));
  await settle();
}

type Drawn = { props: Record<string, unknown>; children: Drawn[] | null } | string;
/** Every text drawn, and every one a screen reader is given; those of a screen under another one too. */
const texts = (nodes: Drawn[]): string[] =>
  nodes.flatMap((n) => (typeof n === 'string' ? [n] : [...Object.values(n.props).filter((v) => typeof v === 'string'), ...texts(n.children ?? [])]));
const ofRegister = () => texts([screen.toJSON()].flat() as unknown as Drawn[]).filter((x) => /レジ|お店|会計|クーポン/.test(x));

beforeAll(() => loadIntegrityKey());
beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  // Left on by a build that had the register.
  getSettingsStore().set('shop', true);
  sendDraft.reset();
  sponsorDraft.set(null);
});
afterEach(() => jest.restoreAllMocks());

/** Every address of the register's: its tab, each of its screens, and the customer's two. */
const ROUTES = [
  '/shop',
  ...readdirSync(`${ROOT}/src/app/register`)
    .filter((f) => f !== '_layout.tsx')
    .map((f) => `/register/${f.replace(/\.tsx$/, '')}`.replace(/\/index$/, '')),
  '/sponsored-pay',
  '/sponsored-answer',
];

// Tried with SHOP on (2026-12-24): every test of this block fails.
describe('D16: a release without the register, its option left on by an earlier build', () => {
  it('no 「お店」 tab, and no word of a register at home', async () => {
    await start();
    expect(screen.getByLabelText('受け取る')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((x) => x.props.accessibilityLabel)).toEqual(['ウォレット', 'ブラウザ', '設定']);
    expect(ofRegister()).toEqual([]);
  });

  it('no row of it in Settings, and no word', async () => {
    await start();
    await fireEvent.press(screen.getByRole('tab', { name: '設定' }));
    await settle();
    expect(screen.getByText('アプリについて')).toBeTruthy();
    expect(screen.queryByText('お店のレジ')).toBeNull();
    expect(ofRegister()).toEqual([]);
  });

  it.each(ROUTES)('%s does not open: home is what shows', async (path) => {
    const app = await start();
    await go(path);
    expect(app.getPathname()).toBe('/');
    expect(openScreens(app).filter((name) => /^(shop|register|sponsored-)/.test(name))).toEqual([]);
    expect(ofRegister()).toEqual([]);
  });

  it("the scanner says of a register's QR that an update may read it, with no word of a shop, and stays", async () => {
    const app = await start();
    await go('/scan');
    await see(REGISTER_QR);
    expect(screen.getByText(UPDATE)).toBeTruthy();
    expect(app.getPathname()).toBe('/scan');
    expect(sponsorDraft.get()).toBeNull();
    expect(ofRegister()).toEqual([]);
  });

  it("the same of one that is broken, and of a customer's answer to a register", async () => {
    const app = await start();
    await go('/scan');
    for (const text of [REGISTER_QR.replace(/&s=0x[0-9a-fA-F]{40}/, ''), ANSWER_QR]) {
      await see('hello');
      expect(screen.getByText('EthPay で読めないQRです')).toBeTruthy();
      await see(text);
      expect(screen.getByText(UPDATE)).toBeTruthy();
      expect(app.getPathname()).toBe('/scan');
      expect(ofRegister()).toEqual([]);
    }
  });

  it.each(['signed', 'address'])('the scanner is the ordinary one, whatever a register would open it for (%s)', async (want) => {
    await start();
    await go(`/scan?want=${want}`);
    expect(screen.getByText('QRを枠に入れる')).toBeTruthy();
  });
});

// The same with SHOP on.
describe('D16: what stays without the register', () => {
  it('an ordinary payment QR (EIP-681) opens the amount, filled in', async () => {
    const app = await start();
    await go('/scan');
    await see(`ethereum:${JPYC}@1/transfer?address=${PAYEE}&uint256=850000000000000000000`);
    expect(app.getPathname()).toBe('/send/amount');
    expect(sendDraft.get()).toMatchObject({ to: PAYEE, tokenId: 'ethereum:JPYC', amount: 850n * 10n ** 18n });
  });
});
