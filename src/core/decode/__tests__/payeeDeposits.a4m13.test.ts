/**
 * A4-M13 (the security review of 2026-12-23): what is kept at Compound III, Morpho and Lido's queue, sent to someone
 * else by one call and with no allowance before it. A site asked for `withdrawTo(attacker, USDC, everything)`; it was
 * the blue sheet of an ordinary call, letter for letter the one of a withdrawal to the owner. The functions are those of
 * compound-finance/comet, morpho-org/morpho-blue and lidofinance/core's WithdrawalQueue, and each one's first four bytes
 * were found in the contracts on Ethereum (read 2026-12-23).
 */
import { encodeFunctionData, getAddress, maxUint256, parseAbi, zeroAddress, type Hex } from 'viem';

import { decodeTransaction, payoutsOf, riskOf } from '../decode';
import { withPayee } from '../payee';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const OTHER = getAddress('0x4444444444444444444444444444444444444444');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const COMET = getAddress('0xc3d688B66703497DAA19211EEdff47f25384cdc3');
const MORPHO = getAddress('0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb');
const LIDO = getAddress('0x889edC2eDab5f40e902b864aD4d7AdE8E412F9B1');
const R = `0x${'11'.repeat(32)}` as Hex;
const MAX = maxUint256;

const MARKET = '(address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) market';
const PERMIT = '(uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) permit';
const abi = parseAbi([
  'function withdrawTo(address to, address asset, uint256 amount)',
  'function withdrawFrom(address src, address to, address asset, uint256 amount)',
  'function transferAsset(address dst, address asset, uint256 amount)',
  'function transferAssetFrom(address src, address dst, address asset, uint256 amount)',
  'function supplyTo(address dst, address asset, uint256 amount)',
  'function supplyFrom(address from, address dst, address asset, uint256 amount)',
  `function supply(${MARKET}, uint256 assets, uint256 shares, address onBehalf, bytes data)`,
  `function withdraw(${MARKET}, uint256 assets, uint256 shares, address onBehalf, address receiver)`,
  `function borrow(${MARKET}, uint256 assets, uint256 shares, address onBehalf, address receiver)`,
  `function repay(${MARKET}, uint256 assets, uint256 shares, address onBehalf, bytes data)`,
  `function supplyCollateral(${MARKET}, uint256 assets, address onBehalf, bytes data)`,
  `function withdrawCollateral(${MARKET}, uint256 assets, address onBehalf, address receiver)`,
  'function requestWithdrawals(uint256[] amounts, address owner)',
  'function requestWithdrawalsWstETH(uint256[] amounts, address owner)',
  `function requestWithdrawalsWithPermit(uint256[] amounts, address owner, ${PERMIT})`,
  `function requestWithdrawalsWstETHWithPermit(uint256[] amounts, address owner, ${PERMIT})`,
  'function claimWithdrawalsTo(uint256[] requestIds, uint256[] hints, address recipient)',
  'function multicall(bytes[] data)',
]);
const enc = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;
// The market's other addresses are someone's too: only the receiver counts.
const market = { loanToken: USDC, collateralToken: WETH, oracle: OTHER, irm: OTHER, lltv: 860000000000000000n };
const permit = { value: 5n, deadline: 1n, v: 27, r: R, s: R };

