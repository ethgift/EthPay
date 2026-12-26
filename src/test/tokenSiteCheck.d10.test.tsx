/**
 * The owner's decision D10 of 2026-12-24 (audit A4-L5), in the two places where a token's address and note are written
 * down: the step 「URL とメモ」 of 7-8 and the edit sheet of 7-9. The address found on the public list stays in the
 * field. New: a × in the field that empties it at once, and under the words that say where the address is from a button,
 * 「URLを開いて確認する」, that opens it to be looked at and comes back to this very screen with everything typed.
 *
 * The real screens, sheet and viewer (SiteViewer); only the WebView is a stand-in. The Modal here keeps the rules of
 * an iPhone (iosSheetsC262.test.tsx): it is presented by the view controller it sits in, which presents one at a time
 * and drops a second one without a word. The edit sheet is a Modal itself.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Linking, Platform } from 'react-native';

import TokenOptionsScreen from '@/app/manage/token-options';
import TokensScreen from '@/app/manage/tokens';
import type { TxRecord } from '@/core/activity/activity';
import { customToken } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { tellLocked, tellOpened } from '@/wallet/lockSignal';
import { tokenDraft } from '@/wallet/tokenDraft';
import { allTokens, getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';
import { pushNotice, resetTxNotice, setTxNavigator } from '@/wallet/txNotice';

const mockDropped: string[] = [];
jest.mock('react-native/Libraries/Modal/Modal', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Presenter = React.createContext('root');
  const presenting = new Map<string, string>();
  function Modal({ visible = true, children, onShow, onRequestClose }: { visible?: boolean; children?: unknown; onShow?: () => void; onRequestClose?: () => void }) {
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
    return up && visible ? React.createElement(Presenter.Provider, { value: id }, React.createElement(View, { testID: 'window', onRequestClose }, children)) : null;
  }
  return { __esModule: true, default: Modal };
});
const mockWeb: { props: Record<string, unknown> | null } = { props: null };
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, _ref: unknown) => {
    mockWeb.props = props;
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: (...a: unknown[]) => mockRouter.push(...a), back: () => mockRouter.back(), dismissTo: (...a: unknown[]) => mockRouter.dismissTo(...a), canGoBack: () => true }),
  useFocusEffect: () => {},
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
  Redirect: () => null,
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [{ id: 'ethereum', name: 'Ethereum' }, jest.fn()], getClient: () => ({}) }));
jest.mock('@/wallet/protectedStores', () => ({ getLimitsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
const mockSite: { found: string | null } = { found: null };
jest.mock('@/wallet/tokenSiteState', () => ({ useTokenSite: () => mockSite.found, foundTokenSite: () => mockSite.found }));
const mockAuthorize = jest.fn(async (_prompt: string, action?: string | string[]) => {
  if (action) jest.requireActual('@/wallet/authGate').grant(action);
  return true;
});
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/core/tokens/info', () => ({ readTokenInfo: async () => null }));

const FOUND = 'https://tusd.example/token';
const FROM = '公開リスト（Trust Wallet）で見つかった URL です。本物かどうかは、ご自分でも確かめてください。使わないときは消してください。';
const LOOK = 'URLを開いて確認する';
const EMPTY = 'URL を消す';
const ONLY = '見るだけの画面です。ウォレットにはつながりません。';
// A public development address (Hardhat/Foundry), no real funds.
const added = (own = {}) => customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18, own, 'True USD');

const press = (el: Parameters<typeof fireEvent.press>[0]) => act(async () => void fireEvent.press(el));
const type = (el: Parameters<typeof fireEvent.changeText>[0], text: string) => act(async () => void fireEvent.changeText(el, text));
const urlField = () => screen.getByLabelText('URL（公式サイトなど）');
const memoField = () => screen.getByLabelText('メモ');
/** The page the viewer was told to open has come (an iPhone: as the patched library tells it). */
const came = (url: string) => act(async () => void (mockWeb.props!.onLoadStart as (e: unknown) => void)({ nativeEvent: { url, mainDocumentURL: url } }));
/** Every text on the screen, in the order it stands there. */
const texts = () => {
  const out: string[] = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (typeof n === 'string') out.push(n);
    else if (n && typeof n === 'object') walk((n as { children?: unknown[] }).children ?? []);
  };
  walk(screen.toJSON());
  return out;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockDropped.length = 0;
  mockWeb.props = null;
  getTokenStore().update(() => NO_TOKEN_PREFS);
  tokenDraft.clear();
  mockSite.found = FOUND;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
});
afterEach(() => {
  tellOpened();
  resetTxNotice();
  jest.restoreAllMocks();
});

