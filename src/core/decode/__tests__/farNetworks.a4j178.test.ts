/**
 * A4-J178 and A4-J180 (the security review of 2026-12-23): a bridge that sends to an address in 32 bytes. Any such
 * address with something in its first twelve was said to be one of another kind of network, 「あなたのアドレスかどうかは、
 * EthPay では分かりません」: but the other side takes the last twenty, so a site had only to write the owner's own first
 * bytes before its own address to get those words, and a question for the PIN that showed the owner's ends. Now it is
 * the network the call names that says so; and the address is shown as the wallets there show it.
 */
import { concatHex, encodeFunctionData, getAddress, pad, parseAbi, stringToHex, type Hex } from 'viem';

import { decodeTransaction, payoutsOf, riskOf } from '../decode';
import { awayAddress } from '../farNetworks';
import { withPayee } from '../payee';

// Public development addresses (Hardhat/Foundry), public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const BRIDGE = getAddress('0x6BA10300f0DC58B7a1e4c0e41f5daBb7D7829e13');
/** Circle's USDC on Solana, Tether's on Tron, and the pair that Injective's own documents give. */
const USDC = '0xc6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61' as const;
const USDT = '0xa614f803b6fd780986a42c78ec9c7f77e6ded13c' as const;
const INJ = '0xaf79152ac5df276d9a8e1e2e22822f9713474902' as const;
const SOLANA = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

const enc = (f: string, args: unknown[]) => encodeFunctionData({ abi: parseAbi([`function ${f}`] as never), args } as never) as Hex;
const layerZero = (network: number, to: Hex) =>
  enc('send((uint32 network, bytes32 to, uint256 amount, uint256 least, bytes options, bytes compose, bytes command) p, (uint256 coin, uint256 token) fee, address refund)', [
    { network, to, amount: 5n, least: 0n, options: '0x', compose: '0x', command: '0x' },
    { coin: 0n, token: 0n },
    ME,
  ]);
const first = (network: number, to: Hex) => enc('sendFrom(address from, uint16 network, bytes to, uint256 amount, address refund, address payer, bytes params)', [ME, network, to, 5n, ME, ME, '0x']);
const hyperlane = (network: number, to: Hex) => enc('transferRemote(uint32 network, bytes32 to, uint256 amount)', [network, to, 5n]);
const axelar = (network: string, to: Hex) => enc('interchainTransfer(string network, bytes to, uint256 amount, bytes data)', [network, to, 5n, '0x']);
const read = (data: Hex) => withPayee(decodeTransaction({ to: BRIDGE, value: 0n, data }), { to: BRIDGE, value: 0n, data }, ME);
const paid = (data: Hex) => {
  const d = read(data);
  expect(riskOf(d)).toBe('danger');
  const [{ payee, far }, ...more] = payoutsOf(d);
  expect(more).toEqual([]);
  return { payee, far };
};

describe('an address of another kind of network, as the wallets there show it', () => {
  it.each([
    ['layerzero', '30168', USDC, SOLANA],
    ['hyperlane', '1399811149', USDC, SOLANA],
    ['axelar', 'solana', USDC, SOLANA],
    // Zeros in front stay, one letter each.
    ['layerzero', '30168', pad('0x00'), '1'.repeat(32)],
    ['layerzero', '30420', pad(USDT), TRON],
    ['layerzero', '420', USDT, TRON],
    ['hyperlane', '728126428', pad(USDT), TRON],
    ['hyperlane', '6909546', pad(INJ), 'inj14au322k9munkmx5wrchz9q30juf5wjgz2cfqku'],
    ['layerzero', '30108', USDC, USDC],
    ['axelar', 'sui', USDC, USDC],
    ['axelar', 'osmosis', stringToHex('osmo1qnk2n4nlkpw9xfqntladh74w6ujtulwn7j8za9'), 'osmo1qnk2n4nlkpw9xfqntladh74w6ujtulwn7j8za9'],
    ['axelar', 'stellar', stringToHex('GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37'), 'GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37'],
  ] as const)('%s, %s', (bridge, network, bytes, address) => {
    expect(awayAddress(bridge, network, bytes, bytes.length === 66)).toMatchObject({ address, shown: true });
  });

  it('where the app does not have that form, the bytes', () => {
    expect(awayAddress('layerzero', '30343', USDC, true)).toEqual({ address: USDC, shown: false });
    expect(awayAddress('hyperlane', '1633970780', USDC, true)).toEqual({ address: USDC, shown: false });
    expect(awayAddress('axelar', 'stellar', USDC, false)).toEqual({ address: USDC, shown: false });
  });

  it.each([
    // Networks of Ethereum's kind, and one that nobody knows.
    ['layerzero', '30184', concatHex([`0x${'aa'.repeat(12)}`, THIEF])],
    ['layerzero', '39999', USDC],
    ['hyperlane', '8453', USDC],
    ['axelar', 'base', USDC],
    ['axelar', 'nowhere', USDC],
    // An address of twenty bytes written out in letters is one of this network's kind.
    ['axelar', 'nowhere', stringToHex(THIEF)],
    ['axelar', 'nowhere', stringToHex(THIEF.slice(2))],
    ['axelar', 'Avalanche', stringToHex('osmo1qnk2n4nlkpw9xfqntladh74w6ujtulwn7j8za9')],
    // More letters than any address has; something before the twenty bytes that Tron takes.
    ['axelar', 'osmosis', stringToHex('a'.repeat(91))],
    ['layerzero', '30420', concatHex([`0x${'aa'.repeat(12)}`, THIEF])],
  ] as const)('none for %s, %s', (bridge, network, bytes) => {
    expect(awayAddress(bridge, network, bytes, bytes.length === 66)).toBeNull();
  });
});

