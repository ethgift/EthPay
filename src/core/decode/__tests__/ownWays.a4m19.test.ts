import { encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, maxUint256, parseAbi, parseAbiParameters, toFunctionSelector, zeroAddress, zeroHash, type Address, type Hex } from 'viem';

import { allowanceWithCoin, decodeTransaction, payoutsOf, riskOf, type Decoded } from '../decode';
import { payeesToCheck, positionsToCheck, withCheckedPayee, withPayee } from '../payee';

/**
 * A token's, a collection's and a service's own other ways (the security review of 2026-12-23: A4-M19, A4-L143,
 * A4-L144, and the points A4-J69 to A4-J73 and the rest of A4-M13 found while its fixes were checked). A call by any of them was the blue
 * sheet of a call that is not read, whoever received.
 */
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0x00000000000000000000000000000000000a77ac');
const SECOND = getAddress('0x000000000000000000000000000000000002b0b0');
const TOKEN = getAddress('0xc2132D05D31c914a87C6611C10748AEb04B58e8F');
const E18 = 10n ** 18n;

const enc = (sig: string, args: readonly unknown[]) => encodeFunctionData({ abi: parseAbi([`function ${sig}`] as never), args } as never) as Hex;
const read = (data: Hex, value = 0n, to: Address = TOKEN): Decoded => {
  const tx = { to, value, data };
  return withPayee(decodeTransaction(tx), tx, ME);
};
const red = (d: Decoded, payouts: object[]) => {
  expect(riskOf(d)).toBe('danger');
  expect(payoutsOf(d)).toEqual(payouts);
};
/** The sheet of a call that is not read, as before. */
const blue = (d: Decoded) => expect(d).toEqual({ kind: 'contract-call', to: d.kind === 'contract-call' ? d.to : '', value: 0n, selector: d.kind === 'contract-call' ? d.selector : '' });

