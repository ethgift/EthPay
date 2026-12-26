/**
 * What the sheet found goes with the swipe, for whether Face ID or the PIN is asked for whatever the owner chose (the
 * owner's decisions D27 of 2026-12-25 and D28 of 2026-12-26: 「内容がわからない署名」 and 「似ているアドレスへの送金」
 * always are): whether it could say what is asked for, whether somebody who gets something only looks like an address the
 * owner knows, and whether it was red.
 */
import { act, cleanup, screen } from '@testing-library/react-native';

import type { Decoded } from '@/core/decode/decode';
import type { SiteAuth } from '@/core/provider/authPolicy';
import { clockNow } from '@/core/guard/clock';
import { BROKEN, carried, E18, f, JPYC, ME, multi, permit, PERMIT2, permit2Abi, permitBatch, read, requestOf, SERVICE, sheet, signed, SOON, THIEF, USDC, WETH } from '@/test/drawRequest';
import { renderWithTheme } from '@/test/render';
import { COLLECTION, FAKE_USDC, has, nobodySays, sources, VAULT } from '@/test/requestMocks';
import { swipeToConfirm } from '@/test/swipe';
import { confirmation, type SheetSaw } from '@/wallet/requestFlow';
import { markUnlocked } from '@/wallet/unlockClock';
import { encodeFunctionData, getAddress, type Address } from 'viem';

import { ARM_MS } from '../RequestSheet';

let mockPolicy: SiteAuth = 'never';
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => ({ ...jest.requireActual('@/test/requestMocks').protectedStores, getSiteAuthStore: () => ({ get: () => mockPolicy }) }));
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

const FRIEND = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
/** The same first four and last four letters as FRIEND's. */
const ALIKE = getAddress(`0x3C44${'0'.repeat(32)}93BC`);

async function saw(d: Decoded, isTransaction: boolean): Promise<SheetSaw> {
  const onApprove = jest.fn();
  await renderWithTheme(sheet(requestOf(d, isTransaction), 1, { onApprove }));
  // (What the sheet asks the chain about first is answered at once here.)
  await screen.findByText(/^スワイプで/);
  await swipeToConfirm(screen.getByText(/^スワイプで/).props.children as string, { armMs: ARM_MS });
  await cleanup();
  return onApprove.mock.calls[0][0].saw as SheetSaw;
}
const [TOLD, NOT_TOLD, RED] = [{ told: true, alike: false, red: false }, { told: false, alike: false, red: true }, { told: true, alike: false, red: true }];

beforeEach(() => {
  markUnlocked(clockNow());
  Object.assign(has, nobodySays());
  sources.contacts = [];
  mockPolicy = 'never';
});

const permit2 = (token: typeof USDC, amount: bigint) => read(PERMIT2, encodeFunctionData({ abi: permit2Abi, args: [token as never, THIEF, amount, Number(SOON)] }));
/** `asks`: with 「たしかめない」 chosen. */
it.each<[string, Decoded, boolean, SheetSaw, boolean]>([
  ['a send of a listed token', read(USDC, f('transfer', THIEF, 5n)), true, TOLD, false],
  ['an allowance of one that is not listed, and says its name', read(VAULT, f('approve', THIEF, 5n * E18)), true, TOLD, false],
  ['a send of an NFT', read(COLLECTION, f('transferFrom', ME, THIEF, 7n)), true, RED, false],
  // Of a token that only calls itself USDC the sheet says 「いくらかは分かりません」: what is not known is always confirmed.
  ['a send of a token that only calls itself like a known one', read(FAKE_USDC, f('transfer', THIEF, 5n)), true, { ...NOT_TOLD, red: false }, true],
  ['an allowance of such a token', read(FAKE_USDC, f('approve', THIEF, 5n)), true, { ...NOT_TOLD, red: false }, true],
  ['one by Permit2', permit2(FAKE_USDC as typeof USDC, 5n), true, NOT_TOLD, true],
  ['one by a signature', permit(FAKE_USDC, THIEF, 5n), false, NOT_TOLD, true],
  ['one of several by a signature', permitBatch(THIEF, [[USDC, 5n], [FAKE_USDC, 5n]]), false, NOT_TOLD, true],
  ['a send of it that somebody else carries out', carried(FAKE_USDC, f('transfer', THIEF, 5n)), false, NOT_TOLD, true],
  ['taking back what was allowed of it lets nobody take anything', read(FAKE_USDC, f('approve', THIEF, 0n)), true, TOLD, false],
  ['the same by a signature', permit(FAKE_USDC, THIEF, 0n), false, TOLD, false],
  // (audit A4-J275: the sheet warns that it is not read as a token.)
  ['not at a contract that does not answer, as below', permit(BROKEN, THIEF, 0n), false, NOT_TOLD, true],
  // Of several, whatever order a site puts them in (audit A4-J276): one that the wallet does not know is read.
  ['of several by one signature', permitBatch(THIEF, [[VAULT, 0n], [USDC, 0n]]), false, TOLD, false],
  ['the same the other way round', permitBatch(THIEF, [[USDC, 0n], [VAULT, 0n]]), false, TOLD, false],
  ['with one that only calls itself like a known one', permitBatch(THIEF, [[USDC, 0n], [FAKE_USDC, 0n], [JPYC, 0n]]), false, TOLD, false],
  ['with one that does not answer', permitBatch(THIEF, [[USDC, 0n], [BROKEN, 0n]]), false, NOT_TOLD, true],
  ['with two that the wallet does not know: only one is read', permitBatch(THIEF, [[VAULT, 0n], [FAKE_USDC, 0n]]), false, NOT_TOLD, true],
  ['0 at a contract that does not answer: it may be the NFT number 0', read(BROKEN, f('approve', THIEF, 0n)), true, NOT_TOLD, true],
  ['a token that does not answer', read(BROKEN, f('transfer', THIEF, 5n)), true, NOT_TOLD, true],
  ['a send by a signature', signed(JPYC, { TransferWithAuthorization: 'address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce' }, { from: ME, to: THIEF, value: `${5n * E18}`, validAfter: '0', validBefore: `${SOON}`, nonce: `0x${'07'.repeat(32)}` }), false, TOLD, false],
  ['a debt up to an amount', read(SERVICE, f('claim')), true, TOLD, false],
])('%s', async (_name, d, isTransaction, found, asks) => {
  const x = await saw(d, isTransaction);
  expect(x).toEqual(found);
  expect(confirmation({ decoded: d, saw: x, isTransaction, networkId: 'ethereum', plain: 'サイトの依頼を確認します。', self: ME }).ask).toBe(asks);
});

