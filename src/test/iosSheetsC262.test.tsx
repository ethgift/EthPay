/**
 * Audit A4, C262: an iPhone shows one sheet at a time. One asked for while another was up, or still on its way down, was
 * dropped without a word and never tried again: a confirmation nobody saw, and every later one waiting behind it.
 *
 * The Modal here keeps the two rules of React Native's own (RCTModalHostViewComponentView.mm): it is presented by the
 * view controller it sits in, which presents one at a time and drops a second one; and a dropped one is never tried
 * again while it stays mounted. One inside another Modal's content is presented by that one. The rest is real:
 * AuthProvider, BottomSheet, PinPad, WalletsScreen.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useEffect, type ComponentProps, type ReactNode } from 'react';
import { Text } from 'react-native';

import WalletsScreen from '@/app/manage/wallets';
import { TabTreePanel } from '@/components/browser/TabTreePanel';
import { TxActionDialog } from '@/components/browser/TxActionDialog';
import { BottomSheet } from '@/components/motion/BottomSheet';
import { EMPTY_TABS, openRoot } from '@/core/browser/tabs';
import { renderWithTheme } from '@/test/render';
import { ThemeProvider } from '@/theme';
import { AuthProvider, useAuthorize } from '@/wallet/AuthProvider';
import { tellOpened } from '@/wallet/lockSignal';

const mockDropped: string[] = [];
jest.mock('react-native/Libraries/Modal/Modal', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Presenter = React.createContext('root');
  const presenting = new Map<string, string>();
  function Modal({ visible = true, children, onShow }: { visible?: boolean; children?: unknown; onShow?: () => void }) {
    const by = React.useContext(Presenter);
    const id = React.useId();
    const [up, setUp] = React.useState(false);
    const isPresentedRef = React.useRef(false);
    React.useEffect(() => {
      if (!visible || isPresentedRef.current) return;
      isPresentedRef.current = true;
      if (presenting.has(by)) {
        mockDropped.push(`${id} on ${by}, already presenting ${presenting.get(by)}`);
        return;
      }
      presenting.set(by, id);
      setUp(true);
      onShow?.();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as it comes up
    }, [visible, by, id]);
    React.useEffect(
      () => () => {
        if (presenting.get(by) === id) presenting.delete(by);
      },
      [by, id],
    );
    return up && visible ? React.createElement(Presenter.Provider, { value: id }, React.createElement(View, null, children)) : null;
  }
  // `present`: a window that is not the app's own comes up over it, as the phone's share sheet does; `dismiss`: it goes.
  return { __esModule: true, default: Modal, present: () => presenting.set('root', 'the share sheet'), dismiss: () => presenting.delete('root') };
});

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }) }));
jest.mock('@/wallet/siteMetaState', () => ({ useSiteMeta: () => null, refreshSiteIcon: () => Promise.resolve() }));
jest.mock('@/wallet/elsewhere', () => ({ useWaitsElsewhere: () => false }));
jest.mock('@/wallet/txActivity', () => ({ ...jest.requireActual('@/wallet/txActivity'), useActivity: () => [], keptCall: () => null, quoteReplacement: async () => null }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('expo-screen-capture', () => ({ preventScreenCaptureAsync: async () => {}, allowScreenCaptureAsync: async () => {}, enableAppSwitcherProtectionAsync: async () => {}, disableAppSwitcherProtectionAsync: async () => {} }));
// Public development addresses (Hardhat/Foundry), no real funds.
const A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
jest.mock('@/wallet/chainState', () => ({
  useNetwork: () => [jest.requireActual('@/core/chain/networks').NETWORKS.ethereum, () => {}],
  // Delegated by EIP-7702 (in another wallet, say).
  getClient: () => ({ getCode: async () => '0xef0100000000009b1d0af20d8c6d0a44e162d11f9b8f00' }),
}));
// shopTx's own part here: it says when it asks, and asks with the real authorize (the fee and the signing are not needed).
jest.mock('@/wallet/shopTx', () => ({
  useShopTx: () => {
    const React = jest.requireActual('react');
    const { useAuthorize: use } = jest.requireActual('@/wallet/AuthProvider');
    const ask = use();
    const [phase, setPhase] = React.useState({ kind: 'idle' });
    const run = async (_tx: unknown, question: string) => {
      setPhase({ kind: 'preparing', asking: true });
      const ok = await ask(question, undefined, { high: true });
      setPhase({ kind: ok ? 'sending' : 'idle' });
      return ok ? new Promise(() => {}) : { ok: false, reason: 'cancelled' };
    };
    return { run, phase };
  },
}));
const account = (id: string, address: string, name: string) => ({ id, walletId: 'wp', index: 0, address, name, icon: 'user', color: 'blue' });
const mockEdit = jest.fn();
const mockWallet = {
  status: 'unlocked',
  accounts: { wallets: [{ id: 'wp', kind: 'mnemonic', backup: 'paper', createdAt: 0, origin: 'created' }], accounts: [account('a', A, '貯金'), account('b', B, 'おこづかい')], activeId: 'a' },
  unverified: [],
  editAccount: (...a: unknown[]) => mockEdit(...a),
  setActiveAccount: jest.fn(),
  // Face ID is off in EthPay: the PIN is the only way.
  confirmWithBiometrics: async () => false,
  biometricSupport: async () => 'none',
  biometricLabel: async () => '',
  checkPin: async () => ({ ok: true }),
};
jest.mock('@/wallet/WalletProvider', () => {
  class LastAddress extends Error {}
  return { LastAddress, useWallet: () => mockWallet };
});

jest.setTimeout(30_000);
let authorize: ReturnType<typeof useAuthorize> | null = null;
function Probe() {
  const a = useAuthorize();
  useEffect(() => {
    authorize = a;
  });
  return null;
}
const app = () =>
  renderWithTheme(
    <AuthProvider>
      <WalletsScreen />
      <Probe />
    </AuthProvider>,
  );
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const openSheet = async (name: string) => {
  await act(async () => void fireEvent.press(screen.getByLabelText(new RegExp(`^${name} `))));
  await wait(50);
};
/** A question from a screen with no sheet on it, as a send asks. */
async function ask(q: string) {
  const s: { settled: boolean; value: boolean | null } = { settled: false, value: null };
  await act(async () => void authorize!(q, undefined, { high: true }).then((v) => Object.assign(s, { settled: true, value: v })));
  return s;
}
const typePin = async (pin: string) => {
  for (const d of pin) await fireEvent.press(screen.getByRole('button', { name: d }));
};

