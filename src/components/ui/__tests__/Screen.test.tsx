import { act, fireEvent, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet, Text } from 'react-native';

import { renderWithTheme } from '@/test/render';
import { sendDraft } from '@/wallet/sendDraft';
import { useCloseSend } from '@/wallet/useCloseSend';

import { Button } from '../Button';
import { Screen } from '../Screen';

const mockRouter = { canGoBack: jest.fn(() => true), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));

describe('Screen: the × at the top right of a flow', () => {
  beforeEach(() => jest.clearAllMocks());

  it('is not there unless asked for', async () => {
    await renderWithTheme(
      <Screen title="金額" back>
        <Text>中身</Text>
      </Screen>,
    );
    expect(screen.queryByRole('button', { name: '閉じる' })).toBeNull();
    expect(screen.getByRole('button', { name: '戻る' })).toBeTruthy();
  });

  it('leaves the flow, where the button on the left goes one step back', async () => {
    const onClose = jest.fn();
    await renderWithTheme(
      <Screen title="いくら送りますか？" back onClose={onClose}>
        <Text>中身</Text>
      </Screen>,
    );
    await fireEvent.press(screen.getByRole('button', { name: '閉じる' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockRouter.back).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: '戻る' }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    // Beside the two buttons the heading is made to fit, not left to break where it will.
    expect(screen.getByRole('header').props.adjustsFontSizeToFit).toBe(true);
  });

  it('stands alone on the first step, and stays put on a screen that scrolls', async () => {
    const onClose = jest.fn();
    await renderWithTheme(
      <Screen title="だれに送りますか？" onClose={onClose} scroll>
        <Text>中身</Text>
      </Screen>,
    );
    expect(screen.queryByRole('button', { name: '戻る' })).toBeNull();
    const close = screen.getAllByRole('button', { name: '閉じる' });
    expect(close).toHaveLength(1);
    await fireEvent.press(close[0]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('the heading between two buttons, and the tag under the ×', () => {
  const mockScale = (fontScale: number) => Dimensions.set({ window: { width: 320, height: 568, scale: 2, fontScale }, screen: { width: 320, height: 568, scale: 2, fontScale } });
  afterEach(() => mockScale(1));

  it.each([
    [1, 1],
    [1.3, 1],
    [2, 2],
  ])('with text at %d the heading may go down to 16 px on %d line(s) before it is cut', async (fontScale, lines) => {
    mockScale(fontScale);
    await renderWithTheme(
      <Screen title="いくら送りますか？" back onClose={() => {}}>
        <Text>中身</Text>
      </Screen>,
    );
    const { props } = screen.getByRole('header');
    expect(props.numberOfLines).toBe(lines);
    expect(StyleSheet.flatten(props.style).fontSize * fontScale * props.minimumFontScale).toBeCloseTo(16.24);
  });

  it('keeps the tag clear of the ×, whatever its own height', async () => {
    await renderWithTheme(
      <Screen title="いくら送りますか？" back onClose={() => {}} step={[2, 3]} tag="Ethereum">
        <Text>中身</Text>
      </Screen>,
    );
    const above = (e: ReturnType<typeof screen.getByLabelText> | null): number => {
      const s = StyleSheet.flatten(e?.props.style) ?? {};
      return Number(s.marginTop ?? 0);
    };
    // 8 over the row of the bars, less what the tag reaches up into it: seen as room under the ×.
    expect(8 + above(screen.getByLabelText('Ethereum').parent)).toBeGreaterThanOrEqual(6);
  });
});

describe('useCloseSend', () => {
  function Probe() {
    const close = useCloseSend();
    return <Button label="閉じてみる" onPress={close} />;
  }

  it('goes to the wallet home and forgets what was typed once the screens have gone (owner, 2026-12-17)', async () => {
    jest.useFakeTimers();
    try {
      sendDraft.set({ to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', amount: 5n });
      await renderWithTheme(<Probe />);
      await fireEvent.press(screen.getByText('閉じてみる'));
      expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');
      // Kept while the screens slide away, so their watermark stays the currency being sent.
      expect(sendDraft.get().amount).toBe(5n);
      await act(() => jest.advanceTimersByTime(1500));
      expect(sendDraft.get()).toEqual({ to: null, tokenId: null, amount: null });
    } finally {
      jest.useRealTimers();
    }
  });
});
