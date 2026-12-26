/**
 * Audit M17 (D72): the request sheet's swipe took a finger from its first frame, so a swipe begun for one request
 * could land on the one a page put up in its place. With armDelayMs it takes none until it has been on screen that
 * long, and again after each reset.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect, useState } from 'react';

import { renderWithTheme } from '@/test/render';
import { layOutSwipe, swipeToConfirm } from '@/test/swipe';
import { AuthContext } from '@/wallet/authorizeContext';

import { SwipeToConfirm } from '../SwipeToConfirm';

jest.mock('@/wallet/a11yGuard', () => ({
  useA11yGuard: () => ({ screenReader: true, assistOn: true }),
  a11yGuard: { assistAllowed: async () => true, strict: () => false },
}));

const LABEL = 'スワイプで署名する';
const onConfirm = jest.fn();
let mockReset: ((k: number) => void) | null = null;
function Host() {
  const [key, setKey] = useState(1);
  useEffect(() => {
    mockReset = setKey;
  }, []);
  return <SwipeToConfirm label={LABEL} assistPrompt="サイトの依頼を確認します。" onConfirm={onConfirm} armDelayMs={700} resetKey={key} />;
}
const disabled = () => screen.getByLabelText(LABEL).props['aria-disabled'];

beforeEach(() => {
  onConfirm.mockClear();
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
});
afterEach(() => jest.useRealTimers());

describe('M17: the swipe waits before it takes a finger', () => {
  it('a swipe before 0.7 s does nothing; after, it confirms; a reset waits again', async () => {
    await renderWithTheme(<Host />);
    expect(disabled()).toBe(true);
    await swipeToConfirm(LABEL);
    expect(onConfirm).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(700);
    });
    expect(disabled()).toBe(false);
    await act(async () => mockReset!(2));
    expect(disabled()).toBe(true);
    await layOutSwipe(LABEL, 700);
    expect(disabled()).toBe(false);
    await swipeToConfirm(LABEL);
    expect(onConfirm).toHaveBeenCalledWith({ via: 'swipe' });
  });

  it("a screen reader's activate does nothing while it waits (the owner's PIN is not even asked)", async () => {
    const authorize = jest.fn(async () => true);
    await renderWithTheme(
      <AuthContext.Provider value={authorize}>
        <Host />
      </AuthContext.Provider>,
    );
    await layOutSwipe(LABEL);
    const activate = () => act(async () => fireEvent(screen.getByLabelText(LABEL), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } }));
    await activate();
    expect(authorize).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(700);
    });
    await activate();
    expect(onConfirm).toHaveBeenCalledWith({ via: 'assist', authed: true });
  });
});
