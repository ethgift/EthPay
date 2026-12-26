import { encodeFunctionData, getAddress, keccak256, maxUint256, parseAbi, stringToBytes, toFunctionSelector, zeroAddress, zeroHash, type Address, type Hex } from 'viem';

import { asSelfCall, decodeTransaction, decodeTypedData, payoutsOf, rightsOf, riskOf, setOwnShopCheck, UNLIMITED_FROM, type Decoded } from '../decode';
import { withPayee } from '../payee';
import { rightIn, type Right } from '../rights';

/**
 * The owner's decision D7 of 2026-12-24 (audits A4-L58, A4-L127, A4-J125, A4-J150): a call that lets somebody take out
 * what the owner has put into a service, borrow on it, be paid its rewards or act with it, from now on, was the ordinary
 * blue sheet, and one tap for an owner who has turned Face ID off for small things. It is red, with who gets it. Taking
 * one back stays blue. The numbers of the functions are written out as they stand in the contracts on chain.
 */
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0x00000000000000000000000000000000000a77ac');
const SECOND = getAddress('0x000000000000000000000000000000000002b0b0');
const PLACE = getAddress('0xAC0F906E433d58FA868F936E8A43230473652885');
const TOKEN = getAddress('0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0');
const BASE_PORTAL = getAddress('0x49048044D57e1C92A77f79988d21Fa8fAF74E97e');
const E18 = 10n ** 18n;
const NEXT_YEAR = 1_800_000_000n;

const enc = (sig: string, args: readonly unknown[]) => encodeFunctionData({ abi: parseAbi([`function ${sig}`] as never), args } as never) as Hex;
const read = (data: Hex, value = 0n, to = PLACE): Decoded => {
  const tx = { to, value, data };
  return withPayee(decodeTransaction(tx), tx, ME);
};
const upper = (data: Hex) => `0x${data.slice(2, 10).toUpperCase()}${data.slice(10)}` as Hex;
const many = (...calls: Hex[]) => enc('multicall(bytes[])', [calls]);
const onBase = (data: Hex, to = PLACE) => enc('depositTransaction(address,uint256,uint64,bool,bytes)', [to, 0n, 100_000n, false, data]);

type What = Omit<Right, 'to'>;
/** The number, the function, what to call it with to give a right to `to`, the right, and what to call it with to take it back from the thief. `at`: told at this contract alone. */
type Row = [Hex, string, (to: Address) => unknown[], What, unknown[]?, Address?];

const take: What = { kind: 'take' };
const borrow: What = { kind: 'borrow' };
const entrust: What = { kind: 'entrust' };
const rewards: What = { kind: 'rewards' };
const allowed: What = { kind: 'take', allowed: true };
/** The other takes the owner's place for good. */
const over: What = { kind: 'take', over: true };
/** What the owner has let the service move of the wallet is within reach too. */
const wallet: What = { kind: 'take', wallet: true };
const trades: What = { kind: 'entrust', wallet: true };
/** The balance of a token that the call names. */
const stream: What = { kind: 'take', allowed: true, takes: [{ token: TOKEN, amount: null }] };
const eigen: What = { kind: 'entrust', read: 'eigenlayer' };

