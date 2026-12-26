import { encodeFunctionData, getAddress, parseAbi } from 'viem';

import { asOwnShopCall, decodeTransaction, riskOf, setOwnShopCheck } from '../decode';

/**
 * Audit L17: a site that gets a shop's owner to sign setPayout or transferOwnership takes the money or the shop.
 * Such calls are red wherever they go, and named; any call to a shop of this wallet's is red too.
 */
const SHOP = getAddress('0x1111111111111111111111111111111111111111');
const OTHER = getAddress('0x2222222222222222222222222222222222222222');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const shopAbi = parseAbi([
  'function setPayout(address)',
  'function acceptPayout()',
  'function transferOwnership(address)',
  'function acceptOwnership()',
  'function renounceOwnership()',
  'function setTill(uint32,address)',
  'function setClosed(bool)',
  'function multicall(bytes[])',
]);

afterEach(() => setOwnShopCheck(null));

describe('calls that move a shop or its money', () => {
  it.each([
    ['setPayout', 'payout', [ATTACKER]],
    ['acceptPayout', 'payout', []],
    ['transferOwnership', 'owner', [ATTACKER]],
    ['acceptOwnership', 'owner', []],
    ['renounceOwnership', 'owner', []],
  ] as const)('%s is red and named, to any contract', (functionName, flag, args) => {
    const data = encodeFunctionData({ abi: shopAbi, functionName, args } as never);
    const d = decodeTransaction({ to: OTHER, data });
    expect(d).toMatchObject({ kind: 'contract-call', redFlag: flag });
    expect(riskOf(d)).toBe('danger');
  });

  it('inside a multicall, the whole is red', () => {
    const inner = encodeFunctionData({ abi: shopAbi, functionName: 'setPayout', args: [ATTACKER] });
    const d = decodeTransaction({ to: OTHER, data: encodeFunctionData({ abi: shopAbi, functionName: 'multicall', args: [[inner]] }) });
    expect(d.kind).toBe('batch');
    expect(riskOf(d)).toBe('danger');
  });
});

describe('a call to a shop of this wallet', () => {
  it('is red, whatever it is; the same call elsewhere is the usual yellow', () => {
    setOwnShopCheck((to) => to === SHOP);
    const data = encodeFunctionData({ abi: shopAbi, functionName: 'setTill', args: [2, ATTACKER] });
    const mine = decodeTransaction({ to: SHOP, data });
    expect(mine).toMatchObject({ kind: 'contract-call', redFlag: 'own-shop' });
    expect(riskOf(mine)).toBe('danger');
    const elsewhere = decodeTransaction({ to: OTHER, data });
    expect(elsewhere).not.toHaveProperty('redFlag');
    expect(riskOf(elsewhere)).toBe('caution');
  });

  it('a multicall to it is read, and each call in it is red', () => {
    setOwnShopCheck((to) => to === SHOP);
    const inner = encodeFunctionData({ abi: shopAbi, functionName: 'setClosed', args: [true] });
    const d = decodeTransaction({ to: SHOP, data: encodeFunctionData({ abi: shopAbi, functionName: 'multicall', args: [[inner]] }) });
    expect(d).toMatchObject({ kind: 'batch', calls: [{ redFlag: 'own-shop' }] });
    expect(riskOf(d)).toBe('danger');
  });

  it('a list that cannot be read does not turn every call red (payout and owner calls stay red)', () => {
    setOwnShopCheck(() => {
      throw new Error('tampered');
    });
    expect(riskOf(decodeTransaction({ to: SHOP, data: encodeFunctionData({ abi: shopAbi, functionName: 'setClosed', args: [true] }) }))).toBe('caution');
    expect(riskOf(decodeTransaction({ to: SHOP, data: encodeFunctionData({ abi: shopAbi, functionName: 'setPayout', args: [ATTACKER] }) }))).toBe('danger');
  });
});

describe('a call the chain says goes to a shop of the signer’s, not on the list (audit L17)', () => {
  it('a plain call becomes red; one already red, or not a plain call, stays as it was', () => {
    const plain = decodeTransaction({ to: OTHER, data: encodeFunctionData({ abi: shopAbi, functionName: 'setTill', args: [2, ATTACKER] }) });
    const marked = asOwnShopCall(plain);
    expect(marked).toMatchObject({ kind: 'contract-call', redFlag: 'own-shop' });
    expect(riskOf(marked)).toBe('danger');
    const payout = decodeTransaction({ to: OTHER, data: encodeFunctionData({ abi: shopAbi, functionName: 'setPayout', args: [ATTACKER] }) });
    expect(asOwnShopCall(payout)).toBe(payout);
    const send = decodeTransaction({ to: OTHER, value: 1n });
    expect(asOwnShopCall(send)).toBe(send);
  });
});
