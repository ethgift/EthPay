/**
 * The owner's decision D8 of 2026-12-24 (every request sheet says the amount it touches): what trying a transaction on
 * a node shows of the owner's own holdings. The node is played (fakeNode.ts) and runs the code that trial.ts puts on it;
 * the last part reads what two real servers answered. Public development addresses and made-up contracts; nothing is sent.
 */
import { concat, getAddress, numberToHex, pad, stringToHex, toHex, type Address, type Hex } from 'viem';

import {
  approvalLog,
  batchLog,
  depositLog,
  fakeNode,
  moveCoin,
  moveToken,
  nftLog,
  numberedLog,
  plainTransferLog,
  Refusal,
  singleLog,
  transferLog,
  withdrawalLog,
  type Blocks,
  type Chain,
  type Does,
  type Log,
  type Manner,
  type Token,
} from '../__fixtures__/fakeNode';
import { WRAP_ON_BASE, WRAP_ON_ETHEREUM } from '../__fixtures__/realTrials';
import { MAX_COLLECTIONS, MAX_TOKENS, readTrial, worseThan, worstOf, type Flow, type Known, type NftFlow, type Trial, type TrialOptions } from '../trial';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
/** Made-up contracts. */
const at = (n: number): Address => getAddress(toHex(0xc0de0000 + n, { size: 20 }));
const [SITE, USDC, WETH, ODD, NFTS, OTHER_NFTS, STRANGER] = [1, 2, 3, 4, 5, 6, 7].map(at);
const NOBODY = '0x0000000000000000000000000000000000000000';
const low = (a: string) => a.toLowerCase();
const ETHER = 10n ** 18n;
const GWEI = 10n ** 9n;
const HUGE = 2n ** 256n - 1n;

/** What the wallet knows here: USDC and WETH. */
const KNOWN: Record<string, Known> = { [low(USDC)]: { symbol: 'USDC', decimals: 6 }, [low(WETH)]: { symbol: 'WETH', decimals: 18 } };
const options: TrialOptions = { coin: { symbol: 'ETH', decimals: 18 }, knows: (token) => KNOWN[token], gas: 1n << 24n };

const call = (value = 0n, to: Address = SITE) => ({ from: ME, to, value, data: '0x12345678' }) as const;
/** The owner has 10 ETH, 1,000 USDC and 2 WETH; the site has plenty of everything. */
const chain = (more: Record<string, Token> = {}): Chain => ({
  coin: { [low(ME)]: 10n * ETHER, [low(SITE)]: 1_000n * ETHER },
  tokens: {
    [low(USDC)]: { held: { [low(ME)]: 1_000_000000n, [low(SITE)]: 10n ** 15n }, symbol: 'USDC', decimals: 6 },
    [low(WETH)]: { held: { [low(ME)]: 2n * ETHER, [low(SITE)]: 1_000n * ETHER }, symbol: 'WETH', decimals: 18 },
    ...Object.fromEntries(Object.entries(more).map(([a, t]) => [low(a), t])),
  },
});
/** A token the wallet does not know, of which the site has plenty. */
const odd = (over: Partial<Token> = {}): Token => ({ held: { [low(SITE)]: 10n ** 30n }, symbol: 'ODD', decimals: 18, ...over });
const answers = (said: Record<string, Hex | 'reverts' | 'burns'>): Token['says'] => (data) => said[data.slice(2, 10)];

const eth = (amount: bigint): Flow => ({ token: null, amount, symbol: 'ETH', decimals: 18, listed: true });
const usdc = (amount: bigint): Flow => ({ token: USDC, amount, symbol: 'USDC', decimals: 6, listed: true });
const weth = (amount: bigint): Flow => ({ token: WETH, amount, symbol: 'WETH', decimals: 18, listed: true });
const unlisted = (amount: bigint, over: Partial<Flow> = {}): Flow => ({ token: ODD, amount, symbol: 'ODD', decimals: 18, listed: false, ...over });
type Seen = Extract<Trial, { kind: 'seen' }>;
const seen = (what: Partial<Seen> = {}): Seen => ({ kind: 'seen', out: [], in: [], nftsOut: [], nftsIn: [], ...what });

const trialOf = (does: Does, tx: Parameters<typeof readTrial>[1] = call(), on: Chain = chain(), manner: Manner = {}) => readTrial(fakeNode(on, does, manner).client, tx, options);
const nothing: Does = () => [];

