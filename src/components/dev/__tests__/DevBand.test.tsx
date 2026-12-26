import { act, screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';
import { devLoopback } from '@/wallet/devLoopback';

import { DEV_BAND, DevBand, STUB_BAND } from '../DevBand';

/** Audit L35: a development build says on every screen that no real money goes in it. */
describe('the development build band', () => {
  it('says no real money goes in this build, and lets every touch through', async () => {
    await renderWithTheme(<DevBand />);
    expect(screen.getByText('開発用のビルド：本物のお金を入れないでください')).toBeTruthy();
    expect(DEV_BAND).toBe('開発用のビルド：本物のお金を入れないでください');
    // The band lies over the screens: it must never take a tap meant for them.
    expect(screen.getByTestId('dev-band').props.pointerEvents).toBe('none');
    expect(screen.queryByText(STUB_BAND)).toBeNull();
  });

  it('says so on every screen while the stand-in AI is on (L36)', async () => {
    await renderWithTheme(<DevBand />);
    await act(async () => devLoopback.set('stub', true));
    expect(screen.getByText('AI ではなく、127.0.0.1 のスタブと話しています')).toBeTruthy();
    await act(async () => devLoopback.reset());
    expect(screen.queryByText(STUB_BAND)).toBeNull();
  });
});