const ROWS: Row[] = [
  // Who may take out what is deposited.
  ['0x110496e5', 'allow(address,bool)', (to) => [to, true], { kind: 'take', read: 'comet' }, [THIEF, false]],
  ['0xeecea000', 'setAuthorization(address,bool)', (to) => [to, true], take, [THIEF, false]],
  ['0x9ab2d0c7', 'approveManager(address,bool)', (to) => [to, true], take, [THIEF, false]],
  ['0xb78212ab', 'setIsAuthorized(address,bool,address)', (to) => [to, true, ME], wallet, [THIEF, false, ME]],
  ['0x18b7b493', 'setAuthorization(address,uint96)', (to) => [to, NEXT_YEAR], take, [THIEF, 0n]],
  ['0x91c769ce', 'setAuthorization(address,uint256)', (to) => [to, 1n << 7n], take, [THIEF, 0n]],
  ['0x1638989c', 'setAuthorization(uint32,address,address,bool)', (to) => [1, TOKEN, to, true], take, [1, TOKEN, THIEF, false]],
  ['0xdb9b7170', 'setApproval(address,bool)', (to) => [to, true], wallet, [THIEF, false]],
  ['0xa3b22fc4', 'hope(address)', (to) => [to], take],
  ['0x90a01441', 'hope(address,uint256,address)', (to) => [ME, 0n, to], take],
  ['0x0b63fb62', 'cdpAllow(uint256,address,uint256)', (to) => [7n, to, 1n], take, [7n, THIEF, 0n]],
  ['0xb68f4004', 'urnAllow(address,uint256)', (to) => [to, 1n], take, [THIEF, 0n]],
  ['0xd94d4208', 'approveSAFEModification(address)', (to) => [to], take],
  ['0xe0decbcd', 'allowSAFE(uint256,address,uint256)', (to) => [7n, to, 1n], take, [7n, THIEF, 0n]],
  ['0x391735c1', 'allowHandler(address,uint256)', (to) => [to, 1n], take, [THIEF, 0n]],
  ['0x9f5c462a', 'setAccountOperator(address,address,bool)', (to) => [ME, to, true], wallet, [ME, THIEF, false]],
  ['0xc14c11bf', 'setOperator(bytes19,address,uint256)', (to) => [ME.slice(0, 40), to, 1n], wallet, [ME.slice(0, 40), THIEF, 0n]],
  ['0xc368516c', 'enableController(address,address)', (to) => [ME, to], wallet],
  ['0x68719ee3', 'openMarginAccount(address)', (to) => [to], wallet],
  ['0xa0d9f5cd', 'setApprovedCreditor(address)', (to) => [to], wallet],
  ['0xd80359f1', 'setAssetManager(address,bool)', (to) => [to, true], wallet, [THIEF, false]],
  ['0xddbf54fd', 'updateDelegate(address,bool)', (to) => [to, true], take, [THIEF, false]],
  ['0x3d140d21', 'approve(address,bool)', (to) => [to, true], take, [THIEF, false]],
  ['0xc3c854b6', 'setDelegateApproval(address,bool)', (to) => [to, true], take, [THIEF, false]],
  ['0x00cd9ef3', 'grantPermission(uint128,bytes32,address)', (to) => [7n, `0x${'41'.repeat(32)}`, to], take],
  ['0x24ca984e', 'addRouter(address)', (to) => [to], take],
  ['0xc65a391d', 'updateOperator(uint256,address)', (to) => [7n, to], take],
  ['0xc1102214', 'delegateAccess(address,address,bytes4,bool)', (to) => [PLACE, to, '0xa9059cbb', true], take, [PLACE, THIEF, '0xa9059cbb', false]],
  ['0x4ebabea1', 'delegateAccesses(address,address,bytes4[],bool)', (to) => [PLACE, to, ['0xa9059cbb'], true], take, [PLACE, THIEF, ['0xa9059cbb'], false]],
  ['0xc5b73ed0', 'setBotPermissions(address,address,uint192)', (to) => [PLACE, to, 1n << 5n], take, [PLACE, THIEF, 0n]],
  ['0x19043543', 'setBotPermissions(address,uint192)', (to) => [to, 1n << 5n], take, [THIEF, 0n]],
  ['0xfff59f09', 'approveWithdraw(address,uint256,address,uint256)', (to) => [PLACE, 1n, to, E18], { kind: 'take', upTo: E18 }, [PLACE, 1n, THIEF, 0n]],
  ['0x6bf9b3e7', 'approveWithdraw(address,address,uint256)', (to) => [to, TOKEN, E18], { kind: 'take', upTo: E18 }, [THIEF, TOKEN, 0n]],
  ['0xa918058d', 'increaseLPAllowance(address,uint256[],uint256[])', (to) => [to, [1n], [E18]], take],
  ['0xa49f9516', 'setApprovalForOne(address,uint256,uint256)', (to) => [to, 7n, E18], { kind: 'take', upTo: E18 }, [THIEF, 7n, 0n]],
  ['0xff61011a', 'increaseAllowance(address,uint256,uint256)', (to) => [to, 7n, E18], take, [THIEF, 7n, 0n]],
  ['0xe909ebfa', 'addDelegate(address,address)', (to) => [TOKEN, to], take],
  ['0x1b0196d4', 'assignEmissary(bytes12,address)', (to) => [`0x${'0a'.repeat(12)}`, to], take],
  ['0x49d1818d', 'setApprovedCaller(address,uint8)', (to) => [to, 3], take, [THIEF, 0]],
  ['0xbc735d90', 'setOperator(address,address,bool)', (to) => [PLACE, to, true], take, [PLACE, THIEF, false]],
  // (The last word: whether it holds at once, or when the new one has said yes. Named either way.)
  ['0xa543ccea', 'setWithdrawalAddress(address,address,bool)', (to) => [ME, to, false], over],
  ['0xf5b17b42', 'setRPLWithdrawalAddress(address,address,bool)', (to) => [ME, to, true], over],
  ['0x1b40b231', 'proposeNodeOperatorRewardAddressChange(uint256,address)', (to) => [7n, to], over],
  ['0x75a401da', 'changeNodeOperatorRewardAddress(uint256,address)', (to) => [7n, to], take],
  ['0x473271ee', 'proposeRewardAddress(address,address)', (to) => [ME, to], over],
  ['0x7243fb93', 'grantPermissions(address,address)', (to) => [TOKEN, to], stream],
  ['0x30885591', 'updateFlowOperatorPermissions(address,address,uint8,int96)', (to) => [TOKEN, to, 7, E18], stream, [TOKEN, THIEF, 0, 0n]],
  ['0x5a04fb69', 'transferLockOwnership(uint256,address)', (to) => [7n, to], over],
  ['0xbef497fd', 'transferLockOwnership(address,uint256,uint256,address)', (to) => [TOKEN, 0n, 7n, to], over],
  ['0x7a9e5e4b', 'setAuthority(address)', (to) => [to], wallet],
  ['0x7065cb48', 'addOwner(address)', (to) => [to], take],
  ['0x0f0f3f24', 'addOwnerAddress(address)', (to) => [to], take],
  // The same over what the owner has let the contract move.
  ['0x3659cfe6', 'upgradeTo(address)', (to) => [to], allowed],
  ['0x4f1ef286', 'upgradeToAndCall(address,bytes)', (to) => [to, '0x1234'], allowed],
  ['0xea7faa61', 'registerAllowedOrderSigner(address,bool)', (to) => [to, true], allowed, [THIEF, false]],
  ['0x77fcce68', 'setSignatureValidatorApproval(address,bool)', (to) => [to, true], allowed, [THIEF, false]],
  ['0xb6a5d7de', 'authorize(address)', (to) => [to], allowed, undefined, '0xD82E10B9A4107939e55fCCa9B53A9ede6CF2fC46'],
  ['0xb6a5d7de', 'authorize(address)', (to) => [to], allowed, undefined, '0x01b28Aa66a54c6F2bE5C2eF905A2329270CCa96F'],
  ['0xbfe51c10', 'authorizeSigner(address)', (to) => [to], allowed, undefined, '0x4572f2554421Bd64Bef1c22c8a81840E8D496BeA'],
  ['0x53755b8f', 'authorizeSender(address)', (to) => [to], allowed, undefined, '0x4572f2554421Bd64Bef1c22c8a81840E8D496BeA'],
  // Who may borrow on it.
  ['0xc04a8a10', 'approveDelegation(address,uint256)', (to) => [to, E18], { kind: 'borrow', upTo: E18, read: 'aave-debt' }, [THIEF, 0n]],
  ['0x3c4af04f', 'approveBorrow(address,uint256,address,uint256)', (to) => [PLACE, 1n, to, E18], { kind: 'borrow', upTo: E18 }, [PLACE, 1n, THIEF, 0n]],
  ['0x13b39b9c', 'approveMint(address,uint256)', (to) => [to, E18], { kind: 'borrow', upTo: E18 }, [THIEF, 0n]],
  ['0x7ecc0002', 'approveMint(uint256,address,uint256)', (to) => [7n, to, E18], { kind: 'borrow', upTo: E18 }, [7n, THIEF, 0n]],
  ['0x34deadf2', 'setReceiveApproval(address,uint256)', (to) => [to, E18], { kind: 'borrow', upTo: E18 }, [THIEF, 0n]],
  ['0x75d68016', 'increaseReceiveAllowance(address,uint256)', (to) => [to, E18], borrow, [THIEF, 0n]],
  // Who acts with it.
  ['0xeea9064b', 'delegateTo(address,(bytes,uint256),bytes32)', (to) => [to, ['0x', 0n], zeroHash], eigen],
  ['0xa33a3433', 'redelegate(address,(bytes,uint256),bytes32)', (to) => [to, ['0x', 0n], zeroHash], eigen],
  ['0x604755cf', 'setTradingDelegate(address)', (to) => [to], trades],
  ['0xca5eb5e1', 'setDelegate(address)', (to) => [to], trades, undefined, '0x6D0bA1f9996DBD8885827e1b2e8f6593e7702411'],
  ['0xca5eb5e1', 'setDelegate(address)', (to) => [to], entrust, undefined, '0x004395edb43EFca9885CEdad51EC9fAf93Bd34ac'],
  ['0xd6a510d9', 'setDelegate(address,uint256)', (to) => [to, NEXT_YEAR], trades, [THIEF, 0n], '0x44914408af82bC9983bbb330e3578E1105e11d4e'],
  ['0x3914f217', 'addSubaccount(address)', (to) => [to], trades],
  ['0xb06620b1', 'approveAgent((address,uint8,address,uint64))', (to) => [[ME, 0, to, NEXT_YEAR]], entrust, [[ME, 0, THIEF, 0n]]],
  ['0xb8caa7c5', 'approvePositionManager(address,bool)', (to) => [to, true], entrust, [THIEF, false]],
  ['0x292a3f0b', 'setRemoveManager(uint256,address)', (to) => [7n, to], entrust],
  ['0x8cabe959', 'proposeNodeOperatorManagerAddressChange(uint256,address)', (to) => [7n, to], entrust],
  ['0x23cf3118', 'setMigrator(address)', (to) => [to], entrust],
  // Who is paid what it earns.
  ['0xa0169ddd', 'setClaimerFor(address)', (to) => [to], rewards],
  ['0xf22cef85', 'setClaimerFor(address,address)', (to) => [ME, to], rewards],
  ['0x68508c98', 'setClaimRecipient(address,address)', (to) => [to, TOKEN], rewards],
  ['0x6048dd00', 'setMerklOperators(address[],bool[],bytes[],address,address[])', (to) => [[SECOND], [true], ['0x'], to, [TOKEN]], rewards],
  ['0x3d4c415a', 'setClaimer(address,bool)', (to) => [to, true], rewards, [THIEF, false]],
  ['0x17d4bcb2', 'allowClaimOnBehalf(address)', (to) => [to], rewards],
  ['0xbdf98116', 'set_rewards_receiver(address)', (to) => [to], rewards],
  ['0x75a41014', 'setRewardRedirect(address)', (to) => [to], rewards],
  ['0x3bbed4a0', 'setRecipient(address)', (to) => [to], rewards],
  ['0xf96258c4', 'setRewardForwarding(address)', (to) => [to], rewards],
  ['0xa91ee0dc', 'setRegistry(address)', (to) => [to], rewards, undefined, '0x92e6E43f99809dF84ed2D533e1FD8017eb966ee2'],
  ['0xdbcdc2cc', 'setFeeRecipientAddress(address)', (to) => [to], rewards],
  ['0x772495c3', 'setRewardsDestination(address)', (to) => [to], rewards],
  ['0xbb60030d', 'alterClaimer(uint256,address)', (to) => [7n, to], rewards],
  ['0xe6a612c3', 'alterBeneficiary(uint256,address)', (to) => [7n, to], rewards],
  ['0xc78c72c1', 'setHooks((bool,bool,address))', (to) => [[true, false, to]], rewards, [[false, true, THIEF]]],
  ['0x8ab65686', 'delegate(address,address)', (to) => [TOKEN, to], rewards, undefined, '0x4D5f2CD31701f3e5dE77b3F89Ee7b80EB87b4Acc'],
  ['0x8ab65686', 'delegate(address,address)', (to) => [TOKEN, to], rewards, undefined, '0x7e63601F7e28C758Feccf8CDF02F6598694f44C6'],
  ['0x8ab65686', 'delegate(address,address)', (to) => [TOKEN, to], rewards, undefined, '0x971ECc4E75c5FcFd8fc3eADc8F0c900b5914DC75'],
  ['0x911573b3', 'updateRewardRecipient(address,uint256,address)', (to) => [TOKEN, 0n, to], rewards],
  ['0x0150a986', 'updateRewardAdmin(address,uint256,address)', (to) => [TOKEN, 0n, to], rewards],
  ['0xcade97af', 'updateCreatorRewardRecipient(uint256,address)', (to) => [7n, to], rewards],
  ['0x0b7f008c', 'updateCreatorRewardAdmin(uint256,address)', (to) => [7n, to], rewards],
  ['0xb707a288', 'setCollectAddress(uint256,address)', (to) => [7n, to], rewards],
  ['0xac4521c6', 'setAdditionalCollector(uint256,address)', (to) => [7n, to], rewards],
];
const NAMED = ROWS.map((r) => [`${r[1]}${r[5] ? ` at ${r[5]}` : ''}`, r] as const);
/** UNCX's first locker takes nobody as the new owner too, and what is locked there is lost then. */
const LOSES = 'transferLockOwnership(address,uint256,uint256,address)';