describe('what leaves and what comes', () => {
  // Ethereum's and Polygon's servers take the trial's fee from the balance, Base's do not: what is told is the same.
  describe.each([
    ['takes the fee of the trial from the balance', true],
    ['takes no fee', false],
  ])('on a node that %s', (_, takesFee) => {
    const told = (does: Does, tx = call(), on = chain()) => trialOf(does, tx, on, { takesFee });

    it('an exchange of a token for the coin', async () => {
      const does: Does = (now) => {
        moveCoin(now, SITE, ME, 30_123_456n * GWEI);
        return [moveToken(now, USDC, ME, SITE, 100_000000n)];
      };
      expect(await told(does)).toEqual(seen({ out: [usdc(100_000000n)], in: [eth(30_123_456n * GWEI)] }));
    });

    it('an exchange of the coin for a token: the value sent, to its last digit', async () => {
      const value = 1_234567890123456789n;
      expect(await told((now) => [moveToken(now, USDC, SITE, ME, 4_321_000001n)], call(value))).toEqual(seen({ out: [eth(value)], in: [usdc(4_321_000001n)] }));
    });

    it('a part of the coin that is sent back', async () => {
      const does: Does = (now) => {
        moveCoin(now, SITE, ME, 435_061_010n * GWEI);
        return [moveToken(now, USDC, SITE, ME, 100_000000n)];
      };
      expect(await told(does, call(ETHER / 2n))).toEqual(seen({ out: [eth(ETHER / 2n)], in: [eth(435_061_010n * GWEI), usdc(100_000000n)] }));
    });

    it('more than the value, which an account with code of its own (EIP-7702) can lose', async () => {
      const does: Does = (now) => {
        moveCoin(now, ME, SITE, 2n * ETHER);
        return [moveToken(now, USDC, ME, SITE, 1_000_000000n)];
      };
      expect(await told(does, call(ETHER))).toEqual(seen({ out: [eth(3n * ETHER), usdc(1_000_000000n)] }));
      // As a call to the account itself, which can carry anything: with a value, and with none.
      expect(await told(does, call(0n, ME))).toEqual(seen({ out: [eth(2n * ETHER), usdc(1_000_000000n)] }));
      expect(await told(does, call(ETHER, ME))).toEqual(seen({ out: [eth(2n * ETHER), usdc(1_000_000000n)] }));
    });

    it('the coin sent to oneself, or a call that moves nothing: nothing', async () => {
      expect(await told(nothing, call(ETHER, ME))).toEqual(seen());
      expect(await told(() => [approvalLog(USDC, ME, SITE, HUGE)])).toEqual(seen());
    });
  });

  it('a wrap, though WETH logs no transfer', async () => {
    const wrap: Does = (now) => {
      now.tokens[low(WETH)].held[low(ME)] += ETHER;
      return [depositLog(WETH, ME, ETHER)];
    };
    expect(await trialOf(wrap, call(ETHER, WETH))).toEqual(seen({ out: [eth(ETHER)], in: [weth(ETHER)] }));
    // So with one the wallet does not know (another chain's), but not with a service's own count of what lies in it, which has no decimals.
    const stake: Does = (now) => {
      now.tokens[low(ODD)].held[low(ME)] = ETHER;
      return [depositLog(ODD, ME, ETHER)];
    };
    expect(await trialOf(stake, call(ETHER, ODD), chain({ [ODD]: odd() }))).toEqual(seen({ out: [eth(ETHER)], in: [unlisted(ETHER)] }));
    expect(await trialOf(stake, call(ETHER, ODD), chain({ [ODD]: odd({ symbol: undefined, decimals: undefined }) }))).toEqual(seen({ out: [eth(ETHER)] }));
  });

  it('counts by the balance, not by what is logged', async () => {
    // A token that keeps a tenth of each transfer, and one that says it came and does not.
    const does: Does = (now) => {
      const log = moveToken(now, ODD, SITE, ME, 100n);
      moveToken(now, ODD, ME, SITE, 10n);
      return [log, transferLog(NFTS, SITE, ME, 1_000_000n)];
    };
    expect(await trialOf(does, call(), chain({ [ODD]: odd(), [NFTS]: odd() }))).toEqual(seen({ in: [unlisted(90n)] }));
  });

  it('has the wallet’s own name and decimals for a token it knows by its address, whatever the token says', async () => {
    const free = chain();
    Object.assign(free.tokens[low(USDC)], { symbol: 'FREE', decimals: 30 });
    const node = fakeNode(free, (now) => [moveToken(now, USDC, ME, SITE, 5_000_000000n)]);
    expect(await readTrial(node.client, call(), options)).toEqual(seen({ out: [usdc(5_000_000000n)] }));
    // It is not even asked: a balance before and one after are all that is read of it.
    const asked = node.asked[1][0].blockStateCalls[0].calls.filter((c) => c.data.startsWith(pad(low(USDC) as Hex)));
    expect(asked.map((c) => c.data.slice(66, 74))).toEqual(['70a08231', '70a08231']);
  });

  it('lists the coin first, then the known tokens, then the others', async () => {
    const does: Does = (now) => {
      moveCoin(now, ME, SITE, ETHER);
      return [moveToken(now, ODD, ME, SITE, 1n), moveToken(now, USDC, ME, SITE, 2n), moveToken(now, WETH, ME, SITE, 3n)];
    };
    const told = await trialOf(does, call(), chain({ [ODD]: odd({ held: { [low(ME)]: 5n } }) }));
    expect(told).toEqual(seen({ out: [eth(ETHER), usdc(2n), weth(3n), unlisted(1n)] }));
  });

  it('of the known tokens that leave, first the one of which more of what the owner has goes', async () => {
    // All 1,000 USDC behind a speck of WETH, whichever the transaction takes first; and the other way round.
    const both = (dollars: bigint, wrapped: bigint) => async () => {
      const [a, b]: Does[] = [(now) => [moveToken(now, USDC, ME, SITE, dollars)], (now) => [moveToken(now, WETH, ME, SITE, wrapped)]];
      return Promise.all([trialOf((now) => [...(a(now) as Log[]), ...(b(now) as Log[])]), trialOf((now) => [...(b(now) as Log[]), ...(a(now) as Log[])])]);
    };
    for (const told of await both(1_000_000000n, 1n)()) expect(told).toEqual(seen({ out: [usdc(1_000_000000n), weth(1n)] }));
    for (const told of await both(1n, ETHER)()) expect(told).toEqual(seen({ out: [weth(ETHER), usdc(1n)] }));
    // One whose balance was not read counts as all of it.
    const dumb = chain();
    dumb.tokens[low(USDC)].says = (data) => (data.startsWith('0x70a08231') ? 'reverts' : undefined);
    const does: Does = (now) => [moveToken(now, WETH, ME, SITE, ETHER), moveToken(now, USDC, ME, SITE, 5n)];
    expect(await trialOf(does, call(), dumb)).toEqual(seen({ out: [usdc(5n), weth(ETHER)] }));
  });

  // What each answers was read on the chain (Ethereum, Polygon and Base, 2026-12-24).
  const NONE = toHex(0, { size: 32 });
  it.each<[string, Token['says']]>([
    ['Aave’s, V2 and V3, and Spark’s: DEBT_TOKEN_REVISION() and borrowAllowance()', answers({ b9a7b622: toHex(3, { size: 32 }), '6bd76d24': NONE })],
    ['Euler’s: eVault(), and neither of those', answers({ '985426ec': pad(SITE), dd62ed3e: NONE })],
  ])('a debt has a balance too: what grows of it is owed, by the name of what was lent, and does not come in: %s', async (_, says) => {
    const debt = (over: Partial<Token> = {}) => chain({ [ODD]: odd({ decimals: 6, says, ...over }) });
    const borrow: Does = (now) => [moveToken(now, ODD, NOBODY, ME, 65_000n), moveToken(now, USDC, SITE, ME, 65_000n)];
    expect(await trialOf(borrow, call(), debt())).toEqual(seen({ in: [usdc(65_000n)], owed: [usdc(65_000n)] }));
    // Paid out to someone else, all of it; and a unit apart, as the debt counts in shares.
    const other: Does = (now) => [moveToken(now, ODD, NOBODY, ME, 65_001n), moveToken(now, USDC, SITE, STRANGER, 65_000n)];
    expect(await trialOf(other, call(), debt())).toEqual(seen({ others: true, owed: [usdc(65_001n)] }));
    // One that shrinks is paid back: what leaves for it is told.
    const repay: Does = (now) => [moveToken(now, ODD, ME, NOBODY, 65_000n), moveToken(now, USDC, ME, SITE, 65_000n)];
    expect(await trialOf(repay, call(), debt({ held: { [low(ME)]: 65_000n } }))).toEqual(seen({ out: [usdc(65_000n)] }));
  });

  it('a debt whose token cannot be told: owed all the same, with no name and no decimals', async () => {
    const says = answers({ b9a7b622: toHex(3, { size: 32 }) });
    const nameless = unlisted(65_000n, { symbol: null, decimals: null });
    const owes = (now: Chain) => moveToken(now, ODD, NOBODY, ME, 65_000n);
    for (const [does, decimals] of [
      // Other decimals than what is paid out; another amount; a token the wallet does not know; and two that it could be.
      [(now) => [owes(now), moveToken(now, USDC, SITE, ME, 65_000n)], 18],
      [(now) => [owes(now), moveToken(now, USDC, SITE, ME, 60_000n)], 6],
      [(now) => [owes(now), transferLog(NFTS, SITE, ME, 65_000n)], 6],
      [(now) => [owes(now), moveToken(now, USDC, SITE, ME, 65_000n), moveToken(now, WETH, SITE, ME, 65_000n)], 6],
    ] as [Does, number][]) {
      KNOWN[low(WETH)].decimals = 6;
      const told = (await trialOf(does, call(), chain({ [ODD]: odd({ decimals, says }) }))) as Seen;
      KNOWN[low(WETH)].decimals = 18;
      expect(told.owed).toEqual([nameless]);
    }
  });

  it('but not a lender’s share, though it answers borrowAllowance() as Aave’s debts do (Impermax)', async () => {
    const share = odd({ held: { [low(ME)]: 100n }, says: answers({ '6bd76d24': NONE, dd62ed3e: NONE }) });
    expect(await trialOf((now) => [moveToken(now, ODD, ME, SITE, 100n)], call(), chain({ [ODD]: share }))).toEqual(seen({ out: [unlisted(100n)] }));
  });

  describe('tokens that move between others while nothing leaves the owner', () => {
    // Compound III's withdrawTo and Euler's borrow, tried on Ethereum from real positions with someone else to be paid (2026-12-24):
    // the service pays from what the owner has or owes there, and no balance of theirs moves.
    it.each<[string, Does]>([
      ['a token', (now) => [moveToken(now, USDC, SITE, STRANGER, 100_000000n)]],
      ['an old token, that indexes nothing', () => [plainTransferLog(ODD, SITE, STRANGER, 1n)]],
      ['an NFT', () => [nftLog(NFTS, SITE, STRANGER, 7n)]],
      ['NFTs with amounts', () => [singleLog(NFTS, SITE, STRANGER, 1n, 1n)]],
      ['a batch of those', () => [batchLog(NFTS, SITE, STRANGER, [1n], [1n])]],
      ['a token with a number', () => [numberedLog(NFTS, SITE, STRANGER, 1n, 1n)]],
      // These three name the one that moved them as well. That it is the owner does not make them theirs.
      ['NFTs with amounts, moved by the owner', () => [singleLog(NFTS, SITE, STRANGER, 1n, 1n, ME)]],
      ['a batch of those, moved by the owner', () => [batchLog(NFTS, SITE, STRANGER, [1n], [1n], ME)]],
      ['a token with a number, moved by the owner', () => [numberedLog(NFTS, SITE, STRANGER, 1n, 1n, ME)]],
      ['an NFT whose number is the owner’s address', () => [nftLog(NFTS, SITE, STRANGER, BigInt(ME))]],
      ['the coin, where it logs its moves (Ethereum after Glamsterdam)', () => [transferLog('0xffffFFFfFFffffffffffffffFfFFFfffFFFfFFfE', SITE, STRANGER, ETHER)]],
    ])('are said: %s', async (_, does) => {
      expect(await trialOf(does)).toEqual(seen({ others: true }));
      // So where something comes in beside it.
      expect(await trialOf((now) => [...(does(now) as Log[]), moveToken(now, WETH, SITE, ME, 1n)])).toEqual(seen({ in: [weth(1n)], others: true }));
    });

    it('are not where the owner gives something for it, as in any exchange, nor where none does move', async () => {
      const does: Does = (now) => [moveToken(now, USDC, ME, SITE, 1n), moveToken(now, WETH, SITE, STRANGER, 1n), moveToken(now, WETH, STRANGER, ME, 1n)];
      expect(await trialOf(does)).toEqual(seen({ out: [usdc(1n)], in: [weth(1n)] }));
      expect(await trialOf(() => [transferLog(WETH, SITE, STRANGER, 0n), approvalLog(WETH, SITE, STRANGER, 5n)])).toEqual(seen());
    });
  });

  describe('tokens that move between others while something leaves the owner', () => {
    const HUNDRED = 100_000000n;
    const [POOL, ROUTER, VAULT, THIEF] = [21, 22, 23, 24].map(at);
    /** What the logs of these moves say, with a token of the site's own that leaves the owner beside it. */
    const beside = async (...logs: Log[]) => ((await trialOf((now) => [moveToken(now, ODD, ME, SITE, 5n), ...logs], call(1n), chain({ [ODD]: odd({ held: { [low(ME)]: 5n } }) }))) as Seen).others;
    const wraps = (token: string) => token === low(WETH);
    const tried = async (does: Does, value = 0n, over: Partial<TrialOptions> = {}) => (await readTrial(fakeNode(chain(), does).client, call(value), { ...options, wraps, ...over })) as Seen;

    it.each<[string, Log[]]>([
      ['a token', [transferLog(USDC, VAULT, THIEF, HUNDRED)]],
      ['more of a token than what comes to the owner', [transferLog(USDC, VAULT, THIEF, HUNDRED), transferLog(USDC, SITE, ME, 10n * HUNDRED)]],
      ['by way of the owner’s own wallet', [transferLog(USDC, VAULT, ME, HUNDRED), transferLog(USDC, ME, THIEF, HUNDRED)]],
      ['by way of other contracts', [transferLog(USDC, VAULT, ROUTER, HUNDRED), transferLog(USDC, ROUTER, THIEF, HUNDRED)]],
      ['an old token, that indexes nothing', [plainTransferLog(NFTS, VAULT, THIEF, HUNDRED)]],
      ['an NFT', [nftLog(NFTS, VAULT, THIEF, 7n)]],
      ['an NFT, while another of them comes to the owner', [nftLog(NFTS, VAULT, THIEF, 7n), nftLog(NFTS, SITE, ME, 8n)]],
      ['NFTs with amounts', [singleLog(NFTS, VAULT, THIEF, 1n, 1n)]],
      ['a batch of those', [batchLog(NFTS, VAULT, THIEF, [1n, 2n], [1n, 1n])]],
      ['a token with a number', [numberedLog(NFTS, VAULT, THIEF, 1n, HUNDRED)]],
    ])('are said where that does not explain it: %s', async (_, logs) => {
      expect(await beside(...logs)).toBe(true);
    });

    it.each<[string, Log[]]>([
      ['a purchase of an NFT', [transferLog(USDC, ME, ROUTER, HUNDRED), transferLog(USDC, ROUTER, STRANGER, HUNDRED), nftLog(NFTS, STRANGER, ROUTER, 7n), nftLog(NFTS, ROUTER, ME, 7n)]],
      ['a deposit that is passed on, for a share that is made', [transferLog(USDC, ME, VAULT, HUNDRED), transferLog(USDC, VAULT, POOL, HUNDRED), transferLog(NFTS, NOBODY, VAULT, HUNDRED), transferLog(OTHER_NFTS, NOBODY, ME, HUNDRED)]],
      ['a withdrawal, whose share is destroyed', [transferLog(OTHER_NFTS, ME, NOBODY, HUNDRED), transferLog(NFTS, VAULT, NOBODY, HUNDRED), transferLog(USDC, POOL, VAULT, HUNDRED), transferLog(USDC, VAULT, ME, HUNDRED)]],
      ['a token that keeps some of each transfer for others', [transferLog(USDC, ME, POOL, 95_000000n), transferLog(USDC, ME, STRANGER, 5_000000n)]],
      ['a token that loses a unit on the way', [transferLog(USDC, POOL, ROUTER, HUNDRED), transferLog(USDC, ROUTER, ME, HUNDRED - 1n)]],
    ])('are not where what leaves or comes is that: %s', async (_, logs) => {
      expect(await beside(...logs)).toBeUndefined();
    });

    it('an exchange, by a router, of a token or the coin for another or the coin: not said', async () => {
      const pay = (now: Chain) => [moveToken(now, USDC, ME, ROUTER, HUNDRED), moveToken(now, USDC, ROUTER, POOL, HUNDRED)];
      const forToken: Does = (now) => [...pay(now), moveToken(now, WETH, SITE, ROUTER, ETHER), moveToken(now, WETH, ROUTER, ME, ETHER)];
      expect(await tried(forToken)).toEqual(seen({ out: [usdc(HUNDRED)], in: [weth(ETHER)] }));
      const forCoin: Does = (now) => {
        moveCoin(now, SITE, ME, ETHER);
        return [...pay(now), moveToken(now, WETH, SITE, ROUTER, ETHER), withdrawalLog(WETH, ROUTER, ETHER)];
      };
      expect(await tried(forCoin)).toEqual(seen({ out: [usdc(HUNDRED)], in: [eth(ETHER)] }));
      // A part of the coin comes back.
      const withCoin: Does = (now) => {
        moveCoin(now, SITE, ME, ETHER / 4n);
        return [depositLog(WETH, ROUTER, (3n * ETHER) / 4n), transferLog(WETH, ROUTER, POOL, (3n * ETHER) / 4n), moveToken(now, USDC, SITE, ME, HUNDRED)];
      };
      expect(await tried(withCoin, ETHER)).toEqual(seen({ out: [eth(ETHER)], in: [eth(ETHER / 4n), usdc(HUNDRED)] }));
    });

    it('the wrapped coin on its way to someone else: said also where the coin itself goes a part of it, which no log tells', async () => {
      const unwrapped: Does = () => [transferLog(WETH, VAULT, ROUTER, 5n * ETHER), withdrawalLog(WETH, ROUTER, 5n * ETHER)];
      expect(await tried(unwrapped, 1n)).toEqual(seen({ out: [eth(1n)], others: true }));
      const wrapped: Does = () => [depositLog(WETH, ROUTER, 5n * ETHER), transferLog(WETH, ROUTER, THIEF, 5n * ETHER)];
      expect(await tried(wrapped, 1n)).toEqual(seen({ out: [eth(1n)], others: true }));
    });

    it('a stop at a third token on the way: said, as a payout to someone else can be made to look so; not of an exchange that the app reads itself', async () => {
      const stops: Does = (now) => [
        moveToken(now, USDC, ME, POOL, HUNDRED),
        transferLog(NFTS, POOL, STRANGER, 5n * ETHER),
        moveToken(now, WETH, SITE, ME, ETHER),
      ];
      const told = seen({ out: [usdc(HUNDRED)], in: [weth(ETHER)] });
      expect(await tried(stops)).toEqual({ ...told, others: true });
      expect(await tried(stops, 0n, { exchange: true })).toEqual(told);
      // Where nothing leaves, no reading of the app explains it.
      expect(await tried(() => [transferLog(NFTS, POOL, STRANGER, 5n)], 0n, { exchange: true })).toEqual(seen({ others: true }));
    });

    it('what the call says itself that it pays to someone else: the sheet says that, so only what goes beyond it is said', async () => {
      const paid = new Map([[low(USDC), HUNDRED]]);
      const pays = (amount: bigint, ...more: Log[]): Does => () => [transferLog(USDC, VAULT, ROUTER, amount), transferLog(USDC, ROUTER, THIEF, amount), ...more];
      for (const [value, told] of [
        [0n, seen()],
        [1n, seen({ out: [eth(1n)] })],
      ] as const) {
        expect(await tried(pays(HUNDRED), value, { paid })).toEqual(told);
        // More of it, another token, an NFT of the same contract, and a call that says nothing of the kind.
        expect(await tried(pays(2n * HUNDRED), value, { paid })).toEqual({ ...told, others: true });
        expect(await tried(pays(HUNDRED, transferLog(WETH, VAULT, THIEF, ETHER)), value, { paid })).toEqual({ ...told, others: true });
        expect(await tried(pays(HUNDRED, nftLog(USDC, VAULT, THIEF, 7n)), value, { paid })).toEqual({ ...told, others: true });
        expect(await tried(pays(HUNDRED), value)).toEqual({ ...told, others: true });
      }
    });
  });

  it('tells the coin once where it has a token’s address as well', async () => {
    const face = odd({ says: (data, now) => (data.startsWith('0x70a08231') ? toHex(now.coin[low(ME)], { size: 32 }) : undefined) });
    const send: Does = (now) => {
      moveCoin(now, ME, SITE, ETHER);
      return [transferLog(ODD, ME, SITE, ETHER)];
    };
    expect(await trialOf(send, call(0n, ODD), chain({ [ODD]: face }))).toEqual(seen({ out: [eth(ETHER)] }));
  });

  it.each<[string, Address]>([
    ['Polygon’s contract', '0x0000000000000000000000000000000000001010'],
    ['the address without code of Ethereum after Glamsterdam (EIP-7708, as seen on Sepolia)', '0xffffFFFfFFffffffffffffffFfFFFfffFFFfFFfE'],
  ])('does not take the coin’s own logs for a token’s, nor asks a second time for them: %s', async (_, logs) => {
    const pay: Does = (now) => {
      moveCoin(now, SITE, ME, ETHER / 2n);
      return [transferLog(logs, ME, SITE, ETHER), transferLog(logs, SITE, ME, ETHER / 2n)];
    };
    const node = fakeNode(chain(), pay);
    expect(await readTrial(node.client, call(ETHER), options)).toEqual(seen({ out: [eth(ETHER)], in: [eth(ETHER / 2n)] }));
    expect(node.asked).toHaveLength(1);
  });

  it('never leaves out a token it knows, even one of which there was and is just as much as of the coin', async () => {
    const same = chain();
    same.tokens[low(WETH)].held[low(ME)] = 10n * ETHER;
    const all: Does = (now) => {
      moveCoin(now, ME, SITE, 10n * ETHER);
      return [moveToken(now, WETH, ME, SITE, 10n * ETHER)];
    };
    expect(await trialOf(all, call(), same, { takesFee: false })).toEqual(seen({ out: [eth(10n * ETHER), weth(10n * ETHER)] }));
  });

  it('finds an old token’s transfer with nothing indexed, and reads a symbol of 32 bytes (MKR)', async () => {
    const old = odd({ held: { [low(ME)]: 7n }, says: answers({ '95d89b41': stringToHex('MKR', { size: 32 }) }) });
    const does: Does = (now) => {
      moveToken(now, ODD, ME, SITE, 7n);
      return [plainTransferLog(ODD, ME, SITE, 7n)];
    };
    expect(await trialOf(does, call(), chain({ [ODD]: old }))).toEqual(seen({ out: [unlisted(7n, { symbol: 'MKR' })] }));
  });
});

