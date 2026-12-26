/**
 * D97 (audit A2-M4, the owner's decision of 2026-12-13): an address delegated by EIP-7702 (in another wallet) says so
 * on its screen in the wallets list (settings → ウォレットの管理, the address's sheet): a plain status line
 * 「このアドレスは委任されています」, read from the network in use, and no toast or notice (docs/EIP7702.md's
 * decision 9 and pre-release condition 5). An address with no code, or one the RPC cannot answer for, shows nothing.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import WalletsScreen from '@/app/manage/wallets';
import { renderWithTheme } from '@/test/render';
import { isDelegation } from '@/wallet/delegation';

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (t: string) => mockToast(t) }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => true) }));

// Public development addresses (Hardhat/Foundry), no real funds.
const A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const C = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
// Calibur v1.0.0 as the delegate (docs/EIP7702.md), as an EIP-7702 account's code carries it.
const DELEGATED_CODE = '0xef0100000000009b1d0af20d8c6d0a44e162d11f9b8f00';
const mockCode: Record<string, string | Error> = {};
const mockAsked: string[] = [];
jest.mock('@/wallet/chainState', () => ({
  useNetwork: () => [jest.requireActual('@/core/chain/networks').NETWORKS.ethereum, () => {}],
  getClient: (id: string) => ({
    getCode: async ({ address }: { address: string }) => {
      mockAsked.push(`${id} ${address}`);
      const c = mockCode[address];
      if (c instanceof Error) throw c;
      return c;
    },
  }),
}));
// No second RPC here: nothing leaves the test.
jest.mock('@/wallet/opinions', () => ({ opinions: () => [], publicOpinions: () => [] }));
/** The transaction 「委任を取り消す」 sends, and what it comes to: the chain's code after it is mockCode. */
const mockRun = jest.fn(async (_tx: unknown, _ask: unknown, _net: unknown): Promise<unknown> => ({ ok: true, hash: '0x01', logs: [], blockNumber: 5n }));
jest.mock('@/wallet/shopTx', () => ({ useShopTx: () => ({ run: (tx: unknown, ask: unknown, net: unknown) => mockRun(tx, ask, net), phase: { kind: 'idle' } }) }));
const account = (id: string, address: string, name: string) => ({ id, walletId: 'wp', index: 0, address, name, icon: 'user', color: 'blue' });
const mockState = {
  wallets: [{ id: 'wp', kind: 'mnemonic', backup: 'paper', createdAt: 0, origin: 'created' }],
  accounts: [account('a', A, '貯金'), account('b', B, 'おこづかい'), account('c', C, 'ためし')],
  activeId: 'a',
};
jest.mock('@/wallet/WalletProvider', () => {
  class LastAddress extends Error {}
  return { LastAddress, useWallet: () => ({ accounts: mockState, unverified: [], editAccount: jest.fn(), setActiveAccount: jest.fn(), addAddress: jest.fn(), startBackup: jest.fn() }) };
});

const open = async (name: string) => {
  await act(async () => {
    fireEvent.press(screen.getByLabelText(new RegExp(`^${name} `)));
  });
};

beforeEach(() => {
  mockAsked.length = 0;
  mockCode[A] = DELEGATED_CODE;
  mockCode[B] = '0x';
  mockCode[C] = new Error('timeout');
});

describe('D97: the account screen says when the address is delegated', () => {
  it('a delegated address: the plain line, asked of the network in use, and no toast', async () => {
    await renderWithTheme(<WalletsScreen />);
    expect(screen.queryByText('このアドレスは委任されています')).toBeNull();
    await open('貯金');
    expect(await screen.findByText('このアドレスは委任されています')).toBeTruthy();
    expect(mockAsked).toContain(`ethereum ${A}`);
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('no code, or no answer: nothing', async () => {
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    await act(async () => {});
    expect(screen.queryByText('このアドレスは委任されています')).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByText('とじる'));
    });
    await open('ためし');
    await act(async () => {});
    expect(screen.queryByText('このアドレスは委任されています')).toBeNull();
  });
});

