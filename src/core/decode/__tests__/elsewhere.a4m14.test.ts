/**
 * A4-M14 (the security review of 2026-12-23): a call to Base's gateway on Ethereum carries a transaction that Base runs
 * as the owner's own. It was the ordinary blue sheet, which said "Ethereum" and nothing of Base, of who receives or of
 * how much. A4-L132: a validator's stake moved into another validator was an ordinary call with 1 wei.
 */
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { decodeTransaction, payoutsOf, riskOf } from '../decode';
import { withPayee } from '../payee';

// Public development addresses (Hardhat/Foundry), public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const BASE_PORTAL = getAddress('0x49048044D57e1C92A77f79988d21Fa8fAF74E97e');
const OP_PORTAL = getAddress('0xbEb5Fc579115071764c7423A4f12eDde41f106Ed');
const ZK_HUB = getAddress('0x303a465B659cBB0ab36eE643eA362c509EEb5213');
const ZK_ERA = getAddress('0x32400084C286CF3E17e7B677ea9583e60a000324');
const SCROLL = getAddress('0x72CAcBcfDe2d1e19122F8A36a4d6676cd39d7A5d');
const MANTLE = getAddress('0xc54cb22944F2bE476E02dECfCD7e3E7d3e15A8Fb');
const BASE_USDC = getAddress('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
const E18 = 10n ** 18n;

const erc20 = parseAbi(['function transfer(address,uint256)', 'function approve(address,uint256)']);
const transfer = encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [THIEF, 5_000_000_000n] });
const approve = encodeFunctionData({ abi: erc20, functionName: 'approve', args: [THIEF, 2n ** 256n - 1n] });
const portal = (to: string, value: bigint, data: Hex = '0x', makes = false) =>
  encodeFunctionData({ abi: parseAbi(['function depositTransaction(address,uint256,uint64,bool,bytes)']), functionName: 'depositTransaction', args: [to as Hex, value, 100_000n, makes, data] });
const direct = (to: string, value: bigint, data: Hex, mint: bigint, refund: string) =>
  encodeFunctionData({
    abi: parseAbi(['struct R { uint256 a; uint256 b; address c; uint256 d; bytes e; uint256 f; uint256 g; bytes[] h; address i; }', 'function requestL2TransactionDirect(R r)']),
    functionName: 'requestL2TransactionDirect',
    args: [{ a: 324n, b: mint, c: to as Hex, d: value, e: data, f: 1n, g: 800n, h: [], i: refund as Hex }],
  });
const era = (to: string, value: bigint, data: Hex, refund: string) =>
  encodeFunctionData({ abi: parseAbi(['function requestL2Transaction(address,uint256,bytes,uint256,uint256,bytes[],address)']), functionName: 'requestL2Transaction', args: [to as Hex, value, data, 1n, 800n, [], refund as Hex] });
const scroll = (to: string, value: bigint, data: Hex) => encodeFunctionData({ abi: parseAbi(['function sendTransaction(address,uint256,uint256,bytes)']), functionName: 'sendTransaction', args: [to as Hex, value, 1n, data] });
const mantle = (eth: bigint, mint: bigint, to: string, value: bigint, data: Hex) =>
  encodeFunctionData({ abi: parseAbi(['function depositTransaction(uint256,uint256,address,uint256,uint64,bool,bytes)']), functionName: 'depositTransaction', args: [eth, mint, to as Hex, value, 1n, false, data] });

const read = (to: Hex, data: Hex, value = 0n) => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);
const elsewhere = (network: 'base' | null, call: unknown) => ({ kind: 'contract-call', redFlag: 'elsewhere', there: { network, call } });

