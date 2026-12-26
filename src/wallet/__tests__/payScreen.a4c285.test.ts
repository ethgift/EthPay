/** 「QRコードを出す」 pressed twice puts up one payment screen, by the router's state (audit A4 C285). */
import { provideRootState } from '../browserScreen';
import { toPayScreen } from '../payScreen';

type State = NonNullable<ReturnType<Parameters<typeof provideRootState>[0]>>;
/** The app's stack with the register's own stack on top. */
const at = (...screens: string[]): State => ({
  index: 0,
  routes: [{ name: '__root', state: { index: 1, routes: [{ name: '(tabs)' }, { name: 'register', state: { index: screens.length - 1, routes: screens.map((name) => ({ name })) } }] } }],
});
const router = { push: jest.fn() };
const PAY = { id: 's1', amount: '450' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  provideRootState(() => undefined);
});

it('the second of two quick presses does nothing, before the router has carried the first out and after', () => {
  let state = at('setup', 'index');
  provideRootState(() => state);
  toPayScreen(router, PAY);
  toPayScreen(router, PAY);
  expect(router.push).toHaveBeenCalledTimes(1);
  expect(router.push).toHaveBeenCalledWith({ pathname: '/register/pay', params: PAY });
  // The register is still in view while the payment screen comes up over it.
  state = at('setup', 'index', 'pay');
  toPayScreen(router, PAY);
  expect(router.push).toHaveBeenCalledTimes(1);
});

it('comes up again at once after 「戻る」 and for the next order', () => {
  let state = at('index');
  provideRootState(() => state);
  toPayScreen(router, PAY);
  state = at('index', 'pay');
  state = at('index');
  toPayScreen(router, PAY);
  expect(router.push).toHaveBeenCalledTimes(2);
});

it('a press the router let go of does not keep the next ones out', () => {
  const state = at('index');
  provideRootState(() => state);
  toPayScreen(router, PAY);
  jest.advanceTimersByTime(1001);
  toPayScreen(router, PAY);
  expect(router.push).toHaveBeenCalledTimes(2);
});
