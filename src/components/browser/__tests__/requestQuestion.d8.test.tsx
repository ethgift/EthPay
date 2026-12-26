/**
 * The question of Face ID / the PIN, which comes right after the swipe (and which the sheet itself says to a screen reader
 * before it), calls a token what the sheet has just called it, and says the amount the sheet has said: after a sheet that
 * asks for 100 USDC, 「100 USDC まで、0x3C44…93BC が使える許可を出します。」. Both go by the owner's list and the one the app
 * carries (atStake.ts), without those marked as a possible fake.
 *
 * Here both lists are the app's own: USDC and WETH are on the carried one alone. The other tests' stand-in for tokenState
 * (requestMocks) has them on the owner's list, so that none of them can show it.
 */
import { getAddress } from 'viem';

import type { Decoded } from '@/core/decode/decode';
import { prepareMajorTokens } from '@/core/tokens/majorList';
import { customToken } from '@/core/tokens/registry';
import { bodyOf, drawn, E18, f, MAX, ME, multi, permit, permitSingle, read, ROUTER, signed, SOON, USDC, WETH } from '@/test/drawRequest';
import { has, nobodySays } from '@/test/requestMocks';
import { confirmQuestion } from '@/wallet/requestFlow';
import { getTokenStore } from '@/wallet/tokenState';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => ({ ...jest.requireActual('@/wallet/protectedStores'), ...jest.requireActual('@/test/requestMocks').protectedStores }));
// USDC and WETH answer as their contracts do: the sheet asks them for their names and decimals.
jest.mock('@/wallet/chainState', () => {
  const real = jest.requireActual('@/test/requestMocks').chainState;
  const { USDC: usdc, WETH: weth } = jest.requireActual('@/test/requestMocks').LISTED;
  const says: Record<string, Record<string, unknown>> = { [usdc]: { symbol: 'USDC', decimals: 6 }, [weth]: { symbol: 'WETH', decimals: 18 } };
  const readContract = async (q: { address: string; functionName: string }) => says[q.address]?.[q.functionName] ?? real.getClient().readContract(q);
  return { ...real, getClient: () => ({ readContract }) };
});
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses, no real funds.
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const FAKE = getAddress('0xFa4e000000000000000000000000000000001111');
const M = 10n ** 6n;
/** A token that is sent by a signature alone: EIP-3009, which USDC has. */
const signedSend = (token: `0x${string}`, value: bigint) =>
  signed(
    token,
    { TransferWithAuthorization: 'address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce' },
    { from: ME, to: WHO, value: `${value}`, validAfter: '0', validBefore: `${SOON}`, nonce: `0x${'07'.repeat(32)}` },
  );

// As the app does while its lock screen waits.
beforeAll(() => prepareMajorTokens('ethereum'));
beforeEach(() => void Object.assign(has, nobodySays(), { balance: 1250n * M }));

const both = async (decoded: Decoded, isTransaction: boolean) => ({
  sheet: bodyOf((await drawn(decoded, isTransaction)).closed).join('\n'),
  question: confirmQuestion({ decoded, isTransaction, networkId: 'ethereum', plain: 'サイトの依頼を確認します。', self: ME }),
});

it.each([
  ['an allowance of 100 USDC', read(USDC, f('approve', WHO, 100n * M)), true, '100 USDC', '100 USDC まで、0x3C44…93BC が使える許可を出します。'],
  ['of all of it', read(USDC, f('approve', WHO, MAX)), true, '1,250 USDC', 'USDC を全部、0x3C44…93BC が使える許可を出します。'],
  ['a signature that lets 100 USDC be used', permit(USDC, WHO, 100n * M), false, '100 USDC', '100 USDC の引き出し権限を、0x3C44…93BC に与える署名をします。'],
  ['one through Permit2, for 5 WETH', permitSingle(WHO, [WETH, 5n * E18]), false, '5 WETH', '5 WETH の引き出し権限を、0x3C44…93BC に与える署名をします。'],
  ['a signature that sends 100 USDC', signedSend(USDC, 100n * M), false, '100 USDC', '100 USDC の引き出し権限を、0x3C44…93BC に与える署名をします。'],
  // (The question of a token that nobody knows is another one.)
  ['a send of 100 USDC', read(USDC, f('transfer', WHO, 100n * M)), true, '100 USDC', '100 USDC を送金します。'],
  ['a multicall that takes back an allowance and lets 100 USDC be used', read(USDC, multi(f('approve', ROUTER, 0n), f('approve', WHO, 100n * M))), true, '100 USDC', '100 USDC まで、0x3C44…93BC が使える許可を出します。'],
] as const)('%s: the question says it as the sheet does', async (_name, decoded, isTransaction, onSheet, asked) => {
  const { sheet, question } = await both(decoded, isTransaction);
  expect(sheet).toContain(onSheet);
  expect(question).toBe(asked);
});

it.each([
  ['an allowance of 100', read(FAKE, f('approve', WHO, 100n * E18)), true],
  ['of all of it', read(FAKE, f('approve', WHO, MAX)), true],
  ['a signature that lets 100 be used', permit(FAKE, WHO, 100n * E18), false],
  ['a signature that sends 100', signedSend(FAKE, 100n * E18), false],
] as const)('a fake JPYC that the owner has added by hand, %s: never called JPYC as the real one is', async (_name, decoded, isTransaction) => {
  getTokenStore().update((p) => ({ ...p, custom: [customToken('ethereum', FAKE, 'JPYC', 18, {}, 'JPY Coin')] }));
  const { sheet, question } = await both(decoded, isTransaction);
  expect(sheet).toContain('「JPYC」と名乗る別のトークン');
  expect(sheet).not.toMatch(/100 JPYC/);
  expect(question).not.toMatch(/(100 JPYC|(^|[^「])JPYC を)/);
});