describe('A4-M14: a call that acts on another network as the owner', () => {
  it('a send of a token held on Base, of its ETH, and an allowance there: red, with what is done there', () => {
    const usdc = read(BASE_PORTAL, portal(BASE_USDC, 0n, transfer));
    expect(usdc).toMatchObject(elsewhere('base', { kind: 'send-token', token: BASE_USDC, to: THIEF, amount: 5_000_000_000n }));
    expect(riskOf(usdc)).toBe('danger');
    expect(read(BASE_PORTAL, portal(THIEF, 3n * E18))).toMatchObject(elsewhere('base', { kind: 'send-native', to: THIEF, value: 3n * E18 }));
    expect(read(BASE_PORTAL, portal(BASE_USDC, 0n, approve))).toMatchObject(elsewhere('base', { kind: 'approve', spender: THIEF, unlimited: true }));
    // More than what is sent along comes out of what is held there.
    expect(read(BASE_PORTAL, portal(THIEF, 3n * E18), 3n * E18 - 1n)).toMatchObject(elsewhere('base', { kind: 'send-native' }));
  });

  it('the first four bytes in capitals, a contract made there, and one that cannot be read, are red too', () => {
    const data = portal(BASE_USDC, 0n, transfer);
    expect(read(BASE_PORTAL, `0xE9E05C42${data.slice(10)}`)).toMatchObject(elsewhere('base', { kind: 'send-token', to: THIEF }));
    expect(read(BASE_PORTAL, portal('0x0000000000000000000000000000000000000000', E18, '0x6000', true), E18)).toMatchObject(elsewhere('base', null));
    const broken = read(BASE_PORTAL, data.slice(0, 200) as Hex);
    expect(broken).toMatchObject(elsewhere('base', null));
    expect(riskOf(broken)).toBe('danger');
  });

  it('by the function, whatever the network: only Base has a name', () => {
    expect(read(OP_PORTAL, portal(BASE_USDC, 0n, transfer))).toMatchObject(elsewhere(null, { kind: 'send-token', to: THIEF }));
    expect(read(ZK_HUB, direct(BASE_USDC, 0n, transfer, E18, ME), E18)).toMatchObject(elsewhere(null, { kind: 'send-token', to: THIEF }));
    expect(read(ZK_ERA, era(BASE_USDC, 0n, transfer, ME), E18)).toMatchObject(elsewhere(null, { kind: 'send-token', to: THIEF }));
    expect(read(SCROLL, scroll(BASE_USDC, 0n, transfer), E18 / 100n)).toMatchObject(elsewhere(null, { kind: 'send-token', to: THIEF }));
    expect(read(SCROLL, scroll(THIEF, E18, '0x'), E18)).toMatchObject(elsewhere(null, { kind: 'send-native', to: THIEF }));
    expect(read(MANTLE, mantle(E18, 0n, THIEF, 0n, '0x'))).toMatchObject(elsewhere(null, { to: THIEF }));
    // Another contract's function of the same plain name means something of its own.
    expect(riskOf(read(OP_PORTAL, scroll(BASE_USDC, 0n, transfer)))).toBe('caution');
  });

  it('an ordinary deposit to oneself is the ordinary sheet', () => {
    for (const [to, data, value] of [
      [BASE_PORTAL, portal(ME, E18), E18],
      [OP_PORTAL, portal(ME, E18), E18],
      [ZK_HUB, direct(ME, E18, '0x', E18 + 5n, ME), E18 + 5n],
      [ZK_HUB, direct(ME, E18, '0x', E18 + 5n, '0x0000000000000000000000000000000000000000'), E18 + 5n],
      [ZK_ERA, era(ME, E18, '0x', ME), E18 + 5n],
      [MANTLE, mantle(0n, E18, ME, E18, '0x'), 0n],
    ] as [Hex, Hex, bigint][]) {
      const d = read(to, data, value);
      expect(d).toMatchObject({ kind: 'contract-call', value });
      expect(d).not.toHaveProperty('redFlag');
    }
  });

  it('a deposit to someone else is a payout: the coin that leaves arrives there', () => {
    const d = read(BASE_PORTAL, portal(THIEF, E18), E18);
    expect(d).toMatchObject({ kind: 'contract-call', value: E18, redFlag: 'payee', payee: THIEF });
    expect(payoutsOf(d)).toEqual([{ payee: THIEF, takes: [] }]);
    // What is not used of it comes back to an address the call names too.
    expect(read(ZK_HUB, direct(ME, 1n, '0x', E18, THIEF), E18)).toMatchObject({ redFlag: 'payee', payee: THIEF });
    expect(read(ZK_ERA, era(ME, 1n, '0x', THIEF), E18)).toMatchObject({ redFlag: 'payee', payee: THIEF });
  });

  it('the bridge of these networks, on either side: red when it is sent to someone else', () => {
    const bridge = parseAbi([
      'function bridgeETHTo(address,uint32,bytes)',
      'function depositETHTo(address,uint32,bytes)',
      'function bridgeERC20To(address,address,address,uint256,uint32,bytes)',
      'function depositERC20To(address,address,address,uint256,uint32,bytes)',
      'function withdrawTo(address,address,uint256,uint32,bytes)',
      'function bridgeERC20(address,address,uint256,uint32,bytes)',
    ]);
    const BRIDGE = getAddress('0x3154Cf16ccdb4C6d922629664174b904d80F2C35');
    const TOKEN = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
    for (const functionName of ['bridgeETHTo', 'depositETHTo'] as const) {
      const call = (to: Hex) => encodeFunctionData({ abi: bridge, functionName, args: [to, 200_000, '0x'] });
      expect(payoutsOf(read(BRIDGE, call(THIEF), E18))).toEqual([{ payee: THIEF, takes: [] }]);
      // The coin sent along is what they get.
      expect(read(BRIDGE, call(THIEF), E18)).not.toHaveProperty('noCoin');
      expect(riskOf(read(BRIDGE, call(ME), E18))).toBe('caution');
    }
    for (const functionName of ['bridgeERC20To', 'depositERC20To'] as const) {
      const call = (to: Hex) => encodeFunctionData({ abi: bridge, functionName, args: [TOKEN, BASE_USDC, to, 5n, 200_000, '0x'] });
      expect(payoutsOf(read(BRIDGE, call(THIEF)))).toEqual([{ payee: THIEF, takes: [{ token: TOKEN, amount: 5n }] }]);
      expect(riskOf(read(BRIDGE, call(ME)))).toBe('caution');
    }
    const back = (to: Hex) => encodeFunctionData({ abi: bridge, functionName: 'withdrawTo', args: [BASE_USDC, to, 5n, 200_000, '0x'] });
    expect(payoutsOf(read('0x4200000000000000000000000000000000000010', back(THIEF)))).toEqual([{ payee: THIEF, takes: [{ token: BASE_USDC, amount: 5n }] }]);
    // The shorter form pays the caller.
    expect(riskOf(read(BRIDGE, encodeFunctionData({ abi: bridge, functionName: 'bridgeERC20', args: [TOKEN, BASE_USDC, 5n, 200_000, '0x'] })))).toBe('caution');
  });

  it('a network that pays its fees in a token', () => {
    const f = parseAbi(['function depositERC20Transaction(address,uint256,uint256,uint64,bool,bytes)']);
    const call = (to: Hex, data: Hex) => encodeFunctionData({ abi: f, functionName: 'depositERC20Transaction', args: [to, 0n, 0n, 1n, false, data] });
    expect(read(OP_PORTAL, call(BASE_USDC, transfer))).toMatchObject(elsewhere(null, { kind: 'send-token', to: THIEF }));
    expect(riskOf(read(OP_PORTAL, call(ME, '0x')))).toBe('caution');
  });

  it('one gateway inside another is not followed for ever', () => {
    let data: Hex = transfer;
    for (let i = 0; i < 40; i += 1) data = portal(BASE_PORTAL, 0n, data);
    expect(read(BASE_PORTAL, data)).toMatchObject(elsewhere('base', { kind: 'contract-call' }));
  });
});

