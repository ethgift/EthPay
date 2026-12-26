import { act, renderHook } from '@testing-library/react-native';

import { sendDraft } from '../sendDraft';
import { useCloseSend } from '../useCloseSend';

const mockDismissTo = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ dismissTo: mockDismissTo }) }));

describe('closing the send screens (×)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    sendDraft.reset();
    mockDismissTo.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it('keeps the currency while the screens slide away, so the watermark does not turn into the first one (owner, 2026-12-17)', async () => {
    sendDraft.set({ tokenId: 'eth' });
    const { result } = await renderHook(() => useCloseSend());
    await act(() => result.current());
    expect(mockDismissTo).toHaveBeenCalledWith('/');
    expect(sendDraft.get().tokenId).toBe('eth');
  });

  it('forgets the draft anyway if the screens have not gone (audit L9)', async () => {
    sendDraft.set({ tokenId: 'eth', to: '0x0000000000000000000000000000000000000001' });
    const { result } = await renderHook(() => useCloseSend());
    await act(() => result.current());
    await act(() => jest.advanceTimersByTime(1500));
    expect(sendDraft.get().tokenId ?? null).toBeNull();
    expect(sendDraft.get().to ?? null).toBeNull();
  });

  it('leaves a send started meanwhile alone', async () => {
    sendDraft.set({ tokenId: 'eth' });
    const { result } = await renderHook(() => useCloseSend());
    await act(() => result.current());
    sendDraft.reset();
    sendDraft.set({ tokenId: 'jpyc' });
    await act(() => jest.advanceTimersByTime(1500));
    expect(sendDraft.get().tokenId).toBe('jpyc');
  });
});