type Row = [string, Hex, Hex, (who: Hex) => Hex, { token: Hex; amount: bigint } | null];
/** Each call: the contract, the first four bytes it must have, the call naming someone, and what it says it takes. */
const NAMING: Row[] = [
  ['withdrawTo', COMET, '0xc3b35a7e', (who) => enc('withdrawTo', [who, USDC, MAX]), { token: USDC, amount: MAX }],
  ['withdrawFrom', COMET, '0x26441318', (who) => enc('withdrawFrom', [ME, who, USDC, 7n]), { token: USDC, amount: 7n }],
  ['transferAsset', COMET, '0x439e2e45', (who) => enc('transferAsset', [who, WETH, 7n]), { token: WETH, amount: 7n }],
  ['transferAssetFrom', COMET, '0xc1ee2c18', (who) => enc('transferAssetFrom', [ME, who, WETH, 7n]), { token: WETH, amount: 7n }],
  ['supplyTo', COMET, '0x4232cd63', (who) => enc('supplyTo', [who, USDC, 7n]), { token: USDC, amount: 7n }],
  ['supplyFrom', COMET, '0x90323177', (who) => enc('supplyFrom', [ME, who, USDC, 7n]), { token: USDC, amount: 7n }],
  ['supply', MORPHO, '0xa99aad89', (who) => enc('supply', [market, 7n, 0n, who, '0x']), { token: USDC, amount: 7n }],
  ['withdraw', MORPHO, '0x5c2bea49', (who) => enc('withdraw', [market, 7n, 0n, ME, who]), { token: USDC, amount: 7n }],
  ['withdraw, in shares', MORPHO, '0x5c2bea49', (who) => enc('withdraw', [market, 0n, 7n, ME, who]), null],
  ['borrow', MORPHO, '0x50d8cd4b', (who) => enc('borrow', [market, 7n, 0n, ME, who]), { token: USDC, amount: 7n }],
  ['repay', MORPHO, '0x20b76e81', (who) => enc('repay', [market, 7n, 0n, who, '0x']), { token: USDC, amount: 7n }],
  ['supplyCollateral', MORPHO, '0x238d6579', (who) => enc('supplyCollateral', [market, 7n, who, '0x']), { token: WETH, amount: 7n }],
  ['withdrawCollateral', MORPHO, '0x8720316d', (who) => enc('withdrawCollateral', [market, 7n, ME, who]), { token: WETH, amount: 7n }],
  ['requestWithdrawals', LIDO, '0xd6681042', (who) => enc('requestWithdrawals', [[5n, 6n], who]), null],
  ['requestWithdrawalsWstETH', LIDO, '0x19aa6257', (who) => enc('requestWithdrawalsWstETH', [[5n], who]), null],
  ['requestWithdrawalsWithPermit', LIDO, '0xacf41e4d', (who) => enc('requestWithdrawalsWithPermit', [[5n], who, permit]), null],
  ['requestWithdrawalsWstETHWithPermit', LIDO, '0x7951b76f', (who) => enc('requestWithdrawalsWstETHWithPermit', [[5n], who, permit]), null],
  ['claimWithdrawalsTo', LIDO, '0x5e7eead9', (who) => enc('claimWithdrawalsTo', [[1n, 2n], [3n, 4n], who]), null],
];
const plain = (data: Hex, to: Hex) => decodeTransaction({ to, value: 0n, data });
const read = (data: Hex, to: Hex, value = 0n) => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);

describe('A4-M13: deposits at Compound III, Morpho and Lido', () => {
  it.each(NAMING)('%s to someone else: red, that address named, with what it takes when it says so', (_name, to, selector, build, takes) => {
    const data = build(THIEF);
    expect(data.slice(0, 10)).toBe(selector);
    expect(riskOf(plain(data, to))).toBe('caution');
    const d = read(data, to);
    expect(d).toEqual({ kind: 'contract-call', to, value: 0n, selector, redFlag: 'payee', payee: THIEF, ...(takes ? { takes: [takes] } : null) });
    expect(riskOf(d)).toBe('danger');
    // Whatever the contract: others have copied these.
    expect(read(data, OTHER)).toMatchObject({ redFlag: 'payee', payee: THIEF });
  });

  it.each(NAMING)('%s to the owner: as it was read', (_name, to, _selector, build) => {
    const data = build(ME);
    expect(read(data, to)).toEqual(plain(data, to));
    expect(riskOf(read(data, to))).toBe('caution');
  });

  it.each(NAMING)('%s not laid out by the book is read all the same: a dirty address word, bytes at the end, capitals', (_name, to, _selector, build) => {
    const data = build(THIEF);
    const at = data.toLowerCase().indexOf(THIEF.slice(2).toLowerCase());
    const dirty = `${data.slice(0, at - 24)}${'ff'.repeat(12)}${data.slice(at)}` as Hex;
    for (const odd of [dirty, `${data}deadbeef` as Hex, `0x${data.slice(2).toUpperCase()}` as Hex]) expect(read(odd, to)).toMatchObject({ redFlag: 'payee', payee: THIEF });
  });

  it("no address: the caller's own for Lido's requests, and someone else's (nobody's) for the others", () => {
    for (const [name, to, , build] of NAMING) {
      const data = build(zeroAddress);
      if (name.startsWith('requestWithdrawals')) expect(read(data, to)).toEqual(plain(data, to));
      else expect(read(data, to)).toMatchObject({ redFlag: 'payee', payee: zeroAddress });
    }
  });

  it('in a multicall: everyone who receives is named', () => {
    const [comet, morpho] = [NAMING[0][3](THIEF), NAMING[12][3](OTHER)];
    expect(read(enc('multicall', [[NAMING[0][3](ME), comet, morpho]]), OTHER)).toMatchObject({ kind: 'batch', redFlag: 'payee', payees: [{ payee: THIEF }, { payee: OTHER }] });
    const own = enc('multicall', [[NAMING[0][3](ME), NAMING[12][3](ME)]]);
    expect(read(own, OTHER)).toEqual(plain(own, OTHER));
  });

  it('coin sent along is not the receiver\'s: none of these calls takes any', () => {
    expect(read(NAMING[0][3](THIEF), COMET, 5n)).toMatchObject({ redFlag: 'payee', payee: THIEF, noCoin: true });
  });
});

/**
 * Arbitrum One's inbox on Ethereum (its source read on 2026-12-25, exact match at Sourcify): a ticket's coin arrives there
 * for whom it names. It was blue and named nobody, while the OP Stack's deposit for somebody else is red.
 */
