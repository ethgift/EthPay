/** Audit L24: Settings › 通知を許可したサイト lists the sites allowed to notify and stops them without their pages. */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
const mockPhone = { next: 1, set: new Set<string>() };
jest.mock('@/wallet/phoneNotice', () => ({
  ...jest.requireActual('@/wallet/phoneNotice'),
  scheduleSiteTimer: async () => {
    const id = `n${mockPhone.next++}`;
    mockPhone.set.add(id);
    return id;
  },
  cancelSiteTimer: async (id: string) => void mockPhone.set.delete(id),
  dismissSiteTimers: async () => {},
}));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));

// eslint-disable-next-line import/first
import NotifySitesScreen from '@/app/settings/notify-sites';
// eslint-disable-next-line import/first
import { allowSite, getNotifySitesStore, setSiteTimers } from '@/wallet/siteNotifyState';

const NOW = Date.now();

describe('L24: 通知を許可したサイト', () => {
  it('lists each allowed site with its waiting timers; 止める and すべて止める work from here', async () => {
    allowSite('https://chat.example', NOW);
    allowSite('https://app.shop.example', NOW);
    await setSiteTimers('https://chat.example', 'https://chat.example/room', 'default', [{ at: NOW + 3_600_000, title: 'もどる時間です', body: '' }], NOW);
    await renderWithTheme(<NotifySitesScreen /> as ReactNode as never);
    expect(screen.getByText('chat.example')).toBeTruthy();
    expect(screen.getByText('shop.example')).toBeTruthy();
    // Allowed from the start (the owner, 2026-12-17), and stopped like any other.
    expect(screen.getByText('bitcoinu.org')).toBeTruthy();
    expect(screen.getByLabelText('bitcoinu.org の通知を止める')).toBeTruthy();
    expect(screen.getByText('これから出る通知 1件')).toBeTruthy();
    expect(screen.getByText('「もどる時間です」')).toBeTruthy();
    expect(screen.getAllByText('予定の通知はありません')).toHaveLength(2);

    await act(async () => fireEvent.press(screen.getByLabelText('chat.example の通知を止める')));
    expect(getNotifySitesStore().get().map((s) => s.origin)).toEqual(['https://app.shop.example', 'https://bitcoinu.org']);
    expect(mockPhone.set.size).toBe(0);
    expect(mockToast).toHaveBeenLastCalledWith('通知を止めました');
    expect(screen.queryByText('chat.example')).toBeNull();

    await act(async () => fireEvent.press(screen.getByText('すべて止める')));
    expect(getNotifySitesStore().get()).toEqual([]);
    expect(screen.getByText('通知を許可したサイトはありません')).toBeTruthy();
    expect(screen.queryByText('すべて止める')).toBeNull();
  });
});
