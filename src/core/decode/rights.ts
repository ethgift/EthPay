import { decodeFunctionData, getAddress, parseAbi, toFunctionSelector, type AbiFunction, type Address, type Hex } from 'viem';

import { noLimit } from './noLimit';

/**
 * A right over what the owner has put into a service, given by a transaction and lasting until it is taken back. Not an
 * ERC-20 allowance or an NFT operator (decode.ts reads those): the service keeps these in a list of its own, under a
 * function of its own (audits A4-L58, A4-L127, A4-J125). Red when one is given, with who gets it whole on the sheet (the
 * owner's decision D7 of 2026-12-24).
 *
 * 'take': the holder may take out what is deposited there, now and later (Compound III's allow, Morpho's
 * setAuthorization). 'borrow': the holder may borrow in the owner's name, on the owner's deposit (Aave's
 * approveDelegation). 'rewards': from now on the holder is paid what would come to the owner from there (rewards, prizes,
 * fees), at most services what has gathered already too; the deposit itself stays (EigenLayer's setClaimerFor).
 * 'entrust': the holder acts there in the owner's place, with what the owner has there. It is not paid out to them, but a
 * part or all of it can be lost by what they do (EigenLayer's delegateTo: the stake is cut for a fault of theirs; somebody
 * who trades for the owner).
 */
export type RightKind = 'take' | 'borrow' | 'rewards' | 'entrust';

export type Right = {
  kind: RightKind;
  /**
   * Who gets it; null when the call does not hold an address where it should, and when it names a key (`key`). The zero
   * address only with `over`, at the two contracts that take it as the new owner: nobody gets it, and it is lost.
   */
  to: Address | null;
  /** It goes to whoever has a key that the call names, which is no address. */
  key?: true;
  /** The others who get one by the same call, each once: a list of them (dYdX's setOperators), or several steps in one call (Euler's batch). */
  more?: Address[];
  /**
   * 'borrow' and 'take': the most that may be borrowed or taken, null for no limit; left out where the function names no
   * such amount. In the smallest units of what the called contract lends with `read` 'aave-debt'; anywhere else in units
   * the app does not know (shares, or a reserve's own token).
   */
  upTo?: bigint | null;
  /** At stake is no deposit, but what the owner has let this contract move: tokens (Bebop's order signers) or NFTs (OpenSea's old proxies). */
  allowed?: true;
  /** The holder takes the owner's place for good, now or once they say yes: the owner can take nothing out any more (Rocket Pool's withdrawal address). The sheet says so. */
  over?: true;
  /**
   * What the owner has let the service move before, for a deposit or a trade, is within reach in the wallet too: the holder
   * can have the service take it in, and then out to themselves ('take'), or trade with it ('entrust'). By the published
   * source of each: most services take in what the caller has, and nobody else's (Morpho, Venus, Curve). Not set for
   * Compound III, where holdings.ts reads how much was let (`read` 'comet').
   */
  wallet?: true;
  /** The tokens that the call itself names, with the most that may be taken of each, null for no limit (1inch's Aqua, Superfluid's streams). */
  takes?: { token: Address; amount: bigint | null }[];
  /** How src/wallet/holdings.ts can read what is at stake; left out where it cannot be read (Morpho's markets). */
  read?: 'comet' | 'aave-debt' | 'eigenlayer';
};

/**
 * Where a function names who gets the right (`to`: the number of that word; 'key': it names a key), and what else its
 * words say. `yes`: the word with the yes; a no (0) takes the right back. Where that word is a list of what is allowed
 * (bits), a level or a time, any of it is read as all, but for what `may` says is not enough to take anything. `upTo`:
 * the word with the limit; 0 takes it back too. `roles`: the first word names what is allowed, and only these are such a
 * right. `only`: told at these contracts alone (small letters), since the name is a plain word that says something else
 * elsewhere, and nobody is to be warned falsely. `wallet`: as in Right, or what in the call tells it. `takes`: the word with
 * a token of the owner's, all of which is within reach. `lost`: told also when it goes to nobody (0): the contract takes
 * that, and what is there is nobody's then.
 */
type Place = {
  to: number | 'key';
  yes?: number;
  may?: (yes: bigint) => boolean;
  upTo?: number;
  roles?: ReadonlySet<bigint>;
  only?: readonly string[];
  wallet?: true | ((data: Hex, self?: string) => boolean);
  takes?: number;
  lost?: true;
} & Pick<Right, 'allowed' | 'over' | 'read'>;