describe('NFTs, by what their contracts log', () => {
  const logs = (...said: Log[]) => trialOf(() => said);
  const nfts = (token: Address, count: bigint): NftFlow => ({ token, count });

  it('ERC-721: how many of each collection come and leave', async () => {
    expect(await logs(nftLog(NFTS, SITE, ME, 7n))).toEqual(seen({ nftsIn: [nfts(NFTS, 1n)] }));
    expect(await logs(nftLog(NFTS, ME, SITE, 1n), nftLog(NFTS, ME, SITE, 2n), nftLog(OTHER_NFTS, ME, SITE, 1n))).toEqual(seen({ nftsOut: [nfts(NFTS, 2n), nfts(OTHER_NFTS, 1n)] }));
    expect(await logs(nftLog(NFTS, SITE, NOBODY, 7n), nftLog(NFTS, SITE, SITE, 8n))).toEqual(seen({ others: true }));
  });

  it('one that comes and goes again is neither, but one given for another is both', async () => {
    expect(await logs(nftLog(NFTS, SITE, ME, 7n), nftLog(NFTS, ME, SITE, 7n))).toEqual(seen());
    expect(await logs(nftLog(NFTS, SITE, ME, 7n), nftLog(NFTS, ME, SITE, 8n))).toEqual(seen({ nftsIn: [nfts(NFTS, 1n)], nftsOut: [nfts(NFTS, 1n)] }));
  });

  it('ERC-1155: single ones and batches, each number by itself', async () => {
    expect(await logs(singleLog(NFTS, SITE, ME, 5n, 3n), singleLog(NFTS, ME, SITE, 5n, 1n), singleLog(NFTS, ME, SITE, 6n, 1n))).toEqual(seen({ nftsIn: [nfts(NFTS, 2n)], nftsOut: [nfts(NFTS, 1n)] }));
    expect(await logs(batchLog(NFTS, ME, SITE, [1n, 2n, 3n], [2n, 0n, 4n]), batchLog(OTHER_NFTS, NOBODY, ME, [9n], [1n]))).toEqual(seen({ nftsOut: [nfts(NFTS, 6n)], nftsIn: [nfts(OTHER_NFTS, 1n)] }));
  });

  it('ERC-6909, tokens by their number: only that more moves, as nobody here can say how much that is', async () => {
    // Tried on Ethereum with a real balance at 0xSplits' warehouse, given to someone else (2026-12-24).
    for (const log of [numberedLog(ODD, ME, SITE, 1n, 5n), numberedLog(ODD, SITE, ME, 1n, 5n)]) expect(await logs(log)).toEqual(seen({ more: true }));
    // Five of one number for five of another are not nothing.
    expect(await logs(numberedLog(ODD, ME, SITE, 1n, 5n), numberedLog(ODD, SITE, ME, 2n, 5n))).toEqual(seen({ more: true }));
  });

  it('takes nothing from a batch that is not one, and does not fail on it', async () => {
    const word = (n: bigint) => numberToHex(n, { size: 32 });
    const broken: Hex[] = ['0x', '0x40', word(64n), concat([word(HUGE), word(HUGE)]), concat([word(64n), word(64n), word(HUGE)]), concat([word(64n), word(96n), word(1n), word(5n)]), concat([word(64n), word(128n), word(1n), word(5n), word(2n), word(1n), word(1n)])];
    for (const data of broken) expect(await logs({ ...batchLog(NFTS, ME, SITE, [], []), data })).toEqual(seen());
    expect(await logs({ ...singleLog(NFTS, ME, SITE, 1n, 1n), data: '0x' })).toEqual(seen());
  });

  it('a collection that is called is not told as a token as well, though it has a balance and says it has 0 decimals', async () => {
    const mint: Does = (now) => {
      now.tokens[low(NFTS)].held[low(ME)] = 1n;
      return [nftLog(NFTS, NOBODY, ME, 7n)];
    };
    expect(await trialOf(mint, call(ETHER, NFTS), chain({ [NFTS]: odd({ decimals: 0 }) }))).toEqual(seen({ out: [eth(ETHER)], nftsIn: [nfts(NFTS, 1n)] }));
  });
});

