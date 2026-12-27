import { act, fireEvent, screen, within } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

import { ToastProvider } from '@/components/motion/Toast';
import { parseBrowser, type SiteLink } from '@/core/browser/bookmarks';
import { closeTab, EMPTY_TABS, openChild, openRoot, selectTab, updateTab, type BrowserTabs } from '@/core/browser/tabs';
import { renderWithTheme } from '@/test/render';
import { themes } from '@/theme';

import { BrowserBar } from '../BrowserBar';
import { TabTreePanel } from '../TabTreePanel';
import { WalletSheet } from '../WalletSheet';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/siteMetaState', () => ({
  useSiteMeta: () => null,
  refreshSiteIcon: () => Promise.resolve(),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
// The wallet sheet's own data: one account, nothing held.
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ accounts: { accounts: [], wallets: [] } }) }));
jest.mock('@/wallet/chainState', () => ({
  useNetwork: () => [{ id: 'local', name: 'ローカル', chain: { id: 31337 } }, () => {}],
  useTokens: () => [],
  useBalances: () => ({ balances: {} }),
}));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
// The wallet sheet's transactions have tests of their own (WalletSheetTxs.test).
jest.mock('@/wallet/txActivity', () => ({ useActivity: () => [] }));

/** The panel with nothing bookmarked and nothing listening, but for what a test gives. */
function panel(tabs: BrowserTabs, over: Partial<ComponentProps<typeof TabTreePanel>> = {}) {
  return (
    <TabTreePanel
      visible
      onClose={() => {}}
      tabs={tabs}
      onSelect={() => {}}
      onCloseTab={() => {}}
      bookmarkOf={() => null}
      onSaveBookmark={() => {}}
      onRemoveBookmark={() => {}}
      marks={[]}
      connected={false}
      onOpenBookmark={() => {}}
      onMoveBookmark={() => {}}
      onQuit={() => {}}
      {...over}
    />
  );
}

/** Two trees: a shop with two pages opened from it, and a search page. The second shop page is in front. */
function sample(): { tabs: BrowserTabs; shop: string; one: string; two: string; search: string } {
  let s = openRoot(EMPTY_TABS, 'https://shop.example/');
  const shop = s.current as string;
  s = updateTab(s, shop, { title: 'お店' });
  s = openChild(s, shop, 'https://shop.example/one') as BrowserTabs;
  const one = s.current as string;
  s = updateTab(s, one, { title: '品物 1' });
  s = openRoot(s, 'https://search.example/');
  const search = s.current as string;
  s = selectTab(s, one);
  // Opened from a child: a sibling of it, under the same root.
  s = openChild(s, one, 'https://shop.example/two') as BrowserTabs;
  const two = s.current as string;
  s = updateTab(s, two, { title: '品物 2' });
  return { tabs: s, shop, one, two, search };
}