/** The words of a call with something in the upper 12 bytes of the thief's, which a contract does not look at (or refuses). */
const dirty = (data: Hex) => data.replace(new RegExp(`0{24}(?=${THIEF.slice(2)})`, 'gi'), 'f'.repeat(24)) as Hex;

describe('D7: a lasting right given to somebody else is red, with who gets it', () => {
  it.each(NAMED)('%s', (_, [sel, sig, give, what, , at]) => {
    const data = enc(sig, give(THIEF));
    expect(data.slice(0, 10)).toBe(sel);
    const d = read(data, 0n, at);
    expect(d).toEqual({ kind: 'contract-call', to: at ?? PLACE, value: 0n, selector: sel, redFlag: 'right', right: { ...what, to: THIEF } });
    expect(riskOf(d)).toBe('danger');
    // As the contract reads it: capitals in the first four bytes, dirt in front of the address, something after the end.
    expect(rightsOf(read(upper(data), 0n, at))).toEqual([{ ...what, to: THIEF }]);
    expect(dirty(data)).not.toBe(data);
    expect(rightsOf(read(dirty(data), 0n, at))).toEqual([{ ...what, to: THIEF }]);
    expect(rightsOf(read(`${data}${'ab'.repeat(40)}`, 0n, at))).toEqual([{ ...what, to: THIEF }]);
    // The coin that goes along is still said.
    expect(read(data, E18, at)).toMatchObject({ redFlag: 'right', value: E18 });
    // One of several calls, and one that Base carries out.
    const both = read(many(enc('poke()', []), data), 0n, at);
    expect(both).toMatchObject({ kind: 'batch', calls: [{ kind: 'contract-call' }, { redFlag: 'right', right: { to: THIEF } }] });
    expect(riskOf(both)).toBe('danger');
    expect(rightsOf(both)).toEqual([{ ...what, to: THIEF }]);
    const there = read(onBase(data, at), 0n, BASE_PORTAL);
    expect(there).toMatchObject({ redFlag: 'elsewhere', there: { network: 'base', call: { redFlag: 'right', right: { ...what, to: THIEF } } } });
    expect(riskOf(there)).toBe('danger');
  });

  it.each(NAMED)('%s: to the owner, or to nobody: blue as before', (_, [, sig, give, , , at]) => {
    for (const to of sig === LOSES ? [ME] : [ME, zeroAddress]) {
      const d = read(enc(sig, give(to)), 0n, at);
      expect(d).not.toHaveProperty('redFlag');
      expect(riskOf(d)).toBe('caution');
      expect(riskOf(read(many(enc(sig, give(to))), 0n, at))).toBe('caution');
      expect(read(onBase(enc(sig, give(to)), at), 0n, BASE_PORTAL)).toMatchObject({ redFlag: 'elsewhere', there: { call: expect.not.objectContaining({ redFlag: 'right' }) } });
    }
  });

  it.each(NAMED.filter(([, r]) => r[4]))('%s: taken back: blue as before', (_, [, sig, , , back, at]) => {
    const d = read(enc(sig, back!), 0n, at);
    expect(d).not.toHaveProperty('redFlag');
    expect(riskOf(d)).toBe('caution');
  });

  it('no function twice in this list, but for those that are told at some contracts alone', () => {
    const twice = ROWS.filter((r, i) => ROWS.findIndex((x) => x[0] === r[0]) !== i);
    expect(twice.map((r) => r[1])).toEqual(['authorize(address)', 'setDelegate(address)', 'delegate(address,address)', 'delegate(address,address)']);
    expect(ROWS.filter((r) => twice.some((x) => x[0] === r[0])).every((r) => r[5])).toBe(true);
  });
});