/** The roles that take money out of one of Lido's vaults: hashes of the names that its Dashboard has for them. */
const LIDO_ROLES: ReadonlySet<bigint> = new Set([
  0x355caf1c2580ed8185acb5ea3573b71f85186b41bdf69e3eb8f1fcd122a562dfn, // vaults.Permissions.Withdraw: the ETH
  0xe996ac9b332538bb1fa3cd6743aa47011623cdb94bd964a494ee9d371e4a27d3n, // vaults.Permissions.Mint: stETH made against it
  0xb694d4d19c77484e8f232470d9bf7e10450638db998b577a833d46df71fb6d97n, // vaults.Dashboard.CollectVaultERC20: other tokens
]);

/**
 * Euler: the first word is one of the owner's accounts there. What an account puts in comes from its own address, and only
 * the one that is the owner's has tokens. (Before the owner is known it may be that one: `self`.)
 */
const overMain = (data: Hex, self?: string): boolean => !self || data.slice(34, 74).toLowerCase() === self.slice(2).toLowerCase();
/** The first bit of a word: Euler's for that same account, Size's for putting tokens in. */
const firstBit = (at: number) => (data: Hex): boolean => (word(data, at) & 1n) === 1n;

/** AirSwap's two contracts, at the same addresses on every network; and its older one. */
const AIRSWAP = ['0xd82e10b9a4107939e55fcca9b53a9ede6cf2fc46', '0x01b28aa66a54c6f2be5c2ef905a2329270cca96f'];
const AIRSWAP_V2 = ['0x4572f2554421bd64bef1c22c8a81840e8d496bea'];

/**
 * The functions that give such a right, told by the function and not by the contract, so that a service's next market
 * and its copies are read too. Each was read in the published source of a service, and nearly all in the code of its
 * contract on chain, on 2026-12-24; each lets the caller name any address. A function may stand here twice, when it names
 * two who get a right, or when it depends on the contract which of the two does: both are named then.
 *
 * Not here, and blue as before: a right that only addresses let in by the service's own governance can use (Balancer's
 * setRelayerApproval, Aave V4's setUserPositionManager, BentoBox's setMasterContractApproval, GMX's approvePlugin); one
 * to vote, to add to a deposit or to set a rate; a role in a contract that the caller runs (grantRole; that of an admin
 * is read as the owner's in decode.ts); and the forms that hand in a signature (allowBySig), since that signature had a
 * red sheet of its own.
 */