describe('what it asks of a node', () => {
  const swap: Does = (now) => [moveToken(now, USDC, ME, SITE, 1n), moveToken(now, WETH, SITE, ME, 1n)];

  it('the transaction as it is, between two readings, on the latest block, and never at a price of 0', async () => {
    const node = fakeNode(chain(), swap);
    await readTrial(node.client, call(5n, USDC), options);
    const [[{ blockStateCalls }, block]] = node.asked;
    expect(block).toBe('latest');
    expect(blockStateCalls).toHaveLength(1);
    const [{ calls, blockOverrides, stateOverrides }] = blockStateCalls;
    const [reader] = Object.keys(stateOverrides);
    expect(calls.map((c) => (c.to === reader ? 'reads' : 'tries'))).toEqual(['reads', 'reads', 'tries', 'reads', 'reads']);
    expect(calls[2]).toEqual({ from: ME, to: USDC, value: '0x5', data: '0x12345678', gas: '0x1000000', gasPrice: '0x7' });
    expect(calls.slice(0, 2)).toEqual(calls.slice(3));
    // A contract that finds no price, no base fee or no random number knows that it is only being tried.
    expect(blockOverrides).toEqual({ baseFeePerGas: '0x7', prevRandao: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
    expect(BigInt(blockOverrides.prevRandao)).not.toBe(0n);
  });

  it('reads from an address nobody can know beforehand, another each time', async () => {
    const node = fakeNode(chain(), swap);
    await readTrial(node.client, call(), options);
    await readTrial(node.client, call(), options);
    const readers = node.asked.map(([{ blockStateCalls }]) => Object.keys(blockStateCalls[0].stateOverrides)[0]);
    expect(readers).toHaveLength(4);
    expect(new Set(readers).size).toBe(4);
  });

  it('once when the contract called is the only token, and at the most twice', async () => {
    // An approval beside it, and what others move among themselves, are no reason to ask again.
    const once = fakeNode(chain(), (now) => [approvalLog(ODD, ME, SITE, 1n), transferLog(WETH, SITE, ODD, 1n), moveToken(now, USDC, ME, SITE, 1n)]);
    expect(await readTrial(once.client, call(0n, USDC), options)).toEqual(seen({ out: [usdc(1n)] }));
    expect(once.asked).toHaveLength(1);
    // Each trial finds another token: the second one's is not followed any more.
    let nth = 0;
    const endless = fakeNode(chain({ [ODD]: odd() }), () => [transferLog(at(100 + nth++), ME, SITE, 1n)]);
    expect(await readTrial(endless.client, call(), options)).toEqual(seen({ more: true }));
    expect(endless.asked).toHaveLength(2);
  });

  it('no more than MAX_TOKENS tokens: the one called, then those the wallet knows, then those that leave', async () => {
    const strangers = Array.from({ length: 40 }, (_, i) => at(100 + i));
    const many = chain(Object.fromEntries([...strangers, SITE].map((a) => [a, odd({ held: { [low(ME)]: 5n, [low(SITE)]: 5n } })])));
    const does: Does = (now) => [
      ...strangers.slice(0, 20).map((t) => transferLog(t, SITE, NOBODY, 1n)), // not the owner's: not looked at
      ...strangers.slice(20, 36).map((t) => moveToken(now, t, SITE, ME, 1n)),
      ...strangers.slice(36).map((t) => moveToken(now, t, ME, SITE, 1n)),
      moveToken(now, WETH, SITE, ME, 1n),
      moveToken(now, USDC, ME, SITE, 1n),
    ];
    const node = fakeNode(many, does);
    const told = (await readTrial(node.client, call(), options)) as Seen;
    const { calls } = node.asked[1][0].blockStateCalls[0];
    const read = calls.filter((c) => c.data.slice(66, 74) === '70a08231').map((c) => getAddress(`0x${c.data.slice(26, 66)}`));
    expect(read.slice(0, MAX_TOKENS)).toEqual([SITE, USDC, WETH, ...strangers.slice(36), ...strangers.slice(20, 29)]);
    expect(read.slice(MAX_TOKENS)).toEqual(read.slice(0, MAX_TOKENS));
    expect(told.out.map((f) => f.token)).toEqual([USDC, ...strangers.slice(36)]);
    expect(told.in.map((f) => f.token)).toEqual([WETH, ...strangers.slice(20, 29)]);
    expect(told.more).toBe(true);
  });
});

describe('hostile contracts', () => {
  const moves: Does = (now) => [moveToken(now, ODD, ME, SITE, 100n), moveToken(now, USDC, ME, SITE, 1n)];
  const mine = (over: Partial<Token>) => chain({ [ODD]: odd({ held: { [low(ME)]: 100n, [low(SITE)]: 0n }, ...over }) });

  it.each<[string, Hex | 'reverts' | 'burns']>([
    ['fails', 'reverts'],
    ['burns all the gas it is given', 'burns'],
    ['answers nothing', '0x'],
    ['answers 31 bytes', `0x${'11'.repeat(31)}`],
  ])('a balance that %s: its amount is not known, and the rest is told', async (_, said) => {
    expect(await trialOf(moves, call(), mine({ says: answers({ '70a08231': said }) }))).toEqual(seen({ out: [usdc(1n)], more: true }));
  });

  it('a token the wallet knows whose balance cannot be read: by what it logs', async () => {
    const burning = chain();
    burning.tokens[low(USDC)].says = answers({ '70a08231': 'burns' });
    // The second as an old token logs it, with nothing indexed.
    const does: Does = () => [transferLog(USDC, ME, SITE, 100n), plainTransferLog(USDC, SITE, ME, 30n)];
    expect(await trialOf(does, call(), burning)).toEqual(seen({ out: [usdc(70n)] }));
  });

  it('tokens that burn all their gas leave the node enough for the rest of the request', async () => {
    const burning = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [at(100 + i), odd({ says: () => 'burns' })]));
    const node = fakeNode(chain(burning), () => Object.keys(burning).map((t) => transferLog(t as Address, SITE, ME, 1n)));
    expect(await readTrial(node.client, call(), options)).toEqual(seen({ more: true }));
    // Beside the transaction's own (wallet/trial.ts): 2^24 in Base's block of 40 million, 40 million in Ethereum's of 60 (where
    // a server allows less for a whole request, as publicnode does, its first answer stands: see below).
    const readings = node.asked[1][0].blockStateCalls[0].calls.filter((c) => !c.from);
    expect(readings).toHaveLength(2 * (1 + MAX_TOKENS) + 4 * MAX_TOKENS);
    expect(readings.reduce((sum, c) => sum + BigInt(c.gas ?? HUGE), 0n)).toBeLessThan(20_000_000n);
  });

  it.each<[string, Hex | 'reverts' | 'burns', string | null]>([
    ['with characters that are not seen', text('U\u200bS\u202eDC\u0007\n'), 'USDC'],
    ['of two lines', text('US\r\nDC'), 'US DC'],
    ['much too long', text('A'.repeat(500)), 'AAAAAAAAAAAA'],
    ['empty', text(''), null],
    ['of characters that are not seen alone', text('\u200b\u202e'), null],
    ['that says it stands far away', concat([toHex(HUGE), toHex(HUGE)]), null],
    ['that says it is endless', concat([toHex(32, { size: 32 }), toHex(HUGE), stringToHex('ODD', { size: 32 })]), 'ODD'],
    ['that is no text', `0x${'ff'.repeat(32)}`, '\ufffd'.repeat(12)],
    ['that fails', 'reverts', null],
    ['that burns all the gas', 'burns', null],
  ])('a name %s', async (_, said, symbol) => {
    const told = (await trialOf(moves, call(), mine({ says: answers({ '95d89b41': said }) }))) as Seen;
    expect(told).toEqual(seen({ out: [usdc(1n), unlisted(100n, { symbol })] }));
  });

  it.each<[string, Hex | 'reverts', number | null]>([
    ['255', toHex(255, { size: 32 }), null],
    ['as large as can be', toHex(HUGE), null],
    ['37', toHex(37, { size: 32 }), null],
    ['36', toHex(36, { size: 32 }), 36],
    ['0', toHex(0, { size: 32 }), 0],
    ['none', 'reverts', null],
  ])('decimals: %s', async (_, said, decimals) => {
    expect(await trialOf(moves, call(), mine({ says: answers({ '313ce567': said }) }))).toEqual(seen({ out: [usdc(1n), unlisted(100n, { decimals })] }));
  });

  it('a fake USDC that arrives is not the one the wallet knows', async () => {
    const fake = odd({ symbol: 'USDC', decimals: 6 });
    const does: Does = (now) => [moveToken(now, USDC, ME, SITE, 100_000000n), moveToken(now, ODD, SITE, ME, 50_000_000000n)];
    expect(await trialOf(does, call(), chain({ [ODD]: fake }))).toEqual(seen({ out: [usdc(100_000000n)], in: [unlisted(50_000_000000n, { symbol: 'USDC', decimals: 6 })] }));
  });

  it('thousands of logs, in the names of tokens that do not exist, do not hide the one that matters', async () => {
    const spam = Array.from({ length: 8_000 }, (_, i) => transferLog(at(100 + (i % 2_000)), i % 2 ? SITE : ME, i % 2 ? ME : SITE, HUGE));
    const node = fakeNode(chain(), (now) => [...spam, moveToken(now, USDC, ME, SITE, 1_000_000000n)]);
    expect(await readTrial(node.client, call(), options)).toEqual(seen({ out: [usdc(1_000_000000n)], more: true }));
    expect(node.asked).toHaveLength(2);
    expect(node.asked[1][0].blockStateCalls[0].calls.length).toBeLessThan(100);
  });

  it('thousands of collections, each of whose addresses takes a phone a while to write: the first hundred, and that there are more', async () => {
    const node = fakeNode(chain(), () => Array.from({ length: 5_000 }, (_, i) => nftLog(at(100 + i), i % 2 ? ME : SITE, i % 2 ? SITE : ME, 1n)));
    const told = (await readTrial(node.client, call(), options)) as Seen;
    expect([told.nftsOut.length, told.nftsIn.length, told.more]).toEqual([MAX_COLLECTIONS, MAX_COLLECTIONS, true]);
    expect(told.nftsOut[0]).toEqual({ token: at(101), count: 1n });
  });

  describe('one that does something else each time it is tried: what was worse for the owner is told', () => {
    const inTurn = (first: Does, second: Does): Does => {
      let nth = 0;
      return (now) => (nth++ ? second : first)(now);
    };

    it('it takes only the first time: a token the wallet knows, and the coin', async () => {
      const takes: Does = (now) => {
        moveCoin(now, ME, SITE, ETHER);
        return [moveToken(now, USDC, ME, SITE, 1_000_000000n)];
      };
      expect(await trialOf(inTurn(takes, nothing))).toEqual(seen({ out: [eth(ETHER), usdc(1_000_000000n)] }));
    });

    it('so a token it does not know, whose amount was not read then, and an NFT', async () => {
      const takes: Does = (now) => [moveToken(now, ODD, ME, SITE, 100n), nftLog(NFTS, ME, SITE, 1n)];
      expect(await trialOf(inTurn(takes, nothing), call(), mine({}))).toEqual(seen({ nftsOut: [{ token: NFTS, count: 1n }], more: true }));
    });

    it('what comes only one time, or less of it one time', async () => {
      const gives = (amount: bigint): Does => (now) => [moveToken(now, USDC, SITE, ME, amount), moveToken(now, WETH, ME, SITE, 5n)];
      expect(await trialOf(inTurn(gives(1_000_000000n), nothing))).toEqual(seen({ out: [weth(5n)] }));
      expect(await trialOf(inTurn(nothing, gives(1_000_000000n)))).toEqual(seen());
      for (const [a, b] of [
        [1_000_000000n, 1n],
        [1n, 1_000_000000n],
      ]) expect(await trialOf(inTurn(gives(a), gives(b)))).toEqual(seen({ out: [weth(5n)], in: [usdc(1n)] }));
    });

    it('it pays someone else from what is not in the wallet only the first time', async () => {
      const paysOther: Does = (now) => [moveToken(now, WETH, SITE, STRANGER, 5n), moveToken(now, USDC, SITE, ME, 1n)];
      expect(await trialOf(inTurn(paysOther, (now) => [moveToken(now, USDC, SITE, ME, 1n)]))).toEqual(seen({ in: [usdc(1n)], others: true }));
    });

    it('but one that does the same each time is told by the balances alone, whatever it logs', async () => {
      // USDC is logged twice and moved once.
      const does: Does = (now) => [moveToken(now, USDC, ME, SITE, 100n), transferLog(USDC, ME, SITE, 100n), moveToken(now, ODD, ME, SITE, 7n)];
      expect(await trialOf(does, call(), mine({}))).toEqual(seen({ out: [usdc(100n), unlisted(7n)] }));
    });
  });

  /** A text as a contract answers it. */
  function text(s: string): Hex {
    const bytes = stringToHex(s);
    const size = (bytes.length - 2) / 2;
    return concat([toHex(32, { size: 32 }), toHex(size, { size: 32 }), size ? pad(bytes, { size: Math.ceil(size / 32) * 32, dir: 'right' }) : '0x']);
  }
});