/** The step of 7-8, and the second page of the edit sheet of 7-9: the same fields. */
const PLACES = [
  {
    place: 'the adding step (7-8 ③)',
    open: async () => {
      tokenDraft.set(added());
      await renderWithTheme(<TokenOptionsScreen />);
    },
    /** What is this screen's own, under the viewer. */
    own: 'つぎへ',
    windows: 0,
  },
  {
    place: 'the edit sheet (7-9)',
    open: async () => {
      getTokenStore().update((p) => ({ ...p, custom: [added()] }));
      await renderWithTheme(<TokensScreen />);
      await press(screen.getByLabelText('TUSD の編集'));
      await press(screen.getByText('URL とメモ'));
    },
    own: '保存する',
    windows: 1,
  },
];

describe.each(PLACES)('$place', ({ open, own, windows }) => {
  it('the address found stands in the field as before; a × in it empties it at once, and is there only while something is', async () => {
    await open();
    expect(urlField().props.value).toBe(FOUND);
    await press(screen.getByLabelText(EMPTY));
    expect(urlField().props.value).toBe('');
    expect(screen.queryByLabelText(EMPTY)).toBeNull();
    // What was said of the address found goes with it, and the button too. Nothing else is touched.
    expect(screen.queryByText(FROM)).toBeNull();
    expect(screen.queryByText(LOOK)).toBeNull();
    expect(memoField().props.value).toBe('True USD');
    expect(screen.getByText(own)).toBeTruthy();
    // One of the owner's own: the × is back, for that one too.
    await type(urlField(), 'my.example');
    await press(screen.getByLabelText(EMPTY));
    expect(urlField().props.value).toBe('');
  });

  it('the × and the button take a finger: 44 at least', async () => {
    await open();
    const flat = (el: { props: { style?: unknown } }) => Object.assign({}, ...[el.props.style].flat(9)) as Record<string, number>;
    expect(flat(screen.getByLabelText(EMPTY))).toMatchObject({ width: 48, height: 48 });
    expect(flat(screen.getByRole('button', { name: LOOK })).minHeight).toBeGreaterThanOrEqual(44);
  });

  it('the button stands right under the words on the public list, and goes with them: an address of the owner’s own has neither', async () => {
    await open();
    const all = texts();
    expect(all.filter((x) => x === LOOK)).toHaveLength(1);
    expect(all[all.indexOf(FROM) + 1]).toBe(LOOK);
    await type(urlField(), 'https://my.example');
    expect(screen.queryByText(FROM)).toBeNull();
    expect(screen.queryByText(LOOK)).toBeNull();
  });

  it('nothing found: neither the words nor the button, and an empty field has no ×', async () => {
    mockSite.found = null;
    await open();
    expect(urlField().props.value).toBe('');
    expect(screen.queryByLabelText(EMPTY)).toBeNull();
    expect(screen.queryByText(LOOK)).toBeNull();
  });

  it('the button opens the address in the field to be looked at only; × is back on this screen, with what was typed', async () => {
    await open();
    await type(memoField(), '取引所で買った');
    expect(screen.queryAllByTestId('window')).toHaveLength(windows);
    await press(screen.getByText(LOOK));
    // A window of its own that an iPhone shows, over the sheet too.
    expect(mockDropped).toEqual([]);
    expect(screen.getAllByTestId('window')).toHaveLength(windows + 1);
    expect(screen.getByText(ONLY)).toBeTruthy();
    expect(mockWeb.props!.source).toEqual({ uri: FOUND });
    // Not the browser that meets the wallet, and not the phone's own.
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(Linking.openURL).not.toHaveBeenCalled();
    expect(Object.keys(mockWeb.props!).filter((k) => /inject|onMessage/i.test(k))).toEqual([]);
    await came(FOUND);
    expect(within(screen.getByTestId('viewer-site')).getByTestId('site-registrable').props.children[0]).toBe('tusd.example');

    await press(screen.getByLabelText('ブラウザを閉じる'));
    expect(screen.queryByText(ONLY)).toBeNull();
    expect(screen.queryByTestId('webview')).toBeNull();
    expect(screen.queryAllByTestId('window')).toHaveLength(windows);
    expect(screen.getByText(own)).toBeTruthy();
    expect(urlField().props.value).toBe(FOUND);
    expect(memoField().props.value).toBe('取引所で買った');
    expect(screen.getByText(FROM)).toBeTruthy();
    // And again, from its start: nothing is left of the first time.
    await press(screen.getByText(LOOK));
    expect(mockDropped).toEqual([]);
    expect(screen.getByText(ONLY)).toBeTruthy();
    expect(screen.queryByTestId('viewer-site')).toBeNull();
  });

  it('Back on Android closes the page alone', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await open();
    await type(memoField(), '取引所で買った');
    await press(screen.getByText(LOOK));
    const top = screen.getAllByTestId('window').at(-1)!;
    expect(within(top).getByText(ONLY)).toBeTruthy();
    await act(async () => top.props.onRequestClose());
    expect(screen.queryByText(ONLY)).toBeNull();
    expect(screen.getByText(own)).toBeTruthy();
    expect(memoField().props.value).toBe('取引所で買った');
  });

  it('a transaction that ends meanwhile: its notice is in the window on top, and tapped it leaves no window over the history it leads to', async () => {
    const record: TxRecord = { id: 'tx1', network: 'ethereum', from: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', fn: 'approve', site: 'app.example', at: 1, state: 'failed', hashes: [] };
    const history = jest.fn();
    setTxNavigator(history);
    await open();
    await press(screen.getByText(LOOK));
    await act(async () => pushNotice(record));
    const all = { includeHiddenElements: true };
    const top = screen.getAllByTestId('window', all).at(-1)!;
    expect(within(top).getByText(ONLY, all)).toBeTruthy();
    await press(within(top).getByTestId('notice-tx1', all));
    expect(history).toHaveBeenCalledWith(record);
    expect(screen.queryByText(ONLY, all)).toBeNull();
    // The adding step is a screen, under the history as it was left. The edit sheet goes, as from a notice in it.
    expect(screen.queryByText(own, all) !== null).toBe(windows === 0);
    await waitFor(() => expect(screen.queryAllByTestId('window', all)).toHaveLength(0));
  });

  it('goes when the wallet locks, and does not come back by itself', async () => {
    await open();
    await press(screen.getByText(LOOK));
    await act(async () => tellLocked());
    expect(screen.queryByText(ONLY)).toBeNull();
    expect(screen.queryByTestId('webview')).toBeNull();
    await act(async () => tellOpened());
    expect(screen.queryByText(ONLY)).toBeNull();
  });
});