const RIGHTS: Record<RightKind, [string, Place][]> = {
  take: [
    // Lending. Compound III (its market takes approve(address,uint256) without a limit for the same yes: decode.ts reads
    // that one as an allowance). Morpho, the one it had on Aave, and its fixed-rate markets; Olympus's Cooler, until a
    // time; Size, by bits; BendDAO, of one token; Notional.
    ['allow(address to, bool yes)', { to: 0, yes: 1, read: 'comet' }],
    ['setAuthorization(address to, bool yes)', { to: 0, yes: 1 }],
    ['approveManager(address to, bool yes)', { to: 0, yes: 1 }],
    ['setIsAuthorized(address to, bool yes, address onBehalf)', { to: 0, yes: 1, wallet: true }],
    ['setAuthorization(address to, uint96 until)', { to: 0, yes: 1 }],
    ['setAuthorization(address to, uint256 actions)', { to: 0, yes: 1, wallet: firstBit(1) }],
    ['setAuthorization(uint32 pool, address token, address to, bool yes)', { to: 2, yes: 3 }],
    ['setApproval(address to, bool yes)', { to: 0, yes: 1, wallet: true }],
    // Maker, and Sky's staking; Reflexer, made as Maker is.
    ['hope(address to)', { to: 0 }],
    ['hope(address owner, uint256 index, address to)', { to: 2 }],
    ['cdpAllow(uint256 vault, address to, uint256 yes)', { to: 1, yes: 2 }],
    ['urnAllow(address to, uint256 yes)', { to: 0, yes: 1 }],
    ['approveSAFEModification(address to)', { to: 0 }],
    ['allowSAFE(uint256 safe, address to, uint256 yes)', { to: 1, yes: 2 }],
    ['allowHandler(address to, uint256 yes)', { to: 0, yes: 1 }],
    // Euler: who acts for an account, or for some of the owner's; and the one that lends to it, which may do anything
    // with all that the account has put up. (Every first loan at Euler names its own vault so: the call does not tell it
    // from a stranger's contract.) Arcadia: the same, with a lender that may come later; and its asset managers.
    ['setAccountOperator(address account, address to, bool yes)', { to: 1, yes: 2, wallet: overMain }],
    ['setOperator(bytes19 owner, address to, uint256 accounts)', { to: 1, yes: 2, wallet: firstBit(2) }],
    ['enableController(address account, address to)', { to: 1, wallet: overMain }],
    ['openMarginAccount(address to)', { to: 0, wallet: true }],
    ['setApprovedCreditor(address to)', { to: 0, wallet: true }],
    ['setAssetManager(address to, bool yes)', { to: 0, yes: 1, wallet: true }],
    // Liquity V2: who receives what a loan's manager takes out (the manager himself: 'entrust').
    ['setRemoveManagerWithReceiver(uint256 loan, address manager, address to)', { to: 2, yes: 1 }],
    // Venus; Curve's crvUSD and LlamaLend; Prisma; Synthetix V3, by the name of what is allowed; GMX's first vault;
    // Squeeth; SYMMIO's accounts, by the functions.
    ['updateDelegate(address to, bool yes)', { to: 0, yes: 1 }],
    ['approve(address to, bool yes)', { to: 0, yes: 1 }],
    ['setDelegateApproval(address to, bool yes)', { to: 0, yes: 1 }],
    ['grantPermission(uint128 account, bytes32 what, address to)', { to: 2 }],
    ['addRouter(address to)', { to: 0 }],
    ['updateOperator(uint256 vault, address to)', { to: 1 }],
    ['delegateAccess(address account, address to, bytes4 what, bool yes)', { to: 1, yes: 3 }],
    ['delegateAccesses(address account, address to, bytes4[] what, bool yes)', { to: 1, yes: 3 }],
    // Gearbox: a bot, by the bits of what it may do; the second is a step in a multicall of its own (below).
    ['setBotPermissions(address account, address to, uint192 bits)', { to: 1, yes: 2 }],
    ['setBotPermissions(address to, uint192 bits)', { to: 0, yes: 1 }],
    // Up to an amount: Aave V4, of one reserve; Alchemix, of one token's shares; Ajna, of the caller's shares by price;
    // Superform, of one vault's shares.
    ['approveWithdraw(address spoke, uint256 reserve, address to, uint256 amount)', { to: 2, upTo: 3 }],
    ['approveWithdraw(address to, address token, uint256 shares)', { to: 0, upTo: 2 }],
    ['increaseLPAllowance(address to, uint256[] prices, uint256[] amounts)', { to: 0 }],
    ['setApprovalForOne(address to, uint256 id, uint256 shares)', { to: 0, upTo: 2 }],
    ['increaseAllowance(address to, uint256 id, uint256 more)', { to: 0, yes: 2 }],
    // Circle's Gateway (USDC on every network at once), Uniswap's The Compact, and what is kept in zkSync Lite.
    ['addDelegate(address token, address to)', { to: 1 }],
    ['assignEmissary(bytes12 lock, address to)', { to: 1 }],
    ['setAuthPubkeyHash(bytes key, uint32 nonce)', { to: 'key' }],
    // Stakes: Yearn's boosted staker, by a level (1: may only put more in); one of Lido's vaults; The Graph, where a
    // service named with them may cut the stake; who takes a Rocket Pool node's ETH and RPL out, and who is paid the bond
    // and the rewards of a node at Lido or Stader. (Whoever it was before can change nothing any more then. Only a node's
    // manager at Lido who is let name them, by changeNodeOperatorRewardAddress, can name another one again.)
    ['setApprovedCaller(address to, uint8 level)', { to: 0, yes: 1, may: (level) => level > 1n }],
    ['grantRole(bytes32 role, address to)', { to: 1, roles: LIDO_ROLES }],
    ['setOperator(address service, address to, bool yes)', { to: 1, yes: 2 }],
    ['setWithdrawalAddress(address node, address to, bool now)', { to: 1, over: true }],
    ['setRPLWithdrawalAddress(address node, address to, bool now)', { to: 1, over: true }],
    ['proposeNodeOperatorRewardAddressChange(uint256 node, address to)', { to: 1, over: true }],
    ['changeNodeOperatorRewardAddress(uint256 node, address to)', { to: 1 }],
    ['proposeRewardAddress(address node, address to)', { to: 1, over: true }],
    // Superfluid's streams of money, by bits (4: may only stop one), of all that the wallet has of one token; and UNCX,
    // where tokens or a position are locked for a time (its first contract takes nobody as the new owner too).
    ['grantPermissions(address token, address to)', { to: 1, allowed: true, takes: 0 }],
    ['updateFlowOperatorPermissions(address token, address to, uint8 bits, int96 rate)', { to: 1, yes: 2, may: (bits) => (bits & 3n) !== 0n, allowed: true, takes: 0 }],
    ['transferLockOwnership(uint256 lock, address to)', { to: 1, over: true }],
    ['transferLockOwnership(address token, uint256 index, uint256 lock, address to)', { to: 3, over: true, lost: true }],
    // A contract that holds all of the owner's positions, or their money: who may act through a DSProxy, or through a
    // Summer.fi account; the owners of a wallet with several, and of a Coinbase smart wallet. (Summer.fi's changeOwner
    // names the new owner first, and the account; the one of the oldest wallets the owner who goes, and then the new one,
    // who may be nobody.)
    ['setAuthority(address to)', { to: 0, wallet: true }],
    ['permit(address to, address account, bool yes)', { to: 0, yes: 2, wallet: true }],
    ['changeOwner(address to, address account)', { to: 0, over: true, wallet: true }],
    ['changeOwner(address owner, address to)', { to: 1, over: true, lost: true }],
    ['addOwner(address to)', { to: 0 }],
    ['addOwnerAddress(address to)', { to: 0 }],
    ['addOwnerPublicKey(bytes32 x, bytes32 y)', { to: 'key' }],
    // The tokens and NFTs that the owner has let the contract move: new code for a proxy (OpenSea made one for each of
    // its first users, and it may still move their NFTs), and who may sign orders in the owner's name at Bebop, 0x and
    // AirSwap (its older contract: the one who signs, and the one who sends). Many a token has an authorize(address) for
    // whoever made it, so AirSwap's are told by the contract.
    ['upgradeTo(address to)', { to: 0, allowed: true }],
    ['upgradeToAndCall(address to, bytes data)', { to: 0, allowed: true }],
    ['registerAllowedOrderSigner(address to, bool yes)', { to: 0, yes: 1, allowed: true }],
    ['setSignatureValidatorApproval(address to, bool yes)', { to: 0, yes: 1, allowed: true }],
    ['authorize(address to)', { to: 0, allowed: true, only: AIRSWAP }],
    ['authorizeSigner(address to)', { to: 0, allowed: true, only: AIRSWAP_V2 }],
    ['authorizeSender(address to)', { to: 0, allowed: true, only: AIRSWAP_V2 }],
  ],
  borrow: [
    // Aave and its copies, of one token; Aave V4, of one reserve; Alchemix, and its V3 with a number for each loan.
    ['approveDelegation(address to, uint256 amount)', { to: 0, upTo: 1, read: 'aave-debt' }],
    ['approveBorrow(address spoke, uint256 reserve, address to, uint256 amount)', { to: 2, upTo: 3 }],
    ['approveMint(address to, uint256 amount)', { to: 0, upTo: 1 }],
    ['approveMint(uint256 loan, address to, uint256 amount)', { to: 1, upTo: 2 }],
    // Silo: who may borrow in the owner's name, or pass a debt of their own on to the owner.
    ['setReceiveApproval(address to, uint256 shares)', { to: 0, upTo: 1 }],
    ['increaseReceiveAllowance(address to, uint256 more)', { to: 0, yes: 1 }],
  ],
  entrust: [
    // EigenLayer (audit A4-J125).
    ['delegateTo(address to, (bytes signature, uint256 expiry) approval, bytes32 salt)', { to: 0, read: 'eigenlayer' }],
    ['redelegate(address to, (bytes signature, uint256 expiry) approval, bytes32 salt)', { to: 0, read: 'eigenlayer' }],
    // Who trades with what the owner has at an exchange: gTrade, Ostium, Avantis and GMX, where each trade is paid out of
    // the owner's wallet, as far as it was let; Boros, Lighter. (Elsewhere a setDelegate names who votes.)
    ['setTradingDelegate(address to)', { to: 0, wallet: true }],
    ['setDelegate(address to)', { to: 0, wallet: true, only: ['0x6d0ba1f9996dbd8885827e1b2e8f6593e7702411'] }],
    ['setDelegate(address to, uint256 until)', { to: 0, yes: 1, wallet: true, only: ['0x44914408af82bc9983bbb330e3578e1105e11d4e'] }],
    ['addSubaccount(address to)', { to: 0, wallet: true }],
    ['approveAgent((address root, uint8 account, address to, uint64 until) agent)', { to: 2, yes: 3 }],
    ['changePubKey(uint48 account, uint8 index, bytes key)', { to: 'key' }],
    // UMA: who votes with the owner's stake, which is cut for a wrong vote.
    ['setDelegate(address to)', { to: 0, only: ['0x004395edb43efca9885cedad51ec9faf93bd34ac'] }],
    // Aave V3: which of the deposits secure the loans. Liquity V2: a loan's manager, where what comes out is the owner's.
    // Enzyme: who may move a vault to other rules. Lido: who runs a node with the owner's bond, once they say yes; with some
    // nodes they may name who is paid as well (changeNodeOperatorRewardAddress), which the call does not tell.
    ['approvePositionManager(address to, bool yes)', { to: 0, yes: 1 }],
    ['setRemoveManager(uint256 loan, address to)', { to: 1 }],
    ['setRemoveManagerWithReceiver(uint256 loan, address to, address receiver)', { to: 1 }],
    ['setMigrator(address to)', { to: 0 }],
    ['proposeNodeOperatorManagerAddressChange(uint256 node, address to)', { to: 1 }],
  ],
  rewards: [
    // EigenLayer, for the caller or for an operator that is theirs; Merkl, and by way of an Arcadia account; Aave's
    // Umbrella, and FiRM's INV; FiRM's other escrows.
    ['setClaimerFor(address to)', { to: 0 }],
    ['setClaimerFor(address earner, address to)', { to: 1 }],
    ['setClaimRecipient(address to, address token)', { to: 0 }],
    ['setMerklOperators(address[] operators, bool[] yes, bytes[] data, address to, address[] tokens)', { to: 3 }],
    ['setClaimer(address to, bool yes)', { to: 0, yes: 1 }],
    ['allowClaimOnBehalf(address to)', { to: 0 }],
    // Curve's gauges and Convex's FXS (both were read as a payout before, audit A4-J150); Yearn's gauges; the markets for
    // votes, of which Votium's names it by a plain word.
    ['set_rewards_receiver(address to)', { to: 0 }],
    ['setRewardRedirect(address to)', { to: 0 }],
    ['setRecipient(address to)', { to: 0 }],
    ['setRewardForwarding(address to)', { to: 0 }],
    ['setRegistry(address to)', { to: 0, only: ['0x92e6e43f99809df84ed2d533e1fd8017eb966ee2'] }],
    // Validators and stakes: SSV's fees, The Graph, Tally's staking and Uniswap's (from now on only). PoolTogether: a
    // contract that says who gets a prize, and who has the chance to win one with this deposit (Ethereum, Base, Arbitrum
    // One). The fees of a position that is locked, at UNCX and at Clanker (the second of each pair: who may change it).
    ['setFeeRecipientAddress(address to)', { to: 0 }],
    ['setRewardsDestination(address to)', { to: 0 }],
    ['alterClaimer(uint256 deposit, address to)', { to: 1 }],
    ['alterBeneficiary(uint256 deposit, address to)', { to: 1 }],
    ['setHooks((bool before, bool after, address to) hooks)', { to: 2, yes: 0 }],
    ['delegate(address vault, address to)', { to: 1, only: ['0x4d5f2cd31701f3e5de77b3f89ee7b80eb87b4acc', '0x7e63601f7e28c758feccf8cdf02f6598694f44c6', '0x971ecc4e75c5fcfd8fc3eadc8f0c900b5914dc75'] }],
    ['setCollectAddress(uint256 lock, address to)', { to: 1 }],
    ['setAdditionalCollector(uint256 lock, address to)', { to: 1 }],
    ['updateRewardRecipient(address token, uint256 index, address to)', { to: 2 }],
    ['updateRewardAdmin(address token, uint256 index, address to)', { to: 2 }],
    ['updateCreatorRewardRecipient(uint256 position, address to)', { to: 1 }],
    ['updateCreatorRewardAdmin(uint256 position, address to)', { to: 1 }],
  ],
};