describe('A4-L132: the stake of a validator', () => {
  const CONSOLIDATIONS = getAddress('0x0000BBdDc7CE488642fb579F8B00f3a590007251');
  const [mine, theirs] = ['a1'.repeat(48), 'b2'.repeat(48)];

  it('moved into another validator: red, with its key', () => {
    const d = decodeTransaction({ to: CONSOLIDATIONS, value: 1n, data: `0x${mine}${theirs}` });
    expect(d).toMatchObject({ kind: 'contract-call', value: 1n, redFlag: 'stake', validator: `0x${theirs}` });
    expect(riskOf(d)).toBe('danger');
    // Its first four bytes are a key's, whatever function they may look like.
    expect(decodeTransaction({ to: CONSOLIDATIONS, value: 1n, data: `0xa9059cbb${mine.slice(8)}${theirs}` })).toMatchObject({ redFlag: 'stake' });
  });

  it('the same validator twice only changes how it is paid out; any other length, and any other contract, as before', () => {
    for (const [to, data] of [
      [CONSOLIDATIONS, `0x${mine}${mine}`],
      [CONSOLIDATIONS, `0x${mine}`],
      [ME, `0x${mine}${theirs}`],
    ] as [Hex, Hex][]) {
      const d = decodeTransaction({ to, value: 1n, data });
      expect(d).toMatchObject({ kind: 'contract-call' });
      expect(d).not.toHaveProperty('redFlag');
    }
  });
});