describe('TabTreePanel', () => {
  it('shows the open tabs, marks the one in front, and says how lately the others of its tree were in front', async () => {
    const { tabs } = sample();
    await renderWithTheme(panel(tabs));

    expect(screen.getByText('開いているタブ')).toBeTruthy();
    expect(screen.getByLabelText('品物 2。いま開いています').props.accessibilityState).toMatchObject({ selected: true });
    // Before it the first page was in front, and before that the shop's front page.
    expect(screen.getByLabelText('品物 1。1つ前に見ていました')).toBeTruthy();
    expect(screen.getByLabelText('お店。2つ前に見ていました')).toBeTruthy();
    // The other tree is counted by itself. Its page has given no name yet: it goes by its address.
    expect(screen.getByLabelText('search.example。1つ前に見ていました')).toBeTruthy();
    expect(screen.getAllByText('−1')).toHaveLength(2);
    expect(screen.getAllByText('−2')).toHaveLength(1);
  });

  it('names a page that calls itself by the address of another site by its own host (audit A4-L10)', async () => {
    let s = openRoot(EMPTY_TABS, 'https://defi-rewards.xyz/claim');
    s = updateTab(s, s.current as string, { title: 'Uniswap | app.uniswap.org' });
    await renderWithTheme(panel(s));
    expect(screen.getByText('defi-rewards.xyz')).toBeTruthy();
    expect(screen.queryByText(/uniswap/i)).toBeNull();
    expect(screen.getByLabelText('defi-rewards.xyz。いま開いています')).toBeTruthy();
  });

  it('brings a tab to the front when its row is pressed', async () => {
    const { tabs, one } = sample();
    const onSelect = jest.fn();
    await renderWithTheme(panel(tabs, { onSelect }));
    await fireEvent.press(screen.getByLabelText('品物 1。1つ前に見ていました'));
    expect(onSelect).toHaveBeenCalledWith(one);
  });

  it('gives every tab its own close button, and says that a root takes its tree with it', async () => {
    const { tabs, shop, two, search } = sample();
    const onCloseTab = jest.fn();
    await renderWithTheme(panel(tabs, { onCloseTab }));

    await fireEvent.press(screen.getByLabelText('品物 2を閉じる'));
    expect(onCloseTab).toHaveBeenLastCalledWith(two);
    await fireEvent.press(screen.getByLabelText('search.exampleを閉じる'));
    expect(onCloseTab).toHaveBeenLastCalledWith(search);
    await fireEvent.press(screen.getByLabelText('お店と、そこから開いた2このタブを閉じる'));
    expect(onCloseTab).toHaveBeenLastCalledWith(shop);
  });

  it('shows what is left after a tree is closed', async () => {
    const { tabs, shop } = sample();
    const left = closeTab(tabs, shop);
    await renderWithTheme(panel(left));
    expect(screen.queryByText('お店')).toBeNull();
    expect(screen.queryByText('品物 1')).toBeNull();
    // The tab in front went with its tree: the search page is in front now.
    expect(screen.getByLabelText('search.example。いま開いています')).toBeTruthy();
  });

  it('is not there while it is closed', async () => {
    const { tabs } = sample();
    await renderWithTheme(panel(tabs, { visible: false }));
    expect(screen.queryByText('開いているタブ')).toBeNull();
  });

  it('has a star on every row, left of its close button, filled for a page that is bookmarked', async () => {
    const { tabs } = sample();
    const kept: SiteLink = { url: 'https://shop.example/one', title: 'いつもの品', at: 1 };
    await renderWithTheme(panel(tabs, { bookmarkOf: (url) => (url === kept.url ? kept : null) }));
    expect(screen.getByLabelText('品物 1はWebアプリに入っています')).toBeTruthy();
    expect(screen.getByLabelText('品物 2をWebアプリに入れる')).toBeTruthy();
    expect(screen.getByLabelText('お店をWebアプリに入れる')).toBeTruthy();
    expect(screen.getByLabelText('search.exampleをWebアプリに入れる')).toBeTruthy();
  });

  it("keeps a row's page as a bookmark from its star, whether or not it is the tab in front", async () => {
    const { tabs } = sample();
    const onSaveBookmark = jest.fn();
    const onSelect = jest.fn();
    await renderWithTheme(panel(tabs, { onSaveBookmark, onSelect }));
    // Not the tab in front.
    await fireEvent.press(screen.getByLabelText('お店をWebアプリに入れる'));
    // The sheet starts from the page's own name, which can be changed.
    const field = screen.getByDisplayValue('お店');
    await fireEvent.changeText(field, 'よく行くお店');
    // The description starts empty: nothing the page says about itself is put there. It may stay so.
    expect(screen.getByLabelText('説明（なくてもよい）').props.value).toBe('');
    await fireEvent.press(screen.getByText('登録する'));
    expect(onSaveBookmark).toHaveBeenCalledWith('https://shop.example/', 'よく行くお店', undefined);
    // The star does not bring the tab to the front.
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('keeps the description typed for a new bookmark', async () => {
    const { tabs } = sample();
    const onSaveBookmark = jest.fn();
    await renderWithTheme(panel(tabs, { onSaveBookmark }));
    await fireEvent.press(screen.getByLabelText('お店をWebアプリに入れる'));
    await fireEvent.changeText(screen.getByLabelText('説明（なくてもよい）'), '  近所の\nパン屋  ');
    await fireEvent.press(screen.getByText('登録する'));
    expect(onSaveBookmark).toHaveBeenCalledWith('https://shop.example/', 'お店', '近所の パン屋');
  });

  it('changes the description of a page already kept: 「保存する」 takes the place of 「外す」', async () => {
    const { tabs } = sample();
    const kept: SiteLink = { url: 'https://shop.example/two', title: 'いつもの品', at: 1, note: 'まえの説明' };
    const onSaveBookmark = jest.fn();
    await renderWithTheme(panel(tabs, { bookmarkOf: (url) => (url === kept.url ? kept : null), onSaveBookmark }));
    await fireEvent.press(screen.getByLabelText('品物 2はWebアプリに入っています'));
    expect(screen.getByDisplayValue('まえの説明')).toBeTruthy();
    expect(screen.queryByText('保存する')).toBeNull();
    await fireEvent.changeText(screen.getByDisplayValue('まえの説明'), 'あたらしい説明');
    expect(screen.queryByText('外す')).toBeNull();
    await fireEvent.press(screen.getByText('保存する'));
    expect(onSaveBookmark).toHaveBeenCalledWith('https://shop.example/two', 'いつもの品', 'あたらしい説明');
  });

  it('renames or removes a bookmark from the star of a page that has one', async () => {
    const { tabs } = sample();
    const kept: SiteLink = { url: 'https://shop.example/two', title: 'いつもの品', at: 1 };
    const onRemoveBookmark = jest.fn();
    await renderWithTheme(panel(tabs, { bookmarkOf: (url) => (url === kept.url ? kept : null), onRemoveBookmark }));
    await fireEvent.press(screen.getByLabelText('品物 2はWebアプリに入っています'));
    // Its own name, not the page's.
    expect(screen.getByDisplayValue('いつもの品')).toBeTruthy();
    await fireEvent.press(screen.getByText('外す'));
    expect(onRemoveBookmark).toHaveBeenCalledWith('https://shop.example/two');
  });

  it.each([
    [false, 1],
    [true, 0],
  ])('its sheet goes once the bookmark is written (%s), and stays with what was typed when it could not be (audit A4-J208)', async (written, left) => {
    const { tabs } = sample();
    await renderWithTheme(panel(tabs, { onSaveBookmark: async () => written }));
    await fireEvent.press(screen.getByLabelText('お店をWebアプリに入れる'));
    await fireEvent.changeText(screen.getByDisplayValue('お店'), 'よく行くお店');
    await fireEvent.press(screen.getByText('登録する'));
    await act(async () => void (await new Promise((done) => setTimeout(done, 700))));
    expect(screen.queryAllByDisplayValue('よく行くお店')).toHaveLength(left);
  });

  it('has 「ブラウザを終了」 under the list', async () => {
    const { tabs } = sample();
    const onQuit = jest.fn();
    await renderWithTheme(panel(tabs, { onQuit }));
    await fireEvent.press(screen.getByLabelText('ブラウザを終了'));
    expect(onQuit).toHaveBeenCalledTimes(1);
  });

  it("has the flowing line of the wallet's own panels along its edge", async () => {
    const { tabs } = sample();
    await renderWithTheme(panel(tabs));
    expect(screen.getByTestId('panel-outline')).toBeTruthy();
  });
});

describe('the shelf of bookmarks at the foot of the panel', () => {
  const marks: SiteLink[] = [
    { url: 'https://a.example/', title: 'えー', at: 1 },
    { url: 'https://b.example/', title: 'びー', at: 2 },
    { url: 'https://c.example/', title: 'しー', at: 3 },
  ];
  /** Rest a finger on the icon at this place, take it this far, and let go. */
  const hold = async (index: number, dx = 0, dy = 0) => {
    await act(async () => {
      fireGestureHandler(getByGestureTestId(`mark-drag-${index}`), [
        { state: State.BEGAN, translationX: 0, translationY: 0 },
        { state: State.ACTIVE, translationX: 0, translationY: 0 },
        { state: State.ACTIVE, translationX: dx, translationY: dy },
        { state: State.END, translationX: dx, translationY: dy },
      ]);
    });
  };

  it('lists the bookmarks in a part of its own, and opens the one pressed', async () => {
    const { tabs } = sample();
    const onOpenBookmark = jest.fn();
    const onSelect = jest.fn();
    await renderWithTheme(panel(tabs, { marks, onOpenBookmark, onSelect }));
    expect(screen.getByTestId('panel-shelf')).toBeTruthy();
    expect(screen.getAllByRole('link').map((l) => l.props.accessibilityLabel)).toEqual(['えー', 'びー', 'しー']);
    await fireEvent.press(screen.getByLabelText('びー'));
    expect(onOpenBookmark).toHaveBeenCalledWith('https://b.example/');
    expect(onSelect).not.toHaveBeenCalled();
    // Nothing to take out or finish until an icon is held.
    expect(screen.queryByLabelText('びーをWebアプリから外す')).toBeNull();
    expect(screen.queryByText('完了')).toBeNull();
  });

  // D17, 2026-12-24: an icon has no line under it that would say so.
  it('names EthPay\'s own card by the app\'s word, and says that it leaves the app', async () => {
    const { tabs } = sample();
    const onOpenBookmark = jest.fn();
    await renderWithTheme(panel(tabs, { marks: parseBrowser(null).favorites, onOpenBookmark }));
    expect(screen.getAllByRole('link').map((l) => l.props.accessibilityLabel)).toEqual(['COINU', 'JPYC', 'Uniswap', 'Aave', 'EthPay公式。外部ブラウザで開きます']);
    expect(screen.getByText('EthPay公式')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('EthPay公式。外部ブラウザで開きます'));
    expect(onOpenBookmark).toHaveBeenCalledWith('https://ethpay.dev/');
  });

  it('says how bookmarks get there when there are none', async () => {
    const { tabs } = sample();
    await renderWithTheme(panel(tabs));
    expect(screen.getByText('タブの ☆ を押すと、ここに並びます')).toBeTruthy();
  });

  it('comes loose when an icon is held: each can be taken out, a press opens nothing, and 「完了」 ends it', async () => {
    const { tabs } = sample();
    const onOpenBookmark = jest.fn();
    const onRemoveBookmark = jest.fn();
    const onMoveBookmark = jest.fn();
    await renderWithTheme(panel(tabs, { marks, onOpenBookmark, onRemoveBookmark, onMoveBookmark }));
    await hold(1);
    // Held and let go where it was: nothing moved.
    expect(onMoveBookmark).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('しー'));
    expect(onOpenBookmark).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('えーをWebアプリから外す'));
    expect(onRemoveBookmark).toHaveBeenCalledWith('https://a.example/');

    await fireEvent.press(screen.getByText('完了'));
    expect(screen.queryByLabelText('えーをWebアプリから外す')).toBeNull();
    await fireEvent.press(screen.getByLabelText('しー'));
    expect(onOpenBookmark).toHaveBeenCalledWith('https://c.example/');
  });

  it('moves a held icon to the place it is dragged over', async () => {
    const { tabs } = sample();
    const onMoveBookmark = jest.fn();
    await renderWithTheme(panel(tabs, { marks, onMoveBookmark }));
    // Far to the right: past the last icon, so to the last place.
    await hold(0, 600, 0);
    expect(onMoveBookmark).toHaveBeenCalledWith('https://a.example/', 2);
    onMoveBookmark.mockClear();
    // Back to the left, from the last place to the first.
    await hold(2, -600, 0);
    expect(onMoveBookmark).toHaveBeenCalledWith('https://c.example/', 0);
  });

  it('offers a screen reader the same: move forward, move back, take out', async () => {
    const { tabs } = sample();
    const onMoveBookmark = jest.fn();
    const onRemoveBookmark = jest.fn();
    await renderWithTheme(panel(tabs, { marks, onMoveBookmark, onRemoveBookmark }));
    const act1 = (label: string, actionName: string) => fireEvent(screen.getByLabelText(label), 'accessibilityAction', { nativeEvent: { actionName } });
    expect(screen.getByLabelText('えー').props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual(['activate', 'forward', 'remove']);
    expect(screen.getByLabelText('しー').props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual(['activate', 'back', 'remove']);
    await act1('びー', 'forward');
    expect(onMoveBookmark).toHaveBeenCalledWith('https://b.example/', 2);
    await act1('びー', 'back');
    expect(onMoveBookmark).toHaveBeenCalledWith('https://b.example/', 0);
    await act1('びー', 'remove');
    expect(onRemoveBookmark).toHaveBeenCalledWith('https://b.example/');
  });
});

describe('BrowserBar', () => {
  const noop = () => {};
  const bar = (over: Partial<ComponentProps<typeof BrowserBar>> = {}) => (
    <BrowserBar screenHeight={0} canGoBack tabs={1} connected={false} busy={0} warning={false} domain="" loading={false} onQuit={noop} onBack={noop} onTabs={noop} onReload={noop} onAddress={noop} onWallet={noop} {...over} />
  );
  /** A flick on the bar: up for a negative distance. */
  const flick = async (dy: number) => {
    await act(async () => {
      fireGestureHandler(getByGestureTestId('bar-flick'), [
        { state: State.BEGAN, translationY: 0 },
        { state: State.ACTIVE, translationY: dy / 2 },
        { state: State.ACTIVE, translationY: dy },
        { state: State.END, translationY: dy, velocityY: dy * 12 },
      ]);
    });
  };

  it('has five buttons: the open tabs, the address, the wallet, reload and back', async () => {
    const pressed: string[] = [];
    const on = (name: string) => () => pressed.push(name);
    await renderWithTheme(bar({ onTabs: on('tabs'), onAddress: on('address'), onWallet: on('wallet'), onReload: on('reload'), onBack: on('back') }));
    const labels = ['開いているタブ', 'このページのアドレス', 'ウォレット。このサイトにはつないでいません', '読み込み直す', '戻る'];
    // After them, for a screen reader, the bar's empty part (a tap there shows 「ブラウザを終了」).
    expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([...labels, '「ブラウザを終了」を出す']);
    for (const label of labels) await fireEvent.press(screen.getByLabelText(label));
    expect(pressed).toEqual(['tabs', 'address', 'wallet', 'reload', 'back']);
    // None of them showed the words as well.
    expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();
    // No "forward", no close and no star: bookmarks are kept from the tab tree.
    expect(screen.queryByLabelText('進む')).toBeNull();
    expect(screen.queryByLabelText('ブラウザを閉じる')).toBeNull();
    expect(screen.queryByLabelText('Webアプリに入れる')).toBeNull();
  });

  it('does not write the page’s domain in the bar (the owner’s decision of 2026-12-11): a screen reader hears it', async () => {
    await renderWithTheme(bar({ domain: 'uniswap.org' }));
    expect(screen.queryByText('uniswap.org')).toBeNull();
    expect(screen.getByRole('button', { name: 'このページのアドレス：uniswap.org' })).toBeTruthy();
  });

  it('shows the gem grey and smaller on a site that is not connected, and in its colours on one that is', async () => {
    // The gem is a picture, not something to read out: it is looked for among what a screen reader skips.
    const hidden = { includeHiddenElements: true };
    const width = (testID: string) => (StyleSheet.flatten(screen.getByTestId(testID, hidden).props.style) as { width: number }).width;
    const view = await renderWithTheme(bar());
    const grey = width('gem-grey');
    expect(screen.queryByTestId('gem', hidden)).toBeNull();
    await view.unmount();
    await renderWithTheme(bar({ connected: true }));
    expect(screen.queryByTestId('gem-grey', hidden)).toBeNull();
    expect(grey).toBeLessThan(width('gem'));
  });

  it('stands on the ground of the app icon, not on a fill of its own', async () => {
    await renderWithTheme(bar());
    const ground = StyleSheet.flatten(screen.getByTestId('browser-bar').props.style) as { backgroundColor: string; backgroundImage: string };
    expect(ground.backgroundColor).toBe(themes.light.colors.bg);
    expect(ground.backgroundImage).toBe(themes.light.gradients.bar);
  });

  it('counts the transactions in progress on the wallet button', async () => {
    const none = await renderWithTheme(bar({ connected: true }));
    expect(screen.queryByTestId('gem-busy')).toBeNull();
    await none.unmount();
    const three = await renderWithTheme(bar({ connected: true, busy: 3 }));
    expect(within(screen.getByTestId('gem-busy')).getByText('3')).toBeTruthy();
    expect(screen.getByLabelText('ウォレット。このサイトにつないでいます。進行中のトランザクション 3')).toBeTruthy();
    await three.unmount();
    // Also on a site that is not connected: the transactions are the account's, not the site's.
    await renderWithTheme(bar({ busy: 1 }));
    expect(within(screen.getByTestId('gem-busy')).getByText('1')).toBeTruthy();
  });

  it('moves only the pill of the count: the number is not part of what grows and shrinks', async () => {
    await renderWithTheme(bar({ busy: 2 }));
    expect(within(screen.getByTestId('gem-busy')).getByText('2')).toBeTruthy();
    expect(within(screen.getByTestId('gem-busy-pill')).queryByText('2')).toBeNull();
  });

  it('shows how many tabs are open once there is more than one', async () => {
    await renderWithTheme(bar({ tabs: 3 }));
    expect(screen.getByLabelText('開いているタブ。3こ')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('cannot go back when there is nowhere to go back to', async () => {
    const onBack = jest.fn();
    await renderWithTheme(bar({ canGoBack: false, onBack }));
    await fireEvent.press(screen.getByLabelText('戻る'));
    expect(onBack).not.toHaveBeenCalled();
  });

  it('shows 「ブラウザを終了」 under it when flicked up, and leaves when that is pressed', async () => {
    const onQuit = jest.fn();
    await renderWithTheme(bar({ onQuit }));
    // Not there until the flick.
    expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();
    await flick(-60);
    await fireEvent.press(screen.getByLabelText('ブラウザを終了'));
    expect(onQuit).toHaveBeenCalledTimes(1);
  });

  it('puts the words away again on a flick down, and on any button of the bar', async () => {
    const onReload = jest.fn();
    await renderWithTheme(bar({ onReload }));
    await flick(-60);
    expect(screen.getByLabelText('ブラウザを終了')).toBeTruthy();
    await flick(60);
    expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();

    await flick(-60);
    await fireEvent.press(screen.getByLabelText('読み込み直す'));
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();
  });

  it('puts the words away by itself after a few seconds', async () => {
    await renderWithTheme(bar());
    jest.useFakeTimers();
    try {
      await flick(-60);
      // What the flick set going reaches the screen on the next turn of the clock.
      await act(async () => {
        jest.advanceTimersByTime(50);
      });
      expect(screen.getByLabelText('ブラウザを終了')).toBeTruthy();
      await act(async () => {
        jest.advanceTimersByTime(6000);
      });
      expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows 「ブラウザを終了」 on a tap where the bar has no button, and puts it away on a second tap (the owner, 2026-12-17)', async () => {
    const onQuit = jest.fn();
    await renderWithTheme(bar({ onQuit }));
    const empty = screen.getByTestId('bar-empty');
    expect(empty.props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(empty);
    expect(screen.getByLabelText('ブラウザを終了')).toBeTruthy();
    // Said as what a second tap does.
    expect(screen.getByRole('button', { name: '「ブラウザを終了」をしまう' }).props.accessibilityState).toMatchObject({ expanded: true });
    await fireEvent.press(empty);
    expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();
    expect(screen.getByRole('button', { name: '「ブラウザを終了」を出す' })).toBeTruthy();
    // Shown by a tap, it leaves the browser as when shown by a flick.
    await fireEvent.press(empty);
    await fireEvent.press(screen.getByLabelText('ブラウザを終了'));
    expect(onQuit).toHaveBeenCalledTimes(1);
  });

  it('is the same state as the flick: a tap puts away what a flick showed, a flick down what a tap showed', async () => {
    await renderWithTheme(bar());
    await flick(-60);
    await fireEvent.press(screen.getByTestId('bar-empty'));
    expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();
    await fireEvent.press(screen.getByTestId('bar-empty'));
    expect(screen.getByLabelText('ブラウザを終了')).toBeTruthy();
    await flick(60);
    expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();
  });

  it('lets a tap between the buttons through to the empty part, which lies under the row', async () => {
    const onReload = jest.fn();
    await renderWithTheme(bar({ onReload }));
    const row = screen.getByTestId('bar-row');
    expect(row.props.pointerEvents).toBe('box-none');
    // Its two sides too, which fill the room beside the gem.
    const sides = (row.children as { props: { pointerEvents?: string } }[]).filter((c) => c.props.pointerEvents === 'box-none');
    expect(sides).toHaveLength(2);
    expect((StyleSheet.flatten(row.props.style) as { zIndex?: number }).zIndex).toBe(1);
    // A button still does its own thing alone, and puts away words a tap showed.
    await fireEvent.press(screen.getByTestId('bar-empty'));
    await fireEvent.press(screen.getByLabelText('読み込み直す'));
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();
  });

  it('a small move of the finger is not a flick', async () => {
    await renderWithTheme(bar());
    await act(async () => {
      fireGestureHandler(getByGestureTestId('bar-flick'), [
        { state: State.BEGAN, translationY: 0 },
        { state: State.ACTIVE, translationY: -8 },
        { state: State.END, translationY: -8, velocityY: 0 },
      ]);
    });
    expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();
  });
});

describe('WalletSheet', () => {
  const account = { id: 'a1', name: 'アドレス 1', address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', icon: 'person', color: 'blue' };
  const sheet = (onQuit: () => void) => (
    <ToastProvider>
      <WalletSheet
        visible
        onClose={() => {}}
        host="shop.example"
        onOpenLink={() => {}}
        connected={null}
        account={account as unknown as ComponentProps<typeof WalletSheet>['account']}
        onSelect={() => {}}
        onConnect={async () => true}
        onDisconnect={() => 0}
        onQuit={onQuit}
      />
    </ToastProvider>
  );

  it('has 「ブラウザを終了」 at its bottom, on the overview only', async () => {
    const onQuit = jest.fn();
    await renderWithTheme(sheet(onQuit));
    await fireEvent.press(screen.getByLabelText('ブラウザを終了'));
    expect(onQuit).toHaveBeenCalledTimes(1);
    // A pane has its own buttons: no second red one under them.
    await fireEvent.press(screen.getByLabelText('shop.example とつないでいません。変える'));
    expect(screen.getByText('つなぐ')).toBeTruthy();
    expect(screen.queryByLabelText('ブラウザを終了')).toBeNull();
  });
});