/** Made when the first call is read, and kept: there are many hashes in it, and the start of the app does not wait for them. */
const once = <T>(make: () => T): (() => T) => {
  let made: T | undefined;
  return () => (made ??= make());
};

/** The heaviest first: with several rights in one call, it is the one that the sheet speaks of. */
const KINDS: readonly RightKind[] = ['take', 'borrow', 'entrust', 'rewards'];
/** The table by the first four bytes of a call. */
const places = once(() => {
  const all = new Map<string, (Place & { kind: RightKind })[]>();
  for (const kind of KINDS) {
    for (const [f, at] of RIGHTS[kind]) {
      const sel = toFunctionSelector(`function ${f}`);
      all.set(sel, [...(all.get(sel) ?? []), { ...at, kind }]);
    }
  }
  return all;
});

/** Calls that name in lists who gets a right, or what it is over. */
const LIST_ABI = parseAbi([
  // Each with a yes or a no: dYdX's first exchange and Dolomite, and Arcadia's accounts.
  'function setOperators((address to, bool yes)[] list)',
  'function setAssetManagers(address[] to, bool[] yes, bytes[] data)',
  // Enzyme: who trades with what is in a vault. One of Lido's vaults, as grantRole above.
  'function addAssetManagers(address[] to)',
  'function grantRoles((address to, bytes32 role)[] list)',
  // Superform's shares of several vaults.
  'function setApprovalForMany(address to, uint256[] ids, uint256[] shares)',
  'function increaseAllowanceForMany(address to, uint256[] ids, uint256[] more)',
  // Balmy (it was Mean Finance): who may add to a position (0), and make it smaller, take out of it or close it (1 to 3).
  'struct May { address to; uint8[] what; }',
  'struct Position { uint256 id; May[] list; }',
  'function modify(uint256 id, May[] list)',
  'function modifyMany(Position[] positions)',
  // Juicebox: what a project's tokens are worth, by numbers for what is allowed.
  'function setPermissionsFor(address account, (address to, uint64 project, uint8[] what) one)',
  // An NFT's own account (Tokenbound, ERC-6551): who may act through it, and whose code answers for it.
  'function setPermissions(address[] to, bool[] yes)',
  'function setOverrides(bytes4[] what, address[] to)',
  // 1inch's Aqua: an app that may take these tokens out of the owner's wallet, for anyone, by rules that cannot be read.
  'function ship(address to, bytes rules, address[] tokens, uint256[] amounts)',
]);
/** The most others who get a right by one call, and the most tokens it names: more than that is not a list anyone reads (as audit A4-L52), and the call is not read. */
const MAX_MORE = 20;