describe('A4-M19: a token’s own other ways to be sent', () => {
  it('laid out as transfer is: a token send, with its receiver and its amount', () => {
    const WAYS: [string, unknown[]][] = [
      ['transfer(address,uint256,bytes)', [THIEF, E18, '0x']],
      ['transfer(address,uint256,bytes,string)', [THIEF, E18, '0x', 'x']],
      ['transferAndCall(address,uint256,bytes4,bytes)', [THIEF, E18, '0x00000000', '0x']],
      ['transferWithData(address,uint256,bytes)', [THIEF, E18, '0x']],
      ['transferWithReference(address,uint256,string)', [THIEF, E18, 'x']],
      ['transferByPartition(bytes32,address,uint256,bytes)', [zeroHash, THIEF, E18, '0x']],
    ];
    for (const [sig, args] of WAYS) {
      const data = enc(sig, args);
      // (Those that name a function of the receiver's have it called.)
      expect(read(data)).toEqual({ kind: 'send-token', token: TOKEN, to: THIEF, amount: E18, selector: data.slice(0, 10), ...(/bytes,string|bytes4/.test(sig) ? { withData: true } : null) });
      // With coin besides, it is said to be one, and red.
      expect(read(data, 1n)).toMatchObject({ kind: 'contract-call', tokenShaped: true });
    }
  });

  it('laid out as transferFrom is: a move out of a holding, red', () => {
    for (const [sig, args] of [
      ['transferFromWithData(address,address,uint256,bytes)', [ME, THIEF, E18, '0x']],
      ['transferFromWithReference(address,address,uint256,string)', [ME, THIEF, E18, 'x']],
      ['unsafeTransferFrom(address,address,uint256)', [ME, THIEF, E18]],
      ['transferByPartition(bytes32,address,address,uint256,bytes,bytes)', [zeroHash, ME, THIEF, E18, '0x', '0x']],
    ] as [string, unknown[]][]) {
      const data = enc(sig, args);
      const d = read(data);
      expect(d).toEqual({ kind: 'move', token: TOKEN, from: ME, to: THIEF, shape: 'transferFrom', amount: E18, items: [{ id: E18, amount: E18 }], selector: data.slice(0, 10) });
      expect(riskOf(d)).toBe('danger');
    }
    expect(read(enc('transferFrom(address,address,uint256,uint256)', [ME, THIEF, 7n, 3n]))).toEqual({ kind: 'move', token: TOKEN, from: ME, to: THIEF, shape: 'multi', amount: 3n, items: [{ id: 7n, amount: 3n }], selector: '0xfe99049a' });
  });

  it.each([
    ['transferShares(address,uint256)', (to: Address) => [to, 5n * E18], {}],
    ['transferSharesFrom(address,address,uint256)', (to: Address) => [ME, to, 5n * E18], {}],
    ['transferAll(address)', (to: Address) => [to], {}],
    ['transferAllFrom(address,address)', (to: Address) => [ME, to], {}],
    ['withdrawTo(address,uint256)', (to: Address) => [to, E18], { takes: [{ token: TOKEN, amount: E18 }] }],
    ['Swapout(uint256,address)', (to: Address) => [E18, to], { takes: [{ token: TOKEN, amount: E18 }] }],
    ['downgradeTo(address,uint256)', (to: Address) => [to, E18], { takes: [{ token: TOKEN, amount: E18 }] }],
    // Reserve's tokens, taken apart (A4-J153).
    ['redeemTo(address,uint256)', (to: Address) => [to, E18], { takes: [{ token: TOKEN, amount: E18 }] }],
    ['redeemCustom(address,uint256,uint48[],uint192[],address[],uint256[])', (to: Address) => [to, E18, [1], [E18], [SECOND], [0n]], { takes: [{ token: TOKEN, amount: E18 }] }],
    ['redeem(uint256,address,address[],uint256[])', (to: Address) => [E18, to, [SECOND], [0n]], { takes: [{ token: TOKEN, amount: E18 }] }],
    ['transfer(address,uint256,uint256)', (to: Address) => [to, 7n, 3n], { nfts: [{ token: TOKEN, id: 7n, amount: 3n }] }],
    ['transferFrom(uint256,address,uint256)', (to: Address) => [7n, to, E18], {}],
    ['transferPunk(address,uint256)', (to: Address) => [to, 7n], { nfts: [{ token: TOKEN, id: 7n, amount: 1n }] }],
    ['batchTransfer(address,uint256[])', (to: Address) => [to, [3n, 9n]], { nfts: [{ token: TOKEN, id: 3n, amount: 1n }, { token: TOKEN, id: 9n, amount: 1n }] }],
    ['transferQuad(address,address,uint256,uint256,uint256,bytes)', (to: Address) => [ME, to, 6n, 12n, 18n, '0x'], {}],
    ['batchTransferQuad(address,address,uint256[],uint256[],uint256[],bytes)', (to: Address) => [ME, to, [6n], [12n], [18n], '0x'], {}],
    ['transferLand(int256,int256,address)', (to: Address) => [-5n, 7n, to], {}],
    ['transferManyLand(int256[],int256[],address)', (to: Address) => [[-5n, 1n], [7n, 2n], to], {}],
    ['transferLand(uint256,uint256,address)', (to: Address) => [4n, 7n, to], {}],
    ['transferManyLands(uint256,uint256[],address)', (to: Address) => [4n, [7n, 8n], to], {}],
    ['sendTokens(uint16,bytes,uint256,address,bytes)', (to: Address) => [110, to, E18, zeroAddress, '0x'], { takes: [{ token: TOKEN, amount: E18 }] }],
  ] as [string, (to: Address) => unknown[], object][])('%s: red to someone else, as before to the owner', (sig, args, what) => {
    red(read(enc(sig, args(THIEF))), [{ payee: THIEF, ...what }]);
    blue(read(enc(sig, args(ME))));
    // Told by its first four bytes in any case of their letters, and in a multicall.
    red(read(enc(sig, args(THIEF)).replace(/^0x.{8}/, (s) => `0x${s.slice(2).toUpperCase()}`) as Hex), [{ payee: THIEF, ...what }]);
    red(read(enc('multicall(bytes[])', [[enc(sig, args(ME)), enc(sig, args(THIEF))]])), [{ payee: THIEF, ...what }]);
  });

  it('to several at once: each of them, with what goes to them', () => {
    for (const name of ['multiTransfer', 'batchTransfer', 'bulkTransfer', 'transferMany', 'transferBatched', 'multisend']) {
      const f = `${name}(address[],uint256[])`;
      red(read(enc(f, [[THIEF, ME, SECOND, THIEF], [5n, 7n, 3n, 1n]])), [
        { payee: THIEF, takes: [{ token: TOKEN, amount: 6n }] },
        { payee: SECOND, takes: [{ token: TOKEN, amount: 3n }] },
      ]);
      blue(read(enc(f, [[ME], [7n]])));
      expect(payoutsOf(read(enc(f, [[THIEF], [7n]]).replace(/^0x.{8}/, (s) => `0x${s.slice(2).toUpperCase()}`) as Hex))).toHaveLength(1);
    }
    red(read(enc('multiTransfer(address[],uint256)', [[THIEF, SECOND], 5n])), [THIEF, SECOND].map((payee) => ({ payee, takes: [{ token: TOKEN, amount: 5n }] })));
    // With coin along, it is the coin that they are sent, and no token (A4-J90).
    const coin = read(enc('multisend(address[],uint256[])', [[THIEF, ME, SECOND], [5n, 7n, 3n]]), 15n);
    red(coin, [THIEF, SECOND].map((payee) => ({ payee, takes: [] })));
    expect(coin).not.toHaveProperty('noCoin');
    // More than a sheet names, and a list that cannot be read.
    const five = [1, 2, 3, 4, 5].map((n) => getAddress(`0x${String(n).repeat(40)}`));
    expect(read(enc('multiTransfer(address[],uint256[])', [five, five.map(() => 1n)]))).toMatchObject({ redFlag: 'unreadable' });
    expect(read(enc('multiTransfer(address[],uint256[])', [[THIEF], [1n]]).slice(0, 140) as Hex)).toMatchObject({ redFlag: 'unreadable' });
  });

  it('the coin wrapped for someone else (Arbitrum’s WETH)', () => {
    red(read(enc('depositTo(address)', [THIEF]), E18), [{ payee: THIEF, takes: [] }]);
    expect(read(enc('depositTo(address)', [THIEF]), E18)).not.toHaveProperty('noCoin');
    expect(riskOf(read(enc('depositTo(address)', [ME]), E18))).toBe('caution');
  });

  it('A4-L143: a collection’s own moves of several NFTs: red, each by its number', () => {
    for (const [sig, tail] of [
      ['safeBatchTransferFrom(address,address,uint256[])', []],
      ['safeBatchTransferFrom(address,address,uint256[],bytes)', ['0x']],
      ['batchTransferFrom(address,address,uint256[])', []],
      ['batchTransferFrom(address,address,uint256[],bytes)', ['0x']],
      ['safeTransferManyFrom(address,address,uint256[])', []],
      ['safeTransferManyFrom(address,address,uint256[],bytes)', ['0x']],
    ] as [string, unknown[]][]) {
      const of = (ids: bigint[]) => enc(sig, [ME, THIEF, ids, ...tail]);
      const d = read(of([3n, 9n]));
      expect(d).toEqual({ kind: 'move', token: TOKEN, from: ME, to: THIEF, shape: 'multi', amount: 1n, items: [{ id: 3n, amount: 1n }, { id: 9n, amount: 1n }], selector: of([3n]).slice(0, 10) });
      expect(riskOf(d)).toBe('danger');
      expect(read(of([3n]))).toMatchObject({ kind: 'move', shape: 'nft', amount: 3n, items: [{ id: 3n, amount: 1n }] });
      expect(read(of([3n]).replace(/^0x.{8}/, (s) => `0x${s.slice(2).toUpperCase()}`) as Hex)).toMatchObject({ kind: 'move', to: THIEF });
      for (const bad of [of([]), of(Array.from({ length: 101 }, (_, i) => BigInt(i))), of([3n, 9n]).slice(0, 200) as Hex]) expect(read(bad)).toMatchObject({ kind: 'contract-call', redFlag: 'unreadable' });
      expect(read(of([3n]), 1n)).toMatchObject({ kind: 'contract-call', tokenShaped: true });
    }
  });

  it('A4-J93: the shares of a pool in steps of a price (PancakeSwap’s, LFJ’s): a move, and a right to move all of them', () => {
    const data = enc('batchTransferFrom(address,address,uint256[],uint256[])', [ME, THIEF, [7n, 8n], [E18, 3n]]);
    const items = [{ id: 7n, amount: E18 }, { id: 8n, amount: 3n }];
    expect(read(data)).toEqual({ kind: 'move', token: TOKEN, from: ME, to: THIEF, shape: 'multi', amount: E18, items, selector: '0x17fad7fc' });
    expect(riskOf(read(data))).toBe('danger');
    expect(read(data, 1n)).toMatchObject({ kind: 'contract-call', tokenShaped: true });
    expect(read(enc('batchTransferFrom(address,address,uint256[],uint256[])', [ME, THIEF, [7n], []]))).toMatchObject({ redFlag: 'unreadable' });
    // ERC-1155's own is as it was, with no number of its function.
    expect(read(enc('safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)', [ME, THIEF, [7n, 8n], [E18, 3n], '0x']))).toEqual({ kind: 'move', token: TOKEN, from: ME, to: THIEF, shape: 'multi', amount: E18, items });
    // LFJ's older pools have other forms: several without bytes after them, and one alone (A4-J108).
    const older = enc('safeBatchTransferFrom(address,address,uint256[],uint256[])', [ME, THIEF, [7n, 8n], [E18, 3n]]);
    expect(read(older)).toEqual({ kind: 'move', token: TOKEN, from: ME, to: THIEF, shape: 'multi', amount: E18, items, selector: '0xfba0ee64' });
    const one = enc('safeTransferFrom(address,address,uint256,uint256)', [ME, THIEF, 7n, E18]);
    expect(read(one)).toEqual({ kind: 'move', token: TOKEN, from: ME, to: THIEF, shape: 'multi', amount: E18, items: [items[0]], selector: '0x0febdd49' });
    expect(read(one, 1n)).toMatchObject({ kind: 'contract-call', tokenShaped: true });
    const all = (yes: boolean) => enc('approveForAll(address,bool)', [THIEF, yes]);
    expect(read(all(true))).toEqual({ kind: 'approve-all', collection: TOKEN, operator: THIEF, approved: true });
    expect(allowanceWithCoin({ to: TOKEN, value: 1n, data: all(true) })).toBe(true);
    blue(read(all(false)));
  });

  it('CryptoPunks: an offer to one address is theirs to take; one to anybody, and a bid taken, are orders', () => {
    const f = 'offerPunkForSaleToAddress(uint256,uint256,address)';
    const punk = { nfts: [{ token: TOKEN, id: 7n, amount: 1n }] };
    red(read(enc(f, [7n, 0n, THIEF])), [{ payee: THIEF, ...punk }]);
    red(read(enc(f, [7n, 1n, THIEF])), [{ payee: THIEF, ...punk, sold: [] }]);
    for (const name of ['offerPunkForSale', 'acceptBidForPunk']) {
      const d = read(enc(`${name}(uint256,uint256)`, [7n, 0n]));
      expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'order' });
      expect(riskOf(d)).toBe('danger');
    }
  });
});