describe('a call that would fail', () => {
  it('is said to fail', async () => {
    expect(await trialOf(() => 'reverts')).toEqual({ kind: 'fails' });
  });

  it('so with too little of the coin, whether the node tries it or not', async () => {
    expect(await trialOf(nothing, call(11n * ETHER), chain(), { takesFee: false })).toEqual({ kind: 'fails' });
    expect(await trialOf(nothing, call(11n * ETHER), chain(), { takesFee: true })).toEqual({ kind: 'fails' });
    // By its code alone, or by its words alone: not every node gives both.
    for (const refusal of [new Refusal(-38014, 'no'), new Refusal(-32000, 'err: insufficient funds for gas * price + value: address 0x… have 0 want 1')]) {
      const refuses = () => {
        throw refusal;
      };
      expect(await trialOf(nothing, call(), chain(), { answers: refuses })).toEqual({ kind: 'fails' });
    }
  });
});

describe('a node that cannot, or does not answer as it should', () => {
  const unknown = { kind: 'unknown' };
  const said = (answer: (blocks: Blocks) => unknown) => trialOf((now) => [moveToken(now, USDC, ME, SITE, 1n)], call(0n, USDC), chain(), { answers: answer });
  const fails = (e: unknown) => () => {
    throw e;
  };

  it.each<[string, unknown]>([
    ['does not have the method', new Refusal(-32601, 'the method eth_simulateV1 does not exist/is not available')],
    ['asks for a key', new Refusal(-32001, 'Archive requests require a personal token')],
    ['is not reached', new TypeError('Network request failed')],
    ['fails without a word', undefined],
  ])('one that %s', async (_, e) => {
    expect(await said(fails(e))).toEqual(unknown);
  });

  const changed = (at_: number, over: object) => (blocks: Blocks) => [{ calls: blocks[0].calls.map((c, i) => (i === at_ ? { ...c, ...over } : c)) }];
  it.each<[string, (blocks: Blocks) => unknown]>([
    ['nothing', () => null],
    ['an empty list', () => []],
    ['a word', () => 'ok'],
    ['a block without calls', () => [{}]],
    ['an answer too few', (blocks) => [{ calls: blocks[0].calls.slice(1) }]],
    ['no answers', () => [{ calls: [] }]],
    ['null for the transaction', (blocks) => [{ calls: blocks[0].calls.map((c, i) => (i === 2 ? null : c)) }]],
    ['no status for the transaction', changed(2, { status: undefined })],
    ['another status', changed(2, { status: '0x2' })],
    ['no balance of the coin', changed(0, { returnData: '0x' })],
    ['a balance that is no number', changed(3, { returnData: 'plenty' })],
    // Of millions of digits, an amount would keep a phone busy for minutes before the sheet could write it.
    ['a balance of the coin with more digits than one can have', changed(0, { returnData: `0x${'11'.repeat(33)}` })],
    ['the same after the transaction', changed(3, { returnData: `0x${'11'.repeat(33)}` })],
    ['a token’s answer that is no number', changed(1, { returnData: '0xzz' })],
    ['logs that are no list', changed(2, { logs: 5 })],
    ['a log without topics', changed(2, { logs: [{ address: USDC, data: '0x' }] })],
    ['a log without an address', changed(2, { logs: [transferLog(undefined as unknown as Address, ME, SITE, 1n)] })],
  ])('one that answers %s', async (_, answer) => {
    expect(await said(answer)).toEqual(unknown);
  });

  it('one that leaves out the last answer, whether a token is a debt', async () => {
    const short = (blocks: Blocks) => [{ calls: blocks[0].calls.slice(0, -1) }];
    expect(await trialOf(nothing, call(0n, ODD), chain({ [ODD]: odd() }), { answers: short })).toEqual(unknown);
  });

  it('what only its logs lack is as if nothing was logged', async () => {
    expect(await said(changed(2, { logs: undefined }))).toEqual(seen({ out: [usdc(1n)] }));
  });

  const swap: Does = (now) => {
    moveCoin(now, ME, SITE, ETHER);
    return [moveToken(now, USDC, ME, SITE, 100n), moveToken(now, ODD, SITE, ME, 5n), nftLog(NFTS, SITE, ME, 1n)];
  };
  /** Without the second answer: the coin, the NFTs, and of the tokens what is known without asking. */
  const first = seen({ out: [eth(ETHER), usdc(100n)], nftsIn: [{ token: NFTS, count: 1n }], more: true });
  it.each<[string, (blocks: Blocks, nth: number) => unknown]>([
    ['fails', (blocks, nth) => (nth ? fails(new Refusal(-32000, 'busy'))() : blocks)],
    ['is no answer', (blocks, nth) => (nth ? [] : blocks)],
    ['says that the transaction fails', (blocks, nth) => (nth ? [{ calls: blocks[0].calls.map((c) => (c.logs.length ? { ...c, status: '0x0' } : c)) }] : blocks)],
  ])('one whose second answer %s: the first one counts', async (_, answer) => {
    expect(await trialOf(swap, call(), chain({ [ODD]: odd() }), { answers: answer })).toEqual(first);
    expect(await trialOf(swap, call(), chain({ [ODD]: odd() }))).toEqual(seen({ ...first, in: [unlisted(5n)], more: undefined }));
  });

  describe('when the time is up', () => {
    const soon = () => new Promise((resolve) => setTimeout(resolve, 20));

    it('is there at once, with what is known by then, and asks no more', async () => {
      for (const [after, told, asked] of [
        [() => Infinity, unknown, 1],
        [() => 10, unknown, 1],
        [(nth: number) => (nth ? Infinity : 0), first, 2],
      ] as const) {
        let up = () => {};
        const late = new Promise<void>((resolve) => (up = resolve));
        const node = fakeNode(chain({ [ODD]: odd() }), swap, { after });
        const trial = readTrial(node.client, call(), { ...options, late });
        while (node.asked.length < asked) await new Promise((resolve) => setTimeout(resolve, 0));
        up();
        expect(await trial).toEqual(told);
        await soon();
        expect(node.asked).toHaveLength(asked);
      }
    });

    it('a node that fails after that is heard by nobody', async () => {
      const node = fakeNode(chain(), nothing, { after: () => 5, answers: fails(new Error('late')) });
      expect(await readTrial(node.client, call(), { ...options, late: Promise.resolve() })).toEqual(unknown);
      await soon();
    });
  });
});