/**
 * A service's own way to carry out several calls in one, where each says which contract it is for: Euler's, and Gearbox's.
 * Those for the called contract itself are done as the owner's own, so a right may hide in them. (The others are not read:
 * audit A4-L126.)
 */
const BUNDLE_ABI = parseAbi([
  'function batch((address target, address account, uint256 value, bytes data)[] steps)',
  'function call(address target, address account, uint256 value, bytes data)',
  'function multicall(address account, (address target, bytes data)[] steps)',
  'function openCreditAccount(address account, (address target, bytes data)[] steps, uint256 referral)',
  'function closeCreditAccount(address account, (address target, bytes data)[] steps)',
]);
const numbers = (abi: readonly AbiFunction[]) => new Set<string>(abi.map((f) => toFunctionSelector(f)));
const lists = once(() => numbers(LIST_ABI));
const bundles = once(() => numbers(BUNDLE_ABI));

/**
 * Whether the calls read out of a call hold more than it has room for: they name one piece of it over and over, which nobody
 * who writes a call does, and each would be read again with all that does the same in it. viem stops at 32 times the data,
 * but anew at every call inside a call: a request of 300 kB kept the app busy for 10 seconds on a Mac, and one of 13 kB to
 * Uniswap's router too. Such a call is not read.
 */
