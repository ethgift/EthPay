/**
 * Audit A4-L78 (docs/security/AUDIT_2026-12-23.md): the phone keeps the last tapped notification until it is told to
 * forget it. Only the one that opened the app was forgotten: one tapped while the app ran was followed again, untapped,
 * when the listener was made anew (the language changed, Android drew the app anew), right after an unlock too.
 */
import { onPhoneNoticeTapped, type PhoneTap } from '../phoneNotice';

type Response = { notification: { request: { identifier: string; content: { data?: unknown }; trigger?: unknown } } };
// As the library's native side: the last response stays until it is cleared, told to a listener or not.
jest.mock('expo-notifications', () => {
  const phone = { last: null as unknown, listeners: new Set<unknown>(), cannotClear: false };
  return {
    phone,
    setNotificationHandler: () => {},
    getLastNotificationResponse: () => phone.last,
    clearLastNotificationResponse: () => {
      if (phone.cannotClear) throw new Error('unavailable');
      phone.last = null;
    },
    addNotificationResponseReceivedListener: (l: unknown) => {
      phone.listeners.add(l);
      return { remove: () => phone.listeners.delete(l) };
    },
  };
});
jest.mock('../txActivity', () => ({ checkAll: async () => {}, getActivityStore: () => ({ get: () => [] }), onTxEnded: () => () => {} }));

const { phone } = jest.requireMock('expo-notifications') as {
  phone: { last: Response | null; listeners: Set<(r: Response) => void>; cannotClear: boolean };
};
const response = (identifier: string, data: unknown, trigger?: unknown): Response => ({ notification: { request: { identifier, content: { data }, trigger } } });
const tap = (r: Response) => {
  phone.last = r;
  for (const l of [...phone.listeners]) l(r);
};

const got: PhoneTap[] = [];
const listen = () => onPhoneNoticeTapped((x) => void got.push(x));

beforeEach(() => {
  got.length = 0;
  phone.last = null;
  phone.listeners.clear();
  phone.cannotClear = false;
});

it.each([
  ['a site’s timer', response('t1', { timer: true }), { timer: 't1' }],
  ['a transaction', response('x', { tx: '0xabc' }), { tx: '0xabc' }],
])('%s tapped while the app runs is followed once, also when the listener is made anew', (_, r, about) => {
  const stop = listen();
  tap(r);
  expect(got).toEqual([about]);
  stop();
  listen();
  expect(got).toEqual([about]);
});

it('the one that opened the app is followed once', () => {
  phone.last = response('t1', { timer: true });
  listen()();
  listen();
  expect(got).toEqual([{ timer: 't1' }]);
});

it('one that is about nothing (a push) is forgotten too, at the start and while the app runs', () => {
  const push = response('p', { timer: true }, { type: 'push' });
  phone.last = push;
  const stop = listen();
  expect(phone.last).toBeNull();
  tap(push);
  expect(phone.last).toBeNull();
  stop();
  expect(got).toEqual([]);
});

it('a phone that cannot forget still has its taps followed', () => {
  phone.cannotClear = true;
  phone.last = response('t1', { timer: true });
  listen();
  tap(response('t2', { timer: true }));
  expect(got).toEqual([{ timer: 't1' }, { timer: 't2' }]);
});