describe('A4-L144: a token’s own other forms of an allowance', () => {
  it.each([
    ['approve(address)', (to: Address) => [to], maxUint256, 'other'],
    ['approveMax(address)', (to: Address) => [to], maxUint256, 'other'],
    ['setOperator(address,bool)', (to: Address) => [to, true], maxUint256, 'operator'],
    ['authorizeOperatorByPartition(bytes32,address)', (to: Address) => [zeroHash, to], maxUint256, 'operator'],
    ['approve(address,uint256,uint256)', (to: Address) => [to, 7n, E18], E18, 'other'],
    ['approve(uint256,address,uint256)', (to: Address) => [7n, to, E18], E18, 'other'],
    ['approveFor(address,address,uint256)', (to: Address) => [ME, to, E18], E18, 'other'],
    ['addAllowanceIfNeeded(address,address,uint256)', (to: Address) => [ME, to, E18], E18, 'other'],
    ['approveByPartition(bytes32,address,uint256)', (to: Address) => [zeroHash, to, E18], E18, 'other'],
    ['paidCall(address,uint256,bytes)', (to: Address) => [to, E18, '0x'], E18, 'and-call'],
    ['approveAndCallWithSender(address,uint256,bytes4,bytes)', (to: Address) => [to, E18, '0x00000000', '0x'], E18, 'and-call'],
  ] as [string, (to: Address) => unknown[], bigint, string][])('%s is read as an allowance: who, and how much', (sig, args, amount, form) => {
    const data = enc(sig, args(THIEF));
    const unlimited = amount === maxUint256;
    const d = read(data);
    expect(d).toEqual({ kind: 'approve', token: TOKEN, spender: THIEF, amount, unlimited, form, selector: data.slice(0, 10), ...(/bytes4/.test(sig) ? { withData: true } : null) });
    expect(riskOf(d)).toBe(unlimited ? 'danger' : riskOf(read(enc('approve(address,uint256)', [THIEF, amount]))));
    // With coin it is refused before a sheet, as any allowance (D42).
    expect(allowanceWithCoin({ to: TOKEN, value: 1n, data })).toBe(true);
    if (!unlimited) expect(read(enc(sig, args(THIEF).map((x) => (x === E18 ? maxUint256 : x))))).toMatchObject({ kind: 'approve', unlimited: true });
  });

  it('one that adds to what is allowed says so; one that takes the right back is the call it was', () => {
    expect(read(enc('increaseAllowanceByPartition(bytes32,address,uint256)', [zeroHash, THIEF, E18]))).toMatchObject({ kind: 'approve', spender: THIEF, amount: E18, increase: true, form: 'other' });
    const all = enc('setApprovalForAllFor(address,address,bool)', [ME, THIEF, true]);
    expect(read(all)).toEqual({ kind: 'approve-all', collection: TOKEN, operator: THIEF, approved: true });
    expect(allowanceWithCoin({ to: TOKEN, value: 1n, data: all })).toBe(true);
    for (const back of [enc('setOperator(address,bool)', [THIEF, false]), enc('setApprovalForAllFor(address,address,bool)', [ME, THIEF, false])]) {
      blue(read(back));
      expect(allowanceWithCoin({ to: TOKEN, value: 1n, data: back })).toBe(false);
    }
  });
});

