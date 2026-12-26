import { act, renderHook } from '@testing-library/react-native';
import { keccak256, toHex, type Address } from 'viem';

import { addTx } from '@/core/activity/activity';
import type { TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import type { AccountRead } from '@/core/sponsored/account';
import { cleanupData } from '@/core/sponsored/cleanup';

import { getActivityStore } from '../activityStore';
import { useLeftoverRemoval } from '../leftoverRemoval';

/**
 * D153 「残った鍵を消す」, the wallet's side: what is sent is built from the chain's read only, sent only when other
 * endpoints agree and the call goes through on them, and "done" only when the chain, read again, has nothing left.
 */
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const H = keccak256(toHex('a key left by another app'));
const SPENDER = '0x00000000e20E49e6dCeE6e8283A0C090578F0fb9' as Address;
const read = (over: Partial<AccountRead> = {}): AccountRead => ({
  delegation: { kind: 'none' },
  seq: 0n,
  domain: { name: 'Calibur', version: '1.0.0', chainId: 1, verifyingContract: ME, salt: `0x${'00'.repeat(32)}` },
  keys: [H],
  entryPointChanged: true,
  spenders: [SPENDER],
  tooMany: false,
  ...over,
});
const CLEAN = read({ delegation: { kind: 'calibur' }, keys: [], entryPointChanged: false, spenders: [] });

const mockReads: (AccountRead | Error)[] = [];
const mockConfirm = jest.fn(async () => true);
const mockPass = jest.fn(async () => true);
jest.mock('@/core/sponsored/account', () => {
  const actual = jest.requireActual('@/core/sponsored/account');
  return {
    ...actual,
    readAccount: async () => {
      const r = mockReads.length > 1 ? mockReads.shift()! : mockReads[0];
      if (r instanceof Error) throw r;
      return r;
    },
    confirmAccount: () => mockConfirm(),
    cleanupWouldPass: () => mockPass(),
  };
});
const mockReceipts: ({ status: string } | null)[] = [];
jest.mock('../chainState', () => ({ getClient: () => ({ getTransactionReceipt: async () => (mockReceipts.length > 1 ? mockReceipts.shift() : mockReceipts[0]) ?? null }) }));
const mockPublic: { getTransactionReceipt: () => Promise<{ status: string }> }[] = [];
jest.mock('../opinions', () => ({ opinions: () => [], publicOpinions: () => mockPublic }));
type Run = { ok: true; hash: string; logs: never[]; blockNumber: bigint } | { ok: false; reason: string };
const mockRun = jest.fn(async (_tx: TxRequest, _ask: unknown, _on: unknown): Promise<Run> => ({ ok: true, hash: '0x01', logs: [], blockNumber: 1n }));
jest.mock('../shopTx', () => ({ useShopTx: () => ({ run: mockRun }) }));

const account = { id: 'a1', address: ME };
async function removing() {
  const h = await renderHook(() => useLeftoverRemoval(NETWORKS.ethereum, account));
  await act(async () => {
    const p = h.result.current.remove();
    await jest.runAllTimersAsync();
    await p;
  });
  return h.result.current.phase;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockReads.length = 0;
  mockReceipts.length = 0;
  mockPublic.length = 0;
  mockConfirm.mockImplementation(async () => true);
  mockPass.mockImplementation(async () => true);
  mockRun.mockClear();
  mockRun.mockImplementation(async () => ({ ok: true, hash: '0x01', logs: [], blockNumber: 1n }));
});
afterEach(() => jest.useRealTimers());