describe('worstOf: two nodes’ answers as one', () => {
  const both = (a: Trial, b: Trial, worst: Trial) => {
    expect(worstOf(a, b)).toEqual(worst);
    expect(worstOf(b, a)).toEqual(worst);
  };
  const fails: Trial = { kind: 'fails' };
  const unknown: Trial = { kind: 'unknown' };

  it('one that saw it go through goes before one that says it fails, and that before one that could not', () => {
    const some = seen({ out: [eth(1n)] });
    both(some, unknown, some);
    both(some, fails, some);
    both(fails, unknown, fails);
    both(fails, fails, fails);
    both(unknown, unknown, unknown);
  });

  it('all that either saw leave, by the larger amount: one that lies cannot make it less', () => {
    both(seen({ out: [eth(5n), usdc(100n)] }), seen({ out: [eth(7n), usdc(90n)] }), seen({ out: [eth(7n), usdc(100n)] }));
    both(seen(), seen({ out: [usdc(100n)], nftsOut: [{ token: NFTS, count: 3n }] }), seen({ out: [usdc(100n)], nftsOut: [{ token: NFTS, count: 3n }] }));
    both(seen({ nftsOut: [{ token: NFTS, count: 1n }] }), seen({ nftsOut: [{ token: NFTS, count: 4n }] }), seen({ nftsOut: [{ token: NFTS, count: 4n }] }));
  });

  it('only what both saw come, by the smaller amount: one that lies cannot make it more', () => {
    both(seen({ in: [eth(5n), usdc(100n)] }), seen({ in: [eth(7n), usdc(90n)] }), seen({ in: [eth(5n), usdc(90n)] }));
    both(seen({ in: [weth(HUGE)], nftsIn: [{ token: NFTS, count: 9n }] }), seen(), seen());
    both(seen({ nftsIn: [{ token: NFTS, count: 9n }] }), seen({ nftsIn: [{ token: NFTS, count: 2n }] }), seen({ nftsIn: [{ token: NFTS, count: 2n }] }));
  });

  it('keeps the order: the coin, the known tokens, the others', () => {
    expect(worstOf(seen({ out: [usdc(1n), unlisted(1n)] }), seen({ out: [eth(1n), weth(1n)] }))).toEqual(seen({ out: [eth(1n), usdc(1n), weth(1n), unlisted(1n)] }));
  });

  it('what one puts first does not stand behind all that the other makes up', () => {
    const made = Array.from({ length: 12 }, (_, i): Flow => ({ ...usdc(1n), token: at(100 + i) }));
    for (const [a, b] of [
      [made, [usdc(5_000n)]],
      [[usdc(5_000n)], made],
    ]) {
      const { out } = worstOf(seen({ out: a }), seen({ out: b })) as Seen;
      expect(out).toHaveLength(13);
      expect(out.slice(0, 2)).toContainEqual(usdc(5_000n));
    }
  });

  it('what either saw borrowed, by the larger amount', () => {
    both(seen({ owed: [usdc(5n)] }), seen(), seen({ owed: [usdc(5n)] }));
    both(seen({ owed: [usdc(5n)] }), seen({ owed: [usdc(7n), weth(1n)] }), seen({ owed: [usdc(7n), weth(1n)] }));
  });

  it('a stranger’s name and decimals only where both say the same, and each mark that either has', () => {
    const [a, b] = [unlisted(5n), unlisted(5n, { symbol: 'USDC', decimals: 6 })];
    both(seen({ out: [a] }), seen({ out: [b] }), seen({ out: [unlisted(5n, { symbol: null, decimals: null })] }));
    both(seen({ in: [a] }), seen({ in: [unlisted(4n, { decimals: 6 })] }), seen({ in: [unlisted(4n, { decimals: null })] }));
    both(seen({ in: [a] }), seen({ in: [{ ...a, posing: true }] }), seen({ in: [{ ...a, posing: true }] }));
    both(seen({ more: true }), seen(), seen({ more: true }));
    both(seen({ others: true }), seen(), seen({ others: true }));
    // One that says something leaves does not take that away.
    both(seen({ others: true }), seen({ out: [usdc(1n)] }), seen({ out: [usdc(1n)], others: true }));
    both(seen({ others: true }), seen({ nftsOut: [{ token: NFTS, count: 1n }] }), seen({ nftsOut: [{ token: NFTS, count: 1n }], others: true }));
    // The list the app carries can be read between the two answers: the wallet's words go before the token's own.
    both(seen({ in: [usdc(3n)] }), seen({ in: [{ ...usdc(2n), symbol: 'FREE', decimals: 0, listed: false }] }), seen({ in: [usdc(2n)] }));
  });
});