describe('the rest of A4-M13: other large services', () => {
  const SERVICES: [string, (to: Address) => unknown[], object?][] = [
    ...[2, 3, 4].flatMap((n): [string, (to: Address) => unknown[]][] => {
      const least = Array.from({ length: n }, () => 1n);
      return [
        [`remove_liquidity(uint256,uint256[${n}],address)`, (to) => [E18, least, to]],
        [`remove_liquidity(uint256,uint256[${n}],address,bool)`, (to) => [E18, least, to, true]],
        [`remove_liquidity(uint256,uint256[${n}],bool,address)`, (to) => [E18, least, true, to]],
        [`remove_liquidity(uint256,uint256[${n}],bool,address,bool)`, (to) => [E18, least, true, to, true]],
        [`remove_liquidity_imbalance(uint256[${n}],uint256,address)`, (to) => [least, E18, to]],
      ];
    }),
    ['remove_liquidity(uint256,uint256[],address)', (to) => [E18, [1n, 1n], to]],
    ['remove_liquidity(uint256,uint256[],address,bool)', (to) => [E18, [1n, 1n], to, true]],
    ['remove_liquidity_imbalance(uint256[],uint256,address)', (to) => [[1n, 1n], E18, to]],
    ['remove_liquidity_one_coin(uint256,int128,uint256,address)', (to) => [E18, 1n, 0n, to]],
    ['remove_liquidity_one_coin(uint256,uint256,uint256,address)', (to) => [E18, 1n, 0n, to]],
    ['remove_liquidity_one_coin(uint256,uint256,uint256,bool,address)', (to) => [E18, 1n, 0n, true, to]],
    ['exitPool(bytes32,address,address,(address[],uint256[],bytes,bool))', (to) => [zeroHash, ME, to, [[TOKEN], [1n], '0x', false]]],
    ['operate(uint256,int256,int256,address)', (to) => [7n, -E18, 0n, to]],
    // Fluid's vaults with a pair of tokens, and its vault of the coin (A4-J85).
    ...['operate', 'operatePerfect'].flatMap((f): [string, (to: Address) => unknown[]][] => [
      [`${f}(uint256,int256,int256,int256,int256,address)`, (to) => [7n, -E18, -E18, -9n, 0n, to]],
      [`${f}(uint256,int256,int256,int256,int256,int256,int256,address)`, (to) => [7n, -E18, -E18, -9n, 0n, 0n, 0n, to]],
    ]),
    ['withdrawNative(uint256,address,address)', (to) => [E18, to, ME]],
    ['withdrawNative(uint256,address,address,uint256)', (to) => [E18, to, ME, 1n]],
    ['redeemNative(uint256,address,address)', (to) => [E18, to, ME], { shares: E18 }],
    ['redeemNative(uint256,address,address,uint256)', (to) => [E18, to, ME, 1n], { shares: E18 }],
    // Aave's older rewards (A4-J89).
    ['claimRewards(address[],uint256,address)', (to) => [[TOKEN], E18, to]],
    ['claimRewardsAndStake(address,uint256)', (to) => [to, E18]],
    ['withdrawAndHarvest(uint256,uint256,address)', (to) => [7n, E18, to]],
    ['redeem(address,uint256,address,uint256,bool)', (to) => [to, E18, TOKEN, 0n, false]],
    ['withdrawExpiredLocksTo(address)', (to) => [to]],
    ['signalTransfer(address)', (to) => [to]],
    ['claimRewards(address[],uint256,address,address)', (to) => [[TOKEN], E18, to, TOKEN]],
    ['claimAllRewards(address[],address)', (to) => [[TOKEN], to]],
    ['claimTo(address,address,address,bool)', (to) => [TOKEN, ME, to, true]],
  ];
  // (Each row whole: jest takes a parameter too many for a `done` to wait for.)
  it.each(SERVICES.map(([sig, args, what]) => [sig, args, what ?? {}] as const))('%s: red to someone else, as before to the owner', (sig, args, what) => {
    red(read(enc(sig, args(THIEF)), 0n, SECOND), [{ payee: THIEF, ...what }]);
    blue(read(enc(sig, args(ME)), 0n, SECOND));
  });
  it.each([
    ['withdraw(uint256,address)', (to: Address) => [E18, to], ['asset', 'token', 'underlying', 'nonfungiblePositionManager']],
    ['withdraw(uint256,address,uint256)', (to: Address) => [E18, to, 1n], ['token']],
    ['swapOut(address,uint256,address)', (to: Address) => [SECOND, E18, to], ['treasury']],
    ['harvest(uint256,address)', (to: Address) => [7n, to], ['nonfungiblePositionManager', 'SUSHI']],
    ['withdraw(uint256,uint256,address)', (to: Address) => [7n, E18, to], ['SUSHI']],
    ['emergencyWithdraw(uint256,address)', (to: Address) => [7n, to], ['SUSHI']],
    ['unstake(address)', (to: Address) => [to], ['asset']],
    ['claimRewards(address,uint256)', (to: Address) => [to, E18], ['STAKED_TOKEN']],
  ] as [string, (to: Address) => unknown[], string[]][])('%s: a name so plain that the chain is asked what the contract is', (sig, args, asked) => {
    const tx = (to: Address) => ({ to: SECOND, value: 0n, data: enc(sig, args(to)) });
    const d = read(tx(THIEF).data, 0n, SECOND);
    blue(d);
    const checks = payeesToCheck(d, tx(THIEF), ME)!;
    expect(checks).toEqual(asked.map((is) => ({ payee: THIEF, is })));
    red(withCheckedPayee(d, checks[0]), [{ payee: THIEF }]);
    // Renzo's queue: its withdraw names the token to be paid in. No answer: as it was read.
    blue(withCheckedPayee(d, null));
    expect(payeesToCheck(read(tx(ME).data, 0n, SECOND), tx(ME), ME)).toBeNull();
  });
  it('A4-J154, A4-J172: LBTC burnt for bitcoin: the place it is paid to is said as the bitcoin address it is; one that is none, as it stands', () => {
    for (const [script, payee] of [
      ['0x0014751e76e8199196d454941c45d1b3a323f1433bd6', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'],
      ['0x512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'],
      [`0x76a914${'ab'.repeat(20)}88ac`, `0x76a914${'ab'.repeat(20)}88ac`],
    ] as [Hex, string][]) {
      const d = read(enc('redeemForBtc(bytes,uint256)', [script, E18]));
      expect(d).toMatchObject({ redFlag: 'payee', payee, far: script === payee ? 'raw' : 'shown' });
      expect(riskOf(d)).toBe('danger');
      expect(payoutsOf(d)).toEqual([{ payee, far: script === payee ? 'raw' : 'shown', takes: [{ token: TOKEN, amount: E18 }] }]);
    }
    // Nor are the owner's own twenty bytes an address of theirs there.
    expect(read(enc('redeemForBtc(bytes,uint256)', [ME, E18]))).toMatchObject({ redFlag: 'payee', payee: ME.toLowerCase(), far: 'raw' });
    // The same bytes in a bridge to another network stand for themselves.
    const bridged = read(enc('interchainTransfer(string,bytes,uint256,bytes)', ['network', `0x0014${'ab'.repeat(20)}`, E18, '0x']));
    expect(bridged).toMatchObject({ redFlag: 'payee', payee: `0x0014${'ab'.repeat(20)}` });
  });
  it('A4-J109: the coin put into Fluid’s vaults for someone else: a plain name, asked of the chain; the coin is theirs', () => {
    for (const [sig, args] of [
      ['depositNative(address)', (to: Address) => [to]],
      ['depositNative(address,uint256)', (to: Address) => [to, 1n]],
      ['mintNative(uint256,address)', (to: Address) => [E18, to]],
      ['mintNative(uint256,address,uint256)', (to: Address) => [E18, to, 1n]],
    ] as [string, (to: Address) => unknown[]][]) {
      const tx = (to: Address) => ({ to: SECOND, value: 5n, data: enc(sig, args(to)) });
      const d = read(tx(THIEF).data, 5n, SECOND);
      expect(riskOf(d)).toBe('caution');
      expect(payeesToCheck(d, tx(THIEF), ME)).toEqual([{ payee: THIEF, is: 'asset', coin: true }]);
      expect(withCheckedPayee(d, { payee: THIEF, is: 'asset', coin: true })).toEqual({ kind: 'contract-call', to: SECOND, value: 5n, selector: tx(ME).data.slice(0, 10), redFlag: 'payee', payee: THIEF });
      expect(payeesToCheck(read(tx(ME).data, 5n, SECOND), tx(ME), ME)).toBeNull();
      const both = { to: SECOND, value: 5n, data: enc('multicall(bytes[])', [[tx(THIEF).data]]) };
      expect(payeesToCheck(withPayee(decodeTransaction(both), both, ME), both, ME)).toEqual([{ payee: THIEF, is: 'asset', coin: true }]);
    }
  });
  it('Fluid: no address is the caller', () => {
    blue(read(enc('operate(uint256,int256,int256,address)', [7n, -E18, 0n, zeroAddress])));
    blue(read(enc('operatePerfect(uint256,int256,int256,int256,int256,address)', [7n, -E18, -E18, -9n, 0n, zeroAddress])));
  });
  it('A4-J88: several calls at once by BoringSolidity’s batch, as Sushi’s farms have it, are read as a multicall’s', () => {
    const out = (to: Address) => enc('withdrawAndHarvest(uint256,uint256,address)', [7n, E18, to]);
    const both = (...list: Hex[]) => read(enc('batch(bytes[],bool)', [list, true]), 0n, SECOND);
    red(both(out(ME), out(THIEF)), [{ payee: THIEF }]);
    expect(both(out(ME), out(THIEF))).toMatchObject({ kind: 'batch', selector: '0xd2423b51', calls: [{}, {}] });
    expect(riskOf(both(out(ME), out(ME)))).toBe('caution');
    // A token's own move or allowance in it is what it is alone.
    expect(both(enc('approve(address,uint256)', [THIEF, maxUint256]))).toMatchObject({ kind: 'batch', calls: [{ kind: 'approve', spender: THIEF, unlimited: true }] });
    // A plain name in it is asked of the chain.
    const plain = { to: SECOND, value: 0n, data: enc('batch(bytes[],bool)', [[enc('harvest(uint256,address)', [7n, THIEF])], false]) };
    expect(payeesToCheck(withPayee(decodeTransaction(plain), plain, ME), plain, ME)).toEqual([{ payee: THIEF, is: 'nonfungiblePositionManager' }, { payee: THIEF, is: 'SUSHI' }]);
    expect(read(`${enc('batch(bytes[],bool)', [[out(THIEF)], true]).slice(0, 200)}` as Hex, 0n, SECOND)).toMatchObject({ redFlag: 'unreadable' });
  });
});

describe('A4-J69 and A4-J70: liquidity at PancakeSwap', () => {
  const INFINITY = getAddress('0x55f4c8abA71A1e923edC303eb4fEfF14608cC226');
  const SELF = getAddress(`0x${'1'.padStart(40, '0')}`);
  const THIS = getAddress(`0x${'2'.padStart(40, '0')}`);
  const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
  const step = (id: number, types: string, args: unknown[]): [number, Hex] => [id, encodeAbiParameters(parseAbiParameters(types) as never, args as never)];
  const TAKE = (token: Address, to: Address) => step(0x0e, 'address, address, uint256', [token, to, 0n]);
  const PAIR = (to: Address) => step(0x11, 'address, address, address', [TOKEN, WETH, to]);
  const SWEEP = (token: Address, to: Address) => step(0x14, 'address, address', [token, to]);
  const UNWRAP = (n: bigint) => step(0x16, 'uint256', [n]);
  // Their own: taking liquidity out of a pool in steps of a price, whose words are not V4's.
  const REMOVE = step(0x1a, 'uint256, uint256', [32n, 1n]);
  const plan = (steps: [number, Hex][]) =>
    enc('modifyLiquidities(bytes,uint256)', [encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), [encodePacked(steps.map(() => 'uint8'), steps.map(([id]) => id) as never), steps.map(([, p]) => p)]), 9999999999n]);
  const at = (steps: [number, Hex][]) => read(plan(steps), 0n, INFINITY);
  const ALL = 1n << 255n;

  it('what a position gives out goes to whom the plan names', () => {
    for (const to of [THIEF]) {
      red(at([REMOVE, PAIR(to)]), [{ payee: to }]);
      red(at([REMOVE, TAKE(TOKEN, to), TAKE(WETH, ME)]), [{ payee: to }]);
      red(at([REMOVE, step(0x10, 'address, address, uint256', [TOKEN, to, 5000n]), PAIR(SELF)]), [{ payee: to }]);
      red(at([REMOVE, PAIR(THIS), SWEEP(TOKEN, SELF), SWEEP(WETH, to)]), [{ payee: to }]);
      red(read(enc('multicall(bytes[])', [[plan([REMOVE, PAIR(ME)]), plan([REMOVE, PAIR(to)])]]), 0n, INFINITY), [{ payee: to }]);
    }
    for (const mine of [ME, SELF]) blue(at([REMOVE, PAIR(mine)]));
  });
  it('what is left on the contract is whoever’s comes first', () => {
    red(at([REMOVE, PAIR(THIS), SWEEP(TOKEN, SELF)]), [{ payee: INFINITY }]);
    red(at([REMOVE, PAIR(INFINITY)]), [{ payee: INFINITY }]);
    // The coin, unwrapped on the way: all of it, and sent on.
    blue(at([REMOVE, PAIR(THIS), UNWRAP(ALL), SWEEP(TOKEN, ME), SWEEP(zeroAddress, ME)]));
    red(at([REMOVE, PAIR(THIS), UNWRAP(1n), SWEEP(TOKEN, ME), SWEEP(zeroAddress, ME)]), [{ payee: INFINITY }]);
    red(at([REMOVE, PAIR(THIS), UNWRAP(ALL), SWEEP(TOKEN, ME)]), [{ payee: INFINITY }]);
  });
  describe('A4-J84: a position made, or added to, of what the plan takes out', () => {
    const POOLS = getAddress('0xa0ffb9c1ce1fe56963b0321b32e7a0302114058b');
    const KEY = '(address,address,address,address,uint24,bytes32)';
    const key = [TOKEN, WETH, zeroAddress, POOLS, 500, zeroHash];
    const MAX = 2n ** 128n - 1n;
    const BURN = step(0x03, 'uint256,uint128,uint128,bytes', [7n, 0n, 0n, '0x']);
    const MINT = (to: Address) => step(0x02, `${KEY},int24,int24,uint256,uint128,uint128,address,bytes`, [key, -100, 100, 5n, MAX, MAX, to, '0x']);
    const MADE = (to: Address) => step(0x05, `${KEY},int24,int24,uint128,uint128,address,bytes`, [key, -100, 100, MAX, MAX, to, '0x']);
    const CLOSE = [step(0x12, 'address', [TOKEN]), step(0x12, 'address', [WETH])];
    const BIN = (id: number, to: Address) =>
      id === 0x19
        ? step(id, `(${KEY},uint128,uint128,uint128,uint128,uint256,uint256,int256[],uint256[],uint256[],address,bytes)`, [[key, 1n, 1n, MAX, MAX, 8388608n, 1n, [0n], [E18], [E18], to, '0x']])
        : step(id, `(${KEY},uint128,uint128,uint256,uint256,int256[],uint256[],uint256[],address,bytes)`, [[key, MAX, MAX, 8388608n, 1n, [0n], [E18], [E18], to, '0x']]);

    it('someone else’s new position is a payout to them; the owner’s own is as before', () => {
      for (const make of [MINT, MADE]) {
        red(at([BURN, make(THIEF), ...CLOSE]), [{ payee: THIEF }]);
        red(at([BURN, make(THIS), ...CLOSE]), [{ payee: INFINITY }]);
        for (const mine of [ME, SELF]) blue(at([BURN, make(mine), ...CLOSE]));
      }
    });
    it('so in a pool in steps of a price, whose shares go to an address as it is written', () => {
      const REMOVE = step(0x1a, `(${KEY},uint128,uint128,uint256[],uint256[],address,bytes)`, [[key, 0n, 0n, [8388608n], [E18], ME, '0x']]);
      for (const id of [0x19, 0x1b]) {
        red(at([REMOVE, BIN(id, THIEF), ...CLOSE]), [{ payee: THIEF }]);
        blue(at([REMOVE, BIN(id, ME), ...CLOSE]));
        // 1 is no word for the caller there: the shares would be nobody's.
        red(at([REMOVE, BIN(id, SELF), ...CLOSE]), [{ payee: SELF }]);
        // The struct said to be at another place than by the book; and one cut short.
        const p = BIN(id, ME)[1];
        expect(at([REMOVE, [id, `0x${'40'.padStart(64, '0')}${p.slice(66)}`]])).toMatchObject({ redFlag: 'unreadable' });
        expect(at([REMOVE, [id, p.slice(0, 2 + 64 * 10) as Hex]])).toMatchObject({ redFlag: 'unreadable' });
      }
    });
    it('V4’s own words, at a V4 this app does not know', () => {
      const V4 = [TOKEN, WETH, 500, 10, zeroAddress];
      const K = '(address,address,uint24,int24,address)';
      for (const to of [THIEF, ME]) {
        for (const made of [step(0x02, `${K},int24,int24,uint256,uint128,uint128,address,bytes`, [V4, -100, 100, 5n, MAX, MAX, to, '0x']), step(0x05, `${K},int24,int24,uint128,uint128,address,bytes`, [V4, -100, 100, MAX, MAX, to, '0x'])]) {
          if (to === ME) blue(at([BURN, made, ...CLOSE]));
          else red(at([BURN, made, ...CLOSE]), [{ payee: THIEF }]);
        }
      }
    });
    it('a position added to: whose it is, is asked of the chain', () => {
      const MORE = (id: bigint) => step(0x04, 'uint256,uint128,uint128,bytes', [id, MAX, MAX, '0x']);
      const ADD = step(0x00, 'uint256,uint256,uint128,uint128,bytes', [98n, 5n, MAX, MAX, '0x']);
      const asked = (data: Hex) => {
        const tx = { to: INFINITY, value: 0n, data };
        const d = withPayee(decodeTransaction(tx), tx, ME);
        blue(d);
        return positionsToCheck(d, tx, ME);
      };
      const own = { via: INFINITY, router: false };
      expect(asked(plan([BURN, MORE(99n), ADD, ...CLOSE]))).toEqual([{ tokenId: 99n, ...own }, { tokenId: 98n, ...own }, { tokenId: 7n, ...own, pool: { ids: [7n, 99n, 98n] } }]);
      expect(asked(plan([BURN, ...CLOSE]))).toBeNull();
      expect(at([BURN, ...[1n, 2n, 3n, 4n, 5n].map(MORE), ...CLOSE])).toMatchObject({ redFlag: 'unreadable' });
    });
    it('what is owed given up (CLEAR_OR_TAKE): red as not read, unless nothing can be', () => {
      const CLEAR = (most: bigint) => step(0x13, 'address, uint256', [TOKEN, most]);
      expect(at([BURN, CLEAR(MAX), ...CLOSE])).toMatchObject({ redFlag: 'unreadable' });
      blue(at([BURN, CLEAR(0n), ...CLOSE]));
    });
  });
  it('A4-J86: the coin wrapped on the way, as PancakeSwap’s own interface does it, is sent on too', () => {
    const WRAP = (n: bigint) => step(0x15, 'uint256', [n]);
    const CLOSE = step(0x12, 'address', [TOKEN]);
    for (const [coin, wrapped] of [[zeroAddress, WETH], [zeroAddress, getAddress('0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c')]] as const) {
      blue(at([REMOVE, TAKE(coin, THIS), CLOSE, WRAP(ALL), SWEEP(wrapped, ME)]));
      red(at([REMOVE, TAKE(coin, THIS), CLOSE, WRAP(ALL), SWEEP(wrapped, THIEF)]), [{ payee: THIEF }]);
      red(at([REMOVE, TAKE(coin, THIS), CLOSE, WRAP(ALL)]), [{ payee: INFINITY }]);
      // A part of it wrapped: the rest is still there, until it is sent on.
      red(at([REMOVE, TAKE(coin, THIS), CLOSE, WRAP(1n), SWEEP(wrapped, ME)]), [{ payee: INFINITY }]);
      blue(at([REMOVE, TAKE(coin, THIS), CLOSE, WRAP(1n), SWEEP(wrapped, ME), SWEEP(coin, ME)]));
      blue(at([REMOVE, TAKE(wrapped, THIS), CLOSE, UNWRAP(ALL), SWEEP(coin, ME)]));
    }
  });
  it('a plan that cannot be read is red', () => {
    expect(read(`${plan([REMOVE, PAIR(THIEF)]).slice(0, 300)}` as Hex, 0n, INFINITY)).toMatchObject({ redFlag: 'unreadable' });
  });
  it('the farm’s collectTo: whom it names at its end, or in its first words', () => {
    const FARM = getAddress('0x556B9306565093C855AEA9AE92A594704c2Cd59e');
    const f = 'collectTo((uint256,address,uint128,uint128),address)';
    const go = (first: Address, last: Address) => read(enc(f, [[7n, first, 1n, 1n], last]), 0n, FARM);
    for (const first of [zeroAddress, FARM]) {
      red(go(first, THIEF), [{ payee: THIEF }]);
      blue(go(first, ME));
      blue(go(first, zeroAddress));
    }
    red(go(THIEF, ME), [{ payee: THIEF }]);
    blue(go(ME, THIEF));
  });
});

