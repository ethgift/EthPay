/** Audit A4, C307: the notice on Home; 「一覧に戻す」 asks for the PIN first, and says when it could not be saved. */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { UnlistedNotice } from '@/components/wallet/UnlistedNotice';
import { renderWithTheme } from '@/test/render';

const mockShow = jest.fn();
let mockYes = true;
const mockListAgain = jest.fn(async () => {});
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockShow }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => mockYes }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ listAgain: mockListAgain }) }));

const press = () => act(async () => void fireEvent.press(screen.getByText('一覧に戻す')));

it('says it, asks, puts them back; a full phone is said', async () => {
  await renderWithTheme(<UnlistedNotice />);
  expect(screen.getByText('一覧にないひみつの言葉や鍵が、このスマホに残っています。アプリを消すと、なくなります。')).toBeTruthy();
  mockYes = false;
  await press();
  expect(mockListAgain).not.toHaveBeenCalled();
  mockYes = true;
  await press();
  expect(mockShow).toHaveBeenLastCalledWith('一覧に戻しました');
  mockListAgain.mockRejectedValueOnce(new Error('database or disk is full'));
  await press();
  expect(mockShow).toHaveBeenLastCalledWith('空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。');
});