export const sharesData = (calls: readonly Hex[], data: Hex): boolean => calls.reduce((n, c) => n + c.length, 0) > data.length;

const limit = (amount: bigint): bigint | null => (noLimit(amount) ? null : amount);

/** One word of a call's arguments, as a contract reads it: what is past the end counts as zero. */
const word = (data: Hex, at: number): bigint => BigInt(`0x${data.slice(10 + 64 * at, 74 + 64 * at).padEnd(64, '0')}`);

/** The address in one word of a call's arguments; null when the call is too short to hold it whole. */
const addressAt = (data: Hex, at: number): Address | null => (data.length < 74 + 64 * at ? null : getAddress(`0x${data.slice(34 + 64 * at, 74 + 64 * at)}`));

/** The same call with its first four bytes in small letters, as viem compares them. */
const small = (data: Hex): Hex => `${data.slice(0, 10).toLowerCase()}${data.slice(10)}` as Hex;

/** Whether an address is nobody's, or the owner's own (`self`, where the caller knows it): nothing is given then. */
const isNone = (a: Address, self?: string): boolean => BigInt(a) === 0n || a.toLowerCase() === self?.toLowerCase();

/** What one call of the table gives, by each of its places; none for any other call, and for one that takes back, or gives to nobody else (`lost` apart). */
function given(to: string, data: Hex, self?: string): Right[] {
  return (places().get(data.slice(0, 10).toLowerCase()) ?? []).flatMap((at): Right[] => {
    if (at.only && !at.only.includes(to.toLowerCase())) return [];
    if (at.roles && !at.roles.has(word(data, 0))) return [];
    const yes = at.yes === undefined ? 1n : word(data, at.yes);
    if (yes === 0n || at.may?.(yes) === false) return [];
    const upTo = at.upTo === undefined ? undefined : word(data, at.upTo);
    if (upTo === 0n) return [];
    // (An address is the low 20 bytes of its word. A call too short to hold it whole names nobody: red all the same.)
    const holder = at.to === 'key' ? null : addressAt(data, at.to);
    if (holder && isNone(holder, self) && !(at.lost && BigInt(holder) === 0n)) return [];
    const token = at.takes === undefined ? null : addressAt(data, at.takes);
    return [
      {
        kind: at.kind,
        to: holder,
        ...(at.to === 'key' ? { key: true } : null),
        ...(upTo === undefined ? null : { upTo: limit(upTo) }),
        ...(at.allowed ? { allowed: true } : null),
        ...(at.over ? { over: true } : null),
        ...((typeof at.wallet === 'function' ? at.wallet(data, self) : at.wallet) ? { wallet: true } : null),
        ...(token ? { takes: [{ token, amount: null }] } : null),
        ...(at.read ? { read: at.read } : null),
      },
    ];
  });
}

