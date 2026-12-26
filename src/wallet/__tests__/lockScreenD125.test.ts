/**
 * D125 (audit A2-L55, the owner's decision of 2026-12-13): on Android, the notifications of a transaction that has
 * ended and of a site's timer are never shown on the phone's lock screen (not even as EthPay's name). Android keeps
 * no lock-screen setting a channel is made with by an app, so it is set on each notification: phoneNotice marks
 * both kinds (HIDDEN_ON_LOCK_SCREEN), and the patched expo-notifications gives each one so marked
 * VISIBILITY_SECRET. The patch is native: it cannot be built here, so its lines are checked as they are written, as
 * src/core/browser/__tests__/webviewPatch.test.ts does for the WebView. From the audit's PoC
 * docs/security/poc/2026-12-11/tests/F12-06-code/lockscreenChannels.test.ts, turned.
 */
import { AppState, Platform } from 'react-native';

import type { TxRecord } from '@/core/activity/activity';

const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };

type Call = { fn: string; args: unknown[] };
const mockCalls: Call[] = [];
const mockEnded: { listener: ((r: TxRecord) => void) | null } = { listener: null };

jest.mock('expo-notifications', () => {
  const rec =
    (fn: string, out?: unknown) =>
    (...args: unknown[]) => {
      mockCalls.push({ fn, args });
      return Promise.resolve(out);
    };
  return {
    AndroidImportance: { UNKNOWN: 0, UNSPECIFIED: 1, NONE: 2, MIN: 3, LOW: 4, DEFAULT: 5, HIGH: 6, MAX: 7 },
    AndroidNotificationVisibility: { UNKNOWN: 0, PUBLIC: 1, PRIVATE: 2, SECRET: 3 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: (h: unknown) => mockCalls.push({ fn: 'setNotificationHandler', args: [h] }),
    setNotificationChannelAsync: rec('setNotificationChannelAsync', null),
    deleteNotificationChannelAsync: rec('deleteNotificationChannelAsync'),
    getPermissionsAsync: () => Promise.resolve({ granted: true, canAskAgain: true }),
    requestPermissionsAsync: () => Promise.resolve({ granted: true, canAskAgain: true }),
    scheduleNotificationAsync: rec('scheduleNotificationAsync', 'phone-id-1'),
  };
});
jest.mock('expo-task-manager', () => ({ defineTask: () => undefined, isTaskRegisteredAsync: () => Promise.resolve(false) }));
jest.mock('expo-background-task', () => ({ BackgroundTaskResult: { Success: 1, Failed: 2 }, registerTaskAsync: () => Promise.resolve(), unregisterTaskAsync: () => Promise.resolve() }));
jest.mock('@/wallet/txActivity', () => ({
  checkAll: () => Promise.resolve(),
  getActivityStore: () => ({ get: () => [] }),
  onTxEnded: (l: (r: TxRecord) => void) => {
    mockEnded.listener = l;
    return () => undefined;
  },
}));

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

beforeAll(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  Object.defineProperty(AppState, 'currentState', { get: () => 'background', configurable: true });
});

describe('D125: no EthPay notification on the lock screen', () => {
  it('a transaction that ended and a site timer are both marked to be kept off the lock screen; what they say is as before', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const phone = require('@/wallet/phoneNotice') as typeof import('@/wallet/phoneNotice');
    const record: TxRecord = {
      id: 'tx1',
      network: 'ethereum',
      from: '0x0000000000000000000000000000000000000001',
      fn: 'approve',
      site: 'app.uniswap.org',
      at: Date.now(),
      state: 'done',
      hashes: [],
    } as TxRecord;
    mockEnded.listener?.(record);
    await flush();
    await phone.scheduleSiteTimer({ at: Date.now() + 3_600_000, title: '21:00 に戻ります', body: 'ルーム「雑談」', site: 'chat.example' });
    await flush();

    const posted = mockCalls.filter((c) => c.fn === 'scheduleNotificationAsync').map((c) => c.args[0] as { content: { data: Record<string, unknown> }; trigger: { channelId?: string } | null });
    const tx = posted.find((p) => p.trigger?.channelId === 'transactions');
    const timer = posted.find((p) => p.trigger?.channelId === 'site-timers-2');
    expect(tx?.content).toMatchObject({ title: 'approve 完了', body: 'app.uniswap.org・Ethereum', data: { tx: 'tx1', lockScreen: 'secret' } });
    expect(timer?.content).toMatchObject({ title: 'chat.example から', body: '「21:00 に戻ります」 ルーム「雑談」', data: { timer: true, lockScreen: 'secret' } });
    expect(phone.HIDDEN_ON_LOCK_SCREEN).toEqual({ lockScreen: 'secret' });
    // The channels are as before: their sound and importance do not change (a channel cannot carry the lock screen).
    const channels = mockCalls.filter((c) => c.fn === 'setNotificationChannelAsync').map((c) => c.args[1] as Record<string, unknown>);
    for (const c of channels) expect(Object.keys(c).sort()).toEqual(['description', 'importance', 'name']);
  });
});

