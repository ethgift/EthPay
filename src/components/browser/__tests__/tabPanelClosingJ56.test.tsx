/**
 * Audit A4-J56 (belongs to A4-I30, as bottomSheetClosingA4I30.test.tsx): a second swipe over 「開いているタブ」 while it
 * slides out (0.28 s) took hold of it again; its way out never ended, and it stayed over the screen with nothing that
 * closed it.
 */
import { act, screen } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

import { EMPTY_TABS } from '@/core/browser/tabs';
import { renderWithTheme } from '@/test/render';
import { ThemeProvider } from '@/theme';

import { TabTreePanel } from '../TabTreePanel';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/wallet/siteMetaState', () => ({ useSiteMeta: () => null, refreshSiteIcon: () => Promise.resolve() }));

// The way out takes 0.28 s of a clock the test moves, however busy the machine is.
beforeEach(() => void jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] }));
afterEach(() => void jest.useRealTimers());
const later = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const onClose = jest.fn();
const none = () => {};
const panel = (visible: boolean) => (
  <ThemeProvider>
    <TabTreePanel visible={visible} onClose={onClose} tabs={EMPTY_TABS} onSelect={none} onCloseTab={none} bookmarkOf={() => null} onSaveBookmark={none} onRemoveBookmark={none} marks={[]} onOpenBookmark={none} onMoveBookmark={none} onQuit={none} connected={false} />
  </ThemeProvider>
);
const shown = () => screen.queryByText('開いているタブ', { includeHiddenElements: true });
/** A finger swipes to the left over it, `by` points. */
const swipe = (by: number) =>
  act(async () => {
    fireGestureHandler(getByGestureTestId('tab-panel'), [
      { state: State.BEGAN, translationX: 0 },
      { state: State.ACTIVE, translationX: -by / 2 },
      { state: State.ACTIVE, translationX: -by },
      { state: State.END, translationX: -by },
    ]);
  });

it.each([40, 200])('a second swipe (%s points) while it slides out does not keep it up', async (by) => {
  onClose.mockClear();
  const view = await renderWithTheme(panel(false));
  await view.rerender(panel(true));
  await later(1000);
  await swipe(200);
  expect(onClose).toHaveBeenCalledTimes(1);
  await view.rerender(panel(false));
  await later(100);
  expect(shown()).toBeTruthy();
  await swipe(by);
  await later(1000);
  expect(shown()).toBeNull();
  expect(onClose).toHaveBeenCalledTimes(1);
  // Opened again, a swipe closes it as before.
  await view.rerender(panel(true));
  await later(1000);
  await swipe(200);
  expect(onClose).toHaveBeenCalledTimes(2);
});
