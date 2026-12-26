/**
 * The send screens' layout. Leaving the send screens altogether forgets the draft, so a later way in finds no filled
 * form; a send started anew meanwhile keeps its own (audit L9). After a payment request for a token that is not
 * registered, leaving them asks whether to register it (audit M15).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { customToken } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { sendDraft } from '@/wallet/sendDraft';

const mockRouter = { push: jest.fn(), dismissTo: jest.fn(), back: jest.fn() };
/** What the layout asked of the guard against the send screens being left. */
const mockGuard: { on: boolean; prevented: (() => void) | null } = { on: false, prevented: null };
jest.mock('expo-router', () => ({
  Stack: () => null,
  useFocusEffect: () => {},
  useRouter: () => mockRouter,
  usePreventRemove: (on: boolean, prevented: () => void) => {
    mockGuard.on = on;
    mockGuard.prevented = prevented;
    return () => {};
  },
}));

// eslint-disable-next-line import/first
import SendLayout from '@/app/send/_layout';

// Public development addresses (Hardhat/Foundry), no real funds.
const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const OTHER = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

beforeEach(() => {
  jest.clearAllMocks();
  sendDraft.reset();
  mockGuard.on = false;
  mockGuard.prevented = null;
});

describe('the send layout and the draft (audit L9)', () => {
  it('clears the draft when the send screens go away', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 18n });
    await renderWithTheme(<SendLayout />);
    expect(sendDraft.get().amount).toBe(10n ** 18n);
    await screen.unmount();
    expect(sendDraft.get()).toMatchObject({ to: null, tokenId: null, amount: null });
  });

  it('keeps the draft while the first send screens are still up under a second group (a QR read from 送り先, then back; A4-L56)', async () => {
    sendDraft.set({ tokenId: 'ethereum:COINU' });
    const first = await renderWithTheme(<SendLayout />);
    const second = await renderWithTheme(<SendLayout />);
    await second.unmount();
    expect(sendDraft.get().tokenId).toBe('ethereum:COINU');
    await first.unmount();
    expect(sendDraft.get().tokenId).toBeNull();
  });

  it('leaves alone a send started anew while the old screens were still going away', async () => {
    await renderWithTheme(<SendLayout />);
    sendDraft.reset();
    sendDraft.set({ tokenId: 'ethereum:JPYC' });
    await screen.unmount();
    expect(sendDraft.get().tokenId).toBe('ethereum:JPYC');
  });
});

describe('a token that is not registered, as the send screens are left (audit M15)', () => {
  const token = customToken('ethereum', OTHER, 'SPT', 6, { noImage: true });
  const leave = async () => {
    await act(async () => {
      mockGuard.prevented!();
    });
  };

  it('no question for a token on the list (a hidden one included)', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:JPYC', amount: 1n, asked: { token: { ...token, id: 'ethereum:JPYC' }, registered: true } });
    await renderWithTheme(<SendLayout />);
    expect(mockGuard.on).toBe(false);
  });

  it('asks, naming the contract and its own say; 登録する opens the registration with its address in', async () => {
    sendDraft.set({ to: SHOP, tokenId: token.id, amount: 1n, asked: { token, registered: false } });
    await renderWithTheme(<SendLayout />);
    expect(mockGuard.on).toBe(true);
    await leave();
    expect(screen.getByText('このトークンを登録しますか？')).toBeTruthy();
    expect(screen.getByText('0x5FbD ・・ 0aa3 のトークン。自称「SPT」')).toBeTruthy();
    expect(mockGuard.on).toBe(false);
    await act(async () => {
      fireEvent.press(screen.getByText('登録する'));
    });
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/manage/token-add', params: { address: OTHER } });
    expect(sendDraft.get()).toMatchObject({ to: null, tokenId: null, amount: null });
  });

  it('登録しない goes home and changes nothing else', async () => {
    sendDraft.set({ to: SHOP, tokenId: token.id, amount: 1n, asked: { token, registered: false } });
    await renderWithTheme(<SendLayout />);
    await leave();
    await act(async () => {
      fireEvent.press(screen.getByText('登録しない'));
    });
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(sendDraft.get().asked).toBeUndefined();
  });
});