describe('D125: the patched expo-notifications sets VISIBILITY_SECRET on a notification so marked (Android)', () => {
  const BUILDER = 'node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/notifications/presentation/builders/ExpoNotificationBuilder.kt';

  it('is the version the patch was made for', () => {
    expect(JSON.parse(readFileSync('node_modules/expo-notifications/package.json', 'utf8')).version).toBe('58.1.11');
  });

  it('the builder reads the mark from the data and sets the visibility, before the notification is built', () => {
    const src = readFileSync(BUILDER, 'utf8');
    expect(src).toContain('ETHPAY-PATCH(A2-L55, D125)');
    const build = src.slice(src.indexOf('override suspend fun build(): Notification {'), src.indexOf('private fun applySoundsAndVibrations('));
    const at = build.indexOf('if (content.body?.optString("lockScreen") == "secret") {');
    expect(at).toBeGreaterThan(0);
    expect(build.slice(at)).toMatch(/^if \(content\.body\?\.optString\("lockScreen"\) == "secret"\) \{\s*builder\.setVisibility\(NotificationCompat\.VISIBILITY_SECRET\)\s*\}/);
    expect(at).toBeLessThan(build.indexOf('return builder.build()'));
    // Nothing after it sets another visibility or a public version for the lock screen.
    const set = 'builder.setVisibility(NotificationCompat.VISIBILITY_SECRET)';
    const after = build.slice(build.indexOf(set, at) + set.length);
    expect(after).not.toMatch(/setVisibility|setPublicVersion/);
  });

  it('what postinstall applies carries the same, and the module is built from its source, not the prebuilt AAR', () => {
    const patch = readFileSync('patches/expo-notifications+58.1.11.patch', 'utf8');
    expect(patch).toContain('ETHPAY-PATCH(A2-L55, D125)');
    expect(patch).toContain('+    if (content.body?.optString("lockScreen") == "secret") {');
    expect(patch).toContain('+      builder.setVisibility(NotificationCompat.VISIBILITY_SECRET)');
    // expo-notifications ships a prebuilt AAR (local-maven-repo) that a build uses unless told otherwise: the patched
    // source would never be compiled (expo-modules-autolinking, SettingsManager.configurePublication).
    const raw = readFileSync('package.json', 'utf8');
    const pkg = JSON.parse(raw);
    expect(pkg.expo.autolinking.android.buildFromSource).toContain('expo-notifications');
    // One "expo" key only: JSON.parse keeps the last of two, so a second one (a merge that kept both) would quietly drop
    // the other's modules (review of the merge with claude/audit2-finish-6715b0). Both modules built from source.
    expect(raw.match(/^ {2}"expo": \{/gm)).toHaveLength(1);
    expect(pkg.expo.autolinking.android.buildFromSource).toEqual(['expo-secure-store', 'expo-notifications']);
    expect(JSON.parse(readFileSync('node_modules/expo-notifications/expo-module.config.json', 'utf8')).android.publication).toBeTruthy();
  });

  it('the JS mark and the one the builder reads are the same', () => {
    const js = readFileSync('src/wallet/phoneNotice.ts', 'utf8');
    expect(js).toContain("export const HIDDEN_ON_LOCK_SCREEN = { lockScreen: 'secret' } as const;");
  });
});