it('one that is still being read is not yet one that cannot be read, and the others are (audit A4-J290)', async () => {
  const chain = jest.requireMock('@/wallet/chainState') as { getClient: () => unknown };
  const answering = chain.getClient;
  chain.getClient = () => ({ readContract: () => new Promise(() => {}) });
  const unreadIn = async (...tokens: Address[]): Promise<boolean> => {
    await renderWithTheme(sheet(requestOf(permitBatch(THIEF, tokens.map((x) => [x, 0n] as const)), false)));
    await act(async () => {});
    const said = screen.queryByText(/^中に、名前や桁を読めないものがあります。/) !== null;
    await cleanup();
    return said;
  };
  try {
    expect([await unreadIn(USDC, VAULT), await unreadIn(VAULT, USDC), await unreadIn(VAULT, FAKE_USDC)]).toEqual([false, false, true]);
  } finally {
    chain.getClient = answering;
  }
  expect([await unreadIn(USDC, VAULT), await unreadIn(USDC, BROKEN), await unreadIn(VAULT, FAKE_USDC)]).toEqual([false, true, true]);
});

it('somebody who only looks like an address the owner knows: red, and asked whatever is chosen, 「たしかめない」 too (D28)', async () => {
  sources.contacts = [{ id: 'c', address: FRIEND, name: 'ともだち', icon: 'person', color: 'blue', trusted: true, createdAt: 0 }];
  for (const [d, isTransaction] of [
    [read(USDC, f('transfer', ALIKE, 5n)), true],
    [read(WETH, f('approve', ALIKE, 5n)), true],
    [permit(USDC, ALIKE, 5n), false],
    [carried(USDC, f('transfer', ALIKE, 5n)), false],
    [read(USDC, multi(f('transfer', THIEF, 5n), f('transfer', ALIKE, 5n))), true],
    [read(ALIKE, '0x', 5n), true],
  ] as const) {
    const x = await saw(d, isTransaction);
    expect(x).toEqual({ told: true, alike: true, red: true });
    const ask = (policy: SiteAuth) => {
      mockPolicy = policy;
      return confirmation({ decoded: d, saw: x, isTransaction, networkId: 'ethereum', plain: 'サイトの依頼を確認します。', self: ME }).ask;
    };
    expect([ask('large'), ask('never')]).toEqual([true, true]);
  }
  // Whoever gets nothing by it: an allowance taken back.
  for (const [d, isTransaction] of [
    [read(WETH, f('approve', ALIKE, 0n)), true],
    [permit(USDC, ALIKE, 0n), false],
  ] as const) {
    const x = await saw(d, isTransaction);
    expect(x).toEqual({ told: true, alike: false, red: false });
    expect(confirmation({ decoded: d, saw: x, isTransaction, networkId: 'ethereum', plain: 'サイトの依頼を確認します。', self: ME }).ask).toBe(false);
  }
});
