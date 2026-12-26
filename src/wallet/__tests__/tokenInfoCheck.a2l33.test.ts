/**
 * A2-L33 (docs/security/AUDIT_2026-12-11.md), from its PoC F18-04-code (rpc-decimals): a payment request for a token
 * the owner has not registered took its symbol and decimals from one RPC's answer, so an RPC that says decimals() = 18
 * for USDC (6) made 5,000 USDC read as dust on the amount screen, the confirm screen and the PIN's question, while the
 * transfer moved 5,000 USDC. The network's public RPCs are now asked alongside, and one that answers otherwise makes
 * the token unreadable. Real createChainClient over viem custom transports (nothing reaches the network), real
 * applyPaymentText, readTokenInfo and readTokenInfoChecked; only getClient and publicOpinions are played.
 */
import { custom, decodeFunctionData, encodeFunctionResult, erc20Abi } from 'viem';

import { createChainClient, type ChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';
import { formatAmount } from '@/core/tokens/amount';
import { buildTransfer } from '@/core/tokens/transfer';
import { getSettingsStore } from '@/store/settings';

import { applyPaymentText } from '../applyPayment';
import { sendDraft, sendSymbol, unregisteredOf } from '../sendDraft';
import { readTokenInfoChecked } from '../tokenInfoCheck';
import { getTokenStore, NO_TOKEN_PREFS } from '../tokenState';

// USDC's public contract on Ethereum; public development addresses (Hardhat/Foundry defaults). Nothing is sent.
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const PAYEE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const ME = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
/** 5,000 USDC, in its smallest units. */
const REQUEST = `ethereum:${USDC}@1/transfer?address=${PAYEE}&uint256=5000000000`;

/** What one RPC says of USDC: its symbol and decimals; 'down' answers nothing; 'hangs' never answers. */
type Says = { decimals: number; symbol?: string } | 'down' | 'hangs';
/** Which RPCs were asked eth_call, by name. */
const asked: string[] = [];
function rpc(name: string, says: Says): ChainClient {
  return createChainClient(
    NETWORKS.ethereum,
    [],
    custom(
      {
        async request({ method, params }: { method: string; params?: unknown }) {
          if (says === 'hangs') return new Promise(() => {});
          if (says === 'down') throw new Error('down');
          if (method === 'eth_chainId') return '0x1';
          if (method === 'eth_getCode') return '0x6080604052';
          if (method === 'eth_call') {
            asked.push(name);
            const [{ data }] = params as [{ data: `0x${string}` }];
            const { functionName } = decodeFunctionData({ abi: erc20Abi, data });
            if (functionName === 'name') return encodeFunctionResult({ abi: erc20Abi, functionName: 'name', result: 'USD Coin' });
            if (functionName === 'symbol') return encodeFunctionResult({ abi: erc20Abi, functionName: 'symbol', result: says.symbol ?? 'USDC' });
            if (functionName === 'decimals') return encodeFunctionResult({ abi: erc20Abi, functionName: 'decimals', result: says.decimals });
          }
          throw new Error(`unexpected ${method}`);
        },
      },
      { retryCount: 0 },
    ),
  );
}

/** The wallet's RPC (getClient: the owner's own first, else the first public one) and the public RPCs (publicOpinions). */
const mockRpc: { wallet: ChainClient | null; pub: ChainClient[] } = { wallet: null, pub: [] };
jest.mock('@/wallet/chainState', () => ({ ...jest.requireActual('@/wallet/chainState'), getClient: () => mockRpc.wallet }));
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => mockRpc.pub, opinions: () => mockRpc.pub }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});

const pay = () => applyPaymentText(REQUEST, { self: ME, askSwitch: async () => true });

beforeEach(() => {
  getTokenStore().update(() => NO_TOKEN_PREFS);
  getSettingsStore().set('network', 'ethereum');
  sendDraft.reset();
  asked.length = 0;
});

