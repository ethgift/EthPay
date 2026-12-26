/**
 * A4-H1 (the security review of 2026-12-23): the coin a site's eth_sendTransaction carries (`value`) is read once, in
 * route(), and the sheet, the fee and the signature all take that one number. Before, it was read twice. The sheet read
 * it with BigInt, so the JSON number -1 was -1: not 0, so a token move was not read as one, and not more than 0, so it
 * was not red either. The signature took anything that is no string as 0. A transferFrom of everything came up as an
 * ordinary yellow call, and was signed as it stood; and the JSON number 1e18 said "1 ETH" and signed 0. The owner's
 * decision of 2026-12-23: an amount below 0 is refused without a sheet, whole numbers of 0 or more pass.
 * Through the browser screen, down to the signed bytes: components/browser/__tests__/valueForms.e2e.test.tsx.
 */
import { encodeFunctionData, getAddress, maxUint256, parseAbi, type Hex } from 'viem';

import { decodeTransaction, PERMIT2, riskOf } from '@/core/decode/decode';

import { ERR, route } from '../router';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
const BAYC = getAddress('0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D');
const ITEMS = getAddress('0x76BE3b62873462d2142405439777e971754E8E77');
const UNI_POSITIONS = getAddress('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
const on = { chainId: 1, connected: ME } as const;
const refused = { type: 'error', error: ERR.invalid };
const E18 = 10n ** 18n;

const abi = parseAbi([
  'function transfer(address to, uint256 amount)',
  'function transferFrom(address from, address to, uint256 amount)',
  'function move(address from, address to, uint256 amount)',
  'function safeTransferFrom(address from, address to, uint256 id)',
  'function safeTransferFrom(address from, address to, uint256 id, bytes data)',
  'function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)',
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts, bytes data)',
  'function approve(address spender, uint256 amount)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function increaseAllowance(address spender, uint256 amount)',
  'function setApprovalForAll(address operator, bool approved)',
  'function multicall(bytes[] data)',
]);
const enc = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;

/** How a site may write the amount, as JSON text (null: no `value` at all), and the wei it is read as. */
const READ: [string | null, bigint][] = [
  // Nothing, as before.
  [null, 0n],
  ['null', 0n],
  ['""', 0n],
  ['"0x"', 0n],
  // 0 or more, as text.
  ['"0"', 0n],
  ['"0x0"', 0n],
  ['"0x00"', 0n],
  ['"1"', 1n],
  ['"0x1"', 1n],
  ['"0x01"', 1n],
  ['"0X10"', 16n],
  ['"007"', 7n],
  ['"1000000000000000000"', E18],
  ['"0xde0b6b3a7640000"', E18],
  ['"0xDE0B6B3A7640000"', E18],
  [`"${maxUint256}"`, maxUint256],
  [`"0x${'f'.repeat(64)}"`, maxUint256],
  // 0 or more, as a JSON number, as long as it is exact.
  ['0', 0n],
  ['-0', 0n],
  ['1', 1n],
  ['1.0', 1n],
  ['1e3', 1000n],
  ['9007199254740991', 9007199254740991n],
];
/** What is refused: no whole number of 0 or more, or one that is not known exactly. */
const REFUSED: string[] = [
  // Below 0, in any form.
  '-1',
  '-1000000',
  '-1e18',
  '-0.5',
  '"-1"',
  '"-1000000000000000000"',
  '"-0x1"',
  '"0x-1"',
  // Not whole.
  '1.5',
  '0.1',
  '"1.5"',
  '"0.1"',
  // JSON numbers past the exact ones (2^53 and more): 1e18, "1 ETH", is one.
  '9007199254740992',
  '1e18',
  '1000000000000000000',
  '1e21',
  '1e300',
  // No number at all.
  'true',
  'false',
  '{}',
  '{"hex":"0x1"}',
  // ethers v5's BigNumber, handed over as it is.
  '{"type":"BigNumber","hex":"0x0de0b6b3a7640000"}',
  '[]',
  '[0]',
  '["0x1"]',
  '"abc"',
  '"zz"',
  // 1 ETH in hex, its 0x left out: it was shown and sent as 0.
  '"de0b6b3a7640000"',
  '"0xzz"',
  '"true"',
  '"NaN"',
  '"Infinity"',
  // Text a stricter or a looser reader would take for another number.
  '"1e3"',
  '"1e18"',
  '" 1 "',
  '"1 "',
  '" "',
  '"\\n1"',
  '"+1"',
  '"1_000"',
  '"1,000"',
  '"1n"',
  '"0b1"',
  '"0o7"',
  '"\uFF11"',
  '"\u0661"',
  // Past a uint256, in 78 characters or fewer.
  `"${maxUint256 + 1n}"`,
  `"${'9'.repeat(78)}"`,
  `"0x1${'0'.repeat(64)}"`,
];

/** The request as it arrives: the page's JSON, parsed (web.tsx onMessage). */
const asked = (value: string | null, to: string, data?: string) =>
  route('eth_sendTransaction', JSON.parse(`[{"from":"${ME}","to":"${to}"${data ? `,"data":"${data}"` : ''}${value === null ? '' : `,"value":${value}`}}]`), on);

/** The transaction handed on to the sheet and the signature, or null when the request is refused with -32602. */
function handedOn(r: ReturnType<typeof route>) {
  if (r.type === 'error') {
    expect(r).toEqual(refused);
    return null;
  }
  if (r.type !== 'sign' || r.request.method !== 'eth_sendTransaction') throw new Error(`Not a transaction: ${r.type}`);
  return r.request.tx;
}

