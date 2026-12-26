/**
 * The leave for a protected change (docs/security fixes auth-gates-rpc 1, audit H3, R2-M3, L32): given by a
 * confirmation, used once, short, on the clock that setting the phone's clock does not move.
 */
import { Platform } from 'react-native';

import { a11yGuard, setA11yReader } from '../a11yGuard';
import { askedIfNeeded, beginPasscodeVisit, clearGrants, consume, consumePasscode, endPasscodeVisit, grant, GRANT_MS, inPasscodeVisit, NotAuthorized, VISIT_MS } from '../authGate';

let mockClock = { boot: 'run-1', ms: 1_000 };
jest.mock('@/core/guard/clock', () => ({ ...jest.requireActual('@/core/guard/clock'), monotonicNow: () => mockClock }));

beforeEach(() => {
  clearGrants();
  mockClock = { boot: 'run-1', ms: 1_000 };
});

describe('authGate', () => {
  it('no confirmation, no change', () => {
    expect(() => consume('rpc.set')).toThrow(NotAuthorized);
  });

  it('a confirmation lets the one change it was for through, once', () => {
    grant('rpc.set');
    expect(() => consume('network.add')).toThrow(NotAuthorized);
    expect(() => consume('rpc.set')).not.toThrow();
    expect(() => consume('rpc.set')).toThrow(NotAuthorized);
  });

  it('one confirmation may be for two changes made together, each once', () => {
    grant(['account.edit', 'token.note']);
    expect(() => consume('account.edit')).not.toThrow();
    expect(() => consume('token.note')).not.toThrow();
    expect(() => consume('token.note')).toThrow(NotAuthorized);
  });

  it('ends after 30 seconds, and setting the phone\'s clock does not stretch it', () => {
    const wall = jest.spyOn(Date, 'now');
    grant('autolock.longer');
    wall.mockReturnValue(Date.UTC(2026, 0, 1) - 24 * 3600_000);
    mockClock = { boot: 'run-1', ms: 1_000 + GRANT_MS };
    expect(() => consume('autolock.longer')).toThrow(NotAuthorized);
    wall.mockRestore();
  });

  it('a clock that started again (another run) is not trusted', () => {
    grant('wallet.add');
    mockClock = { boot: 'run-2', ms: 1_000 };
    expect(() => consume('wallet.add')).toThrow(NotAuthorized);
  });

  it('is gone after clearGrants (lock, background)', () => {
    grant('tx.faster');
    clearGrants();
    expect(() => consume('tx.faster')).toThrow(NotAuthorized);
  });
});

describe('a visit to パスコードを変える (the owner, 2026-12-26: asked once, at the door)', () => {
  const CHANGES = ['passcode.on', 'passcode.off', 'passcode.change'] as const;
  const open = () => {
    grant('passcode.open');
    return beginPasscodeVisit();
  };

  it('begins only with its own leave, once', () => {
    expect(beginPasscodeVisit()).toBeNull();
    for (const a of ['rpc.set', 'wallet.add', 'passcode.change'] as const) grant(a);
    expect(beginPasscodeVisit()).toBeNull();
    expect(open()).not.toBeNull();
    expect(beginPasscodeVisit()).toBeNull();
  });

  it('covers the changes of the passcode, each as often as wanted, and nothing else', () => {
    open();
    for (const a of [...CHANGES, ...CHANGES]) expect(() => consumePasscode(a)).not.toThrow();
    for (const a of ['wallet.add', 'rpc.set', 'autolock.longer', 'account.remove', 'contact.release'] as const) expect(() => consume(a)).toThrow(NotAuthorized);
  });

  it('for a minute from the confirmation, not from the opening; the phone’s clock and going to and fro do not stretch it', () => {
    grant('passcode.open');
    mockClock = { boot: 'run-1', ms: 1_000 + 20_000 };
    beginPasscodeVisit();
    const wall = jest.spyOn(Date, 'now').mockReturnValue(0);
    mockClock = { boot: 'run-1', ms: 1_000 + VISIT_MS - 1 };
    expect(() => consumePasscode('passcode.change')).not.toThrow();
    mockClock = { boot: 'run-1', ms: 1_000 + VISIT_MS };
    expect(() => consumePasscode('passcode.change')).toThrow(NotAuthorized);
    // Still the same visit, which asks now.
    expect(inPasscodeVisit()).toBe(true);
    mockClock = { boot: 'run-2', ms: 1_000 };
    expect(() => consumePasscode('passcode.change')).toThrow(NotAuthorized);
    mockClock = { boot: 'run-1', ms: 0 };
    expect(() => consumePasscode('passcode.change')).toThrow(NotAuthorized);
    wall.mockRestore();
  });

  it('is gone on a lock and when the app is left (clearGrants), and when its screen goes; not by a screen before it', () => {
    open();
    clearGrants();
    expect(inPasscodeVisit()).toBe(false);
    expect(() => consumePasscode('passcode.off')).toThrow(NotAuthorized);
    const first = open()!;
    const second = open()!;
    endPasscodeVisit(first);
    expect(() => consumePasscode('passcode.off')).not.toThrow();
    endPasscodeVisit(second);
    expect(() => consumePasscode('passcode.off')).toThrow(NotAuthorized);
  });

  it('covers nothing once an unknown service was on during it, also after that one has gone (D163)', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const services = [{ id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false }];
    let on = false;
    setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: on ? services : [] }));
    a11yGuard.strict();
    open();
    expect(() => consumePasscode('passcode.on')).not.toThrow();
    on = true;
    // Heard, not asked for: then it is gone again.
    a11yGuard.strict();
    on = false;
    a11yGuard.strict();
    expect(() => consumePasscode('passcode.on')).toThrow(NotAuthorized);
    grant('passcode.on');
    expect(() => consumePasscode('passcode.on')).not.toThrow();
    clearGrants();
    setA11yReader(null);
    jest.restoreAllMocks();
  });

  it('a change that needs it asks once; a no, or a yes too late, leaves nothing behind', async () => {
    const change = jest.fn(async () => {
      consumePasscode('passcode.change');
      return 'made';
    });
    const yes = jest.fn(async () => (grant('passcode.change'), true));
    expect(await askedIfNeeded('passcode.change', change, yes)).toBe('made');
    expect(await askedIfNeeded('passcode.change', change, async () => (grant('passcode.change'), false))).toBe('no');
    expect(() => consumePasscode('passcode.change')).toThrow(NotAuthorized);
    open();
    expect(await askedIfNeeded('passcode.change', change, yes)).toBe('made');
    expect(yes).toHaveBeenCalledTimes(1);
    await expect(askedIfNeeded('passcode.change', async () => Promise.reject(new Error('full')), yes)).rejects.toThrow('full');
  });
});