describe('worseThan: whether a second look is worse than what the sheet said', () => {
  const nft = (count: bigint): NftFlow[] => [{ token: NFTS, count }];
  const fails: Trial = { kind: 'fails' };
  const unknown: Trial = { kind: 'unknown' };

  it.each<[string, Trial, Trial, boolean]>([
    ['the same', seen({ out: [usdc(1_000n)], in: [weth(50n)] }), seen({ out: [usdc(1_000n)], in: [weth(50n)] }), false],
    ['nothing, as before', seen(), seen(), false],
    // What leaves.
    ['a hundredth more leaves', seen({ out: [usdc(1_000n)] }), seen({ out: [usdc(1_010n)] }), false],
    ['a little over a hundredth more', seen({ out: [usdc(1_000n)] }), seen({ out: [usdc(1_011n)] }), true],
    ['less leaves', seen({ out: [usdc(1_000n), weth(5n)] }), seen({ out: [usdc(10n)] }), false],
    ['something leaves that was not shown', seen({ out: [usdc(1_000n)] }), seen({ out: [usdc(1_000n), weth(1n)] }), true],
    ['the coin leaves as well', seen({ out: [usdc(1_000n)] }), seen({ out: [eth(1n), usdc(1_000n)] }), true],
    ['another token of the same name', seen({ out: [usdc(1_000n)] }), seen({ out: [{ ...usdc(1_000n), token: ODD }] }), true],
    ['an NFT leaves', seen(), seen({ nftsOut: nft(1n) }), true],
    ['one NFT more leaves', seen({ nftsOut: nft(100n) }), seen({ nftsOut: nft(101n) }), true],
    ['fewer NFTs leave', seen({ nftsOut: nft(2n) }), seen({ nftsOut: nft(1n) }), false],
    ['tokens that were not looked at move', seen(), seen({ more: true }), true],
    ['as before, some were not looked at', seen({ more: true }), seen({ more: true }), false],
    ['tokens move between others, while nothing leaves', seen(), seen({ others: true }), true],
    ['so in place of what was to leave', seen({ out: [usdc(1n)] }), seen({ others: true }), true],
    ['as before, tokens move between others', seen({ others: true }), seen({ others: true }), false],
    ['tokens move between others only now, beside what leaves as before', seen({ out: [eth(1n)] }), seen({ out: [eth(1n)], others: true }), true],
    // What is borrowed.
    ['a loan that was not shown', seen({ in: [usdc(5n)] }), seen({ in: [usdc(5n)], owed: [usdc(5n)] }), true],
    ['a loan as before', seen({ owed: [usdc(1_000n)] }), seen({ owed: [usdc(1_010n)] }), false],
    ['a larger loan', seen({ owed: [usdc(1_000n)] }), seen({ owed: [usdc(1_011n)] }), true],
    ['less of a loan, or none', seen({ owed: [usdc(1_000n), weth(1n)] }), seen({ owed: [usdc(1n)] }), false],
    // What comes.
    ['more comes', seen({ in: [weth(50n)] }), seen({ in: [weth(80n), eth(5n)], nftsIn: nft(1n) }), false],
    ['a tenth less comes', seen({ in: [weth(50n)] }), seen({ in: [weth(45n)] }), false],
    ['less than that comes', seen({ in: [weth(50n)] }), seen({ in: [weth(44n)] }), true],
    ['nothing comes any more', seen({ out: [usdc(1n)], in: [weth(50n)] }), seen({ out: [usdc(1n)] }), true],
    ['the NFT does not come any more', seen({ out: [eth(1n)], nftsIn: nft(1n) }), seen({ out: [eth(1n)] }), true],
    ['of 500 sent 435 came back, and now 434.5', seen({ out: [eth(5_000n)], in: [eth(4_350n)] }), seen({ out: [eth(5_000n)], in: [eth(4_345n)] }), false],
    ['of 500 sent 435 came back, and now 400', seen({ out: [eth(5_000n)], in: [eth(4_350n)] }), seen({ out: [eth(5_000n)], in: [eth(4_000n)] }), true],
    // What cannot be known.
    ['it would fail now', seen({ out: [usdc(1n)] }), fails, true],
    ['nothing can be read any more', seen(), unknown, true],
    ['it fails as before', fails, fails, false],
    ['it could not be read before either', unknown, unknown, false],
    ['it would fail now, and could not be read before', unknown, fails, true],
    ['it could not be read before, and something leaves', unknown, seen({ out: [eth(1n)] }), true],
    ['it could not be read before, and nothing leaves', unknown, seen({ in: [weth(1n)] }), false],
    ['it failed before, and something leaves now', fails, seen({ out: [eth(1n)] }), true],
  ])('%s', (_, shown, now, worse) => {
    expect(worseThan(shown, now)).toBe(worse);
  });

  it('is quick with thousands of collections', () => {
    const many = seen({ nftsOut: Array.from({ length: 5_000 }, (_, i) => ({ token: at(i), count: 1n })) });
    const started = Date.now();
    expect(worseThan(many, many)).toBe(false);
    expect(worstOf(many, many)).toEqual(many);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe('what two real servers answered (read on 2026-12-24)', () => {
  const told = (calls: unknown[], to: Address, value: bigint) =>
    readTrial(fakeNode(chain(), nothing, { answers: () => [{ calls }] }).client, call(value, to), {
      ...options,
      knows: (token) => (token === '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' ? { symbol: 'WETH', decimals: 18 } : undefined),
    });

  it('Ethereum: a wrap, with a token the wallet knows', async () => {
    const real = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
    expect(await told(WRAP_ON_ETHEREUM, real, (3n * ETHER) / 2n)).toEqual(seen({ out: [eth((3n * ETHER) / 2n)], in: [{ ...weth((3n * ETHER) / 2n), token: real }] }));
  });

  it('Base: a wrap, with a token that is asked what it is called', async () => {
    const real = '0x4200000000000000000000000000000000000006';
    expect(await told(WRAP_ON_BASE, real, ETHER / 10n)).toEqual(seen({ out: [eth(ETHER / 10n)], in: [{ ...weth(ETHER / 10n), token: real, listed: false }] }));
  });
});