describe('D7: whom the call names, when that is not plain', () => {
  it('a call that is too short to hold the address: red, and nobody is named', () => {
    const cut = (sig: string, args: unknown[], digits: number) => read(enc(sig, args).slice(0, 10 + digits) as Hex);
    expect(rightsOf(cut('hope(address)', [THIEF], 63))).toEqual([{ kind: 'take', to: null }]);
    expect(rightsOf(cut('hope(address)', [THIEF], 0))).toEqual([{ kind: 'take', to: null }]);
    expect(rightsOf(cut('setClaimerFor(address,address)', [ME, THIEF], 64))).toEqual([{ kind: 'rewards', to: null }]);
    expect(riskOf(cut('hope(address)', [THIEF], 63))).toBe('danger');
    // A yes that is not there is a no to the contract as well.
    expect(cut('allow(address,bool)', [THIEF, true], 64)).not.toHaveProperty('redFlag');
  });

  it('a yes that is not 1, and a yes in the last bytes alone', () => {
    const allow = enc('allow(address,bool)', [THIEF, true]);
    expect(rightsOf(read(`${allow.slice(0, -1)}2` as Hex))).toHaveLength(1);
    expect(rightsOf(read(`${allow.slice(0, -64)}8${'0'.repeat(63)}` as Hex))).toHaveLength(1);
  });

  it('a key, which is no address', () => {
    for (const data of [enc('setAuthPubkeyHash(bytes,uint32)', [`0x${'ab'.repeat(20)}`, 0]), enc('addOwnerPublicKey(bytes32,bytes32)', [zeroHash, zeroHash])]) {
      expect(read(data)).toMatchObject({ redFlag: 'right', right: { kind: 'take', to: null, key: true } });
    }
    expect(rightsOf(read(enc('changePubKey(uint48,uint8,bytes)', [7, 1, `0x${'ab'.repeat(40)}`])))).toEqual([{ kind: 'entrust', to: null, key: true }]);
  });

  it('Liquity V2: the one who is paid what a loan’s manager takes out, and the manager', () => {
    const set = (manager: Address, to: Address) => rightsOf(read(enc('setRemoveManagerWithReceiver(uint256,address,address)', [7n, manager, to])));
    expect(enc('setRemoveManagerWithReceiver(uint256,address,address)', [7n, ME, ME]).slice(0, 10)).toBe('0xd6491eaf');
    expect(set(SECOND, THIEF)).toEqual([{ kind: 'take', to: THIEF, more: [SECOND] }]);
    expect(set(THIEF, THIEF)).toEqual([{ kind: 'take', to: THIEF }]);
    expect(set(ME, THIEF)).toEqual([{ kind: 'take', to: THIEF }]);
    expect(set(THIEF, ME)).toEqual([{ kind: 'entrust', to: THIEF }]);
    // Without a manager nobody takes anything out.
    expect(set(zeroAddress, THIEF)).toEqual([]);
  });

  it('changeOwner, whose two words mean the reverse of each other at two contracts: both are named', () => {
    const change = (a: Address, b: Address) => rightsOf(read(enc('changeOwner(address,address)', [a, b])));
    expect(enc('changeOwner(address,address)', [ME, ME]).slice(0, 10)).toBe('0xf00d4b5d');
    expect(change(ME, THIEF)).toEqual([{ ...over, to: THIEF }]);
    // (The first word is the new owner at Summer.fi, whose accounts are let take tokens out of the wallet.)
    expect(change(THIEF, SECOND)).toEqual([{ ...over, wallet: true, to: THIEF, more: [SECOND] }]);
    expect(change(SECOND, THIEF)).toEqual([{ ...over, wallet: true, to: SECOND, more: [THIEF] }]);
    // Summer.fi’s: may act for this account of the owner’s.
    expect(rightsOf(read(enc('permit(address,address,bool)', [THIEF, PLACE, true])))).toEqual([{ ...wallet, to: THIEF }]);
    expect(read(enc('permit(address,address,bool)', [THIEF, PLACE, false]))).not.toHaveProperty('redFlag');
  });

  it('for good (`over`): only where whoever had it before can change nothing any more', () => {
    // A node’s manager at Lido who may name who is paid can name another one again, and a wallet’s owner stays one beside a new one.
    for (const [sig, args] of [['changeNodeOperatorRewardAddress(uint256,address)', [7n, THIEF]], ['addOwner(address)', [THIEF]], ['setAuthority(address)', [THIEF]]] as const) {
      const [right] = rightsOf(read(enc(sig, args)));
      expect(right).toMatchObject({ kind: 'take', to: THIEF });
      expect(right).not.toHaveProperty('over');
    }
  });

  it('for good, and to nobody: lost, where the contract takes nobody as the new owner', () => {
    for (const data of [enc(LOSES, [TOKEN, 0n, 7n, zeroAddress]), enc('changeOwner(address,address)', [ME, zeroAddress])]) {
      const d = read(data);
      expect(rightsOf(d)).toEqual([{ ...over, to: zeroAddress }]);
      expect(riskOf(d)).toBe('danger');
    }
  });

  it('a level, or a bit, that lets nothing be taken stays blue', () => {
    // Yearn’s staker: 1 may put more in, 2 may take out, 3 both. Superfluid: 1 may start a stream, 2 change one, 4 stop one.
    const level = (n: number) => rightsOf(read(enc('setApprovedCaller(address,uint8)', [THIEF, n])));
    expect([0, 1, 2, 3].map((n) => level(n).length)).toEqual([0, 0, 1, 1]);
    const bits = (n: number) => rightsOf(read(enc('updateFlowOperatorPermissions(address,address,uint8,int96)', [TOKEN, THIEF, n, E18])));
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((n) => bits(n).length)).toEqual([0, 1, 1, 1, 0, 1, 1, 1]);
  });

  it('the most that may be borrowed or taken, and none', () => {
    const delegate = (amount: bigint) => rightsOf(read(enc('approveDelegation(address,uint256)', [THIEF, amount])))[0]?.upTo;
    expect(delegate(1n)).toBe(1n);
    expect(delegate(UNLIMITED_FROM - 1n)).toBe(UNLIMITED_FROM - 1n);
    // The same line as an allowance of a token has.
    expect(delegate(UNLIMITED_FROM)).toBeNull();
    expect(delegate(maxUint256)).toBeNull();
    expect(rightsOf(read(enc('approveWithdraw(address,address,uint256)', [THIEF, TOKEN, maxUint256])))).toEqual([{ kind: 'take', to: THIEF, upTo: null }]);
  });

  it('a name that means something else at other contracts is told at its own alone', () => {
    // (authorize: of the many tokens that let whoever made them name a second maker.)
    for (const sig of ['authorize(address)', 'authorizeSigner(address)', 'authorizeSender(address)', 'setDelegate(address)', 'setRegistry(address)']) expect(read(enc(sig, [THIEF]))).not.toHaveProperty('redFlag');
    expect(read(enc('setDelegate(address,uint256)', [THIEF, NEXT_YEAR]))).not.toHaveProperty('redFlag');
    expect(read(enc('delegate(address,address)', [TOKEN, THIEF]))).not.toHaveProperty('redFlag');
  });
});

