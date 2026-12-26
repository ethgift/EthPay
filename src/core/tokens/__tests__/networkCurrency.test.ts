/**
 * Audit A2-L51: a network the owner added whose fee currency they typed as JPYC or COINU (or a look-alike of them) got
 * that listed currency's exact colours on its card, with nothing to tell it apart. Its currency is now marked as
 * imitating the listed one: grey, as an added token that reads as JPYC is, and its line is still 手数料に使います.
 * ETH and POL on an added network stay as they are (an L2's ETH is still Ether), and every other currency keeps its
 * colour from its id. Adapted from the PoCs docs/security/poc/2026-12-11/tests/F18-05-code/network-native-colour.test.ts
 * and F18-05-impact/added-network-currency.test.tsx. Nothing here asks the network anything.
 */
import { customNetwork, setCustomNetworks, type NetworkId } from '@/core/chain/networks';
import { colorOfHue, hueOfId, TOKEN_SLATE, tokenColor, tokenFace } from '@/theme/tokenColors';

import { cardLine, customToken, findToken, imitated, isEther, tokensFor } from '../registry';

// A made-up endpoint: nothing asks it anything.
const RPC = 'https://rpc.example.invalid';
// A made-up contract address, no funds.
const FAKE = '0x00000000000000000000000000000000000000c1';

/** Adds a network as 7-7 does (network-add.tsx): the name trimmed, the symbol trimmed and upper-cased, no explorer. */
function add(chainId: number, name: string, symbol: string): NetworkId {
  const n = customNetwork({ chainId, name: name.trim(), rpc: RPC, symbol: symbol.trim().toUpperCase(), explorer: null });
  setCustomNetworks([n]);
  return n.id;
}
/** The added network's own currency, as Home and 7-9 have it. */
const own = (id: NetworkId) => tokensFor(id)[0];

afterEach(() => setCustomNetworks([]));

describe('an added network whose fee currency reads as a listed currency (audit A2-L51)', () => {
  it.each([
    ['JPYC', 'JPYC', 'ethereum:JPYC'],
    ['jpyc', 'JPYC', 'ethereum:JPYC'],
    ['ＪＰＹＣ', 'JPYC', 'ethereum:JPYC'],
    ['JPYCOIN', 'JPYC', 'ethereum:JPYC'],
    // Read as JPYC once the TM that NFKC makes of ™ is off its end, as for an added token (audit A2-L40).
    ['JPYC™', 'JPYC', 'ethereum:JPYC'],
    ['COINU', 'COINU', 'ethereum:COINU'],
  ])('typed as %s: its currency is marked as %s and is grey, never in the listed colours; its line is still the fee line', (typed, listed, listedId) => {
    const native = own(add(7_777_777, 'Ethereum', typed));
    const real = findToken(listedId)!;
    expect(native.imitates).toBe(listed);
    expect(tokenColor(native)).toEqual(colorOfHue(TOKEN_SLATE));
    expect(tokenColor(native)).not.toEqual(tokenColor(real));
    expect(tokenFace(tokenColor(native)).gradient).not.toBe(tokenFace(tokenColor(real)).gradient);
    expect(cardLine(native)).toBe('手数料に使います');
  });

  it('keeps everything else of that currency as it was: its id, symbol, letter, line and decimals', () => {
    const id = add(7_777_777, 'Ethereum', 'jpyc');
    expect(own(id)).toEqual({ id: 'custom:7777777:JPYC', network: id, symbol: 'JPYC', note: '手数料に使います', decimals: 18, address: null, mark: 'J', imitates: 'JPYC' });
  });

  it('is grey whatever hue its id gives a full-width ＪＰＹＣ, also one next to JPYC blue', () => {
    // The chain id is what the endpoint answers, so an attacker can pick one whose hue is JPYC's.
    let chainId = 0;
    for (let n = 100_000; n < 200_000 && !chainId; n++) {
      const h = hueOfId(`custom:${n}:ＪＰＹＣ`);
      if (h >= 220 && h <= 228) chainId = n;
    }
    expect(chainId).toBeGreaterThan(0);
    const native = own(add(chainId, 'Y', 'ＪＰＹＣ'));
    expect(native.imitates).toBe('JPYC');
    expect(tokenColor(native)).toEqual(colorOfHue(TOKEN_SLATE));
    expect(tokenColor(native)).not.toEqual(colorOfHue(hueOfId(native.id)));
  });

  it('still marks an added token called JPYC on such a network', () => {
    const id = add(7_777_777, 'Ethereum', 'JPYC');
    expect(imitated(id, 'JPYC')).toBe('JPYC');
    expect(customToken(id, FAKE, 'JPYC', 18).imitates).toBe('JPYC');
  });
});

