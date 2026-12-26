/**
 * D109 (audit A2-L29): what a site's request held is dropped, not shown, when the browser goes with the request still
 * up; what is on screen or held when the wallet locks is dropped (lockSignal). Each stays in the history
 * (siteNoticeLog, written as it was taken). Let go while the browser stays (the request answered), what waited is shown
 * as before (audit L27). Tx notices are another store (txNotice) and are not touched.
 */
import { act, render } from '@testing-library/react-native';

import { tellLocked, tellOpened } from '../lockSignal';
import { currentSiteNotices, holdSiteNotices, pushSiteNotice, releaseSiteNotices, resetSiteNotice, useHoldSiteNotices } from '../siteNotice';

const notice = (origin: string, title: string) => ({ origin, url: `${origin}/room`, tab: 't1', title, body: '' });
const titles = () => currentSiteNotices().map((n) => n.title);

function Browser({ asking }: { asking: boolean }) {
  useHoldSiteNotices(asking, { dropAtUnmount: true });
  return null;
}
function Sheet({ up }: { up: boolean }) {
  useHoldSiteNotices(up);
  return null;
}

beforeEach(() => {
  jest.useFakeTimers();
  resetSiteNotice();
});
afterEach(() => {
  resetSiteNotice();
  tellOpened();
  jest.useRealTimers();
});

it('the browser closing with a request up drops what the request held', async () => {
  const r = await render(<Browser asking />);
  await act(async () => void pushSiteNotice(notice('https://chat.example', 'A')));
  expect(titles()).toEqual([]);
  await act(async () => r.unmount());
  expect(titles()).toEqual([]);
  // Nothing comes later either, when another holder goes.
  holdSiteNotices('x');
  releaseSiteNotices('x');
  expect(titles()).toEqual([]);
});

it('control: the request answered with the browser still up shows what it held', async () => {
  const r = await render(<Browser asking />);
  await act(async () => void pushSiteNotice(notice('https://chat.example', 'A')));
  await r.rerender(<Browser asking={false} />);
  expect(titles()).toEqual(['A']);
});

it('control: a sheet without dropAtUnmount going away shows what it held', async () => {
  const r = await render(<Sheet up />);
  await act(async () => void pushSiteNotice(notice('https://chat.example', 'A')));
  await act(async () => r.unmount());
  expect(titles()).toEqual(['A']);
});

it('the browser closing while another sheet still holds: what waited is dropped all the same', async () => {
  holdSiteNotices('pin');
  const r = await render(<Browser asking />);
  await act(async () => void pushSiteNotice(notice('https://chat.example', 'A')));
  await act(async () => r.unmount());
  releaseSiteNotices('pin');
  expect(titles()).toEqual([]);
});

it('the lock drops what is on screen and what waits; what comes after the unlock shows', async () => {
  await act(async () => void pushSiteNotice(notice('https://chat.example', 'A')));
  expect(titles()).toEqual(['A']);
  holdSiteNotices('pin');
  await act(async () => void pushSiteNotice(notice('https://shop.example', 'B')));
  await act(async () => tellLocked());
  expect(titles()).toEqual([]);
  releaseSiteNotices('pin');
  expect(titles()).toEqual([]);
  await act(async () => tellOpened());
  await act(async () => void pushSiteNotice(notice('https://game.example', 'C')));
  expect(titles()).toEqual(['C']);
});