beforeEach(() => {
  tellOpened();
  mockDropped.length = 0;
  mockEdit.mockClear();
});
afterEach(() => tellOpened());

it('a changed name, とじる: the PIN sheet comes once the address sheet has gone, and the change is saved', async () => {
  await app();
  await openSheet('貯金');
  await act(async () => void fireEvent.changeText(screen.getByLabelText('アドレスの名前'), 'へそくり'));
  await act(async () => void fireEvent.press(screen.getByText('とじる')));
  await screen.findByText('パスワード認証', undefined, { timeout: 3000 });
  await typePin('582046');
  await waitFor(() => expect(mockEdit).toHaveBeenCalledTimes(1), { timeout: 5000 });
  const s = await ask('送ります。');
  await screen.findByText('送ります。', undefined, { timeout: 3000 });
  expect(s.settled).toBe(false);
  expect(mockDropped).toHaveLength(0);
});

it('委任を取り消す in the address sheet: that sheet goes while the PIN is asked for, and comes back', async () => {
  await app();
  await openSheet('貯金');
  await screen.findByText('このアドレスは委任されています');
  await act(async () => void fireEvent.press(screen.getByText('委任を取り消す')));
  await screen.findByText('パスワード認証', undefined, { timeout: 3000 });
  expect(screen.queryByText('このアドレスは委任されています')).toBeNull();
  await typePin('582046');
  await screen.findByText('取り消しています…', undefined, { timeout: 5000 });
  expect(mockDropped).toHaveLength(0);
});

it('one asked over a sheet that stays: not lost, but there once that sheet has gone', async () => {
  const under = (visible: boolean) => (
    <ThemeProvider>
      <AuthProvider>
        <BottomSheet visible={visible} onClose={() => {}}>
          <Text>下のシート</Text>
        </BottomSheet>
        <Probe />
      </AuthProvider>
    </ThemeProvider>
  );
  // Drawn once before: renderWithTheme has a provider of its own round the first tree.
  const view = await renderWithTheme(under(false));
  await view.rerender(under(true));
  expect(screen.getByText('下のシート')).toBeTruthy();
  const s = await ask('送ります。');
  await wait(3000);
  expect(screen.queryByText('送ります。')).toBeNull();
  // It was tried, for a sheet that only never said it had gone.
  expect(mockDropped).toHaveLength(1);
  await view.rerender(under(false));
  await screen.findByText('送ります。', undefined, { timeout: 3000 });
  await typePin('582046');
  await waitFor(() => expect(s).toEqual({ settled: true, value: true }), { timeout: 5000 });
});

