/**
 * Audit A4-I166 (D20 of 2026-12-25): the wallets of a list that nobody vouches for any more, as they are shown before it is
 * erased. The list may have been edited in an iPhone's backup: only what the app itself would have written is shown.
 */
import { parseAccountsValue, uniqueNames } from '../accounts';
import { formerWallets } from '../former';

// Public development addresses (Hardhat/Foundry), no real funds.
const A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const C = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const account = (id: string, walletId: string, address: unknown, name: unknown) => ({ id, walletId, index: 0, address, name, icon: 'user', color: 'blue' });
const wallet = (id: string, more: object = {}) => ({ id, kind: 'mnemonic', backup: 'none', createdAt: 1, origin: 'created', ...more });
const read = (v: unknown) => formerWallets(parseAccountsValue(v));

it('each wallet once, with all of its addresses, in the order of the list, whichever is in use', () => {
  const list = {
    wallets: [wallet('w2', { backup: 'icloud', paper: true }), wallet('k', { kind: 'privateKey', backup: 'imported', origin: 'key' }), wallet('w1')],
    accounts: [account('1', 'w1', A, '家のお金'), account('2', 'w2', B, '貯金'), account('3', 'w1', C, 'おこづかい'), account('4', 'k', '0x90f79bf6eb2c4f870365e785982e1f101e93b906', 'むかし')],
    activeId: '1',
  };
  expect(read(list)).toEqual([
    { wallet: { kind: 'mnemonic', backup: 'icloud', paper: true, origin: 'created' }, addresses: [{ name: '貯金', address: B }] },
    { wallet: { kind: 'privateKey', backup: 'imported', paper: undefined, origin: 'key' }, addresses: [{ name: 'むかし', address: '0x90F79bf6EB2c4f870365E785982E1f101E93b906' }] },
    { wallet: { kind: 'mnemonic', backup: 'none', paper: undefined, origin: 'created' }, addresses: [{ name: '家のお金', address: A }, { name: 'おこづかい', address: C }] },
  ]);
});

it.each([
  ['nothing', ''],
  ['spaces', '   '],
  ['longer than a name can be', 'ethpay-support.example で戻す'],
  ['two lines', '貯金\nここへ送る'],
  ['turned round', '貯金\u202Etxet'],
  ['a character that is not seen', '貯\u200B金'],
])('a name that the app would not have written is not shown: %s', (_what, name) => {
  expect(read({ wallets: [wallet('w')], accounts: [account('1', 'w', A, name)], activeId: '1' })).toMatchObject([{ addresses: [{ name: null, address: A }] }]);
});

it('a name that is no text is the one a new address gets, as wherever the list is read', () => {
  for (const name of [42, null, undefined, { a: 1 }, ['x']]) {
    expect(read({ wallets: [wallet('w')], accounts: [account('1', 'w', A, name)], activeId: '1' })).toMatchObject([{ addresses: [{ name: 'アドレス 1', address: A }] }]);
  }
});

// Counted as the name's own 24 are: a second 「🐶…」 was cut by characters, and each of these is two units long.
it('a name the app made longer by itself is shown', () => {
  const dogs = '🐶'.repeat(12);
  const list = { wallets: [wallet('w')], accounts: [account('1', 'w', A, dogs), account('2', 'w', B, dogs)], activeId: '1' };
  const { state, renamed } = uniqueNames(parseAccountsValue(list));
  expect(renamed).toBe(`${dogs} 2`);
  expect(formerWallets(state)).toMatchObject([{ addresses: [{ name: dogs }, { name: `${dogs} 2` }] }]);
});

it.each([['dropbox'], [undefined], [null], [{}], ['constructor']])('a backup that the app does not know is not called one: %j', (backup) => {
  expect(read({ wallets: [wallet('w', { backup })], accounts: [account('1', 'w', A, '貯金')], activeId: '1' })).toMatchObject([{ wallet: { backup: null } }]);
});

it('a wallet without an address, and an address without its wallet or that is none, are not named', () => {
  const list = { wallets: [wallet('w1'), wallet('w2'), wallet('w3')], accounts: [account('1', 'w1', A, 'a'), account('2', 'x', B, 'b'), account('3', 'w3', '0x12', 'c')], activeId: '1' };
  expect(read(list)).toMatchObject([{ addresses: [{ name: 'a', address: A }] }]);
  expect(read(list)).toHaveLength(1);
});

it('a wallet written a hundred times over is named once: the list drawn is never longer than the one saved', () => {
  const list = { wallets: Array.from({ length: 100 }, () => wallet('w')), accounts: [account('1', 'w', A, 'a'), account('2', 'w', B, 'b')], activeId: '1' };
  expect(read(list)).toEqual([{ wallet: { kind: 'mnemonic', backup: 'none', paper: undefined, origin: 'created' }, addresses: [{ name: 'a', address: A }, { name: 'b', address: B }] }]);
});

it.each([[null], ['x'], [{}], [{ wallets: [null], accounts: [] }], [{ wallets: [], accounts: [] }]])('a list that is no list is none: %j', (v) => {
  expect(read(v)).toEqual([]);
});