describe('D7: rights in lists', () => {
  const others = (n: number) => Array.from({ length: n }, (_, i) => getAddress(`0x${(0xa000 + i).toString(16).padStart(40, '0')}`));
  const list = (...x: [Address, boolean][]) => enc('setOperators((address,bool)[])', [x]);

  it('dYdX and Dolomite: everyone with a yes, whoever stands first', () => {
    expect(list([THIEF, true]).slice(0, 10)).toBe('0x85b53fc8');
    expect(rightsOf(read(list([THIEF, true])))).toEqual([{ ...wallet, to: THIEF }]);
    expect(rightsOf(read(list([SECOND, false], [ME, true], [zeroAddress, true], [THIEF, true])))).toEqual([{ ...wallet, to: THIEF }]);
    expect(rightsOf(read(list([SECOND, true], [THIEF, true], [SECOND, true])))).toEqual([{ ...wallet, to: SECOND, more: [THIEF] }]);
    expect(rightsOf(read(dirty(list([THIEF, true]))))).toEqual([{ ...wallet, to: THIEF }]);
    expect(riskOf(read(upper(list([THIEF, true]))))).toBe('danger');
    for (const data of [list(), list([SECOND, false]), list([ME, true])]) expect(riskOf(read(data))).toBe('caution');
  });

  it('one that cannot be read, or that is longer than anyone reads, is not read: red', () => {
    const data = list([SECOND, false], [THIEF, true]);
    for (const bad of [data.slice(0, -70), data.slice(0, 10), `${data.slice(0, -1)}2`, `${data.slice(0, 10)}${'f'.repeat(64)}${data.slice(74)}`]) {
      const d = read(bad as Hex);
      expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'unreadable' });
      expect(d).not.toHaveProperty('right');
      expect(riskOf(d)).toBe('danger');
    }
    expect(rightsOf(read(list(...others(21).map((a): [Address, boolean] => [a, true]))))[0].more).toHaveLength(20);
    expect(read(list(...others(22).map((a): [Address, boolean] => [a, true])))).toMatchObject({ redFlag: 'unreadable' });
  });

  it('Arcadia’s asset managers, Enzyme’s, and Superform’s shares of several vaults', () => {
    const managers = enc('setAssetManagers(address[],bool[],bytes[])', [[SECOND, THIEF], [false, true], ['0x', '0x']]);
    expect(managers.slice(0, 10)).toBe('0x1e035442');
    expect(rightsOf(read(managers))).toEqual([{ ...wallet, to: THIEF }]);
    const enzyme = enc('addAssetManagers(address[])', [[ME, THIEF, SECOND]]);
    expect(enzyme.slice(0, 10)).toBe('0x3e11553d');
    expect(rightsOf(read(enzyme))).toEqual([{ kind: 'entrust', to: THIEF, more: [SECOND] }]);
    for (const [sel, name] of [['0x5fa8d764', 'setApprovalForMany'], ['0x67bc4065', 'increaseAllowanceForMany']]) {
      const some = (to: Address, amounts: bigint[]) => enc(`${name}(address,uint256[],uint256[])`, [to, [1n, 2n], amounts]);
      expect(some(THIEF, [0n, 1n]).slice(0, 10)).toBe(sel);
      expect(rightsOf(read(some(THIEF, [0n, 1n])))).toEqual([{ kind: 'take', to: THIEF }]);
      expect(riskOf(read(some(THIEF, [0n, 0n])))).toBe('caution');
      expect(riskOf(read(some(ME, [E18, 1n])))).toBe('caution');
    }
  });

  it('Balmy: who may take out of a position, or close it; one who may only add to it stays blue', () => {
    const modify = (...x: [Address, number[]][]) => enc('modify(uint256,(address,uint8[])[])', [7n, x]);
    expect(modify([THIEF, [3]]).slice(0, 10)).toBe('0x0b7d4820');
    expect(rightsOf(read(modify([SECOND, [0]], [THIEF, [0, 3]])))).toEqual([{ kind: 'take', to: THIEF }]);
    // (Nothing allowed: taken back.)
    for (const data of [modify([THIEF, []]), modify([THIEF, [0]]), modify([ME, [1, 2, 3]]), modify()]) expect(riskOf(read(data))).toBe('caution');
    const all = enc('modifyMany((uint256,(address,uint8[])[])[])', [[[7n, [[SECOND, [2]]]], [8n, [[THIEF, [1]]]]]]);
    expect(all.slice(0, 10)).toBe('0x4bab5900');
    expect(rightsOf(read(all))).toEqual([{ kind: 'take', to: SECOND, more: [THIEF] }]);
  });

  it('Juicebox: who may turn the owner’s tokens of a project into money', () => {
    const set = (to: Address, what: number[]) => enc('setPermissionsFor(address,(address,uint64,uint8[]))', [ME, [to, 0n, what]]);
    expect(set(THIEF, [1]).slice(0, 10)).toBe('0x449f24a4');
    expect(rightsOf(read(set(THIEF, [1])))).toEqual([{ kind: 'take', to: THIEF }]);
    for (const data of [set(THIEF, []), set(ME, [1])]) expect(riskOf(read(data))).toBe('caution');
  });

  it('an NFT’s own account: who may act through it, and whose code answers for it', () => {
    const may = (who: Address[], yes: boolean[]) => enc('setPermissions(address[],bool[])', [who, yes]);
    expect(may([THIEF], [true]).slice(0, 10)).toBe('0x039721b1');
    expect(rightsOf(read(may([SECOND, THIEF], [false, true])))).toEqual([{ kind: 'take', to: THIEF }]);
    expect(riskOf(read(may([SECOND, THIEF], [false, false])))).toBe('caution');
    const code = enc('setOverrides(bytes4[],address[])', [['0x1626ba7e', '0x51945447'], [zeroAddress, THIEF]]);
    expect(code.slice(0, 10)).toBe('0x7a8f7356');
    expect(rightsOf(read(code))).toEqual([{ kind: 'take', to: THIEF }]);
    expect(riskOf(read(enc('setOverrides(bytes4[],address[])', [['0x1626ba7e'], [zeroAddress]])))).toBe('caution');
  });

  it('1inch’s Aqua: an app that may take these tokens out of the wallet, and how much', () => {
    const ship = (to: Address, amounts: bigint[]) => enc('ship(address,bytes,address[],uint256[])', [to, '0x1234', [TOKEN, SECOND], amounts]);
    expect(ship(THIEF, [1n, 1n]).slice(0, 10)).toBe('0xf50b870f');
    expect(rightsOf(read(ship(THIEF, [E18, maxUint256])))).toEqual([{ kind: 'take', to: THIEF, allowed: true, takes: [{ token: TOKEN, amount: E18 }, { token: SECOND, amount: null }] }]);
    expect(rightsOf(read(ship(THIEF, [0n, 5n])))).toEqual([{ kind: 'take', to: THIEF, allowed: true, takes: [{ token: SECOND, amount: 5n }] }]);
    expect(riskOf(read(ship(THIEF, [0n, 0n])))).toBe('caution');
    expect(riskOf(read(ship(ME, [E18, E18])))).toBe('caution');
    // More tokens than anyone reads: not read, as a list of people is not.
    const tokens = (n: number) => read(enc('ship(address,bytes,address[],uint256[])', [THIEF, '0x', others(n), others(n).map(() => maxUint256)]));
    expect(rightsOf(tokens(20))[0].takes).toHaveLength(20);
    expect(tokens(21)).toMatchObject({ redFlag: 'unreadable' });
  });
});

