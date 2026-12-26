/**
 * 2-7 JPYC の発行・償還 (docs/JPYC_EX.md, the owner's order of 2026-12-17, made short on 2026-12-18). The sheet says
 * where it is done, what 発行 and 償還 are, and opens one page written in the app. Nothing else: no address, no send.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { DEFAULT_TOKENS, type Token } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { sendDraft } from '@/wallet/sendDraft';

import { JpycExSheet } from '../JpycExSheet';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('@/wallet/tokenPicture', () => ({ useTokenPicture: () => null }));

const JPYC = DEFAULT_TOKENS.ethereum.find((x) => x.symbol === 'JPYC') as Token;
const onClose = jest.fn();
const show = () => renderWithTheme(<JpycExSheet visible onClose={onClose} token={JPYC} />);
const press = async (text: string) => {
  await act(async () => {
    fireEvent.press(screen.getByText(text));
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  sendDraft.reset();
});

describe('the JPYC 発行・償還 sheet', () => {
  it('says where it is done, then what 発行 and 償還 are, smaller and grey, and nothing more', async () => {
    await show();
    const lead = screen.getByText('JPYCの発行・償還はJPYC社のサイト「JPYC EX」で実行してください。');
    const issue = screen.getByText('発行：円をJPYC社に銀行振込で送金し、同額のJPYCを送金してもらう。');
    const redeem = screen.getByText('償還：JPYCをJPYC社に送金し、同額の円を銀行振込で返してもらう。');
    const size = (n: typeof lead) => Object.assign({}, ...[n.props.style].flat(3)).fontSize as number;
    const color = (n: typeof lead) => Object.assign({}, ...[n.props.style].flat(3)).color as string;
    expect(size(issue)).toBeLessThan(size(lead));
    expect(size(redeem)).toBeLessThan(size(lead));
    expect(color(issue)).not.toBe(color(lead));
    expect(color(redeem)).toBe(color(issue));
    expect(screen.getByText('JPYC EX を開く')).toBeTruthy();
    // What the sheet held before 2026-12-18 is gone.
    expect(screen.queryByText('アドレスをコピー')).toBeNull();
    expect(screen.queryByText('償還の JPYC を送る')).toBeNull();
    expect(screen.queryByText('ex.jpyc.co.jp')).toBeNull();
    expect(screen.queryByRole('header')).toBeNull();
  });

  it("JPYC EX を開く: the sheet goes, and the in-app browser opens the one page, with nothing of the owner's in it", async () => {
    await show();
    await press('JPYC EX を開く');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/web', params: { url: 'https://ex.jpyc.co.jp/login/', open: expect.any(String) } });
    // Opening the site starts no send.
    expect(sendDraft.get()).toEqual({ to: null, tokenId: null, amount: null });
  });

  it('a second press while the sheet slides away opens nothing more', async () => {
    await show();
    await press('JPYC EX を開く');
    await press('JPYC EX を開く');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
  });

  it('not visible: nothing is drawn', async () => {
    await renderWithTheme(<JpycExSheet visible={false} onClose={onClose} token={JPYC} />);
    expect(screen.queryByText('JPYC EX を開く')).toBeNull();
  });
});
