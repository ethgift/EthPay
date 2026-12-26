/**
 * 6-1 バックアップを取りますか？: what loses the money with no backup is said as three points, a new phone among them (the
 * owner's words of 2026-12-24, D11; audit A4-L95: the key does not move to a new phone with the other apps, and nothing in
 * the app said so). The same from the home banner, for whoever pressed 「後で」 long ago.
 */
import { screen } from '@testing-library/react-native';

import BackupAskScreen from '@/app/(onboarding)/backup-ask';
import { renderWithTheme } from '@/test/render';

const mockParams: { value: Record<string, string> } = { value: {} };
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useLocalSearchParams: () => mockParams.value }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ backupWalletId: 'w1' }) }));

const LEAD = 'バックアップがないと、以下の場合にこのアカウント内の資金は全て失われます。';
const WHEN = ['このアプリが削除された時。', 'この端末を紛失した時。', '端末を買い替えて、前の端末を消した時。'];

it.each([
  ['right after a wallet is made', {}],
  ['from the home banner', { later: '1' }],
])('%s: the three points, in the order the owner gave them', async (_, params) => {
  mockParams.value = params;
  await renderWithTheme(<BackupAskScreen />);
  expect(screen.getByText(LEAD)).toBeTruthy();
  expect(screen.getAllByText(/時。$/).map((x) => x.props.children)).toEqual(WHEN);
  expect(screen.getAllByTestId('point', { includeHiddenElements: true })).toHaveLength(3);
});

it('a point is read out as its words, without the dot', async () => {
  await renderWithTheme(<BackupAskScreen />);
  for (const when of WHEN) expect(screen.getByLabelText(when)).toBeTruthy();
});
