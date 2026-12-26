/**
 * Audit R2-H1 (docs/security/AUDIT_2026-12-09_ROUND2.md): an accessibility service could confirm the swipe
 * by itself, with one 'activate' action (no gesture, no layout, no delay). Made from the PoC
 * (docs/security/poc/tests/ts/lock/r2h1-swipe.test.tsx on docs/design-plan) with its expectations turned:
 * 'activate' is only offered while assistive technology is on, and confirms only after the app's
 * パスワード認証; with none on, it does nothing.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { AuthContext } from '@/wallet/authorizeContext';
import { mustAuthorize } from '@/wallet/humanCheck';

import { SwipeToConfirm } from '../SwipeToConfirm';

// Assistive technology as the system reports it: shown state, and what a fresh read right before the decision says.
let mockOn = false;
let mockOnWhenAsked: boolean | null = null;
jest.mock('@/wallet/a11yGuard', () => ({
  useA11yGuard: () => ({ screenReader: mockOn, assistOn: mockOn }),
  a11yGuard: { assistAllowed: async () => mockOnWhenAsked ?? mockOn, strict: () => mockStrict },
}));
// An accessibility service the app does not know is on (the strict guard).
let mockStrict = false;

let mockOwnerSays = true;
const authorize = jest.fn(async (_prompt: string) => mockOwnerSays);

async function show(el: ReactElement, withAuth = true) {
  await renderWithTheme(withAuth ? <AuthContext.Provider value={authorize}>{el}</AuthContext.Provider> : el);
  return screen.getByLabelText('スワイプで署名する');
}
const activate = (node: ReturnType<typeof screen.getByLabelText>, actionName = 'activate') =>
  fireEvent(node, 'accessibilityAction', { nativeEvent: { actionName } });

beforeEach(() => {
  mockOn = false;
  mockOnWhenAsked = null;
  mockOwnerSays = true;
  authorize.mockClear();
});

describe('R2-H1: the swipe and the accessibility activate action', () => {
  it('with no assistive technology on, activate is not offered and does nothing', async () => {
    const onConfirm = jest.fn();
    const node = await show(<SwipeToConfirm label="スワイプで署名する" assistPrompt="サイトの依頼を確認します。" onConfirm={onConfirm} />);
    expect(node.props.accessibilityActions).toEqual([]);
    expect(node.props.accessibilityRole).toBe('adjustable');
    await activate(node);
    expect(authorize).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('with a screen reader on, activate asks for パスワード認証 first and confirms only after it (no layout needed)', async () => {
    mockOn = true;
    const onConfirm = jest.fn();
    const node = await show(<SwipeToConfirm label="スワイプで署名する" assistPrompt="サイトの依頼を確認します。" onConfirm={onConfirm} />);
    expect(node.props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual(['activate']);
    expect(node.props.accessibilityRole).toBe('button');
    expect(node.props.accessibilityHint).toBe('ダブルタップすると、顔か指紋、またはパスコードで確かめてから決定します');
    // Right after the action, nothing is confirmed: the owner is being asked.
    const p = activate(node);
    expect(onConfirm).not.toHaveBeenCalled();
    await p;
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith({ via: 'assist', authed: true }));
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(authorize).toHaveBeenCalledWith('サイトの依頼を確認します。', undefined, { high: true });
    // A second activate does nothing once confirmed.
    await activate(node);
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('when パスワード認証 is not passed, nothing is confirmed', async () => {
    mockOn = true;
    mockOwnerSays = false;
    const onConfirm = jest.fn();
    const node = await show(<SwipeToConfirm label="スワイプで署名する" assistPrompt="x" onConfirm={onConfirm} />);
    await activate(node);
    await waitFor(() => expect(authorize).toHaveBeenCalledTimes(1));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('read again right before deciding: turned off since, activate does nothing', async () => {
    mockOn = true;
    mockOnWhenAsked = false;
    const onConfirm = jest.fn();
    const node = await show(<SwipeToConfirm label="スワイプで署名する" assistPrompt="x" onConfirm={onConfirm} />);
    await activate(node);
    expect(authorize).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('disabled: nothing is asked and nothing confirmed', async () => {
    mockOn = true;
    const onConfirm = jest.fn();
    const node = await show(<SwipeToConfirm label="スワイプで署名する" assistPrompt="x" onConfirm={onConfirm} disabled />);
    await activate(node);
    expect(authorize).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('any other action (increment) is ignored', async () => {
    mockOn = true;
    const onConfirm = jest.fn();
    const node = await show(<SwipeToConfirm label="スワイプで署名する" assistPrompt="x" onConfirm={onConfirm} />);
    await activate(node, 'increment');
    expect(authorize).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('with no パスワード認証 to ask (shown outside the app, as in the dev gallery), activate is not offered', async () => {
    mockOn = true;
    const onConfirm = jest.fn();
    const node = await show(<SwipeToConfirm label="スワイプで署名する" assistPrompt="x" onConfirm={onConfirm} />, false);
    expect(node.props.accessibilityActions).toEqual([]);
    await activate(node);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('the finger swipe is unchanged', () => {
  it('dragged to the end, it confirms by swipe and asks nothing itself (the caller decides)', async () => {
    const onConfirm = jest.fn();
    await show(<SwipeToConfirm label="スワイプで署名する" assistPrompt="x" onConfirm={onConfirm} />);
    await swipeToConfirm('スワイプで署名する');
    expect(onConfirm).toHaveBeenCalledWith({ via: 'swipe' });
    expect(authorize).not.toHaveBeenCalled();
  });

  it('let go before the end, or disabled, it does not confirm', async () => {
    const onConfirm = jest.fn();
    await show(<SwipeToConfirm label="スワイプで署名する" assistPrompt="x" onConfirm={onConfirm} />);
    await swipeToConfirm('スワイプで署名する', { to: 100 });
    expect(onConfirm).not.toHaveBeenCalled();
    await screen.unmount();
    await show(<SwipeToConfirm label="スワイプで署名する" assistPrompt="x" onConfirm={onConfirm} disabled />);
    await swipeToConfirm('スワイプで署名する');
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('mustAuthorize: the caller asks unless the swipe already did', () => {
  it('a swipe leaves it to the caller; a double tap that passed パスワード認証 is not asked twice', () => {
    expect(mustAuthorize(true, { via: 'swipe' })).toBe(true);
    expect(mustAuthorize(false, { via: 'swipe' })).toBe(false);
    expect(mustAuthorize(true, undefined)).toBe(true);
    expect(mustAuthorize(true, { via: 'assist', authed: true })).toBe(false);
    expect(mustAuthorize(false, { via: 'assist', authed: true })).toBe(false);
  });
});
