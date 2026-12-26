/**
 * A2-L33 (docs/security/AUDIT_2026-12-11.md), from its PoC F18-04-impact: a site's sheet read the symbol and decimals of
 * a token the app does not know from one RPC's answer, so an RPC that says decimals() = 18 for USDC (6) would show a
 * signature that sends 5,000 USDC as dust. The network's public RPCs are now asked alongside; when one answers otherwise,
 * the sheet shows what it shows of a token it cannot read (red, no amount). The real RequestSheet with an EIP-3009
 * TransferWithAuthorization, over viem custom transports behind the real createChainClient: nothing reaches the network.
 */
import { screen } from '@testing-library/react-native';
import { custom, decodeFunctionData, encodeFunctionResult, erc20Abi } from 'viem';

import { createChainClient, type ChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';
import { decodeTypedData } from '@/core/decode/decode';
import { renderWithTheme } from '@/test/render';

import { RequestSheet, type SheetRequest } from '../RequestSheet';

// USDC's public contract on Ethereum; public development addresses (Hardhat/Foundry defaults). Nothing is sent.
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const PAYEE = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

/** One RPC, and the decimals it says USDC has. USDC is no NFT collection: supportsInterface() reverts. */
const rpc = (decimals: number): ChainClient =>
  createChainClient(
    NETWORKS.ethereum,
    [],
    custom(
      {
        async request({ method, params }: { method: string; params?: unknown }) {
          if (method === 'eth_chainId') return '0x1';
          if (method === 'eth_call') {
            const [{ data }] = params as [{ data: `0x${string}` }];
            const { functionName } = (() => {
              try {
                return decodeFunctionData({ abi: erc20Abi, data });
              } catch {
                return { functionName: 'other' };
              }
            })();
            if (functionName === 'symbol') return encodeFunctionResult({ abi: erc20Abi, functionName: 'symbol', result: 'USDC' });
            if (functionName === 'decimals') return encodeFunctionResult({ abi: erc20Abi, functionName: 'decimals', result: decimals });
            throw new Error('execution reverted');
          }
          throw new Error(`unexpected ${method}`);
        },
      },
      { retryCount: 0 },
    ),
  );

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }) }));
// The wallet's list: USDC is not in it.
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
/** The wallet's RPC (getClient) and the public RPCs (publicOpinions). */
const mockRpc: { wallet: ChainClient | null; pub: ChainClient[] } = { wallet: null, pub: [] };
jest.mock('@/wallet/chainState', () => ({ getClient: () => mockRpc.wallet }));
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => mockRpc.pub, opinions: () => mockRpc.pub }));

/** A site asks for a signature that sends 5,000 USDC (EIP-3009). */
async function show() {
  const decoded = decodeTypedData(
    {
      types: {
        TransferWithAuthorization: [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' },
          { name: 'validBefore', type: 'uint256' },
          { name: 'nonce', type: 'bytes32' },
        ],
      },
      primaryType: 'TransferWithAuthorization',
      domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: USDC },
      message: { from: ME, to: PAYEE, value: (5_000n * 10n ** 6n).toString(), validAfter: '0', validBefore: '99999999999', nonce: `0x${'00'.repeat(31)}01` },
    },
    { self: ME },
  );
  const r: Extract<SheetRequest, { kind: 'sign' }> = { kind: 'sign', host: 'shop.example', decoded, isTransaction: false, fee: null, feeSymbol: 'ETH', self: ME };
  await renderWithTheme(<RequestSheet request={r} network={NETWORKS.ethereum} onApprove={jest.fn()} onReject={() => {}} />);
}

describe("a site's sheet for a token the app does not know (A2-L33)", () => {
  it('is the red unread-token sheet, with no amount and no symbol, when the public RPCs give other decimals', async () => {
    mockRpc.wallet = rpc(18);
    mockRpc.pub = [rpc(6), rpc(6)];
    await show();
    expect(await screen.findByText('読めないトークン')).toBeTruthy();
    expect(screen.queryByText(/USDC/)).toBeNull();
    expect(screen.getByLabelText(/スワイプで許可する/)).toBeTruthy();
  });

  it('says 5,000 USDC as before when every RPC gives the same', async () => {
    mockRpc.wallet = rpc(6);
    mockRpc.pub = [rpc(6), rpc(6)];
    await show();
    expect(await screen.findByText('5,000 USDC')).toBeTruthy();
    expect(screen.queryByText('読めないトークン')).toBeNull();
    expect(screen.getByLabelText(/スワイプで署名する/)).toBeTruthy();
  });
});
