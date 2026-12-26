/**
 * A4-J215 (the security review of 2026-12-23): a call known to pay somebody else, of which another question went
 * unanswered, became one that could not be looked into for now: the address was gone, and the sheet said to try again.
 * A4-J214: a send in the same multicall to somebody it pays on another network was not told from that payment.
 */
import { encodeFunctionData, getAddress, pad, parseAbi, type Hex } from 'viem';

import { decodeTransaction, payoutsOf, riskOf, type Decoded } from '@/core/decode/decode';
import { asNotRead, payeesToCheck, withCheckedPayee, withPayee, withPositionOwners } from '@/core/decode/payee';
import { warningKind } from '@/core/extensions/sigCheck';

import { confirmQuestion, farAway, MAYBE_MORE, onlyFee } from '../requestFlow';
import { withTokenKinds } from '../marketRead';

// Public development address (Hardhat/Foundry), a public contract and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const OTHER = getAddress('0x4444444444444444444444444444444444444444');
const POOL = getAddress('0x3333333333333333333333333333333333333333');
const enc = (f: string, args: readonly unknown[]) => encodeFunctionData({ abi: parseAbi([`function ${f}`] as never), args } as never) as Hex;
const out = enc('withdraw(address asset, uint256 amount, address to)', [POOL, 5n, THIEF]);
const intoVault = enc('deposit(uint256 amount, address to)', [5n, OTHER]);
const approveAll = enc('approve(address,uint256)', [OTHER, 2n ** 256n - 1n]);
const ordinary = enc('claim()', []);
const layerZero = (network: number, to: Hex) =>
  enc('send((uint32 network, bytes32 to, uint256 amount, uint256 least, bytes options, bytes compose, bytes command) p, (uint256 coin, uint256 token) fee, address refund)', [{ network, to, amount: 5n, least: 0n, options: '0x', compose: '0x', command: '0x' }, { coin: 0n, token: 0n }, ME]);
const firstForm = (network: number, to: Hex) => enc('sendFrom(address from, uint16 network, bytes to, uint256 amount, address refund, address payer, bytes params)', [ME, network, to, 5n, ME, ME, '0x']);
const read = (calls: Hex[]) => {
  const tx = { to: POOL, value: 0n, data: enc('multicall(bytes[])', [calls]) };
  return { tx, d: withPayee(decodeTransaction(tx), tx, ME) };
};
const question = (decoded: Decoded) => confirmQuestion({ decoded, isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME });
const SILENT = { kind: 'unknown', silent: true } as const;
const KINDS = { nfts: new Set<string>(), sure: false, silent: true } as const;

