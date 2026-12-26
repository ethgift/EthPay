/**
 * 6-1 バックアップを取りますか？ with the three points of the owner's decision D11 (2026-12-24), on low phones and in large text:
 * 「今すぐやる」 and 「後で」 can always be reached, and there is no other way off this screen. Pinned together with the note they
 * lay below the screen's edge in the iPhone's larger text sizes, and nothing could bring them up (found 2026-12-24). The
 * heights are added up as in test/heights.
 */
import { screen } from '@testing-library/react-native';

import BackupAskScreen from '@/app/(onboarding)/backup-ask';
import { hidden, PHONES, pinnedHeight, type Phone } from '@/test/heights';
import { renderWithTheme } from '@/test/render';

let mockPhone: Phone;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ ...mockPhone, scale: 3 }) }));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context/jest/mock').default,
  useSafeAreaInsets: () => ({ top: mockPhone.top, bottom: mockPhone.bottom, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useLocalSearchParams: () => ({}) }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ backupWalletId: 'w1' }) }));

const BUTTONS = ['今すぐやる', '後で'];
const names = Object.keys(PHONES) as (keyof typeof PHONES)[];
// React Native's own numbers for the iPhone's text sizes above the ordinary one (React/Base/RCTUtils.mm, RCTFontSizeMultiplier).
const LARGER = [1.118, 1.235, 1.353, 1.786, 2.143, 2.643, 3.143, 3.571];

it.each(names)('%s, the ordinary text size: the question, the note and both buttons are in view at once', async (name) => {
  mockPhone = PHONES[name];
  await renderWithTheme(<BackupAskScreen />);
  for (const text of ['バックアップを\n取りますか？', '端末を買い替えて、前の端末を消した時。', ...BUTTONS]) expect(hidden(text, mockPhone)).toBe(0);
});

it.each(names)('%s, in every larger text size: both buttons are in the part that scrolls, after the note', async (name) => {
  for (const fontScale of LARGER) {
    mockPhone = { ...PHONES[name], fontScale };
    const { unmount } = await renderWithTheme(<BackupAskScreen />);
    // Nothing takes the screen from it, however large the text.
    expect(pinnedHeight(mockPhone)).toBe(0);
    for (const button of BUTTONS) expect(() => hidden(button, mockPhone)).not.toThrow();
    // Whoever scrolls to the buttons passes the note.
    const texts = screen.getAllByText(/./).map((x) => [x.props.children].flat().join(''));
    expect(texts.slice(-5)).toEqual(['このアプリが削除された時。', 'この端末を紛失した時。', '端末を買い替えて、前の端末を消した時。', ...BUTTONS]);
    await unmount();
  }
});