describe('a ticket of Arbitrum: who gets the coin there', () => {
  const INBOX = getAddress('0x4Dbd4fc535Ac27206064B68FfCf827b0A60BAB3f');
  const inbox = parseAbi([
    'function createRetryableTicket(address to, uint256 value, uint256 fee, address rest, address back, uint256 gas, uint256 price, bytes data) payable',
    'function unsafeCreateRetryableTicket(address to, uint256 value, uint256 fee, address rest, address back, uint256 gas, uint256 price, bytes data) payable',
    'function createRetryableTicketNoRefundAliasRewrite(address to, uint256 value, uint256 fee, address rest, address back, uint256 gas, uint256 price, bytes data) payable',
    'function sendL1FundedUnsignedTransaction(uint256 gas, uint256 price, uint256 nonce, address to, bytes data) payable',
    'function sendL1FundedContractTransaction(uint256 gas, uint256 price, address to, bytes data) payable',
    'function depositEth() payable',
  ]);
  const at = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi: inbox, functionName, args } as never) as Hex;
  const ETHER = 10n ** 18n;
  const ticket = (to: Hex, value: bigint, rest: Hex, back: Hex, form = 'createRetryableTicket') => at(form, [to, value, ETHER / 1000n, rest, back, 100000n, 100000000n, '0x']);
  const read = (data: Hex, value = ETHER + ETHER / 100n) => withPayee(decodeTransaction({ to: INBOX, data, value }), { to: INBOX, data, value }, ME);
  const paid = (data: Hex, value?: bigint) => {
    const d = read(data, value);
    return d.kind === 'contract-call' && d.redFlag === 'payee' ? payoutsOf(d).map((x) => x.payee) : [];
  };
  it('the first four bytes are those of the contract', () => {
    expect([ticket(ME, 0n, ME, ME), ticket(ME, 0n, ME, ME, 'unsafeCreateRetryableTicket'), at('depositEth', [])].map((x) => x.slice(0, 10))).toEqual(['0x679b6ded', '0x6e6e8a6a', '0x439370b1']);
  });
  it.each(['createRetryableTicket', 'unsafeCreateRetryableTicket', 'createRetryableTicketNoRefundAliasRewrite'])('%s for somebody else: red, and named', (form) => {
    expect(paid(ticket(THIEF, ETHER, ME, ME, form))).toEqual([THIEF]);
    expect(riskOf(read(ticket(THIEF, ETHER, ME, ME, form)))).toBe('danger');
    // Who gets what is over, and who may call it off and have the coin back.
    expect(paid(ticket(ME, ETHER, THIEF, ME, form))).toEqual([THIEF]);
    expect(paid(ticket(ME, ETHER, ME, THIEF, form))).toEqual([THIEF]);
    // All three, each once.
    expect(paid(ticket(THIEF, ETHER, OTHER, THIEF, form))).toEqual([THIEF, OTHER]);
    // A message to a contract, whose own coin is none: only what is over is anybody's.
    expect(paid(ticket(OTHER, 0n, THIEF, OTHER, form), ETHER / 100n)).toEqual([THIEF]);
  });
  it('all of the coin sent along, by its two other calls', () => {
    expect(paid(at('sendL1FundedUnsignedTransaction', [1n, 1n, 0n, THIEF, '0x']), ETHER)).toEqual([THIEF]);
    expect(paid(at('sendL1FundedContractTransaction', [1n, 1n, THIEF, '0x']), ETHER)).toEqual([THIEF]);
  });
  it('for the owner, or with no coin: as it was read', () => {
    for (const [data, value] of [[ticket(ME, ETHER, ME, ME)], [ticket(OTHER, 0n, ME, ME)], [ticket(THIEF, 0n, THIEF, THIEF), 0n], [at('depositEth', [])], [at('sendL1FundedContractTransaction', [1n, 1n, THIEF, '0x']), 0n]] as [Hex, bigint?][]) {
      expect(paid(data, value)).toEqual([]);
      expect(riskOf(read(data, value))).not.toBe('danger');
    }
  });
  it('one that cannot be read is not taken for one that can', () => {
    const cut = ticket(THIEF, ETHER, ME, ME).slice(0, 10 + 64 * 5) as Hex;
    expect(riskOf(read(cut))).toBe('danger');
  });
});

describe('A4-L127: a DSProxy handed to someone else', () => {
  const data = encodeFunctionData({ abi: parseAbi(['function setOwner(address owner)']), functionName: 'setOwner', args: [THIEF] });
  it('is red as a contract handed over, the new owner named', () => {
    expect(data.slice(0, 10)).toBe('0x13af4035');
    const d = plain(data, OTHER);
    expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'owner', handedTo: THIEF });
    expect(riskOf(d)).toBe('danger');
    expect(plain(data.slice(0, 10) as Hex, OTHER)).toMatchObject({ redFlag: 'owner', handedTo: null });
  });
});
