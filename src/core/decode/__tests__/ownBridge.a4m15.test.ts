/**
 * A4-M15 (the security review of 2026-12-23): a token made for several networks is taken from its holder by its own
 * bridge, with no allowance before it. A site asked for Polygon's USDT to be sent to its own address on Ethereum; it was
 * the blue sheet of any call not read, with 1 POL going out and nothing of USDT or of who receives. The functions are
 * those of LayerZero's OFT (and of its older tokens), Arbitrum's gateways, Axelar's and Hyperlane's tokens.
 */
import { concatHex, encodeFunctionData, getAddress, pad, parseAbi, size, toFunctionSelector, toHex, type Hex } from 'viem';

import { decodeTransaction, payoutsOf, riskOf } from '../decode';
import { withPayee } from '../payee';

// Public development addresses (Hardhat/Foundry), public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const ZERO = '0x0000000000000000000000000000000000000000' as const;
/** USDT's bridge on Polygon, and a token. */
const USDT_BRIDGE = getAddress('0x6BA10300f0DC58B7a1e4c0e41f5daBb7D7829e13');
const TOKEN = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
/** An account of Solana's: 32 bytes, none of them for show. */
const SOLANA = `0x${'c7a1'.repeat(16)}` as Hex;
const E18 = 10n ** 18n;

const PARAM = '(uint32 network, bytes32 to, uint256 amount, uint256 least, bytes options, bytes compose, bytes command) p';
const enc = (f: string, args: unknown[]) => encodeFunctionData({ abi: parseAbi([`function ${f} payable`] as never), args } as never) as Hex;
const layerZero = (name: string) => (to: Hex, back: Hex = ME) => enc(`${name}(${PARAM}, (uint256 coin, uint256 token) fee, address refund)`, [{ network: 30101, to: pad(to), amount: 5_000_000_000n, least: 0n, options: '0x', compose: '0x', command: '0x' }, { coin: E18, token: 0n }, back]);
const send = layerZero('send');
const way = (refund: Hex) => ({ refund, payer: ZERO, params: '0x' });
const sendFrom1 = (to: Hex, back: Hex = ME) => enc('sendFrom(address from, uint16 network, bytes to, uint256 amount, address refund, address payer, bytes params)', [ME, 101, to, 5n, back, ZERO, '0x']);
const outbound6 = (to: Hex) => enc('outboundTransfer(address token, address to, uint256 amount, uint256 gas, uint256 price, bytes data)', [TOKEN, to, 5n, 0n, 0n, '0x']);

const read = (to: Hex, data: Hex, value = 0n) => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);

/** Each function, made for who receives; whether the contract called is the token, so that the amount is its own. */
const FORMS: [string, (to: Hex) => Hex, bigint | null][] = [
  ['send', send, 5_000_000_000n],
  ['sendToken', layerZero('sendToken'), 5_000_000_000n],
  ['sendFrom, the first', sendFrom1, 5n],
  ['sendFrom, the second', (to) => enc('sendFrom(address from, uint16 network, bytes32 to, uint256 amount, (address refund, address payer, bytes params) way)', [ME, 101, pad(to), 5n, way(ME)]), 5n],
  ['sendAndCall', (to) => enc('sendAndCall(address from, uint16 network, bytes32 to, uint256 amount, bytes data, uint64 gas, (address refund, address payer, bytes params) way)', [ME, 101, pad(to), 5n, '0x', 1n, way(ME)]), 5n],
  ['outboundTransfer of four', (to) => enc('outboundTransfer(address token, address to, uint256 amount, bytes data)', [TOKEN, to, 5n, '0x']), null],
  ['outboundTransfer of six', outbound6, null],
  ['outboundTransferCustomRefund', (to) => enc('outboundTransferCustomRefund(address token, address refund, address to, uint256 amount, uint256 gas, uint256 price, bytes data)', [TOKEN, ME, to, 5n, 0n, 0n, '0x']), null],
  ['interchainTransfer', (to) => enc('interchainTransfer(string network, bytes to, uint256 amount, bytes data)', ['ethereum', to, 5n, '0x']), 5n],
  ['interchainTransferFrom', (to) => enc('interchainTransferFrom(address from, string network, bytes to, uint256 amount, bytes data)', [ME, 'ethereum', to, 5n, '0x']), 5n],
  ['interchainTransfer by an id', (to) => enc('interchainTransfer(bytes32 id, string network, bytes to, uint256 amount, bytes data, uint256 gas)', [pad('0x1'), 'ethereum', to, 5n, '0x', 0n]), null],
  ['transferRemote', (to) => enc('transferRemote(uint32 network, bytes32 to, uint256 amount)', [1, pad(to), 5n]), 5n],
  ['transferRemote with a hook', (to) => enc('transferRemote(uint32 network, bytes32 to, uint256 amount, bytes data, address hook)', [1, pad(to), 5n, '0x', ZERO]), 5n],
];