describe('useLeftoverRemoval (D153)', () => {
  it('sends exactly the removals read, to itself, as 「残った鍵を消す」, and is done when nothing is left', async () => {
    mockReads.push(read(), CLEAN);
    expect(await removing()).toEqual({ kind: 'done' });
    expect(mockRun).toHaveBeenCalledTimes(1);
    const [tx, ask] = mockRun.mock.calls[0];
    expect(tx).toEqual({ from: ME, to: ME, value: 0n, cleanLeftovers: true, data: cleanupData(ME, { keys: [H], spenders: [SPENDER], resetEntryPoint: true }) });
    expect(ask).toBe('Ethereum で、このアドレスに前にほかのアプリで足された鍵や許しを消します。手数料は、このアドレスから払います。');
  });

  it('other endpoints disagree, or the call would fail on them: nothing is sent', async () => {
    mockReads.push(read());
    mockConfirm.mockImplementation(async () => false);
    expect(await removing()).toEqual({ kind: 'failed', reason: 'offline' });
    mockConfirm.mockImplementation(async () => true);
    mockPass.mockImplementation(async () => false);
    expect(await removing()).toEqual({ kind: 'failed', reason: 'offline' });
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('turned back in its block: said so (the delegation may be on with the keys alive)', async () => {
    mockReads.push(read());
    mockRun.mockImplementation(async () => ({ ok: false, reason: 'reverted' }));
    expect(await removing()).toEqual({ kind: 'failed', reason: 'reverted' });
  });

  it('reviewed: slow to be seen, then turned back in its block: still says so, with 委任を取り消す', async () => {
    mockReads.push(read());
    mockRun.mockImplementation(async () => ({ ok: false, reason: 'slow', hash: '0x02' }) as never);
    mockReceipts.push(null, null, { status: 'reverted' });
    expect(await removing()).toEqual({ kind: 'failed', reason: 'reverted' });
  });

  it('A4-L18: slow to be seen, then turned back by one RPC’s word, but gone through by another’s: read again, done', async () => {
    mockReads.push(read(), CLEAN);
    mockRun.mockImplementation(async () => ({ ok: false, reason: 'slow', hash: '0x02' }) as never);
    mockReceipts.push(null, { status: 'reverted' });
    mockPublic.push({ getTransactionReceipt: async () => ({ status: 'success' }) });
    expect(await removing()).toEqual({ kind: 'done' });
  });

  it('A4-L18: and when no other can say, still 「すぐに委任を取り消してください」 (the safe side)', async () => {
    mockReads.push(read());
    mockRun.mockImplementation(async () => ({ ok: false, reason: 'slow', hash: '0x02' }) as never);
    mockReceipts.push({ status: 'reverted' });
    mockPublic.push({ getTransactionReceipt: async () => Promise.reject(new Error('offline')) });
    expect(await removing()).toEqual({ kind: 'failed', reason: 'reverted' });
  });

  it('reviewed: slow to be seen, then in its block: read again, done', async () => {
    mockReads.push(read(), CLEAN);
    mockRun.mockImplementation(async () => ({ ok: false, reason: 'slow', hash: '0x02' }) as never);
    mockReceipts.push(null, { status: 'success' });
    expect(await removing()).toEqual({ kind: 'done' });
  });

  it('reviewed: on v1.0.0 already with a key still there (one turned back before): removed, not said done', async () => {
    mockReads.push(read({ delegation: { kind: 'calibur' } }), CLEAN);
    expect(await removing()).toEqual({ kind: 'done' });
    expect(mockRun).toHaveBeenCalledTimes(1);
  });

  it('in a block, but something is still there after all the reads: not done', async () => {
    mockReads.push(read(), read({ delegation: { kind: 'calibur' } }));
    expect(await removing()).toEqual({ kind: 'failed', reason: 'still' });
  });

  it('C257 (audit A4): in a block, but the chain could not be read after it: said so, not that something is left', async () => {
    mockReads.push(read(), new Error('timeout'));
    expect(await removing()).toEqual({ kind: 'failed', reason: 'unread' });
  });

  it('A4-I195: nothing left by the usual endpoint, and another one a block behind: read again, done', async () => {
    mockReads.push(read(), CLEAN);
    mockConfirm.mockImplementationOnce(async () => true).mockImplementationOnce(async () => false).mockImplementationOnce(async () => false);
    expect(await removing()).toEqual({ kind: 'done' });
  });

  it('A4-I195: and others that say otherwise to the end: not known yet, never done, nor that something is left', async () => {
    mockReads.push(read(), CLEAN);
    mockConfirm.mockImplementationOnce(async () => true).mockImplementation(async () => false);
    expect(await removing()).toEqual({ kind: 'failed', reason: 'unread' });
  });

  it('C311 (audit A4): another screen is at it (this one closed and opened again): waited for, never a press that says nothing', async () => {
    getActivityStore().update((l) => addTx(l, { id: 'x', network: 'ethereum', from: ME, fn: '残った鍵の削除', site: null, at: 1, state: 'sent', nonce: 7, hashes: ['0x02'], authorization: true }));
    mockRun.mockImplementation(async () => ({ ok: false, reason: 'busy' }));
    mockReceipts.push(null, { status: 'success' });
    mockReads.push(read(), CLEAN);
    expect(await removing()).toEqual({ kind: 'done' });
    getActivityStore().update(() => []);
  });

  it('nothing left to remove: done, nothing sent; too many: not sent; not enough ETH: fee', async () => {
    mockReads.push(CLEAN);
    expect(await removing()).toEqual({ kind: 'done' });
    mockReads.length = 0;
    mockReads.push(read({ tooMany: true, keys: [] }));
    expect(await removing()).toEqual({ kind: 'failed', reason: 'too-many' });
    expect(mockRun).not.toHaveBeenCalled();
    mockReads.length = 0;
    mockReads.push(read());
    mockRun.mockImplementation(async () => ({ ok: false, reason: 'fee' }));
    expect(await removing()).toEqual({ kind: 'failed', reason: 'fee' });
  });

  it('reviewed: no endpoint would search the events (allowances unknown): nothing sent', async () => {
    mockReads.push(read({ spenders: null }));
    expect(await removing()).toEqual({ kind: 'failed', reason: 'offline' });
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('the chain could not be read: nothing sent', async () => {
    mockReads.push(new Error('offline'));
    expect(await removing()).toEqual({ kind: 'failed', reason: 'offline' });
    expect(mockRun).not.toHaveBeenCalled();
  });
});