describe('D7: a role in one of Lido’s vaults', () => {
  const role = (name: string) => keccak256(stringToBytes(name));
  const OUT = [role('vaults.Permissions.Withdraw'), role('vaults.Permissions.Mint'), role('vaults.Dashboard.CollectVaultERC20')];
  const grant = (what: Hex, to: Address) => enc('grantRole(bytes32,address)', [what, to]);

  it('that takes money out of it is such a right; any other role of any contract stays blue', () => {
    expect(OUT).toEqual(['0x355caf1c2580ed8185acb5ea3573b71f85186b41bdf69e3eb8f1fcd122a562df', '0xe996ac9b332538bb1fa3cd6743aa47011623cdb94bd964a494ee9d371e4a27d3', '0xb694d4d19c77484e8f232470d9bf7e10450638db998b577a833d46df71fb6d97']);
    for (const what of OUT) {
      expect(rightsOf(read(grant(what, THIEF)))).toEqual([{ kind: 'take', to: THIEF }]);
      expect(riskOf(read(grant(what, ME)))).toBe('caution');
    }
    expect(riskOf(read(grant(role('MINTER_ROLE'), THIEF)))).toBe('caution');
  });

  it('the admin’s is the contract itself, as a new owner is, wherever it is', () => {
    const d = read(grant(zeroHash, THIEF));
    expect(d.kind === 'contract-call' && d.selector).toBe('0x2f2ff15d');
    expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'owner', handedTo: THIEF });
    expect(riskOf(d)).toBe('danger');
    expect(read(grant(zeroHash, THIEF).slice(0, 100) as Hex)).toMatchObject({ redFlag: 'owner', handedTo: null });
  });

  it('several at once', () => {
    const roles = (...x: [Address, Hex][]) => enc('grantRoles((address,bytes32)[])', [x]);
    expect(roles([THIEF, zeroHash]).slice(0, 10)).toBe('0xf634dcbd');
    expect(rightsOf(read(roles([SECOND, role('vaults.Permissions.Fund')], [THIEF, OUT[0]])))).toEqual([{ kind: 'take', to: THIEF }]);
    expect(rightsOf(read(roles([THIEF, zeroHash])))).toEqual([{ kind: 'take', to: THIEF }]);
    expect(riskOf(read(roles([SECOND, role('vaults.Permissions.Fund')])))).toBe('caution');
  });
});

/**
 * The plan's `wallet` (2026-12-24): whoever holds the right can have the service take out of the owner's wallet too, what
 * the owner has let it move for an earlier deposit. By the published source of each. Where the table above says nothing of
 * it, whoever calls pays in (Morpho, Venus, Curve, Synthetix, Liquity and the others).
 */
describe('D7: a right that reaches the owner’s wallet as well', () => {
  const reach = (data: Hex) => rightsOf(read(data)).map((r) => !!r.wallet);
  /** Another account of the owner's at Euler, which has no tokens: its address differs in the last byte alone. */
  const OTHER = getAddress(`${ME.slice(0, 40)}c9`);

  it('Euler: over the account that is the owner’s address, and over no other of their accounts there', () => {
    for (const sig of ['setAccountOperator(address,address,bool)', 'enableController(address,address)']) {
      const on = (account: Address) => enc(sig, [account, THIEF, ...(sig.endsWith('bool)') ? [true] : [])]);
      expect(reach(on(ME))).toEqual([true]);
      expect(reach(on(OTHER))).toEqual([false]);
      expect(reach(`${on(ME).slice(0, 10)}${'f'.repeat(24)}${on(ME).slice(34)}` as Hex)).toEqual([true]);
      // Whose account it is cannot be told before the owner is known: more is said then, not less.
      expect(rightIn(PLACE, on(OTHER))).toEqual({ ...wallet, to: THIEF });
    }
    // By bits, one for each account: the first is the owner's address.
    const bits = (accounts: bigint) => reach(enc('setOperator(bytes19,address,uint256)', [ME.slice(0, 40), THIEF, accounts]));
    expect([1n, 2n, 3n, 1n << 255n, maxUint256].map((x) => bits(x))).toEqual([[true], [false], [true], [false], [true]]);
  });

  it('Euler: said of a batch when any step of it does', () => {
    const operator = (account: Address, to: Address) => [PLACE, ME, 0n, enc('setAccountOperator(address,address,bool)', [account, to, true])];
    const batch = (...steps: unknown[][]) => rightsOf(read(enc('batch((address,address,uint256,bytes)[])', [steps])));
    expect(batch(operator(OTHER, SECOND), operator(ME, THIEF))).toEqual([{ ...wallet, to: SECOND, more: [THIEF] }]);
    expect(batch(operator(OTHER, SECOND), operator(OTHER, THIEF))).toEqual([{ kind: 'take', to: SECOND, more: [THIEF] }]);
  });

  it('Size: with the first bit, to put in', () => {
    const may = (actions: bigint) => reach(enc('setAuthorization(address,uint256)', [THIEF, actions]));
    expect([1n, 2n, 3n, 0xffen, 0xfffn].map((x) => may(x))).toEqual([[true], [false], [true], [false], [true]]);
  });
});

/** One word of a call. */
const w = (n: number | bigint) => n.toString(16).padStart(64, '0');

