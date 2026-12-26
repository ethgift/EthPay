/**
 * 7-4 ブラウザの入口 as redesigned on 2026-12-17 (the owner's request): the notice that comes first, bookmarks with
 * a description, the recent sites in a sheet, and the name and description changed from a loose row.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Linking } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

import { HELD_PRESS_MS } from '@/components/browser/BookmarkGrid';
import { NOTICE_TEXT, NOTICE_VERSION } from '@/core/browser/homeNotice';
import { setLanguage } from '@/i18n';
import { renderWithTheme } from '@/test/render';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn() }), useFocusEffect: () => {} }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
const mockRefresh = jest.fn(async (..._a: unknown[]) => {});
jest.mock('@/wallet/siteMetaState', () => ({
  useSiteMeta: () => null,
  useSiteMetaReader: () => () => null,
  refreshSiteIcon: (...a: unknown[]) => mockRefresh(...a),
}));
// What is kept, in a driver the tests can read: the answer to the notice must really be written.
const mockKept = new Map<string, string>();
jest.mock('@/wallet/appDriver', () => ({
  appDriver: () => ({
    get: (k: string) => mockKept.get(k) ?? null,
    set: (k: string, v: string) => void mockKept.set(k, v),
    remove: (k: string) => void mockKept.delete(k),
  }),
  driverPersists: () => true,
}));

// eslint-disable-next-line import/first
import BrowserHomeScreen from '@/app/(tabs)/browser';
// eslint-disable-next-line import/first
import { parseBrowser, saveFavorite } from '@/core/browser/bookmarks';
// eslint-disable-next-line import/first
import { agreeToBrowserNotice, getBrowserNoticeStore } from '@/wallet/browserNotice';
// eslint-disable-next-line import/first
import { getBrowserStore, getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { getActivityStore, submitTx } from '@/wallet/txActivity';

const home = () => renderWithTheme(<BrowserHomeScreen /> as ReactNode as never);
const fresh = () => getBrowserStore().update(() => parseBrowser(null));
const notes = () => screen.getAllByTestId('mark-note').map((n) => n.props.children);

beforeEach(() => {
  mockPush.mockClear();
  mockToast.mockClear();
  mockRefresh.mockClear();
  setLanguage('ja');
  getBrowserNoticeStore().update(() => ({ agreed: 0, at: 0 }));
  fresh();
});

describe('the notice before the browser is first used', () => {
  it('stands alone: no search field, bookmark, recent site or open tab can be reached behind it', async () => {
    getBrowserStore().update((d) => ({ ...d, recent: [{ url: 'https://seen.example/', title: 'seen.example', at: 1 }] }));
    await home();
    expect(screen.getByText('ブラウザを使う前に')).toBeTruthy();
    expect(screen.getByText(NOTICE_TEXT)).toBeTruthy();
    for (const label of ['検索 / URL入力', 'さいきん見たサイト', 'COINU。デジタルゴールドをマイニング']) {
      expect(screen.queryByLabelText(label, { includeHiddenElements: true })).toBeNull();
    }
    for (const text of ['Uniswap', 'Aave', 'JPYC', 'Webアプリ', 'seen.example']) expect(screen.queryByText(text, { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByPlaceholderText('検索 / URL入力')).toBeNull();
  });

  it('lets no one on without the tick: the button does nothing until 「了解」 is ticked', async () => {
    await home();
    const tick = screen.getByRole('checkbox', { name: '了解' });
    expect(tick.props.accessibilityState).toEqual({ checked: false });
    expect(screen.getByRole('button', { name: 'ブラウザを使う' }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByText('ブラウザを使う'));
    expect(screen.getByTestId('browser-notice')).toBeTruthy();
    expect(mockKept.get('browserNotice.v1')).not.toMatch(/"agreed":[1-9]/);
    // The tick alone opens nothing either, and can be taken back.
    await fireEvent.press(tick);
    expect(screen.getByRole('checkbox', { name: '了解' }).props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByTestId('browser-notice')).toBeTruthy();
    await fireEvent.press(screen.getByRole('checkbox', { name: '了解' }));
    expect(screen.getByRole('button', { name: 'ブラウザを使う' }).props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('on a phone with no room: the notice stays, and it says why (audit A4-J221)', async () => {
    await home();
    await fireEvent.press(screen.getByRole('checkbox', { name: '了解' }));
    const full = jest.spyOn(getBrowserNoticeStore(), 'update').mockImplementation(() => {
      throw new Error('Error code 13: database or disk is full');
    });
    await fireEvent.press(screen.getByText('ブラウザを使う'));
    full.mockRestore();
    expect(mockToast).toHaveBeenCalledWith('空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。');
    expect(screen.getByTestId('browser-notice')).toBeTruthy();
  });

  it('opens the home after the tick and the button, and is remembered on the phone', async () => {
    const t0 = Date.now();
    await home();
    await fireEvent.press(screen.getByRole('checkbox', { name: '了解' }));
    await fireEvent.press(screen.getByText('ブラウザを使う'));
    expect(screen.queryByTestId('browser-notice')).toBeNull();
    expect(screen.getByPlaceholderText('検索 / URL入力')).toBeTruthy();
    expect(screen.getByText('Uniswap')).toBeTruthy();
    const kept = JSON.parse(mockKept.get('browserNotice.v1') ?? '{}') as { agreed: number; at: number };
    expect(kept.agreed).toBe(NOTICE_VERSION);
    expect(kept.at).toBeGreaterThanOrEqual(t0);
    // The screen made again (the app opened another day): not asked a second time.
    await screen.unmount();
    await home();
    expect(screen.queryByTestId('browser-notice')).toBeNull();
    expect(screen.getByText('Aave')).toBeTruthy();
  });

  it('is in the language in use', async () => {
    setLanguage('de');
    await home();
    expect(screen.getByText(/^Alle Web-Apps auf diesem Bildschirm werden von externen Websites bereitgestellt/)).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Verstanden' })).toBeTruthy();
  });
});

describe('the bookmarks on the home', () => {
  beforeEach(() => agreeToBrowserNotice());

  it('say what each built-in site is, under its name, in the owner\'s words', async () => {
    await home();
    expect(screen.getAllByRole('link').map((l) => l.props.accessibilityLabel)).toEqual([
      'COINU。デジタルゴールドをマイニング',
      'JPYC。JPYCの発行/償還',
      'Uniswap。トークンの交換（売買）',
      'Aave。トークンのレンディング（貸し借り）',
      'EthPay公式。外部ブラウザで開きます',
    ]);
    expect(notes()).toEqual(['デジタルゴールドをマイニング', 'JPYCの発行/償還', 'トークンの交換（売買）', 'トークンのレンディング（貸し借り）', '外部ブラウザで開きます']);
  });

  it('describe the built-in sites in the language in use, and keep a typed description as typed', async () => {
    getBrowserStore().update((d) => ({ ...d, favorites: d.favorites.map((f) => (f.title === 'JPYC' ? { ...f, note: '円のステーブルコイン' } : f)) }));
    setLanguage('de');
    await home();
    expect(notes()).toEqual([
      'Digitales Gold schürfen',
      '円のステーブルコイン',
      'Token tauschen (kaufen und verkaufen)',
      'Token-Lending (verleihen und leihen)',
      'Öffnet im externen Browser',
    ]);
    // The name of EthPay's own card is the app's word too: the others are proper names.
    expect(screen.getAllByRole('link').map((l) => String(l.props.accessibilityLabel).split('. ')[0])).toEqual(['COINU', 'JPYC', 'Uniswap', 'Aave', 'EthPay offiziell']);
  });

  it('show the site\'s domain for a bookmark with no description, or one whose description was cleared', async () => {
    getBrowserStore().update((d) => ({
      ...d,
      favorites: [
        { url: 'https://app.shop.example/items?x=1', title: 'お店', at: 1 },
        { url: 'https://jpyc.co.jp', title: 'JPYC', at: 0, note: '' },
        { url: 'https://app.uniswap.org/swap', title: 'じぶんのスワップ', at: 2 },
      ],
    }));
    await home();
    // A page of a built-in site that is not the built-in page gets no words from the app.
    expect(notes()).toEqual(['shop.example', 'jpyc.co.jp', 'uniswap.org']);
  });

  it('open a bookmark\'s page when pressed', async () => {
    await home();
    await fireEvent.press(screen.getByLabelText('Aave。トークンのレンディング（貸し借り）'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/web', params: { url: 'https://app.aave.com', open: expect.any(String) } });
  });

  // The owner's decision D17, 2026-12-24: 「EthPay公式」, one line under it, and no sign of a link on the card.
  it('open EthPay\'s own site in the phone\'s browser, in the language in use, and no page here', async () => {
    const out = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    await home();
    await fireEvent.press(screen.getByLabelText('EthPay公式。外部ブラウザで開きます'));
    expect(out.mock.calls).toEqual([['https://ethpay.dev/']]);
    await screen.unmount();
    setLanguage('fr');
    await home();
    await act(async () => {
      fireEvent(screen.getByLabelText(/^EthPay officiel/), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    });
    expect(out.mock.calls).toEqual([['https://ethpay.dev/'], ['https://ethpay.dev/en/']]);
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
    out.mockRestore();
  });

  it('say so where the phone has no browser to open it with', async () => {
    const out = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No Activity found to handle Intent'));
    await home();
    await fireEvent.press(screen.getByLabelText('EthPay公式。外部ブラウザで開きます'));
    await act(async () => {});
    expect(mockToast.mock.calls).toEqual([['開けませんでした']]);
    out.mockRestore();
  });

  it('leave a typed address of that site to this browser, with nothing about the phone added', async () => {
    const out = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    await home();
    const field = screen.getByPlaceholderText('検索 / URL入力');
    await fireEvent.changeText(field, 'ethpay.dev/feedback/');
    await fireEvent(field, 'submitEditing');
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/web', params: { url: 'https://ethpay.dev/feedback/', open: expect.any(String) } });
    expect(out).not.toHaveBeenCalled();
    out.mockRestore();
  });

  it('ask no built-in site for an icon where the app carries its mark', async () => {
    await home();
    const asked = mockRefresh.mock.calls.map((c) => c[0]);
    // Uniswap and Aave show the icon their own site serves (the owner, 2026-12-17): looked up once, like any saved page.
    expect(asked).toEqual(['https://app.uniswap.org', 'https://app.aave.com']);
    // COINU and JPYC by a picture the app carries; EthPay by the app's own mark.
    expect(screen.getAllByTestId('site-mark', { includeHiddenElements: true })).toHaveLength(2);
  });

  it('say how bookmarks get there when there are none', async () => {
    getBrowserStore().update((d) => ({ ...d, favorites: [] }));
    await home();
    expect(screen.getByText('タブの ☆ を押すと、ここに並びます')).toBeTruthy();
  });

  // Taken out and brought back by the owner the same day, 2026-12-17.
  it('have 「編集」 at the right end of the heading: it makes the rows loose, and 「完了」 stands there until they rest', async () => {
    await home();
    expect(screen.getByRole('header', { name: 'Webアプリ' })).toBeTruthy();
    expect(screen.queryByLabelText('並べ替えを終える')).toBeNull();
    expect(screen.queryByLabelText('UniswapをWebアプリから外す')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Webアプリを編集する' }));
    expect(screen.getByText('完了')).toBeTruthy();
    expect(screen.queryByText('編集')).toBeNull();
    expect(screen.getByLabelText('UniswapをWebアプリから外す')).toBeTruthy();
    // A press on a loose row opens its sheet, not its page.
    await fireEvent.press(screen.getByLabelText('Uniswap。トークンの交換（売買）'));
    expect(screen.getByDisplayValue('Uniswap')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('キャンセル'));
    await fireEvent.press(screen.getByLabelText('並べ替えを終える'));
    expect(screen.getByText('編集')).toBeTruthy();
    expect(screen.queryByLabelText('UniswapをWebアプリから外す')).toBeNull();
  });

  it('show no 「編集」 when there is nothing to arrange', async () => {
    getBrowserStore().update((d) => ({ ...d, favorites: [] }));
    await home();
    expect(screen.queryByText('編集')).toBeNull();
  });
});

describe('changing a bookmark from the home', () => {
  beforeEach(() => agreeToBrowserNotice());
  let clock: jest.SpyInstance | null = null;
  afterEach(() => {
    clock?.mockRestore();
    clock = null;
  });
  // A finger held on a row (the pan that starts after a long press), let go where it was.
  const hold = async (index = 0, dy = 0) => {
    await act(async () => {
      fireGestureHandler(getByGestureTestId(`mark-drag-${index}`), [
        { state: State.BEGAN, translationX: 0, translationY: 0 },
        { state: State.ACTIVE, translationX: 0, translationY: 0 },
        { state: State.ACTIVE, translationX: 0, translationY: dy },
        { state: State.END, translationX: 0, translationY: dy },
      ]);
    });
  };
  /** A moment later: the press that ends a hold is over (HELD_PRESS_MS). */
  const later = () => {
    const at = Date.now() + HELD_PRESS_MS + 50;
    clock?.mockRestore();
    clock = jest.spyOn(Date, 'now').mockReturnValue(at);
  };
  const loosen = async () => {
    await home();
    await hold();
    later();
  };

  it('does not take the end of a hold or of a drag for a press: no sheet, no page (the owner, 2026-12-17)', async () => {
    await home();
    // Held, and let go: where the pan does not take the touch from the card (the web), the card is pressed as the finger lifts.
    await hold(0);
    await fireEvent.press(screen.getByLabelText('COINU。デジタルゴールドをマイニング'));
    expect(screen.queryByDisplayValue('COINU')).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
    // Dragged one place down, and let go: the same.
    later();
    await hold(0, 90);
    expect(getBrowserStore().get().favorites.map((f) => f.title)).toEqual(['JPYC', 'COINU', 'Uniswap', 'Aave', 'EthPay公式']);
    await fireEvent.press(screen.getByLabelText('COINU。デジタルゴールドをマイニング'));
    expect(screen.queryByDisplayValue('COINU')).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
    // A press of its own, a moment later, opens the sheet as before.
    later();
    await fireEvent.press(screen.getByLabelText('COINU。デジタルゴールドをマイニング'));
    expect(screen.getByDisplayValue('COINU')).toBeTruthy();
  });

  it('holding a row makes the rows loose: a press on one opens its sheet, not its page; 「完了」 ends it', async () => {
    await loosen();
    await fireEvent.press(screen.getByLabelText('Uniswap。トークンの交換（売買）'));
    expect(mockPush).not.toHaveBeenCalled();
    // The sheet starts from the name and the description shown.
    expect(screen.getByDisplayValue('Uniswap')).toBeTruthy();
    expect(screen.getByDisplayValue('トークンの交換（売買）')).toBeTruthy();
    await fireEvent.press(screen.getByText('キャンセル'));
    await fireEvent.press(screen.getByLabelText('並べ替えを終える'));
    await fireEvent.press(screen.getByLabelText('Uniswap。トークンの交換（売買）'));
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it('keeps a new name and description, in the bookmark\'s place', async () => {
    await loosen();
    await fireEvent.press(screen.getByLabelText('Aave。トークンのレンディング（貸し借り）'));
    await fireEvent.changeText(screen.getByDisplayValue('Aave'), 'アーベ');
    await fireEvent.changeText(screen.getByDisplayValue('トークンのレンディング（貸し借り）'), 'あずけて利息をもらう');
    await fireEvent.press(screen.getByText('保存する'));
    expect(getBrowserStore().get().favorites.map((f) => [f.title, f.note])).toEqual([
      ['COINU', undefined],
      ['JPYC', undefined],
      ['Uniswap', undefined],
      ['アーベ', 'あずけて利息をもらう'],
      ['EthPay公式', undefined],
    ]);
    expect(screen.getByLabelText('アーベ。あずけて利息をもらう')).toBeTruthy();
    expect(JSON.parse(mockKept.get('browser.v1') ?? '{}').favorites[3]).toMatchObject({ url: 'https://app.aave.com', title: 'アーベ', note: 'あずけて利息をもらう' });
  });

  it('keeps the name of EthPay\'s own card as the app\'s when only its description is changed: it still follows the language', async () => {
    await loosen();
    await fireEvent.press(screen.getByLabelText('EthPay公式。外部ブラウザで開きます'));
    await fireEvent.changeText(screen.getByDisplayValue('外部ブラウザで開きます'), '開発者のサイト');
    await fireEvent.press(screen.getByText('保存する'));
    await screen.unmount();
    setLanguage('it');
    await home();
    expect(screen.getByLabelText('EthPay ufficiale. 開発者のサイト')).toBeTruthy();
    // Opened from there and saved as it is shown: still the app's word, not the Italian one for good.
    await hold();
    later();
    await fireEvent.press(screen.getByLabelText('EthPay ufficiale. 開発者のサイト'));
    await fireEvent.changeText(screen.getByDisplayValue('開発者のサイト'), 'x');
    await fireEvent.press(screen.getByText('Salva'));
    expect(getBrowserStore().get().favorites[4]).toMatchObject({ url: 'https://ethpay.dev/', title: 'EthPay公式', note: 'x' });
  });

  it('keeps the app\'s own description as the app\'s when only the name is changed: it still follows the language', async () => {
    await loosen();
    await fireEvent.press(screen.getByLabelText('COINU。デジタルゴールドをマイニング'));
    await fireEvent.changeText(screen.getByDisplayValue('COINU'), 'コイヌ');
    await fireEvent.press(screen.getByText('保存する'));
    const kept = getBrowserStore().get().favorites[0];
    expect([kept.title, 'note' in kept]).toEqual(['コイヌ', false]);
  });

  it('keeps a built-in description that was cleared as cleared: the domain shows', async () => {
    await loosen();
    await fireEvent.press(screen.getByLabelText('Uniswap。トークンの交換（売買）'));
    await fireEvent.changeText(screen.getByDisplayValue('トークンの交換（売買）'), '');
    await fireEvent.press(screen.getByText('保存する'));
    expect(getBrowserStore().get().favorites[2].note).toBe('');
    expect(screen.getByLabelText('Uniswap。uniswap.org')).toBeTruthy();
  });

  it('opens the sheet from the screen reader\'s action too, without holding', async () => {
    await home();
    await act(async () => {
      fireEvent(screen.getByLabelText('Aave。トークンのレンディング（貸し借り）'), 'accessibilityAction', { nativeEvent: { actionName: 'edit' } });
    });
    expect(screen.getByDisplayValue('Aave')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('takes a bookmark out from its sheet, or by its red button', async () => {
    await loosen();
    await fireEvent.press(screen.getByLabelText('Uniswap。トークンの交換（売買）'));
    await fireEvent.press(screen.getByText('外す'));
    expect(getBrowserStore().get().favorites.map((f) => f.title)).toEqual(['COINU', 'JPYC', 'Aave', 'EthPay公式']);
    await fireEvent.press(screen.getByLabelText('AaveをWebアプリから外す'));
    expect(getBrowserStore().get().favorites.map((f) => f.title)).toEqual(['COINU', 'JPYC', 'EthPay公式']);
  });

  // The owner, 2026-12-17: COINU and JPYC while they are the only page of their site.
  it('offers no way to take out COINU, JPYC or EthPay: no red button, no 「外す」 in the sheet, no action', async () => {
    await loosen();
    for (const name of ['COINU', 'JPYC', 'EthPay公式']) expect(screen.queryByLabelText(`${name}をWebアプリから外す`)).toBeNull();
    for (const name of ['Uniswap', 'Aave']) expect(screen.getByLabelText(`${name}をWebアプリから外す`)).toBeTruthy();
    const actions = (label: string) => (screen.getByLabelText(label).props.accessibilityActions as { name: string }[]).map((a) => a.name);
    expect(actions('JPYC。JPYCの発行/償還')).toEqual(['activate', 'back', 'forward', 'edit']);
    expect(actions('Uniswap。トークンの交換（売買）')).toEqual(['activate', 'back', 'forward', 'edit', 'remove']);
    // The sheet of one of them: its name and description can be changed, and that is all.
    await fireEvent.press(screen.getByLabelText('JPYC。JPYCの発行/償還'));
    expect(screen.queryByText('外す')).toBeNull();
    expect(screen.getByRole('button', { name: '保存する' })).toBeDisabled();
    // Why, and how to make it possible.
    expect(screen.getByTestId('mark-stays')).toHaveTextContent('jpyc.co.jp のページは、1つは残します。同じサイトのほかのページを登録すると、これを外せます。');
    await fireEvent.changeText(screen.getByDisplayValue('JPYC'), '日本円');
    await fireEvent.press(screen.getByText('保存する'));
    expect(getBrowserStore().get().favorites.map((f) => f.title)).toEqual(['COINU', '日本円', 'Uniswap', 'Aave', 'EthPay公式']);
    // The screen reader's action, were it sent all the same, takes nothing out.
    await act(async () => {
      fireEvent(screen.getByLabelText('COINU。デジタルゴールドをマイニング'), 'accessibilityAction', { nativeEvent: { actionName: 'remove' } });
    });
    expect(getBrowserStore().get().favorites).toHaveLength(5);
  });

  // The owner, 2026-12-17 (evening): "bookmark COINU's マイページ, then take the front page out".
  it('lets COINU\'s front page go once another page of bitcoinu.org is kept, and then keeps that one', async () => {
    getBrowserStore().update((d) => saveFavorite(d, { url: 'https://bitcoinu.org/mypage', title: 'マイページ', at: 1 }));
    await loosen();
    expect(screen.getByLabelText('COINUをWebアプリから外す')).toBeTruthy();
    expect(screen.getByLabelText('マイページをWebアプリから外す')).toBeTruthy();
    // From the sheet: 「外す」, and no word about keeping it.
    await fireEvent.press(screen.getByLabelText('COINU。デジタルゴールドをマイニング'));
    expect(screen.queryByTestId('mark-stays')).toBeNull();
    await fireEvent.press(screen.getByText('外す'));
    expect(getBrowserStore().get().favorites.map((f) => f.title)).toEqual(['JPYC', 'Uniswap', 'Aave', 'マイページ', 'EthPay公式']);
    // The マイページ is now the site's last page: no red button, no 「外す」, and the line that says why.
    expect(screen.queryByLabelText('マイページをWebアプリから外す')).toBeNull();
    await fireEvent.press(screen.getByLabelText('マイページ。bitcoinu.org'));
    expect(screen.queryByText('外す')).toBeNull();
    expect(screen.getByTestId('mark-stays')).toHaveTextContent('bitcoinu.org のページは、1つは残します。同じサイトのほかのページを登録すると、これを外せます。');
  });

  it('keeps EthPay last: it is not picked up, nothing is dropped behind it, and it has no action to move it', async () => {
    await home();
    const titles = () => getBrowserStore().get().favorites.map((f) => f.title);
    const actions = (label: string) => (screen.getByLabelText(label).props.accessibilityActions as { name: string }[]).map((a) => a.name);
    expect(actions('EthPay公式。外部ブラウザで開きます')).toEqual(['activate', 'edit']);
    // The one before it cannot go further back.
    expect(actions('Aave。トークンのレンディング（貸し借り）')).toEqual(['activate', 'back', 'edit', 'remove']);
    // EthPay dragged up three places: it stays.
    await hold(4, -300);
    expect(titles()).toEqual(['COINU', 'JPYC', 'Uniswap', 'Aave', 'EthPay公式']);
    // COINU dragged past the end: it lands before EthPay.
    later();
    await hold(0, 900);
    expect(titles()).toEqual(['JPYC', 'Uniswap', 'Aave', 'COINU', 'EthPay公式']);
  });
});

describe('the recent sites', () => {
  beforeEach(() => agreeToBrowserNotice());

  it('take no room on the home: a small link opens them in a sheet, and a press opens the site', async () => {
    getBrowserStore().update((d) => ({
      ...d,
      recent: [
        { url: 'https://app.seen.example/', title: 'app.seen.example', at: 2 },
        { url: 'https://other.example/', title: 'other.example', at: 1 },
      ],
    }));
    await home();
    expect(screen.queryByText('seen.example')).toBeNull();
    await fireEvent.press(screen.getByLabelText('さいきん見たサイト'));
    expect(screen.getByText('seen.example')).toBeTruthy();
    expect(screen.getByText('app.seen.example')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('other.example'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/web', params: { url: 'https://other.example/', open: expect.any(String) } });
  });

  it('say so when there are none yet', async () => {
    await home();
    await fireEvent.press(screen.getByLabelText('さいきん見たサイト'));
    expect(screen.getByText('まだありません。サイトを開くと、ここに並びます。')).toBeTruthy();
  });
});

describe('A4-I3: an address that cannot be opened, typed at the entrance', () => {
  beforeEach(() => agreeToBrowserNotice());
  const field = () => screen.getByPlaceholderText('検索 / URL入力');
  const type = async (text: string) => {
    await home();
    await fireEvent.changeText(field(), text);
    await fireEvent(field(), 'submitEditing');
  };

  it.each([
    ['https://総務省.jp', 'このアドレスは開けません'],
    ['https://my_shop.example/', 'このアドレスは開けません'],
    ['my_shop.example', 'このアドレスは開けません'],
    ['https://shop.example:99999/', 'このアドレスは開けません'],
    ['https://', 'このアドレスは開けません'],
    ['https://app.uniswap.org@evil.example/', 'ユーザー名の入ったアドレスは開けません'],
  ])('%s: said so, the words kept, and the browser with the page from before does not come up', async (text, said) => {
    await type(text);
    expect(mockToast.mock.calls).toEqual([[said]]);
    expect(mockPush).not.toHaveBeenCalled();
    expect(field().props.value).toBe(text);
  });

  it.each([
    ['https://総務省.jp', 'en', 'This address can’t be opened'],
    ['https://a@b.example/', 'en', 'Addresses with a user name can’t be opened'],
  ] as const)('%s in %s', async (text, language, said) => {
    setLanguage(language);
    await home();
    const typed = screen.getByLabelText('Search or enter URL');
    await fireEvent.changeText(typed, text);
    await fireEvent(typed, 'submitEditing');
    expect(mockToast.mock.calls).toEqual([[said]]);
  });

  it.each([
    ['app.uniswap.org', 'https://app.uniswap.org'],
    ['総務省.jp', `https://www.google.com/search?q=${encodeURIComponent('総務省.jp')}`],
    ['https://xn--lhr645fjve.jp/', 'https://xn--lhr645fjve.jp/'],
  ])('%s opens as before, and the field is empty again', async (text, url) => {
    await type(text);
    expect(mockPush.mock.calls).toEqual([[{ pathname: '/web', params: { url, open: expect.any(String) } }]]);
    expect(mockToast).not.toHaveBeenCalled();
    expect(field().props.value).toBe('');
  });

  it('nothing typed: nothing said', async () => {
    await type('   ');
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });
});

it('「外す」 on a connected site takes back what still waits for it, and says how many (audit C287)', async () => {
  getBrowserNoticeStore().update(() => ({ agreed: NOTICE_VERSION, at: 1 }));
  const me = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as const;
  getSitesStore().update(() => [{ origin: 'https://dex.example', address: me, at: 1 }, { origin: 'https://other.example', address: me, at: 1 }]);
  const waits = (host: string) => {
    const fee = { gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 1n, likelyFee: 1n };
    submitTx({ from: me, networkId: 'ethereum', tx: { from: me, to: me, value: 1n }, fee, decoded: undefined, site: host, origin: `https://${host}` }).sent.catch(() => {});
  };
  waits('dex.example');
  waits('other.example');
  await home();
  await fireEvent.press(screen.getByLabelText('dex.example との接続を外す'));
  expect(getActivityStore().get().map((x) => [x.site, x.state]).sort()).toEqual([['dex.example', 'cancelled'], ['other.example', 'waiting']]);
  expect(mockToast).toHaveBeenCalledWith('発信待ちの取引 1 件を取り消しました');
  await fireEvent.press(screen.getByLabelText('other.example との接続を外す'));
  expect(getSitesStore().get()).toEqual([]);
});

describe('A4-J208: a phone with no room', () => {
  const full = '空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。';
  const noRoom = (store: { update: unknown }) =>
    jest.spyOn(store as { update: () => unknown }, 'update').mockImplementation(() => {
      throw new Error('Error code 13: database or disk is full');
    });
  beforeEach(() => agreeToBrowserNotice());

  it('「外す」 on a connected site: what waits for it is taken back all the same, and why it is still connected is said', async () => {
    const me = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as const;
    getSitesStore().update(() => [{ origin: 'https://full.example', address: me, at: 1 }]);
    const fee = { gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 1n, likelyFee: 1n };
    const sent = submitTx({ from: me, networkId: 'ethereum', tx: { from: me, to: me, value: 1n }, fee, decoded: undefined, site: 'full.example', origin: 'https://full.example' }).sent.then(
      () => 'sent',
      (e: { reason: string }) => e.reason,
    );
    await home();
    const save = noRoom(getSitesStore());
    await fireEvent.press(screen.getByLabelText('full.example との接続を外す'));
    save.mockRestore();
    expect(await sent).toBe('cancelled');
    expect(mockToast.mock.calls).toEqual([[`${full}\n発信待ちの取引 1 件を取り消しました`]]);
    expect(screen.getByLabelText('full.example との接続を外す')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('full.example との接続を外す'));
    expect(getSitesStore().get()).toEqual([]);
  });

  it('a Web app moved, changed or taken out: why it is not is said, and its sheet stays with what was typed', async () => {
    await home();
    const save = noRoom(getBrowserStore());
    const act1 = (name: string) => fireEvent(screen.getByLabelText(/^Uniswap/, { exact: false }), 'accessibilityAction', { nativeEvent: { actionName: name } });
    await act(async () => void act1('forward'));
    await act(async () => void act1('remove'));
    expect(mockToast.mock.calls).toEqual([[full], [full]]);
    await act(async () => void act1('edit'));
    await fireEvent.changeText(screen.getByDisplayValue('Uniswap'), 'ユニ');
    await fireEvent.press(screen.getByText('保存する'));
    expect(mockToast).toHaveBeenCalledTimes(3);
    expect(screen.getByDisplayValue('ユニ')).toBeTruthy();
    save.mockRestore();
    await fireEvent.press(screen.getByText('保存する'));
    expect(screen.getByText('ユニ')).toBeTruthy();
    expect(mockToast).toHaveBeenCalledTimes(3);
  });
});