describe('an added network with any other fee currency looks as before (audit A2-L51)', () => {
  it("leaves an L2's ETH Ether, in Ether's colour and with its line", () => {
    const native = own(add(42161, 'Arbitrum', 'ETH'));
    const ether = findToken('ethereum:ETH')!;
    expect(native.imitates).toBeUndefined();
    expect(isEther(native)).toBe(true);
    expect(tokenColor(native)).toEqual(tokenColor(ether));
    expect(cardLine(native)).toBe(cardLine(ether));
  });

  it('never marks ETH, written in any case (networks.test.ts keeps it as typed)', () => {
    setCustomNetworks([customNetwork({ chainId: 42161, name: 'Arbitrum', rpc: RPC, symbol: 'eth', explorer: null })]);
    expect(own('custom:42161').imitates).toBeUndefined();
  });

  it("leaves a test network's POL in POL's colour", () => {
    const native = own(add(80002, 'Amoy', 'POL'));
    expect(native.imitates).toBeUndefined();
    expect(isEther(native)).toBe(false);
    expect(tokenColor(native)).toEqual(tokenColor(findToken('polygon:POL')!));
  });

  it("leaves a network called Ethereum with ETH as an L2's ETH is (its name is the owner's to choose)", () => {
    const native = own(add(777, 'Ethereum', 'ETH'));
    expect(native.imitates).toBeUndefined();
    expect(isEther(native)).toBe(true);
    expect(tokenColor(native)).toEqual(tokenColor(findToken('ethereum:ETH')!));
  });

  it.each(['AVAX', 'BNB', 'S', 'XDAI', 'MNT', 'CELO', 'GLMR', 'FTM', 'MATIC', 'CRO', 'RON', 'KAVA', 'ONE', 'JPY', 'COIN', 'JPYCX'])(
    'gives %s its colour from its id, unmarked',
    (symbol) => {
      const native = own(add(43114, 'X', symbol));
      expect(native.imitates).toBeUndefined();
      expect(tokenColor(native)).toEqual(colorOfHue(hueOfId(`custom:43114:${symbol}`)));
      expect(cardLine(native)).toBe('手数料に使います');
    },
  );
});

describe("what an added network's currency passes for, worked out once for each symbol (review of A2-L51)", () => {
  it('reads a symbol once; the same symbol on another network has the same answer, and another symbol its own', () => {
    let reads = 0;
    jest.isolateModules(() => {
      jest.doMock('../lookalike', () => {
        const actual = jest.requireActual('../lookalike') as typeof import('../lookalike');
        return { ...actual, readsAs: (...a: Parameters<typeof actual.readsAs>) => (reads++, actual.readsAs(...a)) };
      });
      const nets = jest.requireActual('@/core/chain/networks') as typeof import('@/core/chain/networks');
      const registry = jest.requireActual('../registry') as typeof import('../registry');
      const [a, b, c] = [
        [7_777_777, 'A', 'JPYC'],
        [7_777_778, 'B', 'JPYC'],
        [42161, 'Arbitrum', 'ETH'],
      ].map(([chainId, name, symbol]) => nets.customNetwork({ chainId: chainId as number, name: name as string, rpc: RPC, symbol: symbol as string, explorer: null }));
      nets.setCustomNetworks([a, b, c]);
      const passes = (n: typeof a) => registry.tokensFor(n.id)[0].imitates;

      expect(passes(a)).toBe('JPYC');
      const once = reads;
      expect(once).toBeGreaterThan(0);
      expect(passes(a)).toBe('JPYC');
      expect(passes(b)).toBe('JPYC');
      expect(reads).toBe(once);

      expect(passes(c)).toBeUndefined();
      const twice = reads;
      expect(twice).toBeGreaterThan(once);
      expect(passes(c)).toBeUndefined();
      expect(reads).toBe(twice);
    });
  });
});