/** Several rights as one: the heaviest that says who gets it, with everyone else who gets one; over the wallet too when any of them is. */
function asOne(all: readonly Right[]): Right | null {
  const first = KINDS.map((kind) => all.find((r) => r.kind === kind && r.to)).find((r) => r) ?? all[0];
  if (!first) return null;
  const more = [...new Set(all.flatMap((r) => [...(r.to ? [r.to] : []), ...(r.more ?? [])]))].filter((a) => a !== first.to);
  return { ...first, ...(more.length ? { more } : null), ...(all.some((r) => r.wallet) ? { wallet: true } : null) };
}

/** What a call with lists gives, to everyone in them but the owner; null when it gives nothing. Throws when it cannot be read. */
function listed(data: Hex, self?: string): Right | null {
  const { functionName: f, args } = decodeFunctionData({ abi: LIST_ABI, data: small(data) });
  const each = (kind: RightKind, who: readonly Address[], also?: Partial<Right>) => asOne(who.filter((a) => !isNone(a, self)).map((to) => ({ kind, to, ...also })));
  if (f === 'setOperators') return each('take', args[0].filter((x) => x.yes).map((x) => x.to), { wallet: true });
  if (f === 'setAssetManagers' || f === 'setPermissions') return each('take', args[0].filter((_, i) => args[1][i]), f === 'setAssetManagers' ? { wallet: true } : undefined);
  if (f === 'addAssetManagers') return each('entrust', args[0]);
  // (The role 0 is an admin's, and here the contract is one of Lido's vaults.)
  if (f === 'grantRoles') return each('take', args[0].filter((x) => LIDO_ROLES.has(BigInt(x.role)) || BigInt(x.role) === 0n).map((x) => x.to));
  if (f === 'ship') {
    const takes = args[2].flatMap((token, i) => (args[3][i] ? [{ token, amount: limit(args[3][i]) }] : []));
    return takes.length ? each('take', [args[0]], { allowed: true, takes }) : null;
  }
  if (f === 'modify' || f === 'modifyMany') return each('take', (f === 'modify' ? args[1] : args[0].flatMap((x) => x.list)).filter((x) => x.what.some((n) => n > 0)).map((x) => x.to));
  if (f === 'setPermissionsFor') return args[1].what.length ? each('take', [args[1].to]) : null;
  if (f === 'setOverrides') return each('take', args[1]);
  return args[2].some((shares) => shares > 0n) ? each('take', [args[0]]) : null;
}

/** What the steps of a bundle give that are for the called contract itself. Throws when it cannot be read. */
function bundled(to: string, data: Hex, self?: string): Right | 'unread' | null {
  const { functionName: f, args } = decodeFunctionData({ abi: BUNDLE_ABI, data: small(data) });
  const steps = f === 'call' ? [{ target: args[0], data: args[3] }] : f === 'batch' ? args[0] : args[1];
  if (sharesData(steps.map((s) => s.data), data)) return 'unread';
  const found = steps.filter((s) => s.target.toLowerCase() === to.toLowerCase()).map((s) => rightIn(to, s.data, self, true));
  return found.includes('unread') ? 'unread' : asOne(found.filter((r): r is Right => r !== null && r !== 'unread'));
}