/** Calls that move the owner's own tokens or NFTs to someone else (audit H2, A2-M8). */
const MOVES: [string, string, Hex][] = [
  ['WETH transferFrom', WETH, enc('transferFrom', [ME, ATTACKER, 5n * E18])],
  ['DAI move', DAI, enc('move', [ME, ATTACKER, 5n * E18])],
  ['ERC-721 transferFrom', BAYC, enc('transferFrom', [ME, ATTACKER, 1234n])],
  ['ERC-721 safeTransferFrom', BAYC, enc('safeTransferFrom', [ME, ATTACKER, 1234n])],
  ['ERC-721 safeTransferFrom with data', BAYC, enc('safeTransferFrom', [ME, ATTACKER, 1234n, '0x01'])],
  ['a Uniswap V3 position', UNI_POSITIONS, enc('safeTransferFrom', [ME, ATTACKER, 1234n])],
  ['ERC-1155 safeTransferFrom', ITEMS, enc('safeTransferFrom', [ME, ATTACKER, 7n, 50n, '0x'])],
  ['ERC-1155 safeBatchTransferFrom', ITEMS, enc('safeBatchTransferFrom', [ME, ATTACKER, [7n, 8n], [50n, 1n], '0x'])],
];
/** Allowances, by the forms refused with coin besides (D42). */
const ALLOWANCES: [string, string, Hex][] = [
  ['approve, unlimited', WETH, enc('approve', [ATTACKER, maxUint256])],
  ['approve, 1 WETH', WETH, enc('approve', [ATTACKER, E18])],
  ['increaseAllowance', WETH, enc('increaseAllowance', [ATTACKER, 1n])],
  ['setApprovalForAll', BAYC, enc('setApprovalForAll', [ATTACKER, true])],
  ['Permit2 approve', PERMIT2, enc('approve', [WETH, ATTACKER, 1n, 1])],
];
const OTHERS: [string, string, Hex | undefined][] = [
  ['a plain send', ATTACKER, undefined],
  ['a token send', WETH, enc('transfer', [ATTACKER, 5n * E18])],
  ['a call the app does not read', WETH, '0x12345678'],
  ['a multicall with a move in it', BAYC, enc('multicall', [[enc('safeTransferFrom', [ME, ATTACKER, 1234n])]])],
];

describe('A4-H1: the amount a site asks to send is read once, in route()', () => {
  it.each(READ)('value %s goes on as the one number %s wei', (value, wei) => {
    expect(asked(value, ATTACKER)).toEqual({ type: 'sign', request: { method: 'eth_sendTransaction', tx: { to: ATTACKER, value: wei, data: undefined } } });
    // The sheet says that same number.
    expect(decodeTransaction(handedOn(asked(value, ATTACKER))!)).toEqual({ kind: 'send-native', to: ATTACKER, value: wei });
  });

  it.each(REFUSED)('value %s is refused (-32602), whatever the call: no sheet', (value) => {
    for (const [name, to, data] of [...OTHERS, ...MOVES, ...ALLOWANCES]) expect([name, asked(value, to, data)]).toEqual([name, refused]);
  });

  it('a bigint is taken as it is from 0 to a uint256, and refused outside (only a test hands route() one: JSON has none)', () => {
    const send = (value: bigint) => route('eth_sendTransaction', [{ from: ME, to: ATTACKER, value }], on);
    for (const value of [0n, 1n, maxUint256]) expect(handedOn(send(value))).toMatchObject({ value });
    for (const value of [-1n, maxUint256 + 1n]) expect(send(value)).toEqual(refused);
  });

  it.each(MOVES)('%s: red for every amount that passes, however it is written', (_name, to, data) => {
    const passed = [...READ.map(([value]) => value), ...REFUSED].flatMap((value) => {
      const tx = handedOn(asked(value, to, data));
      return tx ? [{ value, risk: riskOf(decodeTransaction(tx)) }] : [];
    });
    // Before, -1 and every other whole number below 0 was here, yellow.
    expect(passed.filter((x) => x.risk !== 'danger')).toEqual([]);
    // With no coin, read as the move it is; with some, as coin leaving in a token call (audit H2).
    for (const [value, wei] of READ) {
      expect(decodeTransaction(handedOn(asked(value, to, data))!)).toMatchObject(wei === 0n ? { kind: 'move', token: to, from: ME, to: ATTACKER } : { kind: 'contract-call', value: wei, tokenShaped: true });
    }
  });

  it.each(ALLOWANCES)('%s: shown with no coin, refused as an allowance with coin when the one number is more than 0 (D42)', (_name, to, data) => {
    for (const [value, wei] of READ) {
      if (wei === 0n) expect([value, asked(value, to, data).type]).toEqual([value, 'sign']);
      else expect([value, asked(value, to, data)]).toEqual([value, { type: 'error', error: ERR.coinWithAllowance }]);
    }
  });

  it('a site that is not connected, or another from, is still told so first', () => {
    expect(route('eth_sendTransaction', [{ from: ME, to: WETH, value: -1 }], { chainId: 1, connected: null })).toEqual({ type: 'error', error: ERR.unauthorized });
    expect(route('eth_sendTransaction', [{ from: ATTACKER, to: WETH, value: -1 }], on)).toEqual({ type: 'error', error: ERR.unauthorized });
  });
});
