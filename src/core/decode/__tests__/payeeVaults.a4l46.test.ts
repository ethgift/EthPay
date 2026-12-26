/**
 * A4-L46 (the security review of 2026-12-23): a vault's call that pays someone other than the owner, in the forms D101
 * did not have. A redeem or a withdraw with more arguments (Yearn's V3 vaults) is red like the standard's own. A deposit
 * or a mint whose shares go to someone else is red once the chain says the contract is a vault: the same four bytes may
 * mean something else at another contract.
 */
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { decodeTransaction, riskOf } from '../decode';
import { payeesToCheck, withCheckedPayee, withPayee } from '../payee';

// Public development address (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const VAULT = getAddress('0x3333333333333333333333333333333333333333');
const abi = parseAbi([
  'function redeem(uint256 shares, address receiver, address owner, uint256 maxLoss)',
  'function redeem(uint256 shares, address receiver, address owner, uint256 maxLoss, address[] strategies)',
  'function withdraw(uint256 assets, address receiver, address owner, uint256 maxLoss)',
  'function withdraw(uint256 assets, address receiver, address owner, uint256 maxLoss, address[] strategies)',
  'function deposit(uint256 assets, address receiver)',
  'function mint(uint256 shares, address receiver)',
  'function deposit(uint256 assets, address receiver, uint16 referral)',
  'function mint(uint256 shares, address receiver, uint16 referral)',
  'function deposit(uint256 assets, address receiver, uint16 referralCode, bool depositToAave)',
  'function depositATokens(uint256 assets, address receiver)',
  'function multicall(bytes[] data)',
]);
const enc = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;
const plain = (data: Hex) => decodeTransaction({ to: VAULT, data });
const read = (data: Hex) => withPayee(plain(data), { to: VAULT, data }, ME);
const asked = (data: Hex) => payeesToCheck(read(data), { to: VAULT, data }, ME);

const OUT: [string, Hex, (who: Hex) => Hex][] = [
  ['redeem with a most to lose', '0x9f40a7b3', (who) => enc('redeem', [5n, who, ME, 10_000n])],
  ['redeem with strategies', '0x06580f2d', (who) => enc('redeem', [5n, who, ME, 10_000n, []])],
  ['withdraw with a most to lose', '0xa318c1a4', (who) => enc('withdraw', [5n, who, ME, 10_000n])],
  ['withdraw with strategies', '0xd81a09f6', (who) => enc('withdraw', [5n, who, ME, 10_000n, []])],
];
const IN: [string, Hex, (who: Hex) => Hex][] = [
  ['deposit', '0x6e553f65', (who) => enc('deposit', [5n, who])],
  ['mint', '0x94bf804d', (who) => enc('mint', [5n, who])],
  ["Sky's deposit", '0x9b8d6d38', (who) => enc('deposit', [5n, who, 1])],
  ["Sky's mint", '0x216740a0', (who) => enc('mint', [5n, who, 1])],
  ["a wrapped aToken's deposit", '0x273cd895', (who) => enc('deposit', [5n, who, 0, true])],
  ['depositATokens', '0xe25ec349', (who) => enc('depositATokens', [5n, who])],
];

describe('A4-L46: a withdrawal with more arguments', () => {
  it.each(OUT)('%s to someone else: red, alone and in a multicall; a redeem says its shares', (name, selector, build) => {
    const data = build(THIEF);
    expect(data.slice(0, 10)).toBe(selector);
    const flag = { redFlag: 'payee', payee: THIEF, ...(name.startsWith('redeem') ? { shares: 5n } : null) };
    expect(read(data)).toEqual({ kind: 'contract-call', to: VAULT, value: 0n, selector, ...flag });
    expect(read(enc('multicall', [[data]]))).toMatchObject(flag);
  });

  it.each(OUT)('%s to the owner: as it was read', (_name, _selector, build) => {
    expect(read(build(ME))).toEqual(plain(build(ME)));
    expect(riskOf(read(build(ME)))).toBe('caution');
  });
});

describe('A4-L46: putting tokens in for someone else', () => {
  it.each(IN)('%s: the chain is asked whether the contract is a vault, alone and nested', (_name, selector, build) => {
    const data = build(THIEF);
    expect(data.slice(0, 10)).toBe(selector);
    // Not red by its form alone.
    expect(read(data)).toEqual(plain(data));
    const check = [{ payee: THIEF, is: 'asset' }];
    expect(asked(data)).toEqual(check);
    expect(asked(`0x${data.slice(2).toUpperCase()}` as Hex)).toEqual(check);
    // (`unread`: the owner's own, told as a call that is not read when it comes alone, D8.)
    expect(asked(enc('multicall', [[build(ME), enc('multicall', [[data]])]]))).toEqual([{ ...check[0], unread: 1 }]);
    expect(asked(build(ME))).toBeNull();
    expect(asked(enc('multicall', [[build(ME), build(ME)]]))).toBeNull();
  });

  it('a yes makes it red with that receiver, its shares not counted; no yes leaves it as it was', () => {
    const data = enc('deposit', [5n, THIEF]);
    const d = read(data);
    expect(withCheckedPayee(d, null)).toBe(d);
    expect(withCheckedPayee(d, { payee: THIEF, is: 'asset' })).toEqual({ kind: 'contract-call', to: VAULT, value: 0n, selector: '0x6e553f65', redFlag: 'payee', payee: THIEF });
  });

  it('nothing is asked for a call that is red already, for a send, or for Uniswap', () => {
    const data = enc('multicall', [[enc('redeem', [5n, THIEF, ME, 0n]), enc('deposit', [5n, THIEF])]]);
    expect(read(data)).toMatchObject({ redFlag: 'payee' });
    expect(asked(data)).toBeNull();
    expect(payeesToCheck({ kind: 'send-native', to: VAULT, value: 1n }, { to: VAULT }, ME)).toBeNull();
    const uniswap = getAddress('0x66a9893cc07d91d95644aedd05d03f95e1dba8af');
    expect(payeesToCheck({ kind: 'contract-call', to: uniswap, value: 0n, selector: '0x6e553f65' }, { to: uniswap, data: enc('deposit', [5n, THIEF]) }, ME)).toBeNull();
  });
});
