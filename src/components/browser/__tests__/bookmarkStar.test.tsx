/**
 * The owner's requests of 2026-12-17: a kept page's star filled with the gem's flowing colours (not white), the
 * tab in front with a line of those colours round it and the inside of the other rows, and the same star at the
 * right end of the site's row in the address sheet.
 */
import { cleanup, fireEvent, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';

import type { SiteLink } from '@/core/browser/bookmarks';
import { tabName } from '@/core/browser/siteMeta';
import { EMPTY_TABS, openChild, openRoot, updateTab, type BrowserTabs } from '@/core/browser/tabs';
import { siteWarnings } from '@/core/provider/phishing';
import { renderWithTheme } from '@/test/render';
import { light } from '@/theme';

import { AddressSheet } from '../AddressSheet';
import { TabTreePanel } from '../TabTreePanel';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/siteMetaState', () => ({ useSiteMeta: () => null, refreshSiteIcon: () => Promise.resolve() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
// The stars drawn, with whether their colours flow.
const mockStars: { still?: boolean }[] = [];
jest.mock('@/components/ui/FlowGem', () => {
  const real = jest.requireActual('@/components/ui/FlowGem');
  return { ...real, FlowStar: (p: { still?: boolean }) => (mockStars.push({ still: p.still }), real.FlowStar(p)) };
});

/** A shop with a page opened from it, in front, and a search page. */
function sample(): BrowserTabs {
  let s = openRoot(EMPTY_TABS, 'https://search.example/');
  s = openRoot(s, 'https://shop.example/');
  s = updateTab(s, s.current as string, { title: 'お店' });
  s = openChild(s, s.current as string, 'https://shop.example/one') as BrowserTabs;
  return updateTab(s, s.current as string, { title: '品物 1' });
}

function panel(over: Partial<ComponentProps<typeof TabTreePanel>> = {}) {
  return (
    <TabTreePanel
      visible
      onClose={() => {}}
      tabs={sample()}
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

const kept = (...urls: string[]) => (url: string): SiteLink | null => (urls.includes(url) ? { url, title: `kept ${url}`, at: 1 } : null);
const bg = (node: { props: { style?: unknown } }) => (StyleSheet.flatten(node.props.style as never) as { backgroundColor?: string } | undefined)?.backgroundColor;

describe('the tab tree: the star and the tab in front', () => {
  beforeEach(() => {
    mockStars.length = 0;
  });

  it("fills a kept page's star with the gem's colours, and leaves a page not kept its line", async () => {
    await renderWithTheme(panel({ bookmarkOf: kept('https://shop.example/') }));
    // One kept page, one gem-coloured star; the other two rows have the line only.
    expect(screen.getAllByTestId('star-kept', { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.getByLabelText('お店はWebアプリに入っています')).toBeTruthy();
    expect(screen.getByLabelText('品物 1をWebアプリに入れる')).toBeTruthy();
  });

  it("lets only the star of the tab in front flow: the others' colours stand still", async () => {
    await renderWithTheme(panel({ bookmarkOf: kept('https://shop.example/', 'https://shop.example/one', 'https://search.example/') }));
    expect(screen.getAllByTestId('star-kept', { includeHiddenElements: true })).toHaveLength(3);
    const last = mockStars.slice(-3);
    expect(last.filter((s) => !s.still)).toHaveLength(1);
    expect(last.filter((s) => s.still)).toHaveLength(2);
  });

  it('draws a flowing line round the tab in front, its inside and its words as on the other rows', async () => {
    await renderWithTheme(panel());
    const line = screen.getByTestId('front-line', { includeHiddenElements: true });
    expect(screen.getAllByTestId('front-line', { includeHiddenElements: true })).toHaveLength(1);
    // The tab in front is a page opened from the shop: inside its line, the colour of its tree's card.
    const inside = line.children.map((c) => c as { props: { style?: unknown } }).find((c) => bg(c) !== undefined);
    expect(inside && bg(inside)).toBe(light.surface);
    // Its words in the ink of every row, no longer white on a fill.
    const name = StyleSheet.flatten(screen.getByText('品物 1').props.style) as { color: string };
    expect(name.color).toBe(light.ink);
  });
});

describe('the address sheet: the star at the end of the site row', () => {
  const url = 'https://shop.example/one';
  function sheet({ kept: mark = null, ...over }: { kept?: SiteLink | null; marks?: readonly SiteLink[] } = {}, at = url, name = '品物 1') {
    const bookmark = { of: (page: string) => (page === at ? mark : null), marks: [], onSave: jest.fn(), onRemove: jest.fn(), ...over };
    return { bookmark, ui: <AddressSheet visible onClose={() => {}} url={at} warnings={[]} onGo={() => {}} connected={false} name={name} bookmark={bookmark} /> };
  }

  it('has the line of a star for a page not kept, a touch target of at least 44, and keeps the page from it', async () => {
    const { bookmark, ui } = sheet();
    await renderWithTheme(ui);
    const star = screen.getByLabelText('品物 1をWebアプリに入れる');
    expect(screen.queryByTestId('star-kept', { includeHiddenElements: true })).toBeNull();
    const box = StyleSheet.flatten(star.props.style) as { width: number; height: number } | undefined;
    // The pressable's own box, or the one it wraps.
    const size = box?.width ? box : (StyleSheet.flatten(star.parent?.props.style) as { width: number; height: number });
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
    // The same bookmark's sheet as from the tab tree, starting from the page's name.
    await fireEvent.press(star);
    await fireEvent.changeText(screen.getByDisplayValue('品物 1'), 'いつもの品');
    await fireEvent.press(screen.getByText('登録する'));
    expect(bookmark.onSave).toHaveBeenCalledWith(url, 'いつもの品', undefined);
  });

  it("fills a kept page's star with the gem's colours, flowing, and takes the page out from it", async () => {
    const { bookmark, ui } = sheet({ kept: { url, title: 'いつもの品', at: 1 } });
    await renderWithTheme(ui);
    expect(screen.getByTestId('star-kept', { includeHiddenElements: true })).toBeTruthy();
    expect(mockStars.at(-1)?.still).toBe(false);
    await fireEvent.press(screen.getByLabelText('品物 1はWebアプリに入っています'));
    // Its own name, not the page's.
    expect(screen.getByDisplayValue('いつもの品')).toBeTruthy();
    await fireEvent.press(screen.getByText('外す'));
    expect(bookmark.onRemove.mock.calls).toEqual([[url]]);
  });

  // The owner, 2026-12-17: COINU and JPYC are kept by the site; the star's sheet follows the same rule as the home.
  const coinu = { url: 'https://bitcoinu.org', title: 'COINU', at: 0 };
  const mine = { url: 'https://bitcoinu.org/mypage', title: 'マイページ', at: 1 };

  it("offers no 「外す」 for the last page of COINU's site, and says why", async () => {
    const { ui } = sheet({ kept: coinu, marks: [coinu] }, 'https://bitcoinu.org/', 'COINU');
    await renderWithTheme(ui);
    await fireEvent.press(screen.getByLabelText('COINUはWebアプリに入っています'));
    expect(screen.queryByText('外す')).toBeNull();
    expect(screen.getByTestId('mark-stays')).toHaveTextContent('bitcoinu.org のページは、1つは残します。同じサイトのほかのページを登録すると、これを外せます。');
  });

  it('offers 「外す」 for COINU\'s front page while another page of its site is kept', async () => {
    const { bookmark, ui } = sheet({ kept: coinu, marks: [coinu, mine] }, 'https://bitcoinu.org/', 'COINU');
    await renderWithTheme(ui);
    await fireEvent.press(screen.getByLabelText('COINUはWebアプリに入っています'));
    expect(screen.queryByTestId('mark-stays')).toBeNull();
    await fireEvent.press(screen.getByText('外す'));
    expect(bookmark.onRemove.mock.calls).toEqual([['https://bitcoinu.org/']]);
  });

  it('goes by the site for a page that has given no title', async () => {
    const { ui } = sheet({}, url, tabName(undefined, null, url));
    await renderWithTheme(ui);
    expect(screen.getByLabelText('shop.exampleをWebアプリに入れる')).toBeTruthy();
  });

  it('has no star for an address that is no web address', async () => {
    const { ui } = sheet({}, 'about:blank');
    await renderWithTheme(ui);
    expect(screen.queryByLabelText(/Webアプリ/)).toBeNull();
  });
});

describe('the address sheet: its heading is the name the tab tree shows (owner, 2026-12-17)', () => {
  const url = 'https://bitcoinu.org/game/?block=5&group=6';
  const draw = async (name: string | undefined, at = url, warnings: Parameters<typeof AddressSheet>[0]['warnings'] = []) => {
    // One sheet at a time.
    await cleanup();
    return renderWithTheme(
      <AddressSheet visible onClose={() => {}} url={at} warnings={warnings} onGo={() => {}} connected={false} name={name} bookmark={{ of: () => null, marks: [], onSave: jest.fn(), onRemove: jest.fn() }} />,
    );
  };

  it("shows the page's name in place of the domain, and the real address stays in its field", async () => {
    await draw(tabName('グループ5-6 | COINU', 'COINU', url));
    expect(screen.getByTestId('page-name').props.children).toBe('グループ5-6 | COINU');
    // The domain is no longer said twice: once, in the address below.
    expect(screen.queryByTestId('site-registrable')).toBeNull();
    expect(screen.getByTestId('page-address')).toHaveTextContent(url);
    // The star keeps its name and its place at the row's end.
    expect(screen.getByLabelText('グループ5-6 | COINUをWebアプリに入れる')).toBeTruthy();
  });

  it('one line, cut at its end, beside the star: it never runs under it', async () => {
    const long = tabName('あ'.repeat(80), null, url);
    await draw(long);
    const name = screen.getByTestId('page-name');
    expect(name.props.numberOfLines).toBe(1);
    expect(name.props.ellipsizeMode).toBe('tail');
    // The name's box takes what is left of the row; the star is the next one in it, outside that box.
    const box = StyleSheet.flatten(name.parent?.props.style) as { flex?: number; minWidth?: number };
    expect(box).toMatchObject({ flex: 1, minWidth: 0 });
    const star = screen.getByLabelText(`${long}をWebアプリに入れる`);
    let inside = false;
    for (let n: typeof star.parent = star.parent; n; n = n.parent) if (n === name.parent) inside = true;
    expect(inside).toBe(false);
  });

  it('a page with no name of its own: the site as the tab tree falls back to it, its domain drawn as before', async () => {
    await draw(tabName(undefined, null, url));
    expect(screen.queryByTestId('page-name')).toBeNull();
    expect(screen.getByTestId('site-registrable').props.children[0]).toBe('bitcoinu.org');
    // The name its site gave, when there is one.
    await draw(tabName('', 'COINU', url));
    expect(screen.getByTestId('page-name').props.children).toBe('COINU');
  });

  it('a page whose address is warned of: never its own name, the real domain as before (a lookalike titled 「Uniswap」)', async () => {
    const odd = 'https://uniswap-claim.com/';
    await draw(tabName('Uniswap', null, odd), odd, [{ kind: 'lookalike', of: 'uniswap.org' }]);
    expect(screen.queryByTestId('page-name')).toBeNull();
    expect(screen.queryByText('Uniswap')).toBeNull();
    expect(screen.getByTestId('site-registrable').props.children[0]).toBe('uniswap-claim.com');
    expect(screen.getByText(/uniswap.org に似せたサイトかもしれません/)).toBeTruthy();
    expect(screen.getByTestId('page-address')).toHaveTextContent(odd);
    // A page that is no web address, whatever it calls itself: 「読めないアドレス」.
    await draw('Verify your wallet', 'data:text/html,<h1>x</h1>', [{ kind: 'bad-url' }]);
    expect(screen.queryByText('Verify your wallet')).toBeNull();
    expect(screen.getAllByText(/読めないアドレス/).length).toBeGreaterThan(0);
  });
});

describe('A4-I2: a bookmark of a page whose address is warned of starts with its domain, not with what the page calls itself', () => {
  const FAKE = 'https://uniswap-claim.com/';
  /** The page's own name wherever it could stand: 「Uniswap」. */
  const inPanel = async (url: string, over: Partial<ComponentProps<typeof TabTreePanel>> = {}) => {
    const tabs = openRoot(EMPTY_TABS, url);
    await renderWithTheme(panel({ tabs: updateTab(tabs, tabs.current as string, { title: 'Uniswap' }), ...over }));
  };
  const inSheet = (url: string, mark: SiteLink | null = null) =>
    renderWithTheme(
      <AddressSheet visible onClose={() => {}} url={url} warnings={siteWarnings(url)} onGo={() => {}} connected={false} name={tabName('Uniswap', null, url)} bookmark={{ of: () => mark, marks: [], onSave: jest.fn(), onRemove: jest.fn() }} />,
    );

  it('from the tab tree', async () => {
    const onSaveBookmark = jest.fn();
    await inPanel(FAKE, { onSaveBookmark });
    await fireEvent.press(screen.getByLabelText('UniswapをWebアプリに入れる'));
    expect(screen.getByDisplayValue('uniswap-claim.com')).toBeTruthy();
    expect(screen.queryByDisplayValue('Uniswap')).toBeNull();
    await fireEvent.press(screen.getByText('登録する'));
    expect(onSaveBookmark).toHaveBeenCalledWith(FAKE, 'uniswap-claim.com', undefined);
  });

  it('from the address sheet, whose star a screen reader hears by the domain too, like its heading', async () => {
    await inSheet(FAKE);
    expect(screen.queryByLabelText(/^Uniswap/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('uniswap-claim.comをWebアプリに入れる'));
    expect(screen.getByDisplayValue('uniswap-claim.com')).toBeTruthy();
    expect(screen.queryByDisplayValue('Uniswap')).toBeNull();
  });

  it('the domain with its port, where that is what is warned of', async () => {
    await inSheet('https://app.uniswap.org:8443/swap');
    await fireEvent.press(screen.getByLabelText('uniswap.org:8443をWebアプリに入れる'));
    expect(screen.getByDisplayValue('uniswap.org:8443')).toBeTruthy();
  });

  it.each(['https://app.uniswap.org/swap', 'http://shop.example/'])("%s: no such warning (plain http alone is none): the page's name, as before", async (url) => {
    await inSheet(url);
    await fireEvent.press(screen.getByLabelText('UniswapをWebアプリに入れる'));
    expect(screen.getByDisplayValue('Uniswap')).toBeTruthy();
  });

  it('one already kept: the name its owner gave it', async () => {
    const mark = { url: FAKE, title: 'わたしのメモ', at: 1 };
    await inPanel(FAKE, { bookmarkOf: () => mark });
    await fireEvent.press(screen.getByLabelText('UniswapはWebアプリに入っています'));
    expect(screen.getByDisplayValue('わたしのメモ')).toBeTruthy();
  });
});