describe('A4-M15: a token sent to another network by a bridge of its own', () => {
  it.each(FORMS)('%s: red when it goes to someone else, the ordinary sheet when it comes to the owner', (name, to, amount) => {
    const d = read(USDT_BRIDGE, to(THIEF), E18);
    expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'payee', payee: THIEF, value: E18 });
    expect(riskOf(d)).toBe('danger');
    expect(payoutsOf(d)).toEqual([{ payee: THIEF, ...(amount === null ? null : { takes: [{ token: USDT_BRIDGE, amount }] }) }]);
    // What goes with it is a fee, or, where the coin itself is bridged, theirs: neither is said, unless the call says
    // how much the fee is and no more goes with it.
    if (name.startsWith('send') && amount === 5_000_000_000n) expect(d).toMatchObject({ noCoin: true });
    else expect(d).not.toHaveProperty('noCoin');
    expect(read(USDT_BRIDGE, to(THIEF), E18 + 1n)).not.toHaveProperty('noCoin');
    const mine = read(USDT_BRIDGE, to(ME), E18);
    expect(riskOf(mine)).toBe('caution');
    expect(mine).not.toHaveProperty('redFlag');
    // In a multicall too.
    expect(read(USDT_BRIDGE, enc('multicall(bytes[] data)', [[to(ME), to(THIEF)]]))).toMatchObject({ kind: 'batch', redFlag: 'payee', payee: THIEF });
  });

  it('the first four bytes are those of the contracts on chain', () => {
    expect(FORMS.map(([, to]) => to(ME).slice(0, 10))).toEqual(['0xc7c7f5b3', '0xcbef2aa9', '0x51905636', '0x695ef6bf', '0x76203b48', '0x7b3a3c8b', '0xd2ce7d65', '0x4fb1a07b', '0xbc0ba3c5', '0xa60fee37', '0xda081c73', '0x81b4e8b4', '0x51debffc']);
  });

  it("an account of another kind of network stays whole; so does one that hides the owner's address behind other bytes", () => {
    expect(read(USDT_BRIDGE, send(SOLANA))).toMatchObject({ redFlag: 'payee', payee: SOLANA });
    const dressed = concatHex([`0x${'00'.repeat(11)}01`, ME]);
    expect(read(USDT_BRIDGE, send(dressed))).toMatchObject({ redFlag: 'payee', payee: dressed.toLowerCase() });
    const longer = concatHex([ME, THIEF]);
    expect(size(longer)).toBe(40);
    expect(read(USDT_BRIDGE, sendFrom1(longer))).toMatchObject({ redFlag: 'payee', payee: longer.toLowerCase() });
    // Never without an end, whatever length the call gives.
    const payee = payoutsOf(read(USDT_BRIDGE, sendFrom1(`0x${'ab'.repeat(5000)}`)))[0].payee;
    expect(size(payee)).toBe(64);
  });

  it("read where the contract reads it: the owner's address in its usual place, and another struct further on", () => {
    const real = send(THIEF).slice(10);
    const plain = send(ME).slice(10);
    // The struct's place moved behind the owner's own one, by whole words and by a byte more.
    for (const more of [0, 1]) {
      const place = plain.length / 2 + more;
      const struct = real.slice(64 * 4);
      const data = `${toFunctionSelector(`function send(${PARAM}, (uint256 coin, uint256 token) fee, address refund)`)}${toHex(place, { size: 32 }).slice(2)}${plain.slice(64)}${'00'.repeat(more)}${struct}` as Hex;
      expect(data.slice(10 + 64 * 5, 10 + 64 * 6).toLowerCase()).toContain(ME.slice(2).toLowerCase());
      expect(read(USDT_BRIDGE, data)).toMatchObject({ redFlag: 'payee', payee: THIEF });
    }
    // A place past the end, or far past it: nobody the owner knows, and red.
    for (const place of [plain.length, 2n ** 255n]) {
      const data = `${send(ME).slice(0, 10)}${toHex(place, { size: 32 }).slice(2)}${plain.slice(64)}` as Hex;
      expect(read(USDT_BRIDGE, data)).toMatchObject({ redFlag: 'payee', payee: ZERO });
    }
  });

  it('what is left of the fee, given back to someone else', () => {
    expect(payoutsOf(read(USDT_BRIDGE, send(ME, THIEF), E18))).toEqual([{ payee: THIEF, takes: [] }]);
    expect(payoutsOf(read(USDT_BRIDGE, sendFrom1(ME, THIEF), E18))).toEqual([{ payee: THIEF, takes: [] }]);
    // To no one: the caller gets it, or the contract refuses.
    expect(riskOf(read(USDT_BRIDGE, send(ME, ZERO), E18))).toBe('caution');
  });

  it("the coin itself, by the bridge of Base's kind of networks (A4-J60, A4-J61)", () => {
    const BRIDGE = getAddress('0x4200000000000000000000000000000000000010');
    const DOOR = getAddress('0x4200000000000000000000000000000000000016');
    const COIN = getAddress('0xDeadDeAddeAddEAddeadDEaDDEAdDeaDDeAD0000');
    const back = (token: Hex, to: Hex) => enc('withdrawTo(address token, address to, uint256 amount, uint32 gas, bytes data)', [token, to, E18, 0, '0x']);
    // They get what is sent along: not said to stay at the bridge.
    const coin = read(BRIDGE, back(COIN, THIEF), E18);
    expect(payoutsOf(coin)).toEqual([{ payee: THIEF, takes: [] }]);
    expect(coin).not.toHaveProperty('noCoin');
    expect(read(BRIDGE, back(TOKEN, THIEF), E18)).toMatchObject({ payee: THIEF, noCoin: true });
    const door = (to: Hex) => enc('initiateWithdrawal(address to, uint256 gas, bytes data)', [to, 0n, '0x']);
    expect(door(ME).slice(0, 10)).toBe('0xc2b3e5ac');
    expect(payoutsOf(read(DOOR, door(THIEF), E18))).toEqual([{ payee: THIEF, takes: [] }]);
    expect(riskOf(read(DOOR, door(ME), E18))).toBe('caution');
  });
});