describe('release condition 5: 委任を取り消す, under the line (docs/EIP7702.md §8)', () => {
  it('sends nothing to the account itself with the removal, on the network in use, and says so once the code is gone', async () => {
    await renderWithTheme(<WalletsScreen />);
    await open('貯金');
    await screen.findByText('このアドレスは委任されています');
    mockRun.mockImplementationOnce(async () => {
      mockCode[A] = '0x';
      return { ok: true, hash: '0x01', logs: [], blockNumber: 5n };
    });
    await act(async () => {
      fireEvent.press(screen.getByText('委任を取り消す'));
    });
    expect(mockRun).toHaveBeenCalledWith({ from: A, to: A, value: 0n, removeDelegation: true }, expect.stringContaining('委任を取り消します'), expect.objectContaining({ id: 'ethereum' }));
    expect(await screen.findByText('委任を取り消しました')).toBeTruthy();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('says so when the transaction went through and the delegation is still there, or when it was not sent', async () => {
    await renderWithTheme(<WalletsScreen />);
    await open('貯金');
    await screen.findByText('このアドレスは委任されています');
    await act(async () => {
      fireEvent.press(screen.getByText('委任を取り消す'));
    });
    expect(await screen.findByText('取引は通りましたが、委任は残っています。もう一度ためしてください。')).toBeTruthy();
    mockRun.mockImplementationOnce(async () => ({ ok: false, reason: 'fee' }));
    await act(async () => {
      fireEvent.press(screen.getByText('委任を取り消す'));
    });
    expect(await screen.findByText('取り消せませんでした。手数料のための残高が足りないようです。')).toBeTruthy();
  });

  it('how it went is said at that address only, and not again the next time it is opened', async () => {
    mockCode[B] = DELEGATED_CODE;
    const STILL = '取引は通りましたが、委任は残っています。もう一度ためしてください。';
    await renderWithTheme(<WalletsScreen />);
    let end = (_: unknown) => {};
    mockRun.mockImplementationOnce(() => new Promise((ok) => (end = ok)));
    await open('貯金');
    await screen.findByText('このアドレスは委任されています');
    await act(async () => void fireEvent.press(screen.getByText('委任を取り消す')));
    expect(screen.getByText('取り消しています…')).toBeTruthy();
    // Another address meanwhile: nothing is under way there, and one at a time.
    await act(async () => void fireEvent.press(screen.getByText('とじる')));
    await open('おこづかい');
    await screen.findByText('このアドレスは委任されています');
    const runs = mockRun.mock.calls.length;
    await act(async () => void fireEvent.press(screen.getByText('委任を取り消す')));
    expect(mockRun.mock.calls.length).toBe(runs);
    await act(async () => end({ ok: true, hash: '0x01', logs: [], blockNumber: 5n }));
    expect(screen.queryByText(STILL)).toBeNull();
    // Closed, it is forgotten: the next time shows it as it is now.
    await act(async () => void fireEvent.press(screen.getByText('とじる')));
    await open('貯金');
    await screen.findByText('このアドレスは委任されています');
    expect(screen.queryByText(STILL)).toBeNull();
    expect(screen.getByText('委任を取り消す')).toBeTruthy();
  });

  it('is not there for an address that is not delegated', async () => {
    await renderWithTheme(<WalletsScreen />);
    await open('おこづかい');
    await act(async () => {});
    expect(screen.queryByText('委任を取り消す')).toBeNull();
  });
});

describe('isDelegation', () => {
  it('is EIP-7702\'s mark and nothing else', () => {
    expect(isDelegation(DELEGATED_CODE)).toBe(true);
    expect(isDelegation('0x')).toBe(false);
    expect(isDelegation(undefined)).toBe(false);
    expect(isDelegation('0x6080604052')).toBe(false);
    expect(isDelegation(`${DELEGATED_CODE}00`)).toBe(false);
  });
});
