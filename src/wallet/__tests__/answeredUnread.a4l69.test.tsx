/**
 * A4-L69: an endpoint that says "the contract turned the call back" (or answers in another shape) was counted as one
 * that did not answer, so the wallet's own RPC decided alone: with an NFT's approve(spender, tokenId) it could say "no
 * NFT collection, 18 decimals", and the red sheet turned yellow. Such an answer is a disagreement now; an internal
 * error, an empty answer and silence are still no answer. supportsInterface is asked of the public RPCs too.
 * Real: RequestSheet, tokenInfoCheck, opinions, chainState.getClient, readTokenInfo, viem. Played: fetch alone.
 */
import { screen } from '@testing-library/react-native';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { RequestSheet } from '@/components/browser/RequestSheet';
import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction } from '@/core/decode/decode';
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';
import { renderWithTheme } from '@/test/render';

import { publicAgree, readTokenInfoChecked } from '../tokenInfoCheck';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [] }));

// Public development addresses, and a made-up contract.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const NFT = getAddress('0x5555555555555555555555555555555555555555');
const READS = parseAbi(['function supportsInterface(bytes4) view returns (bool)', 'function name() view returns (string)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)']);

type Say = { result: Hex } | { error: { code: number; message: string; data?: string } };
const num = (v: bigint): Say => ({ result: encodeAbiParameters([{ type: 'uint256' }], [v]) });
const str = (v: string): Say => ({ result: encodeAbiParameters([{ type: 'string' }], [v]) });
const REVERTED: Say = { error: { code: 3, message: 'execution reverted', data: '0x' } };
type Fn = 'supportsInterface' | 'name' | 'symbol' | 'decimals';
/** An ERC-20 of 18 decimals; an ERC-721 collection, which has no decimals(). */
const token: Record<Fn, Say> = { supportsInterface: REVERTED, name: str('Apes'), symbol: str('APES'), decimals: num(18n) };
const nft: Record<Fn, Say> = { supportsInterface: num(1n), name: str('Apes'), symbol: str('APES'), decimals: REVERTED };

/** What each of Ethereum's three RPCs says; the first is the wallet's own. */
let says: Record<Fn, Say>[] = [];
let net: { restore(): void } | null = null;
beforeAll(() => {
  const rpcs: Record<string, FakeRpc> = {};
  NETWORKS.ethereum.rpcs.slice(0, 3).forEach((u, i) => {
    const r = fakeRpc();
    r.handlers.eth_chainId = () => ({ result: '0x1' });
    r.handlers.eth_getCode = () => ({ result: '0x6080604052' });
    r.handlers.eth_call = (p) => {
      try {
        return says[i][decodeFunctionData({ abi: READS, data: (p[0] as { data: Hex }).data }).functionName] as never;
      } catch {
        return REVERTED as never;
      }
    };
    rpcs[u] = r;
  });
  net = fakeFetch((url) => Object.entries(rpcs).find(([u]) => url.startsWith(u))?.[1]);
});
afterAll(() => net?.restore());

const others = (decimals: Say): Record<Fn, Say> => ({ ...token, decimals });
const SAID = { symbol: 'APES', decimals: 18 };

describe('A4-L69: what a public RPC says of the contract', () => {
  it.each<[string, Say]>([
    ['code 3', REVERTED],
    ['the text alone', { error: { code: -32000, message: 'execution reverted' } }],
    ['another shape', { result: `0x${'ff'.repeat(32)}` }],
  ])('it answered, and not as a token (%s): a disagreement, for a site and for a QR or a token added', async (_name, decimals) => {
    says = [token, others(decimals), others({ error: { code: -32603, message: 'Internal error' } })];
    expect(await publicAgree('ethereum', NFT)(SAID)).toBe(false);
    expect(await readTokenInfoChecked('ethereum', NFT)).toBeNull();
  });

  it.each<[string, Say]>([
    ['an internal error', { error: { code: -32603, message: 'Internal error' } }],
    ['over a limit', { error: { code: -32005, message: 'limit exceeded' } }],
    ['an empty answer', { result: '0x' }],
  ])('it did not answer (%s): not counted, as before', async (_name, decimals) => {
    says = [token, others(decimals), others(decimals)];
    expect(await publicAgree('ethereum', NFT)(SAID)).toBe(true);
    expect(await readTokenInfoChecked('ethereum', NFT)).toMatchObject(SAID);
  });
});

describe("A4-L69: a site's approve of one NFT, the wallet's own RPC lying", () => {
  const show = async () => {
    const data = encodeFunctionData({ abi: parseAbi(['function approve(address, uint256)']), functionName: 'approve', args: [THIEF, 4242n] });
    const decoded = decodeTransaction({ to: NFT, data });
    await renderWithTheme(<RequestSheet request={{ kind: 'sign', host: 'mint.example', decoded, isTransaction: true, fee: null, feeSymbol: 'ETH', self: ME }} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />);
  };

  it('one public RPC saying it is an NFT collection is enough', async () => {
    const down: Record<Fn, Say> = { ...token, supportsInterface: { error: { code: -32603, message: 'Internal error' } }, symbol: { error: { code: -32603, message: 'x' } } };
    says = [token, down, nft];
    await show();
    expect(await screen.findByText('NFT（4242 番）')).toBeTruthy();
    expect(screen.queryByText(/APES/)).toBeNull();
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
  });

  it('no RPC says NFT, one says decimals() is turned back: red, no amount', async () => {
    says = [token, token, { ...nft, supportsInterface: REVERTED }];
    await show();
    expect(await screen.findByText('読めないトークンか NFT')).toBeTruthy();
    expect(screen.queryByText(/APES/)).toBeNull();
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
  });
});
