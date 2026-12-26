/**
 * A4-L13 (docs/security, the review of 2026-12-23): where a site's host has one line and does not fit, its head is
 * cut, never its end: the end says whose site it is (M4, D69). The tab panel, the bookmark's sheet and the rows of the
 * transactions cut the end: pancakeswap.finance and pancakeswap.finance.web3-app.xyz were both "pancakeswa…".
 */
import { screen } from '@testing-library/react-native';

import type { TxRecord } from '@/core/activity/activity';
import { EMPTY_TABS, openChild, openRoot, updateTab, type BrowserTabs } from '@/core/browser/tabs';
import { siteWarnings } from '@/core/provider/phishing';
import { renderWithTheme } from '@/test/render';

import { BookmarkSheet } from '../BookmarkSheet';
import { TabTreePanel } from '../TabTreePanel';
import { TxRow } from '../TxRow';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/siteMetaState', () => ({ useSiteMeta: () => null, refreshSiteIcon: () => Promise.resolve() }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));

const { readdirSync, readFileSync } = jest.requireActual('fs') as {
  readdirSync(path: string, options: { recursive: true }): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};

const FAKE = 'pancakeswap.finance.web3-app.xyz';
const cut = (text: string) => {
  const { numberOfLines, ellipsizeMode } = screen.getByText(text).props;
  return { numberOfLines, ellipsizeMode };
};
const HEAD = { numberOfLines: 1, ellipsizeMode: 'head' };

describe('A4-L13: a host that does not fit loses its head, never its end', () => {
  it('is one there is no red warning about, so its end is all there is to tell it by', () => {
    expect(siteWarnings(`https://${FAKE}/`)).toEqual([]);
  });

  const panel = (tabs: BrowserTabs) => (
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
    />
  );

  it("the tab panel: under a page's name; the name itself is cut at its end, as any words", async () => {
    let tabs = openRoot(EMPTY_TABS, `https://${FAKE}/`);
    tabs = updateTab(tabs, tabs.current as string, { title: 'PancakeSwap | Trade' });
    await renderWithTheme(panel(tabs));
    expect(cut(FAKE)).toEqual(HEAD);
    expect(cut('PancakeSwap | Trade')).toEqual({ numberOfLines: 1, ellipsizeMode: 'tail' });
  });

  it('… and where it stands in for the name of a page that has none, a tab opened from another one too', async () => {
    let tabs = openRoot(EMPTY_TABS, `https://${FAKE}/`);
    tabs = openChild(tabs, tabs.current as string, 'https://app.uniswap.org.web3-app.xyz/') as BrowserTabs;
    await renderWithTheme(panel(tabs));
    expect(cut(FAKE)).toEqual(HEAD);
    expect(cut('app.uniswap.org.web3-app.xyz')).toEqual(HEAD);
  });

  it("the bookmark's sheet", async () => {
    await renderWithTheme(
      <BookmarkSheet visible onClose={() => {}} url={`https://${FAKE}/`} host={FAKE} name="PancakeSwap" note="" appNote="" saved={false} marks={[]} onSave={() => {}} onRemove={() => {}} />,
    );
    expect(cut(FAKE)).toEqual(HEAD);
  });

  it.each(['done', 'sent', 'waiting'] as const)('a transaction that is %s: which site asked', async (state) => {
    const record: TxRecord = { id: 't1', network: 'ethereum', from: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', fn: 'approve', site: FAKE, at: 1, state, hashes: [] };
    await renderWithTheme(<TxRow record={record} link={null} onLink={() => {}} />);
    expect(cut(FAKE)).toEqual(HEAD);
  });

  it('every line of the app that holds nothing but a host', () => {
    const loose: string[] = [];
    let seen = 0;
    for (const root of ['src/app', 'src/components']) {
      for (const file of readdirSync(root, { recursive: true })) {
        if (!file.endsWith('.tsx') || file.includes('__tests__')) continue;
        for (const [, tag, what] of readFileSync(`${root}/${file}`, 'utf8').matchAll(/<Text\b([^<]*?)>\s*\{(host|site|origin|hostOf\([^()]*\))\}\s*<\/Text>/g)) {
          if (!tag.includes('numberOfLines={1}')) continue;
          seen += 1;
          if (!/ellipsizeMode="head"/.test(tag)) loose.push(`${file}: ${what}`);
        }
      }
    }
    expect(loose).toEqual([]);
    // The ones there are today: the scan reads what it should.
    expect(seen).toBeGreaterThanOrEqual(9);
  });
});