it('a sheet inside another comes up at once, as before', async () => {
  await renderWithTheme(
    <BottomSheet visible onClose={() => {}}>
      <Text>外のシート</Text>
      <BottomSheet visible onClose={() => {}}>
        <Text>中のシート</Text>
      </BottomSheet>
    </BottomSheet>,
  );
  expect(screen.getByText('外のシート')).toBeTruthy();
  expect(screen.getByText('中のシート')).toBeTruthy();
});

/** Screens drawn under the one provider; `rerender` keeps what is mounted (renderWithTheme has a provider of its own). */
async function staged(tree: (now: { window: boolean; sheet: boolean }) => ReactNode) {
  const whole = (now: { window: boolean; sheet: boolean }) => (
    <ThemeProvider>
      <AuthProvider>
        {tree(now)}
        <Probe />
      </AuthProvider>
    </ThemeProvider>
  );
  const view = await renderWithTheme(whole({ window: false, sheet: false }));
  return (now: { window: boolean; sheet: boolean }) => view.rerender(whole(now));
}
const panel: Omit<ComponentProps<typeof TabTreePanel>, 'visible'> = {
  onClose: () => {},
  tabs: openRoot(EMPTY_TABS, 'https://shop.example/'),
  onSelect: () => {},
  onCloseTab: () => {},
  bookmarkOf: () => null,
  onSaveBookmark: () => {},
  onRemoveBookmark: () => {},
  marks: [],
  onOpenBookmark: () => {},
  onMoveBookmark: () => {},
  onQuit: () => {},
  connected: true,
};
const REQUEST = 'サイトの依頼';

describe('A4-J41: the other windows count too', () => {
  it('a request that comes while the open tabs are shown: not lost, but there once they have gone', async () => {
    const now = await staged(({ window, sheet }) => (
      <>
        <TabTreePanel {...panel} visible={window} />
        <BottomSheet visible={sheet} onClose={() => {}}>
          <Text>{REQUEST}</Text>
        </BottomSheet>
      </>
    ));
    await now({ window: true, sheet: false });
    await screen.findByText('開いているタブ');
    await now({ window: true, sheet: true });
    await wait(200);
    // It waits: the phone would have dropped it.
    expect(mockDropped).toHaveLength(0);
    expect(screen.queryByText(REQUEST)).toBeNull();
    await now({ window: false, sheet: true });
    expect(await screen.findByText(REQUEST, undefined, { timeout: 3000 })).toBeTruthy();
    expect(mockDropped).toHaveLength(0);
  });

  it('the PIN question while the card of a transaction is up (history): the same, and it can be answered', async () => {
    const record = { id: 't1', network: 'ethereum', from: A, fn: 'transfer', site: null, at: 1, state: 'waiting', hashes: [] } as never;
    const now = await staged(({ window }) => <TxActionDialog record={window ? record : null} feeSymbol="ETH" onClose={() => {}} />);
    await now({ window: true, sheet: false });
    const s = await ask('送ります。');
    await wait(3000);
    expect(screen.queryByText('送ります。')).toBeNull();
    await now({ window: false, sheet: false });
    await screen.findByText('送ります。', undefined, { timeout: 3000 });
    await typePin('582046');
    await waitFor(() => expect(s).toEqual({ settled: true, value: true }), { timeout: 5000 });
  });

  it('a window that is not the app’s own (the share sheet, a page’s file picker): tried again until it is shown', async () => {
    const phone = jest.requireMock<{ present: () => void; dismiss: () => void }>('react-native/Libraries/Modal/Modal');
    await staged(() => null);
    phone.present();
    const s = await ask('送ります。');
    await wait(2500);
    expect(screen.queryByText('送ります。')).toBeNull();
    expect(mockDropped.length).toBeGreaterThan(1);
    phone.dismiss();
    await screen.findByText('送ります。', undefined, { timeout: 3000 });
    // Shown: it stays, as it is.
    const tries = mockDropped.length;
    await typePin('58204');
    await wait(1500);
    expect(screen.getByText('送ります。')).toBeTruthy();
    await typePin('6');
    await waitFor(() => expect(s).toEqual({ settled: true, value: true }), { timeout: 5000 });
    expect(mockDropped).toHaveLength(tries);
  });
});
