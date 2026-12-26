/**
 * What the user's own AI is told of the red calls that came with the owner's decisions D7 and D8 of 2026-12-24: fixed
 * words of the app's, by what the call does; and what the sheet read of the user's money for its own words never.
 */
import { concatHex, encodeAbiParameters, encodeFunctionData, parseAbi, parseAbiParameters, type Hex } from 'viem';

import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { permitBatch } from '@/test/signatures';

import { APP_REASONS, APP_WARNINGS, factsOf, sigCheckMessage, warningKind, type SigCheckInput } from '../sigCheck';

// Made-up addresses.
const SELF = '0x1111111111111111111111111111111111111111';
const WHO = '0x2222222222222222222222222222222222222222';
const SERVICE = '0x5e4e65926BA27467555EB562121fac00D24E9dD2';
const HASH = `0x${'07'.repeat(32)}` as Hex;

const abi = parseAbi(['function setAuthorization(address,bool)', 'function approveHash(bytes32)', 'function setPreSignature(bytes,bool)', 'function multicall(bytes[])', 'function claim()']);
const f = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
const read = (data: Hex): Decoded => withPayee(decodeTransaction({ to: SERVICE, data, value: 0n }), { to: SERVICE, data, value: '0' }, SELF);
const right = f('setAuthorization', WHO, true);

const input = (data: Hex, more: Partial<SigCheckInput> = {}): SigCheckInput => {
  const decoded = read(data);
  return { site: 'app.example', chainId: 1, chainName: 'Ethereum', method: 'eth_sendTransaction', tx: { to: SERVICE, value: 0n, data }, decoded, appRisk: 'danger', appWarning: warningKind(decoded), self: SELF, ...more };
};

it.each([
  ['a lasting right', right, 'call-right', /lasting right over what the user has put into a service/],
  ['an approval by its hash', f('approveHash', HASH), 'call-hash', /by its hash or number alone/],
  ['an order that sells tokens', f('setPreSignature', HASH, true), 'call-order-token', /sells tokens/],
  // CryptoPunks: offerPunkForSale(uint256,uint256).
  ['an order at an NFT market', `0xc44193c3${'0'.repeat(127)}1` as Hex, 'call-order', /NFT market/],
])('%s has a warning of its own', (_name, data, kind, words) => {
  expect(warningKind(read(data))).toBe(kind);
  expect(APP_WARNINGS[kind as keyof typeof APP_WARNINGS]).toMatch(words);
  const said = sigCheckMessage(input(data));
  expect(said).toContain(APP_WARNINGS[kind as keyof typeof APP_WARNINGS].slice(0, 60));
  expect(said).toContain('"appRisk": "danger"');
});

it('a signature that takes back what was allowed of several tokens is told as one, not as moving them', () => {
  const [one, other] = ['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'] as const;
  expect(warningKind(permitBatch(WHO, [[one, 0n], [other, 0n]]))).toBe('permit-revoke');
  expect(warningKind(permitBatch(WHO, [[one, 0n], [other, 1n]]))).toBe('permit-several');
});

it('which right it is stands in the app’s reading, with who gets it', () => {
  const said = sigCheckMessage(input(right));
  const reading = said.slice(said.indexOf('<app_reading>'), said.indexOf('</app_reading>'));
  expect(reading).toMatch(/"right": \{\s*"kind": "take"/);
  expect(reading).toContain(WHO);
});

it('a sheet that came up again after the yes: told, beside the other lines', () => {
  expect(sigCheckMessage(input(right))).not.toContain(APP_REASONS.changed);
  const said = sigCheckMessage(input(right, { appReasons: ['warning', 'payee-new'], changed: true }));
  for (const line of ['warning', 'payee-new', 'changed'] as const) expect(said).toContain(APP_REASONS[line]);
});

it('of what a call has another network do, the words that a site wrote are left out as of any other, and a fee is said in percent', () => {
  // OptimismPortal: depositTransaction(address,uint256,uint64,bool,bytes); on Base a swap at Uniswap's router, 3 % of it for WHO.
  const [portal, router, usdc, weth] = ['0x49048044D57e1C92A77f79988d21Fa8fAF74E97e', '0x6ff5693b99212da76ad316178a184ab56d299b43', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', '0x4200000000000000000000000000000000000006'] as const;
  const enc = (types: string, values: unknown[]) => encodeAbiParameters(parseAbiParameters(types as never) as never, values as never) as Hex;
  const [here, sender] = ['0x0000000000000000000000000000000000000002', '0x0000000000000000000000000000000000000001'];
  const inner = encodeFunctionData({
    abi: parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)']),
    args: ['0x000704', [enc('address, uint256, uint256, bytes, bool', [here, 5n, 1n, concatHex([usdc, '0x0001f4', weth]), true]), enc('address, address, uint256', [weth, WHO, 3n * 10n ** 16n]), enc('address, address, uint256', [weth, sender, 1n])], 9999999999n],
  });
  const data = encodeFunctionData({ abi: parseAbi(['function depositTransaction(address to, uint256 value, uint64 gas, bool create, bytes data)']), args: [router, 0n, 1_000_000n, false, inner] });
  const d = withPayee(decodeTransaction({ to: portal, data, value: 0n }), { to: portal, data, value: '0' }, SELF);
  const facts = factsOf(d) as unknown as { there: { network: string; call: { siteFee: { share: string } } } };
  expect([facts.there.network, facts.there.call.siteFee.share]).toEqual(['base', '3%']);
});