describe('A4-J71 to A4-J73: tokens’ own bridges', () => {
  const wide = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}` as Hex;
  const way = [zeroAddress, zeroAddress, '0x'];
  it.each([
    ['sendFrom(address,uint16,bytes32,uint256,uint256,(address,address,bytes))', '0x2cdf0b95', (to: Address) => [ME, 110, wide(to), E18, 0n, way], { takes: [{ token: TOKEN, amount: E18 }] }],
    ['sendAndCall(address,uint16,bytes32,uint256,uint256,bytes,uint64,(address,address,bytes))', '0x455ba27d', (to: Address) => [ME, 110, wide(to), E18, 0n, '0x', 0n, way], { takes: [{ token: TOKEN, amount: E18 }] }],
    ['interchainTransfer(bytes32,string,bytes,uint256)', '0xe24a240b', (to: Address) => [zeroHash, 'x', to, E18], {}],
    ['callContractWithInterchainToken(bytes32,string,bytes,uint256,bytes)', '0x95109d5c', (to: Address) => [zeroHash, 'x', to, E18, '0x'], {}],
  ] as [string, string, (to: Address) => unknown[], object][])('%s', (sig, selector, args, what) => {
    expect(toFunctionSelector(`function ${sig}`)).toBe(selector);
    red(read(enc(sig, args(THIEF))), [{ payee: THIEF, ...what }]);
    blue(read(enc(sig, args(ME))));
  });
  it('J72: the messenger’s coin goes to whom the message names; a message without coin is as before', () => {
    const f = 'sendMessage(address,bytes,uint32)';
    red(read(enc(f, [THIEF, '0x', 200000]), E18), [{ payee: THIEF, takes: [] }]);
    blue(read(enc(f, [THIEF, '0x', 200000])));
  });
  it('J73: the owner’s own address, written out to 32 bytes where any length may stand, is not theirs', () => {
    const f = 'sendFrom(address,uint16,bytes,uint256,address,address,bytes)';
    const go = (to: Hex) => read(enc(f, [ME, 110, to, E18, ME, zeroAddress, '0x']));
    red(go(wide(ME)), [{ payee: wide(ME), takes: [{ token: TOKEN, amount: E18 }] }]);
    blue(go(ME));
  });
});