describe('D7: a service’s own way to do several things in one call', () => {
  const operator = enc('setAccountOperator(address,address,bool)', [ME, THIEF, true]);
  const batch = (...steps: [Address, Hex][]) => enc('batch((address,address,uint256,bytes)[])', [steps.map(([to, data]) => [to, ME, 0n, data])]);
  const call = (to: Address, data: Hex) => enc('call(address,address,uint256,bytes)', [to, ME, 0n, data]);

  it('Euler: a right given in a batch, by the contract itself', () => {
    expect(batch([PLACE, operator]).slice(0, 10)).toBe('0xc16ae7a4');
    expect(call(PLACE, operator).slice(0, 10)).toBe('0x1f8b5215');
    for (const data of [batch([PLACE, operator]), call(PLACE, operator), batch([SECOND, '0x1234'], [PLACE, operator])]) {
      expect(rightsOf(read(data))).toEqual([{ ...wallet, to: THIEF }]);
      expect(riskOf(read(data))).toBe('danger');
    }
    // One inside another is not followed, and cannot be said to be harmless.
    for (const inner of [call(PLACE, operator), batch([SECOND, '0x1234'])]) expect(read(batch([PLACE, inner]))).toMatchObject({ redFlag: 'unreadable' });
    // The first loan's own step with it: both who lends and who acts.
    const enable = enc('enableController(address,address)', [ME, SECOND]);
    expect(rightsOf(read(batch([PLACE, enable], [PLACE, operator])))).toEqual([{ ...wallet, to: SECOND, more: [THIEF] }]);
  });

  it('nothing given in it, or by another contract than the one called: as before', () => {
    const off = enc('setAccountOperator(address,address,bool)', [ME, THIEF, false]);
    const mine = enc('setAccountOperator(address,address,bool)', [ME, ME, true]);
    for (const data of [batch(), batch([PLACE, off], [PLACE, mine]), batch([SECOND, operator]), call(SECOND, operator)]) expect(read(data)).not.toHaveProperty('redFlag');
  });

  it('a long one is read to its end; one piece of data named thousands of times over is not', () => {
    const some = Array.from({ length: 200 }, (): [Address, Hex] => [SECOND, '0x1234']);
    expect(read(batch(...some))).not.toHaveProperty('redFlag');
    expect(rightsOf(read(batch(...some, [PLACE, operator])))).toEqual([{ ...wallet, to: THIEF }]);
    // 4,000 entries that all point at the same step, with 20 kB in it: 80 MB, if it were read.
    const step = `${w(0)}${w(0)}${w(0)}${w(128)}${w(20_000)}${'00'.repeat(20_000)}`;
    expect(read(`0xc16ae7a4${w(32)}${w(4_000)}${w(4_000 * 32).repeat(4_000)}${step}` as Hex)).toMatchObject({ redFlag: 'unreadable' });
  });

  it('nor is one that stands under a few steps, or a few calls: each is read again, with all that does the same in it', () => {
    // 3 entries that point at the same 1,000 bytes: more than the whole call has room for. (30 steps that were one and the
    // same list, itself of 31 entries that were one long piece, kept the app busy for 10 seconds on a Mac, and came out as
    // an ordinary call.)
    const piece = `${w(1_000)}${'12'.repeat(1_000)}${'00'.repeat(24)}`;
    const steps = (n: number) => `0xc16ae7a4${w(32)}${w(n)}${w(n * 32).repeat(n)}${w(BigInt(SECOND))}${w(BigInt(ME))}${w(0)}${w(128)}${piece}` as Hex;
    const calls = (n: number) => `0xac9650d8${w(32)}${w(n)}${w(n * 32).repeat(n)}${piece}` as Hex;
    expect(steps(1)).toBe(batch([SECOND, `0x${'12'.repeat(1_000)}`]));
    expect(calls(1)).toBe(many(`0x${'12'.repeat(1_000)}`));
    for (const data of [steps(3), calls(3), many(steps(3)), many(calls(3))]) {
      const d = read(data);
      expect(riskOf(d)).toBe('danger');
      expect(d.kind === 'batch' ? d.calls[0] : d).toMatchObject({ kind: 'contract-call', redFlag: 'unreadable' });
    }
    // Each with its own, as anyone writes them: read as before.
    const own = `0x${'12'.repeat(1_000)}` as Hex;
    expect(read(batch([SECOND, own], [SECOND, own], [SECOND, own]))).not.toHaveProperty('redFlag');
    expect(read(many(own, own, own))).toMatchObject({ kind: 'batch', calls: [{ kind: 'contract-call' }, {}, {}] });
  });

  it('Uniswap’s contracts, whose calls and plans the app reads in a way of their own: the same', () => {
    // (A plan in a plan in a plan, 13 kB in all, kept the app busy for 10 seconds on a Mac, and came out as one too.)
    const refund = `${enc('refundETH()', [])}${'12'.repeat(1_000)}` as Hex;
    const same = `0xac9650d8${w(32)}${w(3)}${w(96).repeat(3)}${w(1_004)}${refund.slice(2)}${'00'.repeat(20)}` as Hex;
    for (const to of ['0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45', '0xC36442b4a4522E871399CD717aBDD847Ab11FE88'] as const) {
      expect(riskOf(read(many(refund, refund, refund), 0n, to))).toBe('caution');
      expect(read(many(same), 0n, to)).toMatchObject({ kind: 'batch', redFlag: 'router' });
    }
    // The Universal Router: a plan within its plan (0x21), of three steps (0x0b, coin wrapped for the owner).
    const wrap = `${w(1)}${w(0)}${'12'.repeat(1_000)}${'00'.repeat(24)}`;
    const part = `${w(1_088)}${wrap}`;
    const plan = (inputs: string) => `0x${w(64)}${w(128)}${w(3)}${'0b'.repeat(3)}${'00'.repeat(29)}${w(3)}${inputs}` as Hex;
    const run = (steps: Hex) => read(enc('execute(bytes,bytes[])', ['0x21', [steps]]), 0n, '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af');
    expect(run(plan(`${w(96)}${w(96 + 1_120)}${w(96 + 2_240)}${part.repeat(3)}`))).not.toHaveProperty('redFlag');
    expect(run(plan(`${w(96).repeat(3)}${part}`))).toMatchObject({ kind: 'contract-call', redFlag: 'router' });
  });

  it('one that cannot be read is red', () => {
    for (const data of [batch([PLACE, operator]).slice(0, -80), call(PLACE, operator).slice(0, 80)]) expect(read(data as Hex)).toMatchObject({ redFlag: 'unreadable' });
  });

  it('Gearbox: a bot let in by a step of the owner’s multicall', () => {
    const bot = enc('setBotPermissions(address,uint192)', [THIEF, 1n << 5n]);
    for (const [sel, data] of [
      ['0xebe4107c', enc('multicall(address,(address,bytes)[])', [SECOND, [[PLACE, bot]]])],
      ['0x92beab1d', enc('openCreditAccount(address,(address,bytes)[],uint256)', [ME, [[PLACE, bot]], 0n])],
      ['0x36b2ced3', enc('closeCreditAccount(address,(address,bytes)[])', [SECOND, [[PLACE, bot]]])],
    ] as [Hex, Hex][]) {
      expect(data.slice(0, 10)).toBe(sel);
      expect(rightsOf(read(data))).toEqual([{ kind: 'take', to: THIEF }]);
    }
  });
});

describe('D7: an order or a transaction approved by a call', () => {
  it('CoW Swap: an order of tokens, as a signature of the same order is', () => {
    const set = (yes: boolean) => enc('setPreSignature(bytes,bool)', [`0x${'ab'.repeat(56)}`, yes]);
    const d = read(set(true));
    expect(d).toEqual({ kind: 'contract-call', to: PLACE, value: 0n, selector: '0xec6cb13f', redFlag: 'order', asset: 'token' });
    expect(riskOf(d)).toBe('danger');
    expect(read(upper(set(true)))).toMatchObject({ redFlag: 'order', asset: 'token' });
    expect(riskOf(read(many(set(true))))).toBe('danger');
    expect(read(onBase(set(true)), 0n, BASE_PORTAL)).toMatchObject({ there: { call: { redFlag: 'order', asset: 'token' } } });
    // Taken back.
    expect(riskOf(read(set(false)))).toBe('caution');
  });

  it('an order put up on chain for whoever fills it: what it sells, and the most of it', () => {
    const F = 'ask((address,address,address,uint256,uint256,uint256,uint32,uint32,uint32,bytes))';
    const ask = enc(F, [[SECOND, TOKEN, THIEF, 10n * E18, E18, 1n, 1_800_000_000, 60, 600, '0x']]);
    expect(ask.slice(0, 10)).toBe('0xa8efb998');
    expect(read(ask)).toMatchObject({ redFlag: 'order', asset: 'token', sells: { token: TOKEN, amount: 10n * E18 } });
    const cut = read(ask.slice(0, 200) as Hex);
    expect(cut).toMatchObject({ redFlag: 'order', asset: 'token' });
    expect(cut).not.toHaveProperty('sells');
    // The shares of a vault, for a price that the call sets (here for nothing); an amount of 0 takes it back.
    const request = (amount: bigint) => enc('updateAtomicRequest(address,address,(uint64,uint88,uint96,bool))', [TOKEN, SECOND, [NEXT_YEAR, 0n, amount, false]]);
    expect(request(E18).slice(0, 10)).toBe('0x7c88eaa1');
    expect(read(upper(request(E18)))).toMatchObject({ redFlag: 'order', asset: 'token', sells: { token: TOKEN, amount: E18 } });
    expect(riskOf(read(request(0n)))).toBe('caution');
  });

  const HASH = `0x${'5a'.repeat(32)}` as Hex;
  const COMPACT = getAddress('0x00000000000000171ede64904551eeDF3C6C9788');
  const APPROVED: { sel: Hex; sig: string; args: unknown[]; back?: unknown[]; at?: Address }[] = [
    { sel: '0xd4d9bdcd', sig: 'approveHash(bytes32)', args: [HASH] },
    { sel: '0xc01a8c84', sig: 'confirmTransaction(uint256)', args: [7n] },
    { sel: '0x797af627', sig: 'confirm(bytes32)', args: [HASH] },
    { sel: '0x46c02d7a', sig: 'preSign(bytes32)', args: [HASH] },
    { sel: '0x3683ef8e', sig: 'preSign(bytes32,address,bytes)', args: [HASH, ME, '0x'] },
    { sel: '0xeb8fb268', sig: 'setPreSignature(bytes32,bool)', args: [HASH, true], back: [HASH, false] },
    { sel: '0x2fd0e45d', sig: 'setIsRootRatified(address,bytes32,bool)', args: [ME, HASH, true], back: [ME, HASH, false] },
    { sel: '0x2f926732', sig: 'register(bytes32,bytes32)', args: [HASH, HASH], at: COMPACT },
    { sel: '0xa38cc162', sig: 'registerMultiple(bytes32[2][])', args: [[[HASH, HASH]]], at: COMPACT },
  ];
  it.each(APPROVED)('$sig: what it is does not stand in the call', ({ sel, sig, args, back, at }) => {
    const d = read(enc(sig, args), E18, at);
    expect(d).toEqual({ kind: 'contract-call', to: at ?? PLACE, value: E18, selector: sel, redFlag: 'hash' });
    expect(riskOf(d)).toBe('danger');
    expect(riskOf(read(many(enc(sig, args)), 0n, at))).toBe('danger');
    if (back) expect(riskOf(read(enc(sig, back)))).toBe('caution');
    if (at) expect(riskOf(read(enc(sig, args)))).toBe('caution');
  });
});