/**
 * The lasting right that a call to `to` gives (the owner's decision D7 of 2026-12-24); null when it gives none: any other
 * call, a right taken back, one given to nobody or to the owner (`self`). 'unread': a list or a bundle that may hold one,
 * and cannot be read, a bundle inside a bundle among them (`inside`). Told as the contract itself reads it: the address
 * by the low 20 bytes of its word, any yes but 0 as a yes, and whatever comes after the arguments is no matter.
 */
export function rightIn(to: string, data: Hex, self?: string, inside = false): Right | 'unread' | null {
  const sel = data.slice(0, 10).toLowerCase();
  const list = lists().has(sel);
  if (!list && !bundles().has(sel)) return asOne(given(to, data, self));
  if (inside && !list) return 'unread';
  try {
    const right = list ? listed(data, self) : bundled(to, data, self);
    return right && right !== 'unread' && Math.max(right.more?.length ?? 0, right.takes?.length ?? 0) > MAX_MORE ? 'unread' : right;
  } catch {
    // (Also a list that names a long piece of data over and over: viem reads no more than 32 times the data.)
    return 'unread';
  }
}

/**
 * What a call approves in the owner's name, as good as a signature of theirs, with nobody named (audit A4-L128, the
 * owner's decision D7 of 2026-12-24). 'order': one that sells tokens; `sells`: which, and the most of it, where the call
 * says so. 'hash': an order or a transaction of which only a hash, or a number, stands in the call.
 */
export type Approval = { redFlag: 'order'; asset: 'token'; sells?: { token: Address; amount: bigint } } | { redFlag: 'hash' };

const ORDER: Approval = { redFlag: 'order', asset: 'token' };
const HASH: Approval = { redFlag: 'hash' };
/** The Compact, at the same address on every network. */
const COMPACT = ['0x00000000000000171ede64904551eedf3c6c9788'];
/** The calls that do so. `yes` and `only`: as above. */
const APPROVALS: [string, { is: Approval; yes?: number; only?: readonly string[] }][] = [
  // An order at CoW Swap; at ParaSwap and Odos; at 0x (its V3 and its V2).
  ['setPreSignature(bytes order, bool yes)', { is: ORDER, yes: 1 }],
  ['setPreSignature(bytes32 order, bool yes)', { is: HASH, yes: 1 }],
  ['preSign(bytes32 order)', { is: HASH }],
  ['preSign(bytes32 order, address signer, bytes signature)', { is: HASH }],
  // Offers at Morpho's fixed-rate markets, and claims on what is kept in The Compact.
  ['setIsRootRatified(address maker, bytes32 root, bool yes)', { is: HASH, yes: 2 }],
  ['register(bytes32 claim, bytes32 kind)', { is: HASH, only: COMPACT }],
  ['registerMultiple(bytes32[2][] claims)', { is: HASH, only: COMPACT }],
  // A transaction of a wallet with several owners, by one of them: a Safe's, and those of older wallets.
  ['approveHash(bytes32 hash)', { is: HASH }],
  ['confirmTransaction(uint256 number)', { is: HASH }],
  ['confirm(bytes32 hash)', { is: HASH }],
];
const approvals = once(() => new Map<string, (typeof APPROVALS)[number][1]>(APPROVALS.map(([f, at]) => [toFunctionSelector(`function ${f}`), at])));
/**
 * An order put up on chain, for whoever fills it: the limit and the repeated orders of QuickSwap, PancakeSwap and Sushi
 * (Orbs' TWAP), and what is asked for the shares of a vault, at a price that the call sets (Veda's AtomicQueue).
 */
const SELL_ABI = parseAbi([
  'function ask((address place, address token, address wanted, uint256 amount, uint256 part, uint256 least, uint32 until, uint32 wait, uint32 pause, bytes data) order)',
  'function updateAtomicRequest(address token, address wanted, (uint64 until, uint88 price, uint96 amount, bool solving) order)',
]);
const sales = once(() => numbers(SELL_ABI));

/** What a call to `to` approves so; null for any other call, and for one that takes it back. */
export function approvedBy(to: string, data: Hex): Approval | null {
  const sel = data.slice(0, 10).toLowerCase();
  if (sales().has(sel)) {
    try {
      const { functionName: f, args } = decodeFunctionData({ abi: SELL_ABI, data: small(data) });
      const sells = f === 'ask' ? { token: args[0].token, amount: args[0].amount } : { token: args[0], amount: args[2].amount };
      return sells.amount ? { redFlag: 'order', asset: 'token', sells } : null;
    } catch {
      return ORDER;
    }
  }
  const at = approvals().get(sel);
  if (!at || (at.only && !at.only.includes(to.toLowerCase())) || (at.yes !== undefined && word(data, at.yes) === 0n)) return null;
  return at.is;
}