describe('a payment request for a token the owner has not registered (A2-L33)', () => {
  it('is refused, the draft untouched, when the public RPCs give other decimals than the wallet RPC', async () => {
    mockRpc.wallet = rpc('wallet', { decimals: 18 });
    mockRpc.pub = [rpc('public 1', { decimals: 6 }), rpc('public 2', { decimals: 6 })];
    const before = sendDraft.get();
    expect(await pay()).toEqual({ ok: false, message: 'この通貨にはまだ対応していません' });
    expect(sendDraft.get()).toBe(before);
    // Not one RPC's word: each public RPC was asked too.
    expect([...new Set(asked)].sort()).toEqual(['public 1', 'public 2', 'wallet']);
  });

  it('is refused when one public RPC is down and the other gives other decimals', async () => {
    mockRpc.wallet = rpc('wallet', { decimals: 18 });
    mockRpc.pub = [rpc('public 1', 'down'), rpc('public 2', { decimals: 6 })];
    expect(await pay()).toEqual({ ok: false, message: 'この通貨にはまだ対応していません' });
    expect(sendDraft.get().to).toBeNull();
  });

  it('is refused when a public RPC gives another symbol', async () => {
    mockRpc.wallet = rpc('wallet', { decimals: 6, symbol: 'USDC' });
    mockRpc.pub = [rpc('public 1', { decimals: 6, symbol: 'FAKE' }), rpc('public 2', { decimals: 6, symbol: 'USDC' })];
    expect(await pay()).toEqual({ ok: false, message: 'この通貨にはまだ対応していません' });
    expect(sendDraft.get().to).toBeNull();
  });

  it('goes on as before when every RPC gives the same: 5,000 USDC is said as 5,000 USDC, and moves 5,000 USDC', async () => {
    mockRpc.wallet = rpc('wallet', { decimals: 6 });
    mockRpc.pub = [rpc('public 1', { decimals: 6 }), rpc('public 2', { decimals: 6 })];
    expect(await pay()).toEqual({ ok: true });
    const d = sendDraft.get();
    const token = unregisteredOf(d)!;
    expect(token).toMatchObject({ symbol: 'USDC', decimals: 6, address: USDC });
    expect(d).toMatchObject({ to: PAYEE, amount: 5_000_000_000n, requested: true });
    // amount.tsx's field, and the text of the PIN's question (confirm.tsx).
    expect(formatAmount(d.amount!, token.decimals, token.decimals)).toBe('5,000');
    expect(`${formatAmount(d.amount!, token.decimals, 8)} ${sendSymbol(token, d)} を送金します。`).toBe('5,000 自称「USDC」 を送金します。');
    const tx = buildTransfer(token, ME, PAYEE, d.amount!);
    expect(tx.to).toBe(USDC);
    expect(decodeFunctionData({ abi: erc20Abi, data: tx.data! }).args).toEqual([PAYEE, 5_000_000_000n]);
  });

  it('goes on with the wallet RPC alone when no public RPC answers (nothing new is refused on a bad network)', async () => {
    mockRpc.wallet = rpc('wallet', { decimals: 6 });
    mockRpc.pub = [rpc('public 1', 'down'), rpc('public 2', 'down')];
    expect(await pay()).toEqual({ ok: true });
    expect(unregisteredOf(sendDraft.get())).toMatchObject({ symbol: 'USDC', decimals: 6 });
  });
});

describe('an endpoint that does not answer is not a token that is not there (A4-I80)', () => {
  it('a payment request says that nothing was reached, not that the token is not supported; the draft is untouched', async () => {
    mockRpc.wallet = rpc('wallet', 'down');
    mockRpc.pub = [rpc('public 1', 'down'), rpc('public 2', 'down')];
    const before = sendDraft.get();
    expect(await pay()).toEqual({ ok: false, message: 'ネットワークにつながりませんでした。電波のよいところで、もう一度ためしてください。' });
    expect(sendDraft.get()).toBe(before);
  });
});

describe('readTokenInfoChecked (A2-L33)', () => {
  it('is null when a public RPC that answers gives other decimals (what 7-8 would keep for good)', async () => {
    mockRpc.wallet = rpc('wallet', { decimals: 18 });
    mockRpc.pub = [rpc('public 1', { decimals: 6 }), rpc('public 2', { decimals: 6 })];
    expect(await readTokenInfoChecked('ethereum', USDC)).toBeNull();
    mockRpc.pub = [rpc('public 1', 'down'), rpc('public 2', { decimals: 6 })];
    expect(await readTokenInfoChecked('ethereum', USDC)).toBeNull();
  });

  it("is the wallet RPC's answer when all agree, when no public RPC answers, and where there is none (a network the owner added)", async () => {
    mockRpc.wallet = rpc('wallet', { decimals: 6 });
    mockRpc.pub = [rpc('public 1', { decimals: 6 }), rpc('public 2', { decimals: 6 })];
    const read = { address: USDC, name: 'USD Coin', symbol: 'USDC', decimals: 6 };
    expect(await readTokenInfoChecked('ethereum', USDC)).toEqual(read);
    mockRpc.pub = [rpc('public 1', 'down'), rpc('public 2', 'down')];
    expect(await readTokenInfoChecked('ethereum', USDC)).toEqual(read);
    mockRpc.pub = [];
    expect(await readTokenInfoChecked('ethereum', USDC)).toEqual(read);
  });

  it('fails at once when the wallet RPC does not answer (audit A4-I80), without waiting for the public RPCs', async () => {
    jest.useFakeTimers();
    try {
      mockRpc.wallet = rpc('wallet', 'down');
      mockRpc.pub = [rpc('public 1', 'hangs'), rpc('public 2', { decimals: 6 })];
      let read: unknown = 'waiting';
      void readTokenInfoChecked('ethereum', USDC).then(
        (v) => (read = v),
        () => (read = 'failed'),
      );
      await jest.advanceTimersByTimeAsync(0);
      expect(read).toBe('failed');
    } finally {
      jest.useRealTimers();
    }
  });

  it('waits 4 s at most for a public RPC that does not answer, then leaves it out', async () => {
    jest.useFakeTimers();
    try {
      mockRpc.wallet = rpc('wallet', { decimals: 6 });
      mockRpc.pub = [rpc('public 1', 'hangs'), rpc('public 2', { decimals: 6 })];
      let done = false;
      const read = readTokenInfoChecked('ethereum', USDC).then((v) => {
        done = true;
        return v;
      });
      await jest.advanceTimersByTimeAsync(3_900);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(100);
      expect(await read).toMatchObject({ symbol: 'USDC', decimals: 6 });
    } finally {
      jest.useRealTimers();
    }
  });
});