describe('who a bridge pays there', () => {
  it("A4-J178: the owner's own first bytes before somebody's address, on a network of Ethereum's kind: not the owner's, and whole", () => {
    const dressed = concatHex([ME.slice(0, 26) as Hex, THIEF]).toLowerCase() as Hex;
    for (const data of [layerZero(30184, dressed), hyperlane(8453, dressed), first(184, dressed), axelar('base', dressed)]) expect(paid(data)).toEqual({ payee: dressed, far: undefined });
    // So on a network that the app does not know.
    expect(paid(layerZero(39999, USDC))).toEqual({ payee: USDC, far: undefined });
  });

  it("the same on Solana's kind is an address there, as it is written there", () => {
    expect(paid(layerZero(30168, USDC))).toEqual({ payee: SOLANA, far: 'shown' });
    expect(paid(hyperlane(1399811149, USDC))).toEqual({ payee: SOLANA, far: 'shown' });
    expect(paid(axelar('solana', USDC))).toEqual({ payee: SOLANA, far: 'shown' });
  });

  it('Tron: twenty bytes as here, in its own letters; with something before them, nobody known', () => {
    expect(paid(layerZero(30420, pad(USDT)))).toEqual({ payee: TRON, far: 'shown' });
    expect(paid(first(420, USDT))).toEqual({ payee: TRON, far: 'shown' });
    const dressed = concatHex([`0x${'aa'.repeat(12)}`, THIEF]).toLowerCase() as Hex;
    expect(paid(layerZero(30420, dressed))).toEqual({ payee: dressed, far: undefined });
  });

  it("the owner's own twenty bytes: theirs where an Ethereum key has them, nobody's where it has not", () => {
    for (const data of [layerZero(30184, pad(ME)), layerZero(30420, pad(ME)), first(420, ME), hyperlane(728126428, pad(ME)), hyperlane(6909546, pad(ME))]) {
      expect(read(data)).toMatchObject({ kind: 'contract-call' });
      expect(riskOf(read(data))).toBe('caution');
    }
    expect(paid(layerZero(30168, pad(ME))).far).toBe('shown');
    expect(paid(hyperlane(875, pad(ME))).payee).toMatch(/^osmo1/);
    expect(paid(layerZero(30343, pad(ME)))).toEqual({ payee: pad(ME).toLowerCase(), far: 'raw' });
  });

  it('A4-J214: the same bytes on two networks: what is said of them is the stricter, whichever comes first', () => {
    const dressed = concatHex([ME.slice(0, 26) as Hex, THIEF]).toLowerCase() as Hex;
    const both = (...calls: Hex[]) => paid(enc('multicall(bytes[])', [calls])).far;
    const [sui, ton, base] = [30378, 30343, 30184].map((n) => layerZero(n, dressed));
    expect(both(sui)).toBe('shown');
    // On Base the last twenty bytes are who receives: nobody whom the app could not tell from the owner.
    for (const calls of [[sui, base], [base, sui], [ton, base], [base, ton], [sui, ton, base], [sui, base, ton]]) expect(both(...calls)).toBeUndefined();
    for (const calls of [[sui, ton], [ton, sui]]) expect(both(...calls)).toBe('raw');
  });

  it('a network whose addresses the app cannot write', () => {
    expect(paid(layerZero(30343, USDC))).toEqual({ payee: USDC, far: 'raw' });
  });

  it('a number of a network with something above it is no such network', () => {
    const data = layerZero(30168, USDC);
    const at = 10 + 64 * Number(BigInt(`0x${data.slice(10, 74)}`) / 32n);
    expect(BigInt(`0x${data.slice(at, at + 64)}`)).toBe(30168n);
    expect(paid(`${data.slice(0, at)}01${data.slice(at + 2)}` as Hex)).toEqual({ payee: USDC, far: undefined });
  });
});