describe('A4-J215: known to pay somebody else, and nobody answered about the rest', () => {
  const { d, tx } = read([out, intoVault]);

  it.each([
    ['whom a vault pays', withCheckedPayee(d, 'unknown')],
    ['whose a position is', withPositionOwners(d, SILENT)],
    ['what a market calls a token', withTokenKinds(d, tx, ME, KINDS)],
  ])('%s: the payee, the address and the question stay; it can be asked again', (_, after) => {
    expect(payeesToCheck(d, tx, ME)).toHaveLength(1);
    expect(payoutsOf(d)).toEqual([expect.objectContaining({ payee: THIEF })]);
    expect(after).toEqual({ ...d, silent: true });
    // The owner's AI (development builds) is told the same as the sheet says.
    expect(warningKind(after)).toBe('call-payee');
    const said = `受け取り先があなたではない操作をします。${THIEF.slice(0, 6)}…${THIEF.slice(-4)} が受け取ります。`;
    // (And that there is more: what the vault takes is not read, and it is the owner's own call.)
    expect(question(d)).toBe(`${said}ほかの操作もいっしょに実行します。`);
    expect(question(after)).toBe(`${said}${MAYBE_MORE}ほかの操作もいっしょに実行します。`);
  });

  it('answered in part: whoever is found counts, before or after the question that nobody answered', () => {
    const plain = read([intoVault, ordinary]).d;
    expect(riskOf(plain)).toBe('caution');
    const found = { payee: OTHER, is: 'asset' as const };
    const owned = { kind: 'other' as const, owner: THIEF };
    expect(withCheckedPayee(withPositionOwners(plain, SILENT), found)).toMatchObject({ redFlag: 'payee', payee: OTHER, silent: true });
    expect(withCheckedPayee(withPositionOwners(plain, owned), 'unknown')).toMatchObject({ redFlag: 'payee', payee: THIEF, silent: true });
    expect(withPositionOwners(asNotRead(plain, true), owned)).toMatchObject({ redFlag: 'payee', payee: THIEF, silent: true });
    // Found besides one that was known, with a question still open.
    expect(payoutsOf(withCheckedPayee(withPositionOwners(d, SILENT), found)).map((x) => x.payee)).toEqual([THIEF, OTHER]);
    expect(withCheckedPayee(withPositionOwners(d, SILENT), found)).toMatchObject({ silent: true });
    // A no leaves the open question as it is; and nothing is found of a call that cannot be read whatever anyone says.
    expect(withCheckedPayee(withPositionOwners(plain, SILENT), null)).toMatchObject({ redFlag: 'unreadable', silent: true });
    expect(withCheckedPayee(asNotRead(plain), found)).toEqual(asNotRead(plain));
  });

  it('one answer that names somebody and leaves another open: that others may receive is said (audit A4-J233)', () => {
    const plain = read([intoVault, ordinary]).d;
    for (const after of [withPositionOwners(plain, { kind: 'other', owner: THIEF, open: true }), withCheckedPayee(plain, { payee: THIEF, is: 'asset', open: true })]) {
      expect(after).toMatchObject({ redFlag: 'payee', payee: THIEF, silent: true });
      expect(question(after)).toMatch(new RegExp(`が受け取ります。${MAYBE_MORE}`));
    }
    for (const after of [withPositionOwners(plain, { kind: 'other', owner: THIEF }), withCheckedPayee(plain, { payee: THIEF, is: 'asset' })]) {
      expect(after).not.toHaveProperty('silent');
      expect(question(after)).not.toContain(MAYBE_MORE);
    }
  });

  it("an address that may be the owner's is not known to be somebody else's: not read, as before", () => {
    const solana = read([layerZero(30168, pad('0x01')), intoVault]).d;
    expect(farAway(solana, ME)).toBe('shown');
    expect(withCheckedPayee(solana, 'unknown')).toMatchObject({ redFlag: 'unreadable', silent: true });
    // Nor does a fee's share say that the rest is the owner's.
    const fee: Decoded = { kind: 'contract-call', to: POOL, value: 0n, selector: '0x12345678', redFlag: 'payee', payee: THIEF, fee: 10n ** 15n };
    expect(withPositionOwners(fee, SILENT)).toMatchObject({ redFlag: 'unreadable', silent: true });
  });

  it('somebody found after that: whoever was read before is shown besides, not lost (audit A4-J227)', () => {
    const solana = read([layerZero(30168, pad('0x01')), intoVault]).d;
    const there = payoutsOf(solana)[0].payee;
    const found = { payee: OTHER, is: 'asset' as const };
    // The far one alone is not said while nobody answers...
    const open = withPositionOwners(solana, SILENT);
    expect(payoutsOf(open)).toEqual([]);
    expect(withCheckedPayee(open, null)).toMatchObject({ redFlag: 'unreadable', silent: true });
    // ...and is again, once somebody else is known to receive.
    expect(payoutsOf(withCheckedPayee(open, found)).map((x) => x.payee)).toEqual([there, OTHER]);
    expect(payoutsOf(withPositionOwners(withCheckedPayee(solana, 'unknown'), { kind: 'other', owner: THIEF })).map((x) => x.payee)).toEqual([there, THIEF]);
    // Of a call that cannot be read whatever anyone says, nothing is kept.
    expect(asNotRead(solana)).not.toHaveProperty('payee');
  });

  it('red for something else before anything is asked: that stays', () => {
    const owner = decodeTransaction({ to: POOL, value: 0n, data: enc('transferOwnership(address)', [THIEF]) });
    expect(owner).toMatchObject({ redFlag: 'owner' });
    for (const after of [withCheckedPayee(owner, 'unknown'), withPositionOwners(owner, SILENT), asNotRead(owner, true)]) expect(after).toBe(owner);
    const all = withCheckedPayee(read([approveAll, intoVault]).d, 'unknown');
    expect(all).toMatchObject({ kind: 'batch', silent: true, calls: [{ kind: 'approve', unlimited: true }, {}] });
    expect(question(all)).toContain('全部');
  });
});

describe('A4-J214: a send in the same multicall to somebody it pays on another network', () => {
  // TON, by an old bridge's form: twenty bytes, which the app cannot show as the wallets there do.
  const there = firstForm(567, THIEF);
  it('is a send to somebody else, said so', () => {
    expect(farAway(read([there, ordinary]).d, ME)).toBe('raw');
    for (const send of ['transfer(address,uint256)', 'push(address,uint256)']) {
      const { d } = read([there, enc(send, [THIEF, 10n ** 24n])]);
      expect(farAway(d, ME)).toBeNull();
      expect(question(d)).toMatch(/^受け取り先があなたではない操作をします。/);
    }
    // One to the owner takes nothing from it.
    expect(farAway(read([there, enc('transfer(address,uint256)', [ME, 1n])]).d, ME)).toBe('raw');
  });

  it("nor is a fee's share all that goes out", () => {
    const fee = (calls: Decoded[]): Decoded => ({ kind: 'batch', to: POOL, value: 0n, selector: '0xac9650d8', calls, redFlag: 'payee', payee: THIEF, fee: 25n * 10n ** 14n });
    expect(onlyFee(fee([]), ME)).toBe('0.25%');
    expect(onlyFee(fee([{ kind: 'send-token', token: POOL, to: THIEF, amount: 5n }]), ME)).toBeNull();
  });
});
