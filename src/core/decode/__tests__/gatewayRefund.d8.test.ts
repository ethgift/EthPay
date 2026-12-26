/**
 * Who gets back what is not used of the coin sent to ZKsync's gateways, when the call acts there as the owner: it was
 * named for a plain deposit alone, and nowhere for a call (the owner's decision D8 of 2026-12-24: the sheet says what a
 * request touches). By the published interface (matter-labs/era-contracts, IMailbox.sol, read on 2026-12-25) that address
 * gets the refund, and the coin itself when the call fails there.
 */
import { encodeFunctionData, getAddress, parseAbiItem, zeroAddress, type AbiFunction, type Address, type Hex } from 'viem';

import { decodeTransaction } from '../decode';
import { withPayee } from '../payee';

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const SERVICE = getAddress('0x5e4e65926BA27467555EB562121fac00D24E9dD2');
const ZK_HUB = getAddress('0x303a465B659cBB0ab36eE643eA362c509EEb5213');
const ZK_ERA = getAddress('0x32400084C286CF3E17e7B677ea9583e60a000324');
const E18 = 10n ** 18n;

const f = (sig: string, ...args: unknown[]): Hex => encodeFunctionData({ abi: [parseAbiItem(`function ${sig}`) as AbiFunction], args } as never);
const CLAIM = f('claim()');
const era = (refund: Address) => f('requestL2Transaction(address,uint256,bytes,uint256,uint256,bytes[],address)', SERVICE, 0n, CLAIM, 1n, 800n, [], refund);
const hub = (refund: Address) => f('requestL2TransactionDirect((uint256,uint256,address,uint256,bytes,uint256,uint256,bytes[],address) r)', [324n, 3n * E18, SERVICE, 0n, CLAIM, 1n, 800n, [], refund]);
const read = (to: Address, data: Hex) => withPayee(decodeTransaction({ to, data, value: 3n * E18 }), { to, data, value: 3n * E18 }, ME);

it.each([
  ['ZKsync Era', ZK_ERA, era],
  ['the hub', ZK_HUB, hub],
])('%s: an address of somebody else is told; the owner’s own, and none, are not', (_name, to, call) => {
  expect(read(to, call(THIEF))).toMatchObject({ redFlag: 'elsewhere', there: { call: { kind: 'contract-call', to: SERVICE }, refund: THIEF } });
  // (None: the caller gets it.)
  for (const own of [ME, zeroAddress]) expect((read(to, call(own)) as { there?: object }).there).not.toHaveProperty('refund');
});
