/**
 * D120 ① (audit A2-L44): while any wallet sheet (BottomSheet: the wallet sheet, the address sheet, the home and
 * settings sheets...) or the transaction card is up, sites' notices wait, each site's newest, and come
 * once it has gone; one already on screen goes down too. Tx notices (txNotice) are not held.
 * The real BottomSheet, TxActionDialog, TabTreePanel and siteNotice.
 */
import { act } from '@testing-library/react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Text } from 'react-native';

import { ToastProvider } from '@/components/motion/Toast';
import type { TxRecord } from '@/core/activity/activity';
import { EMPTY_TABS, openRoot } from '@/core/browser/tabs';
import { renderWithTheme } from '@/test/render';
import { currentSiteNotices, pushSiteNotice, resetSiteNotice } from '@/wallet/siteNotice';
import { currentNotices, pushNotice, resetTxNotice } from '@/wallet/txNotice';

import { BottomSheet } from '../../motion/BottomSheet';
import { TabTreePanel } from '../TabTreePanel';
import { TxActionDialog } from '../TxActionDialog';

jest.mock('expo-router', () => ({
  useRouter: () => ({
    back: jest.fn(),
    canGoBack: () => true,
    replace: jest.fn(),
  }),
}));
jest.mock('@/wallet/siteMetaState', () => ({
  useSiteMeta: () => null,
  refreshSiteIcon: () => Promise.resolve(),
}));
jest.mock('@/wallet/AuthProvider', () => ({
  useAuthorize: () => async () => true,
}));
jest.mock('@/wallet/elsewhere', () => ({ useWaitsElsewhere: () => false }));
jest.mock('@/wallet/txActivity', () => ({
  useActivity: () => [],
  keptCall: () => null,
  quoteReplacement: async () => null,
  replaceTx: async () => 'ok',
  cancelWaiting: () => true,
  sendSameAgain: async () => null,
}));

const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const note = (title: string, origin = 'https://chat.example') => ({
  origin,
  url: `${origin}/room`,
  tab: 't1',
  title,
  body: '',
});
const titles = () => currentSiteNotices().map((n) => n.title);
const waiting: TxRecord = {
  id: 'w',
  network: 'ethereum',
  from: ME,
  fn: 'claim',
  site: 'app.example',
  at: 1,
  state: 'waiting',
  hashes: [],
};

beforeEach(() => {
  jest.useFakeTimers();
  resetSiteNotice();
  resetTxNotice();
});
afterEach(() => {
  resetSiteNotice();
  jest.useRealTimers();
});

/** Draws `draw(up)`; `toggle(up)` draws it again with the sheet up or gone. */
let toggle: (up: boolean) => Promise<void> = async () => {};
function Host({ draw }: { draw: (up: boolean) => ReactNode }) {
  const [up, set] = useState(true);
  useEffect(() => {
    toggle = async (v) => act(async () => set(v));
  }, []);
  return <ToastProvider>{draw(up)}</ToastProvider>;
}
const show = (draw: (up: boolean) => ReactNode) => renderWithTheme(<Host draw={draw} />);

const sheet = (visible: boolean) => (
  <BottomSheet visible={visible} onClose={() => {}}>
    <Text>ウォレット</Text>
  </BottomSheet>
);

it('a wallet sheet holds what comes, and one on screen goes down; each site’s newest comes once it has gone', async () => {
  await act(async () => void pushSiteNotice(note('A')));
  expect(titles()).toEqual(['A']);
  await show(sheet);
  expect(titles()).toEqual([]);
  await act(async () => void pushSiteNotice(note('B', 'https://shop.example')));
  expect(titles()).toEqual([]);
  await toggle(false);
  expect(titles().sort()).toEqual(['A', 'B']);
});

it('control: a sheet that is not up holds nothing', async () => {
  await show(sheet);
  await toggle(false);
  await act(async () => void pushSiteNotice(note('A')));
  expect(titles()).toEqual(['A']);
});

it('a transaction’s notice is not held by a sheet', async () => {
  await show(sheet);
  await act(async () => void pushNotice(waiting));
  expect(currentNotices().length).toBe(1);
});

it('the transaction card holds them while it is up', async () => {
  await show((up) => <TxActionDialog record={up ? waiting : null} feeSymbol="ETH" onClose={() => {}} />);
  await act(async () => void pushSiteNotice(note('A')));
  expect(titles()).toEqual([]);
  await toggle(false);
  expect(titles()).toEqual(['A']);
});

it('the browser’s tab panel is not a wallet sheet: it holds nothing (its bookmark sheet, a BottomSheet, does)', async () => {
  const tabs = openRoot(EMPTY_TABS, 'https://shop.example/');
  await show((visible) => (
    <TabTreePanel
      visible={visible}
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
  ));
  await act(async () => void pushSiteNotice(note('A')));
  expect(titles()).toEqual(['A']);
});