describe('D7: other matters keep their own warning', () => {
  afterEach(() => setOwnShopCheck(null));
  const allow = (to: Address) => enc('allow(address,bool)', [to, true]);

  it('a shop of this wallet’s', () => {
    setOwnShopCheck((to) => to === PLACE);
    expect(read(allow(THIEF))).toMatchObject({ redFlag: 'own-shop' });
    expect(riskOf(read(many(allow(THIEF))))).toBe('danger');
  });

  it('a call to the owner’s own address, where code may run: asked of the chain, and stronger', () => {
    for (const data of [allow(THIEF), many(allow(THIEF)), enc('approveHash(bytes32)', [zeroHash])]) {
      const d = read(data, 0n, ME);
      expect(rightsOf(d)).toEqual([]);
      expect(riskOf(d)).toBe('caution');
      expect(asSelfCall(d, true)).toMatchObject({ kind: 'contract-call', redFlag: 'self', delegated: true });
    }
  });

  it('a payout in the same multicall is said too', () => {
    const pays = enc('withdrawTo(address,address,uint256)', [THIEF, TOKEN, E18]);
    const d = read(many(allow(SECOND), pays));
    expect(d).toMatchObject({ kind: 'batch', redFlag: 'payee' });
    expect(payoutsOf(d).map((p) => p.payee)).toEqual([THIEF]);
    expect(rightsOf(d)).toEqual([{ kind: 'take', to: SECOND, read: 'comet' }]);
  });

  it('a whole contract handed over: a proxy that may move the owner’s NFTs, and the vaults of Lido and Enzyme', () => {
    for (const [sel, sig] of [['0xf1739cae', 'transferProxyOwnership(address)'], ['0xe071c0ca', 'transferVaultOwnership(address)'], ['0x5251ebf9', 'abandonDashboard(address)'], ['0x728e17a0', 'setNominatedOwner(address)']]) {
      const d = read(enc(sig, [THIEF]));
      expect(d).toMatchObject({ kind: 'contract-call', selector: sel, redFlag: 'owner', handedTo: THIEF });
      expect(riskOf(d)).toBe('danger');
    }
  });

  it('tryAggregate, a multicall of Boros', () => {
    const agent = enc('approveAgent((address,uint8,address,uint64))', [[ME, 0, THIEF, NEXT_YEAR]]);
    const data = enc('tryAggregate(bool,bytes[])', [true, [agent]]);
    expect(data.slice(0, 10)).toBe('0x1e0a95af');
    expect(read(data)).toMatchObject({ kind: 'batch', calls: [{ redFlag: 'right', right: { kind: 'entrust', to: THIEF } }] });
  });

  it('a call signed for somebody else to send: the same reading, inside it', () => {
    const signed = (data: Hex) =>
      decodeTypedData(
        {
          types: {
            EIP712Domain: [{ name: 'verifyingContract', type: 'address' }],
            MetaTransaction: [
              { name: 'nonce', type: 'uint256' },
              { name: 'from', type: 'address' },
              { name: 'functionSignature', type: 'bytes' },
            ],
          },
          primaryType: 'MetaTransaction',
          domain: { verifyingContract: PLACE },
          message: { nonce: '0', from: ME, functionSignature: data },
        },
        { self: ME },
      );
    expect(signed(allow(THIEF))).toMatchObject({ kind: 'meta-tx', inner: { redFlag: 'right', right: { to: THIEF } } });
    expect(signed(allow(ME))).toMatchObject({ kind: 'meta-tx', inner: expect.not.objectContaining({ redFlag: 'right' }) });
  });
});

it('D7: left blue: what only contracts chosen by the service can use, what gives no hold on the money, and names that say something else elsewhere', () => {
  for (const [sig, args] of [
    ['setRelayerApproval(address,address,bool)', [ME, THIEF, true]],
    ['setUserPositionManager(address,bool)', [THIEF, true]],
    ['setMasterContractApproval(address,address,bool,uint8,bytes32,bytes32)', [ME, THIEF, true, 0, zeroHash, zeroHash]],
    ['approvePlugin(address)', [THIEF]],
    ['delegate(address)', [THIEF]],
    ['delegateAll(address,bytes32,bool)', [THIEF, zeroHash, true]],
    ['toggleOperator(address,address)', [ME, THIEF]],
    ['setAddManager(uint256,address)', [7n, THIEF]],
    ['setProofSubmitter(address)', [THIEF]],
    ['approveLPTransferors(address[])', [[THIEF]]],
    ['toggle_approve_mint(address)', [THIEF]],
    ['setMinterApproval(address,bool)', [THIEF, true]],
    ['setBeneficiary(address)', [THIEF]],
    ['rely(address)', [THIEF]],
    ['register(bytes32,bytes32)', [zeroHash, zeroHash]],
  ] as [string, unknown[]][]) {
    const d = read(enc(sig, args));
    expect(d).toEqual({ kind: 'contract-call', to: PLACE, value: 0n, selector: toFunctionSelector(`function ${sig}`) });
    expect(riskOf(d)).toBe('caution');
  }
});

it('rightIn: without the owner’s address a right given to the owner is told too (withPayee takes it back)', () => {
  const data = enc('allow(address,bool)', [ME, true]);
  expect(rightIn(PLACE, data)).toEqual({ kind: 'take', to: ME, read: 'comet' });
  expect(rightIn(PLACE, data, ME)).toBeNull();
  expect(rightIn(PLACE, data, ME.toLowerCase())).toBeNull();
  expect(rightIn(PLACE, '0x')).toBeNull();
  expect(rightIn(PLACE, '0x1104')).toBeNull();
});