it('the adding step: emptied, the address stays empty when the owner comes back to the step', async () => {
  await PLACES[0].open();
  await press(screen.getByLabelText(EMPTY));
  expect(tokenDraft.extras().url).toBe('');
  await screen.unmount();
  await renderWithTheme(<TokenOptionsScreen />);
  expect(urlField().props.value).toBe('');
  expect(screen.queryByText(FROM)).toBeNull();
  expect(screen.queryByText(LOOK)).toBeNull();
  await press(screen.getByText('つぎへ'));
  expect(mockRouter.push).toHaveBeenCalledWith('/manage/token-amount');
});

it('the edit sheet: an address the token has can be emptied with the ×, and is gone once that is saved', async () => {
  getTokenStore().update((p) => ({ ...p, custom: [added({ url: 'https://mine.example' })] }));
  await renderWithTheme(<TokensScreen />);
  await press(screen.getByLabelText('TUSD の編集'));
  await press(screen.getByText('URL とメモ'));
  expect(urlField().props.value).toBe('https://mine.example');
  // The owner's own: not said to be from the list, and no button to look at it.
  expect(screen.queryByText(FROM)).toBeNull();
  expect(screen.queryByText(LOOK)).toBeNull();
  await press(screen.getByLabelText(EMPTY));
  expect(urlField().props.value).toBe('');
  await press(screen.getByText('保存する'));
  expect(mockAuthorize).toHaveBeenCalledWith('TUSD の URL を消します。', 'token.note');
  expect('url' in allTokens('ethereum').find((t) => t.symbol === 'TUSD')!).toBe(false);
});

it('the edit sheet: what was only looked at is saved as before, unasked, once the page with it was in front', async () => {
  await PLACES[1].open();
  await press(screen.getByText(LOOK));
  await came('https://www.elsewhere.example/');
  await press(screen.getByLabelText('ブラウザを閉じる'));
  await press(screen.getByText('保存する'));
  // The address of the list, not the one the site sent the viewer on to.
  expect(allTokens('ethereum').find((t) => t.symbol === 'TUSD')).toMatchObject({ url: FOUND });
  expect(mockAuthorize).not.toHaveBeenCalled();
});
