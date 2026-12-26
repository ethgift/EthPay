/**
 * Audit A2-L58: lastLeave() hands on modules/ethpay-guard's record of the moment the app last left (taken on
 * Android's main thread as it went) only when it is well formed. Anything else, or a throw, is null, and the
 * auto-lock then counts from its own moment, as before.
 */
import { lastLeave, setClockSource, type ClockSource } from '../clock';

const base: ClockSource = { wall: () => 1_765_530_000_000, mono: () => ({ boot: 'a3', ms: 5_000 }) };
const leaving = (v: unknown): ClockSource => ({ ...base, leave: () => v });
const good = { n: 3, boot: 'a3', ms: 4_000, wall: 1_765_529_999_000 };
afterEach(() => setClockSource(null));

it('without the native module, or in a build without the record: null', () => {
  setClockSource(null);
  expect(lastLeave()).toBeNull();
  setClockSource(base);
  expect(lastLeave()).toBeNull();
  setClockSource(leaving(null));
  expect(lastLeave()).toBeNull();
  // What the module gives before the first leave.
  setClockSource(leaving({}));
  expect(lastLeave()).toBeNull();
});

it('a well-formed record is handed on, and nothing else with it', () => {
  setClockSource(leaving(good));
  expect(lastLeave()).toEqual(good);
  setClockSource(leaving({ ...good, boot: '', extra: 'x' }));
  expect(lastLeave()).toEqual({ ...good, boot: '' });
});

it.each([
  ['undefined', undefined],
  ['a string', 'a3'],
  ['a number', 42],
  ['no n', { boot: 'a3', ms: 4_000, wall: 1 }],
  ['n not a number', { ...good, n: '3' }],
  ['n not finite', { ...good, n: Infinity }],
  ['n NaN', { ...good, n: NaN }],
  ['ms below 0', { ...good, ms: -1 }],
  ['ms NaN', { ...good, ms: NaN }],
  ['ms not a number', { ...good, ms: '4000' }],
  ['no wall', { n: 3, boot: 'a3', ms: 4_000 }],
  ['wall not finite', { ...good, wall: Infinity }],
  ['boot not a string', { ...good, boot: 3 }],
  ['boot over 80 characters', { ...good, boot: 'a'.repeat(81) }],
])('a malformed record is null: %s', (_name, v) => {
  setClockSource(leaving(v));
  expect(lastLeave()).toBeNull();
});

it('a record that cannot be read (the call throws) is null', () => {
  setClockSource({
    ...base,
    leave: () => {
      throw new Error('gone');
    },
  });
  expect(lastLeave()).toBeNull();
});
