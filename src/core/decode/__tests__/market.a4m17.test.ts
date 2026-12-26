/**
 * A4-M17 and A4-M18 (the security review of 2026-12-23): whoever has sold an NFT has let the market move the whole
 * collection. A site asked for OpenSea's own bulk transfer to its address, or for an order of Seaport's that takes
 * everything and gives nothing, and the sheet was the blue one of any call that is not read, without a word of what left
 * or who got it. A4-L128: an order of the owner's own, put up by a call.
 */
import { encodeFunctionData, getAddress, parseAbi, toFunctionSelector, zeroHash, type Address, type Hex } from 'viem';

import { decodeTransaction, payoutsOf, riskOf, type Decoded } from '../decode';
import { marketTokensIn, withPayee } from '../payee';

// Public development addresses (Hardhat/Foundry), public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const BUYER = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const FEES = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const ZERO = getAddress('0x0000000000000000000000000000000000000000');
const HELPER = getAddress('0x0000000000c2d145a2526bd8c716263bfebe1a72');
const SEAPORT = getAddress('0x0000000000000068f116a894984e2db1123eb395');
const APES = getAddress('0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d');
const CARDS = getAddress('0x495f947276749ce646f68ac8c248420045cb7b5e');
const WETH = getAddress('0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2');
const JUNK = getAddress('0x1111111111111111111111111111111111111111');
const E18 = 10n ** 18n;
const B0 = zeroHash;

/** The forms as the contracts' verified sources have them. */
const PARTS = [
  'struct OfferItem { uint8 itemType; address token; uint256 identifierOrCriteria; uint256 startAmount; uint256 endAmount; }',
  'struct ConsiderationItem { uint8 itemType; address token; uint256 identifierOrCriteria; uint256 startAmount; uint256 endAmount; address recipient; }',
  'struct OrderParameters { address offerer; address zone; OfferItem[] offer; ConsiderationItem[] consideration; uint8 orderType; uint256 startTime; uint256 endTime; bytes32 zoneHash; uint256 salt; bytes32 conduitKey; uint256 totalOriginalConsiderationItems; }',
  'struct Order { OrderParameters parameters; bytes signature; }',
  'struct AdvancedOrder { OrderParameters parameters; uint120 numerator; uint120 denominator; bytes signature; bytes extraData; }',
  'struct CriteriaResolver { uint256 orderIndex; uint8 side; uint256 index; uint256 identifier; bytes32[] criteriaProof; }',
  'struct FulfillmentComponent { uint256 orderIndex; uint256 itemIndex; }',
  'struct Fulfillment { FulfillmentComponent[] offerComponents; FulfillmentComponent[] considerationComponents; }',
] as const;
const abi = parseAbi([
  ...PARTS,
  'struct AdditionalRecipient { uint256 amount; address recipient; }',
  'struct BasicOrderParameters { address considerationToken; uint256 considerationIdentifier; uint256 considerationAmount; address offerer; address zone; address offerToken; uint256 offerIdentifier; uint256 offerAmount; uint8 basicOrderType; uint256 startTime; uint256 endTime; bytes32 zoneHash; uint256 salt; bytes32 offererConduitKey; bytes32 fulfillerConduitKey; uint256 totalOriginalAdditionalRecipients; AdditionalRecipient[] additionalRecipients; bytes signature; }',
  'struct TransferHelperItem { uint8 itemType; address token; uint256 identifier; uint256 amount; }',
  'struct TransferHelperItemsWithRecipient { TransferHelperItem[] items; address recipient; bool validateERC721Receiver; }',
  'struct BatchTransferItem { address collection; uint8 collectionType; uint256[] itemIds; uint256[] amounts; }',
  'function fulfillBasicOrder(BasicOrderParameters parameters) payable returns (bool fulfilled)',
  'function fulfillBasicOrder_efficient_6GL6yc(BasicOrderParameters parameters) payable returns (bool fulfilled)',
  'function fulfillOrder(Order order, bytes32 fulfillerConduitKey) payable returns (bool fulfilled)',
  'function fulfillAdvancedOrder(AdvancedOrder advancedOrder, CriteriaResolver[] criteriaResolvers, bytes32 fulfillerConduitKey, address recipient) payable returns (bool fulfilled)',
  'function fulfillAvailableOrders(Order[] orders, FulfillmentComponent[][] offerFulfillments, FulfillmentComponent[][] considerationFulfillments, bytes32 fulfillerConduitKey, uint256 maximumFulfilled) payable',
  'function fulfillAvailableAdvancedOrders(AdvancedOrder[] advancedOrders, CriteriaResolver[] criteriaResolvers, FulfillmentComponent[][] offerFulfillments, FulfillmentComponent[][] considerationFulfillments, bytes32 fulfillerConduitKey, address recipient, uint256 maximumFulfilled) payable',
  'function matchOrders(Order[] orders, Fulfillment[] fulfillments) payable',
  'function matchAdvancedOrders(AdvancedOrder[] orders, CriteriaResolver[] criteriaResolvers, Fulfillment[] fulfillments, address recipient) payable',
  'function validate(Order[] orders) returns (bool validated)',
  'function cancel((address offerer, address zone, OfferItem[] offer, ConsiderationItem[] consideration, uint8 orderType, uint256 startTime, uint256 endTime, bytes32 zoneHash, uint256 salt, bytes32 conduitKey, uint256 counter)[] orders) returns (bool cancelled)',
  'function bulkTransfer(TransferHelperItemsWithRecipient[] items, bytes32 conduitKey) returns (bytes4 magicValue)',
  'function transferBatchItemsAcrossCollections(BatchTransferItem[] items, address from, address to)',
  'function transferItemsERC721(address tokenAddress, address from, address to, uint256[] itemIds, uint256[] amounts)',
  'function transferItemsERC1155(address tokenAddress, address from, address to, uint256[] itemIds, uint256[] amounts)',
  'function transferItemERC721(address tokenAddress, address from, address to, uint256 itemId)',
  'function transferItemERC1155(address tokenAddress, address from, address to, uint256 itemId, uint256 amount)',
  'function transferERC20(address tokenAddress, address from, address to, uint256 amount)',
  'function multicall(bytes[] data)',
]);
const enc = (functionName: string, ...args: unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;

const COIN = 0;
const TOKEN = 1;
const NFT = 2;
const MANY = 3;
const ANY = 4;
type Offer = { itemType: number; token: Address; identifierOrCriteria: bigint; startAmount: bigint; endAmount: bigint };
const offer = (itemType: number, token: Address, id: bigint, startAmount = 1n, endAmount = startAmount): Offer => ({ itemType, token, identifierOrCriteria: id, startAmount, endAmount });
const ask = (recipient: Address, ...x: Parameters<typeof offer>) => ({ ...offer(...x), recipient });
const parameters = (offerer: Address, gives: Offer[], wants: (Offer & { recipient: Address })[]) => ({
  offerer,
  zone: ZERO,
  offer: gives,
  consideration: wants,
  orderType: 0,
  startTime: 0n,
  endTime: 2n ** 40n,
  zoneHash: B0,
  salt: 1n,
  conduitKey: B0,
  totalOriginalConsiderationItems: BigInt(wants.length),
});
type Parameters_ = ReturnType<typeof parameters>;
const signed = (p: Parameters_) => ({ parameters: p, signature: '0x' });
const part = (p: Parameters_, numerator = 1n, denominator = 1n) => ({ parameters: p, numerator, denominator, signature: '0x', extraData: '0x' });
const at = (orderIndex: number, itemIndex: number) => ({ orderIndex: BigInt(orderIndex), itemIndex: BigInt(itemIndex) });
const named = (orderIndex: number, side: number, index: number, identifier: bigint) => ({ orderIndex: BigInt(orderIndex), side, index: BigInt(index), identifier, criteriaProof: [] });

const read = (data: Hex, { to = SEAPORT, value = 0n }: { to?: Address; value?: bigint } = {}): Decoded => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);
const blue = (d: Decoded) => {
  expect(d).toMatchObject({ kind: 'contract-call' });
  expect(d).not.toHaveProperty('redFlag');
  expect(riskOf(d)).toBe('caution');
};
const red = (d: Decoded, payouts: unknown[]) => {
  expect(d).toMatchObject({ redFlag: 'payee' });
  expect(riskOf(d)).toBe('danger');
  expect(payoutsOf(d)).toEqual(payouts);
};
const ape = (id: bigint) => ({ token: APES, id, amount: 1n });

it('reads the functions the contracts have', () => {
  const of = (name: string) => toFunctionSelector(abi.find((x) => x.type === 'function' && x.name === name) as never);
  expect(['fulfillBasicOrder', 'fulfillBasicOrder_efficient_6GL6yc', 'fulfillOrder', 'fulfillAdvancedOrder', 'fulfillAvailableOrders', 'fulfillAvailableAdvancedOrders', 'matchOrders', 'matchAdvancedOrders', 'validate', 'bulkTransfer', 'transferBatchItemsAcrossCollections'].map(of)).toEqual([
    '0xfb0f3ee1',
    '0x00000000',
    '0xb3a34c4c',
    '0xe7acab24',
    '0xed98a574',
    '0x87201b41',
    '0xa8174404',
    '0xf2d12b12',
    '0x88147732',
    '0x32389b71',
    '0x0ca8e8a8',
  ]);
});

describe('A4-M17: a market sends the owner’s NFTs to whom the call names', () => {
  const things = [
    { itemType: NFT, token: APES, identifier: 8n, amount: 1n },
    { itemType: MANY, token: CARDS, identifier: 9n, amount: 5n },
    { itemType: TOKEN, token: WETH, identifier: 0n, amount: 2n * E18 },
  ];
  const bulk = (...to: Address[]) => enc('bulkTransfer', to.map((recipient) => ({ items: things, recipient, validateERC721Receiver: false })), B0);
  const gone = { nfts: [ape(8n), { token: CARDS, id: 9n, amount: 5n }], takes: [{ token: WETH, amount: 2n * E18 }] };

  it('OpenSea: red with everything that goes and to whom, at any contract; to the owner as it was', () => {
    red(read(bulk(THIEF), { to: HELPER }), [{ payee: THIEF, ...gone }]);
    red(read(bulk(THIEF), { to: JUNK }), [{ payee: THIEF, ...gone }]);
    red(read(bulk(ME, THIEF, BUYER), { to: HELPER }), [
      { payee: THIEF, ...gone },
      { payee: BUYER, ...gone },
    ]);
    blue(read(bulk(ME), { to: HELPER }));
  });

  it('inside a multicall too', () => {
    const d = read(enc('multicall', [bulk(THIEF)]), { to: HELPER });
    expect(d).toMatchObject({ kind: 'batch' });
    red(d, [{ payee: THIEF, ...gone }]);
  });

  it('red as a call not read when it is not laid out as it should be, or takes more than can be told', () => {
    expect(read(bulk(THIEF).slice(0, 300) as Hex, { to: HELPER })).toMatchObject({ kind: 'contract-call', redFlag: 'unreadable' });
    const many = (n: number) => enc('bulkTransfer', [{ items: Array.from({ length: n }, (_, i) => ({ itemType: NFT, token: APES, identifier: BigInt(i), amount: 1n })), recipient: THIEF, validateERC721Receiver: false }], B0);
    expect(payoutsOf(read(many(100), { to: HELPER }))[0].nfts).toHaveLength(100);
    expect(read(many(101), { to: HELPER })).toMatchObject({ kind: 'contract-call', redFlag: 'unreadable' });
  });

  it('LooksRare: the caller’s own things only', () => {
    const send = (from: Address, to: Address) => enc('transferBatchItemsAcrossCollections', [{ collection: APES, collectionType: 0, itemIds: [1n, 2n], amounts: [1n, 1n] }], from, to);
    red(read(send(ME, THIEF), { to: JUNK }), [{ payee: THIEF, nfts: [ape(1n), ape(2n)] }]);
    blue(read(send(ME, ME), { to: JUNK }));
    blue(read(send(BUYER, THIEF), { to: JUNK }));
    const WAYS: [string, unknown[], unknown][] = [
      ['transferItemsERC721', [[8n, 9n], [1n, 1n]], { nfts: [ape(8n), ape(9n)] }],
      ['transferItemsERC1155', [[8n], [5n]], { nfts: [{ ...ape(8n), amount: 5n }] }],
      ['transferItemERC721', [8n], { nfts: [ape(8n)] }],
      ['transferItemERC1155', [8n, 5n], { nfts: [{ ...ape(8n), amount: 5n }] }],
      ['transferERC20', [2n * E18], { takes: [{ token: APES, amount: 2n * E18 }] }],
    ];
    for (const [name, more, what] of WAYS) {
      red(read(enc(name, APES, ME, THIEF, ...more), { to: JUNK }), [{ payee: THIEF, ...(what as object) }]);
      blue(read(enc(name, APES, ME, ME, ...more), { to: JUNK }));
      blue(read(enc(name, APES, BUYER, THIEF, ...more), { to: JUNK }));
    }
  });
});

describe('A4-M18: an order at Seaport that takes the owner’s NFTs', () => {
  /** The thief's order: it wants the owner's NFT and some of their WETH, and offers nothing. */
  const robs = parameters(THIEF, [], [ask(THIEF, NFT, APES, 8n), ask(THIEF, TOKEN, WETH, 0n, 2n * E18)]);
  const robbed = [{ payee: THIEF, nfts: [ape(8n)], takes: [{ token: WETH, amount: 2n * E18 }] }];
  /** The owner's own: it offers the same, wants nothing, and needs no signature when the owner sends it. */
  const own = parameters(ME, [offer(NFT, APES, 8n), offer(TOKEN, WETH, 0n, 2n * E18)], []);
  /** Somebody's offer for any ape: a WETH for it, a fortieth of which the seller pays on as fees. */
  const bid = parameters(BUYER, [offer(TOKEN, WETH, 0n, E18)], [ask(BUYER, ANY, APES, 0n), ask(FEES, TOKEN, WETH, 0n, E18 / 40n)]);
  const sold = [{ payee: BUYER, nfts: [ape(3743n)], sold: [{ token: WETH, amount: E18 - E18 / 40n }] }];
  /** An NFT for sale, for coin or for a token. */
  const sale = (kind: number, token: Address) => parameters(BUYER, [offer(NFT, APES, 1n)], [ask(BUYER, kind, token, 0n, E18), ask(FEES, kind, token, 0n, E18 / 40n)]);

  const WAYS: [string, (p: Parameters_, to?: Address) => Hex][] = [
    ['fulfillOrder', (p) => enc('fulfillOrder', signed(p), B0)],
    ['fulfillAdvancedOrder', (p, to = ZERO) => enc('fulfillAdvancedOrder', part(p), [named(0, 1, 0, 3743n)], B0, to)],
    ['fulfillAvailableOrders', (p) => enc('fulfillAvailableOrders', [signed(p)], [p.offer.map((_, i) => at(0, i))], [p.consideration.map((_, i) => at(0, i))], B0, 1n)],
    ['fulfillAvailableAdvancedOrders', (p, to = ZERO) => enc('fulfillAvailableAdvancedOrders', [part(p)], [named(0, 1, 0, 3743n)], [p.offer.map((_, i) => at(0, i))], [], B0, to, 1n)],
  ];

  it.each(WAYS)('%s: red for an order that gives nothing; an ordinary purchase as it was', (_, way) => {
    red(read(way(robs)), robbed);
    // Only a token, for nothing.
    red(read(way(parameters(THIEF, [], [ask(THIEF, TOKEN, WETH, 0n, E18)]))), [{ payee: THIEF, takes: [{ token: WETH, amount: E18 }] }]);
    red(read(way(parameters(THIEF, [offer(TOKEN, WETH, 0n, 1n)], [ask(THIEF, TOKEN, WETH, 0n, E18)]))), [{ payee: THIEF, takes: [{ token: WETH, amount: E18 }] }]);
    red(read(way(parameters(THIEF, [], [ask(THIEF, COIN, ZERO, 0n, E18)])), { value: E18 }), [{ payee: THIEF, takes: [] }]);
    blue(read(way(sale(COIN, ZERO)), { value: 2n * E18 }));
    blue(read(way(sale(TOKEN, WETH))));
  });

  it.each(WAYS.filter(([name]) => name.includes('Advanced')))('%s: red when what is bought, or the owner’s own, goes to someone else', (_, way) => {
    red(read(way(own, THIEF)), [{ payee: THIEF, nfts: [ape(8n)], takes: [{ token: WETH, amount: 2n * E18 }] }]);
    // Bought for someone else, paid by the owner.
    red(read(way(sale(TOKEN, WETH), THIEF)), [
      { payee: BUYER, takes: [{ token: WETH, amount: E18 }] },
      { payee: FEES, takes: [{ token: WETH, amount: E18 / 40n }] },
      { payee: THIEF },
    ]);
    // To themselves, by either way of saying it: nothing leaves.
    for (const to of [ZERO, ME]) {
      blue(read(way(own, to)));
      blue(read(way(sale(COIN, ZERO), to), { value: 2n * E18 }));
    }
  });

  it.each(WAYS.filter(([name]) => name.includes('Advanced')))('%s: selling to a standing offer is red as a sale, with the NFT’s real number and what comes back', (_, way) => {
    red(read(way(bid)), sold);
    // Something the app does not know, or another NFT, comes back: a sale all the same.
    red(read(way(parameters(THIEF, [offer(TOKEN, JUNK, 0n, E18)], [ask(THIEF, NFT, APES, 8n)]))), [{ payee: THIEF, nfts: [ape(8n)], sold: [{ token: JUNK, amount: E18 }] }]);
    red(read(way(parameters(THIEF, [offer(NFT, JUNK, 1n)], [ask(THIEF, NFT, APES, 8n)]))), [{ payee: THIEF, nfts: [ape(8n)], sold: [] }]);
    // The return goes to someone else: that is no sale.
    red(read(way(bid, THIEF)), [{ payee: BUYER, nfts: [ape(3743n)] }, { payee: FEES, takes: [{ token: WETH, amount: E18 / 40n }] }, { payee: THIEF }]);
  });

  it('a number that the order leaves open, and nothing says, is not made up', () => {
    red(read(enc('fulfillOrder', signed(bid), B0)), [{ payee: BUYER, nfts: [{ token: APES, id: null, amount: 1n }], sold: sold[0].sold }]);
  });

  it('of an amount that changes with time, the most that goes and the least that comes; of a part, its share', () => {
    const p = parameters(BUYER, [offer(TOKEN, WETH, 0n, 9n, 6n)], [ask(BUYER, MANY, CARDS, 7n, 10n, 12n)]);
    red(read(enc('fulfillAdvancedOrder', part(p), [], B0, ME)), [{ payee: BUYER, nfts: [{ token: CARDS, id: 7n, amount: 12n }], sold: [{ token: WETH, amount: 6n }] }]);
    red(read(enc('fulfillAdvancedOrder', part(p, 1n, 5n), [], B0, ME)), [{ payee: BUYER, nfts: [{ token: CARDS, id: 7n, amount: 3n }], sold: [{ token: WETH, amount: 1n }] }]);
    expect(read(enc('fulfillAdvancedOrder', part(p, 1n, 0n), [], B0, ME))).toMatchObject({ redFlag: 'unreadable' });
  });

  it('of several orders any may be passed over: each by itself, and no amount is promised', () => {
    const several = (list: Parameters_[], offers: unknown[][] = list.map((p, i) => p.offer.map((_, j) => at(i, j)))) =>
      enc('fulfillAvailableOrders', list.map(signed), offers, list.map((p, i) => p.consideration.map((_, j) => at(i, j))), B0, BigInt(list.length));
    const pays = parameters(BUYER, [offer(TOKEN, WETH, 0n, 100n * E18)], [ask(BUYER, NFT, APES, 1n)]);
    red(read(several([pays, parameters(FEES, [offer(TOKEN, WETH, 0n, E18)], [ask(FEES, NFT, APES, 2n)])])), [
      { payee: BUYER, nfts: [ape(1n)], sold: [] },
      { payee: FEES, nfts: [ape(2n)], sold: [] },
    ]);
    // One that pays well does not cover for one that pays nothing.
    red(read(several([pays, robs])), [{ payee: BUYER, nfts: [ape(1n)], sold: [] }, robbed[0]]);
    // To the same person too: what comes for one is not said to come for the other.
    red(read(several([parameters(THIEF, [offer(TOKEN, WETH, 0n, 100n * E18)], [ask(THIEF, NFT, APES, 1n)]), robs])), [{ payee: THIEF, nfts: [ape(1n), ape(8n)], takes: robbed[0].takes }]);
    // An offer that no list hands over (Seaport 1.1 leaves it where it is) is no return.
    red(read(several([pays], [])), [{ payee: BUYER, nfts: [ape(1n)] }]);
    // A cart of many purchases stays as it was.
    blue(read(several(Array.from({ length: 60 }, () => sale(COIN, ZERO))), { value: 90n * E18 }));
  });

  describe('orders set against each other', () => {
    const match = (list: Parameters_[], pairs: [ReturnType<typeof at>[], ReturnType<typeof at>[]][], to: Address = ZERO, names: unknown[] = []) =>
      enc('matchAdvancedOrders', list.map((p) => part(p)), names, pairs.map(([offerComponents, considerationComponents]) => ({ offerComponents, considerationComponents })), to);
    /** The owner's side of a sale: the ape for what is left of the WETH. */
    const mine = parameters(ME, [offer(NFT, APES, 3743n)], [ask(ME, TOKEN, WETH, 0n, E18 - E18 / 40n)]);

    it('the owner’s own order that gives all away is red', () => {
      red(read(match([own], [], THIEF)), [{ payee: THIEF, nfts: [ape(8n)], takes: [{ token: WETH, amount: 2n * E18 }] }]);
      const wants = parameters(THIEF, [], [ask(THIEF, NFT, APES, 8n), ask(THIEF, TOKEN, WETH, 0n, 2n * E18)]);
      const pairs: Parameters<typeof match>[1] = [
        [[at(0, 0)], [at(1, 0)]],
        [[at(0, 1)], [at(1, 1)]],
      ];
      red(read(match([own, wants], pairs)), [{ payee: THIEF, nfts: [ape(8n)], takes: [{ token: WETH, amount: 2n * E18 }] }]);
      red(read(enc('matchOrders', [own, wants].map(signed), pairs.map(([offerComponents, considerationComponents]) => ({ offerComponents, considerationComponents })))), [{ payee: THIEF, nfts: [ape(8n)], takes: [{ token: WETH, amount: 2n * E18 }] }]);
      // What two get of one lot: named, both of them.
      red(read(match([parameters(ME, [offer(TOKEN, WETH, 0n, E18)], []), wants], [[[at(0, 0)], [at(1, 1)]]], BUYER)), [{ payee: THIEF, takes: [{ token: WETH, amount: E18 }] }, { payee: BUYER }]);
      // Nobody takes it, and it comes back.
      blue(read(match([own], [])));
    });

    it('a sale is said to be one, a purchase stays as it was', () => {
      red(read(match([bid, mine], [[[at(1, 0)], [at(0, 0)]], [[at(0, 0)], [at(1, 0)]], [[at(0, 0)], [at(0, 1)]]], ZERO, [named(0, 1, 0, 3743n)])), sold);
      // Bought by an order of the owner's own, for coin or a token.
      const buys = parameters(ME, [offer(TOKEN, WETH, 0n, E18)], [ask(ME, NFT, APES, 1n)]);
      blue(read(match([buys, sale(TOKEN, WETH)], [[[at(1, 0)], [at(0, 0)]], [[at(0, 0)], [at(1, 0)]]])));
      // Others' orders alone take nothing of the owner's.
      blue(read(match([bid, sale(TOKEN, WETH)], [], THIEF)));
    });
  });

  describe('what the check of these fixes found (A4-J65 to A4-J68)', () => {
    const match = (list: Parameters_[], pairs: [ReturnType<typeof at>[], ReturnType<typeof at>[]][], to: Address = ZERO) =>
      enc('matchAdvancedOrders', list.map((p) => part(p)), [], pairs.map(([offerComponents, considerationComponents]) => ({ offerComponents, considerationComponents })), to);
    const weth = (amount: bigint) => offer(TOKEN, WETH, 0n, amount);

    it('J65: an NFT that the owner’s own order gives to the owner, and once more to the call’s last word', () => {
      // Offered for two, one of it to oneself: the rest goes on to the thief.
      expect(read(match([parameters(ME, [offer(NFT, APES, 3743n, 2n), weth(10n * E18)], [ask(ME, NFT, APES, 3743n)])], [[[at(0, 0)], [at(0, 0)]]], THIEF))).toMatchObject({ redFlag: 'unreadable' });
      // The same in two rows of one, set against one ask together.
      red(read(match([parameters(ME, [offer(NFT, APES, 3743n), offer(NFT, APES, 3743n), weth(10n * E18)], [ask(ME, NFT, APES, 3743n)])], [[[at(0, 0), at(0, 1)], [at(0, 0)]]], THIEF)), [
        { payee: THIEF, nfts: [ape(3743n), ape(3743n)], takes: [{ token: WETH, amount: 10n * E18 }] },
      ]);
      // A token alone, "for" an NFT that the owner gives to themselves.
      const wants = parameters(THIEF, [], [ask(THIEF, TOKEN, WETH, 0n, 10n * E18)]);
      red(read(match([parameters(ME, [weth(10n * E18), offer(NFT, APES, 1n)], [ask(ME, NFT, APES, 1n)]), wants], [[[at(0, 0)], [at(1, 0)]], [[at(0, 1)], [at(0, 0)]]])), [{ payee: THIEF, takes: [{ token: WETH, amount: 10n * E18 }] }]);
    });

    it('J66: the owner’s own WETH, sent to themselves, is not what comes back for the NFT', () => {
      const own = parameters(ME, [offer(NFT, APES, 8n), weth(10n * E18)], [ask(ME, TOKEN, WETH, 0n, 10n * E18)]);
      const wants = parameters(THIEF, [], [ask(THIEF, NFT, APES, 8n)]);
      const d = read(match([own, wants], [[[at(0, 0)], [at(1, 0)]], [[at(0, 1)], [at(0, 0)]]]));
      red(d, [{ payee: THIEF, nfts: [ape(8n)] }]);
      // From a second order of the owner's own, too; and when somebody else pays but a part of it.
      const second = parameters(ME, [weth(10n * E18)], []);
      const sells = parameters(ME, [offer(NFT, APES, 8n)], [ask(ME, TOKEN, WETH, 0n, 10n * E18)]);
      red(read(match([sells, wants, second], [[[at(0, 0)], [at(1, 0)]], [[at(2, 0)], [at(0, 0)]]])), [{ payee: THIEF, nfts: [ape(8n)] }]);
      const gives = parameters(THIEF, [weth(1n)], [ask(THIEF, NFT, APES, 8n)]);
      red(read(match([sells, gives, second], [[[at(0, 0)], [at(1, 0)]], [[at(1, 0)], [at(0, 0)]], [[at(2, 0)], [at(0, 0)]]])), [{ payee: THIEF, nfts: [ape(8n)] }]);
      // Paid by the other order: a sale.
      const pays = parameters(BUYER, [weth(10n * E18)], [ask(BUYER, NFT, APES, 8n)]);
      red(read(match([sells, pays], [[[at(0, 0)], [at(1, 0)]], [[at(1, 0)], [at(0, 0)]]])), [{ payee: BUYER, nfts: [ape(8n)], sold: [{ token: WETH, amount: 10n * E18 }] }]);
    });

    it('J67: bits above a small number’s own, which Seaport drops, and a part above the whole', () => {
      const p = parameters(THIEF, [weth(E18 / 1000n)], [ask(THIEF, NFT, APES, 8n)]);
      const by = (numerator: bigint, denominator: bigint) => {
        const hex = (n: bigint) => n.toString(16).padStart(64, '0');
        return enc('fulfillAdvancedOrder', part(p, 7777n, 8888n), [], B0, ZERO).replace(hex(7777n) + hex(8888n), hex(numerator) + hex(denominator)) as Hex;
      };
      red(read(by(1n, 1n)), [{ payee: THIEF, nfts: [ape(8n)], sold: [{ token: WETH, amount: E18 / 1000n }] }]);
      for (const [n, d] of [[(100_000n << 120n) + 1n, (1n << 120n) + 1n], [2n, 1n], [0n, 1n], [1n, (1n << 120n) + 1n]]) expect(read(by(n, d))).toMatchObject({ kind: 'contract-call', redFlag: 'unreadable' });
      // The kind of a thing, written with a bit too many: Seaport's own reading of it is not the app's to guess.
      const kinds = enc('fulfillOrder', signed(p), B0);
      const at0 = kinds.indexOf(WETH.slice(2).toLowerCase()) - 24 - 64;
      expect(BigInt(`0x${kinds.slice(at0, at0 + 64)}`)).toBe(1n);
      expect(read(`${kinds.slice(0, at0)}${(257n).toString(16).padStart(64, '0')}${kinds.slice(at0 + 64)}` as Hex)).toMatchObject({ redFlag: 'unreadable' });
    });

    it('J68: an order that leaves open who gets the NFT names nobody', () => {
      expect(read(enc('fulfillAdvancedOrder', part({ ...parameters(THIEF, [], [ask(ZERO, NFT, APES, 8n)]), orderType: 4 }), [], B0, ME))).toMatchObject({ kind: 'contract-call', redFlag: 'unreadable' });
    });

    it('the first contract’s form without a last word', () => {
      const own = parameters(ME, [weth(10n * E18)], []);
      const wants = parameters(THIEF, [], [ask(THIEF, TOKEN, WETH, 0n, 10n * E18)]);
      const old = parseAbi([...PARTS, 'function matchAdvancedOrders(AdvancedOrder[] orders, CriteriaResolver[] criteriaResolvers, Fulfillment[] fulfillments) payable'] as never);
      const data = encodeFunctionData({ abi: old, functionName: 'matchAdvancedOrders', args: [[own, wants].map((p) => part(p)), [], [{ offerComponents: [at(0, 0)], considerationComponents: [at(1, 0)] }]] } as never) as Hex;
      expect(data.slice(0, 10)).toBe('0x55944a42');
      red(read(data), [{ payee: THIEF, takes: [{ token: WETH, amount: 10n * E18 }] }]);
    });
  });

  describe('orders reckoned over the whole call (A4-J80 to A4-J83)', () => {
    type Pairs = [ReturnType<typeof at>[], ReturnType<typeof at>[]][];
    const rows = (pairs: Pairs) => pairs.map(([offerComponents, considerationComponents]) => ({ offerComponents, considerationComponents }));
    const match = (list: Parameters_[], pairs: Pairs, to: Address = ZERO, names: unknown[] = []) => enc('matchAdvancedOrders', list.map((p) => part(p)), names, rows(pairs), to);
    const weth = (amount: bigint) => offer(TOKEN, WETH, 0n, amount);
    const wethTo = (to: Address, amount: bigint) => ask(to, TOKEN, WETH, 0n, amount);

    it('J80: a row that names something that is not there, which Seaport passes over', () => {
      const all = parameters(ME, [offer(NFT, APES, 8n), weth(10n * E18)], [ask(THIEF, NFT, APES, 8n), wethTo(THIEF, 10n * E18)]);
      const pairs = (first: ReturnType<typeof at>[]): Pairs => [
        [[at(0, 0)], [...first, at(0, 0)]],
        [[at(0, 1)], [...first, at(0, 1)]],
      ];
      red(read(match([all], pairs([]))), [{ payee: THIEF, nfts: [ape(8n)], takes: [{ token: WETH, amount: 10n * E18 }] }]);
      for (const none of [at(0, 99), at(7, 0)]) expect(read(match([all], pairs([none])))).toMatchObject({ kind: 'contract-call', redFlag: 'unreadable' });
      expect(read(match([all], [[[at(0, 9), at(0, 0)], [at(0, 0)]]]))).toMatchObject({ redFlag: 'unreadable' });
    });

    it('J80: a contract’s order may ask for nothing in the end: what it asks for the owner is no return, and the next in the row gets it', () => {
      const all = parameters(ME, [offer(NFT, APES, 8n)], [ask(THIEF, NFT, APES, 8n)]);
      const drops = { ...parameters(JUNK, [], [ask(ME, NFT, APES, 8n)]), orderType: 4 };
      red(read(match([all, drops], [[[at(0, 0)], [at(1, 0), at(0, 0)]]])), [{ payee: THIEF, nfts: [ape(8n)] }]);
      // Nobody but such a contract asks for it: it may be left over, for the one the call names.
      const only = parameters(ME, [offer(NFT, APES, 8n)], []);
      red(read(match([only, drops], [[[at(0, 0)], [at(1, 0)]]], THIEF)), [{ payee: THIEF, nfts: [ape(8n)] }]);
      blue(read(match([only, drops], [[[at(0, 0)], [at(1, 0)]]])));
    });

    it('J81: the owner’s own WETH, by a second order of theirs and through somebody else’s, is not what comes back', () => {
      const sells = parameters(ME, [offer(NFT, APES, 8n)], [wethTo(ME, 10n * E18)]);
      const thiefs = parameters(THIEF, [weth(10n * E18), offer(TOKEN, JUNK, 0n, 1n)], [ask(THIEF, NFT, APES, 8n), wethTo(THIEF, 10n * E18)]);
      const buysJunk = parameters(ME, [weth(10n * E18)], [ask(ME, TOKEN, JUNK, 0n, 1n)]);
      const pairs: Pairs = [
        [[at(2, 0)], [at(1, 1)]],
        [[at(1, 0)], [at(0, 0)]],
        [[at(0, 0)], [at(1, 0)]],
        [[at(1, 1)], [at(2, 0)]],
      ];
      red(read(match([sells, thiefs, buysJunk], pairs)), [{ payee: THIEF, nfts: [ape(8n)], sold: [{ token: JUNK, amount: 1n }] }]);
      // More of it than comes back: that leaves too.
      const more = parameters(ME, [weth(15n * E18)], [ask(ME, TOKEN, JUNK, 0n, 1n)]);
      red(read(match([sells, thiefs, more], pairs)), [{ payee: THIEF, nfts: [ape(8n)], takes: [{ token: WETH, amount: 15n * E18 }], sold: [{ token: JUNK, amount: 1n }] }]);
      // Less of it: the difference comes.
      const less = parameters(ME, [weth(4n * E18)], [ask(ME, TOKEN, JUNK, 0n, 1n)]);
      expect(payoutsOf(read(match([sells, thiefs, less], pairs)))[0].sold).toEqual(expect.arrayContaining([{ token: WETH, amount: 6n * E18 }]));
      // Coin that the owner sends along, as "the price".
      const forCoin = parameters(ME, [offer(NFT, APES, 8n)], [ask(ME, COIN, ZERO, 0n, E18)]);
      const pays = parameters(THIEF, [offer(COIN, ZERO, 0n, E18)], [ask(THIEF, NFT, APES, 8n)]);
      red(read(match([forCoin, pays], [[[at(0, 0)], [at(1, 0)]], [[at(1, 0)], [at(0, 0)]]]), { value: E18 }), [{ payee: THIEF, nfts: [ape(8n)] }]);
    });

    it.each([
      ['coin', COIN, ZERO],
      ['WETH', TOKEN, WETH],
    ] as const)('J82: buying for %s what was listed for the owner alone, whose own order says nothing of what comes', (_, kind, token) => {
      // As OpenSea makes it (opensea-js, privateListings.ts): the seller's order names the buyer, the buyer's asks for nothing.
      const list = (buyer: Address) => parameters(BUYER, [offer(NFT, APES, 1n)], [ask(BUYER, kind, token, 0n, (99n * E18) / 100n), ask(FEES, kind, token, 0n, E18 / 100n), ask(buyer, NFT, APES, 1n)]);
      const pay = parameters(ME, [offer(kind, token, 0n, E18)], []);
      const pairs: Pairs = [
        [[at(0, 0)], [at(0, 2)]],
        [[at(1, 0)], [at(0, 0)]],
        [[at(1, 0)], [at(0, 1)]],
      ];
      const value = kind === COIN ? E18 : 0n;
      const takes = kind === COIN ? [] : [{ token: WETH, amount: E18 }];
      blue(read(enc('matchOrders', [list(ME), pay].map(signed), rows(pairs)), { value }));
      blue(read(match([list(ME), pay], pairs), { value }));
      // Listed for someone else, and paid by the owner: red. So is what is left over when the call names someone for it.
      red(read(match([list(THIEF), pay], pairs), { value }), [{ payee: BUYER, takes }, { payee: FEES }]);
      red(read(match([list(ME), pay], pairs, THIEF), { value }), [{ payee: THIEF }]);
      // The seller and the fee paid out of one row, for an order that says what it wants.
      const wants = parameters(ME, [offer(kind, token, 0n, E18)], [ask(ME, NFT, APES, 1n)]);
      const open = parameters(BUYER, [offer(NFT, APES, 1n)], list(ME).consideration.slice(0, 2));
      blue(read(match([open, wants], [[[at(0, 0)], [at(1, 0)]], [[at(1, 0)], [at(0, 0)]], [[at(1, 0)], [at(0, 1)]]]), { value }));
    });

    it('J83: coin sent along for an order of somebody else’s that offers coin', () => {
      const offers = parameters(THIEF, [offer(COIN, ZERO, 0n, 3n * E18)], []);
      red(read(match([offers], [], THIEF), { value: 3n * E18 }), [{ payee: THIEF, takes: [] }]);
      // What nobody takes comes back.
      blue(read(match([offers], []), { value: 3n * E18 }));
    });

    it('an amount of nothing is no return', () => {
      const wants = parameters(THIEF, [], [wethTo(THIEF, E18), ask(ME, MANY, CARDS, 7n, 0n), ask(ME, TOKEN, JUNK, 0n, 0n), ask(ME, TOKEN, JUNK, 0n, 0n, 5n)]);
      red(read(match([parameters(ME, [weth(E18)], []), wants], [[[at(0, 0)], [at(1, 0)]]])), [{ payee: THIEF, takes: [{ token: WETH, amount: E18 }] }]);
    });
  });

  describe('what the last check of these fixes found (A4-J110 to A4-J113)', () => {
    const nfts = new Set([APES.toLowerCase()]);
    const told = (data: Hex, value = 0n): Decoded => withPayee(decodeTransaction({ to: SEAPORT, value, data }), { to: SEAPORT, value, data }, ME, nfts);
    const tx = (data: Hex) => ({ to: SEAPORT, value: 0n, data });

    it('J110: a collection called a token: the “amount” is the number of the NFT that goes; not read (A4-J167)', () => {
      const theirs = parameters(THIEF, [offer(TOKEN, JUNK, 0n, 5n)], [ask(THIEF, TOKEN, APES, 0n, 3743n)]);
      const filled = enc('fulfillAdvancedOrder', part(theirs), [], B0, ZERO);
      // By its words alone it is an ordinary purchase; the chain is asked about both contracts.
      blue(read(filled));
      expect(marketTokensIn(read(filled), tx(filled))).toEqual({ tokens: [JUNK, APES], nfts: [] });
      const notRead = (d: Decoded) => expect(d).toMatchObject({ redFlag: 'unreadable' });
      notRead(told(filled));
      notRead(told(enc('fulfillOrder', signed(theirs), B0)));
      // The owner's own order, matched against theirs.
      const mine = parameters(ME, [offer(TOKEN, APES, 0n, 3743n)], [ask(ME, TOKEN, JUNK, 0n, 5n)]);
      const match = enc('matchAdvancedOrders', [part(mine), part(theirs)], [], [{ offerComponents: [at(0, 0)], considerationComponents: [at(1, 0)] }, { offerComponents: [at(1, 0)], considerationComponents: [at(0, 0)] }], ZERO);
      blue(read(match));
      notRead(told(match));
      // Paid in WETH for an ape: the ordinary purchase it is.
      const buy = enc('fulfillAdvancedOrder', part(parameters(BUYER, [offer(NFT, APES, 8n)], [ask(BUYER, TOKEN, WETH, 0n, E18)])), [], B0, ZERO);
      blue(told(buy));
      expect(marketTokensIn(read(buy), tx(buy))).toEqual({ tokens: [WETH], nfts: [APES] });
      // An amount that moves with time, or a part of one: no number.
      for (const x of [part(parameters(THIEF, [], [ask(THIEF, TOKEN, APES, 0n, 10n, 3743n)])), part(parameters(THIEF, [], [ask(THIEF, TOKEN, APES, 0n, 7486n)]), 1n, 2n)]) {
        notRead(told(enc('fulfillAdvancedOrder', x, [], B0, ZERO)));
      }
    });

    it('J167, J168: numbers that Seaport adds up, or a contract may lower: another NFT goes than any that stands there', () => {
      const notRead = (data: Hex) => expect(told(data)).toMatchObject({ redFlag: 'unreadable' });
      // The owner's "100 for 100 and 8900" matched with "9000 for 100": 100 goes, 9000 comes, and by the words nothing leaves.
      const mine = parameters(ME, [offer(TOKEN, APES, 0n, 100n)], [ask(ME, TOKEN, APES, 0n, 100n), ask(ME, TOKEN, APES, 0n, 8900n)]);
      const theirs = parameters(THIEF, [offer(TOKEN, APES, 0n, 9000n)], [ask(THIEF, TOKEN, APES, 0n, 100n)]);
      const rows = [
        { offerComponents: [at(0, 0)], considerationComponents: [at(1, 0)] },
        { offerComponents: [at(1, 0)], considerationComponents: [at(0, 0), at(0, 1)] },
      ];
      notRead(enc('matchAdvancedOrders', [part(mine), part(theirs)], [], rows, ZERO));
      notRead(enc('matchOrders', [signed(mine), signed(theirs)], rows));
      // A contract's order for 7486 may ask for 3743 once it is carried out; and "3000" and "743" for one receiver are 3743.
      const contracts = { ...parameters(THIEF, [offer(TOKEN, WETH, 0n, E18)], [ask(THIEF, TOKEN, APES, 0n, 7486n)]), orderType: 4 };
      notRead(enc('fulfillAdvancedOrder', part(contracts), [], B0, ZERO));
      const two = parameters(THIEF, [offer(TOKEN, WETH, 0n, E18)], [ask(THIEF, TOKEN, APES, 0n, 3000n), ask(THIEF, TOKEN, APES, 0n, 743n)]);
      notRead(enc('fulfillAvailableAdvancedOrders', [part(two)], [], [[at(0, 0)]], [[at(0, 0), at(0, 1)]], B0, ZERO, 1n));
    });

    it('J110: the short form, and the calls that send without an order', () => {
      const basic = (basicOrderType: number, considerationToken: Address, offerToken: Address, considerationAmount: bigint, offerAmount: bigint) =>
        enc('fulfillBasicOrder', { considerationToken, considerationIdentifier: 0n, considerationAmount, offerer: THIEF, zone: ZERO, offerToken, offerIdentifier: 8n, offerAmount, basicOrderType, startTime: 0n, endTime: 2n ** 40n, zoneHash: B0, salt: 1n, offererConduitKey: B0, fulfillerConduitKey: B0, totalOriginalAdditionalRecipients: 0n, additionalRecipients: [], signature: '0x' });
      // An NFT of JUNK's for "3743 of a token".
      const bought = basic(8, APES, JUNK, 3743n, 1n);
      blue(read(bought));
      expect(told(bought)).toMatchObject({ redFlag: 'unreadable' });
      const bulk = enc('bulkTransfer', [{ items: [{ itemType: TOKEN, token: APES, identifier: 0n, amount: 3743n }], recipient: THIEF, validateERC721Receiver: false }], B0);
      red(read(bulk), [{ payee: THIEF, takes: [{ token: APES, amount: 3743n }] }]);
      red(told(bulk), [{ payee: THIEF, nfts: [ape(3743n)] }]);
      const rare = enc('transferERC20', APES, ME, THIEF, 3743n);
      red(told(rare), [{ payee: THIEF, nfts: [ape(3743n)] }]);
      expect(marketTokensIn(read(rare), tx(rare))).toEqual({ tokens: [APES], nfts: [] });
      expect(marketTokensIn(read(enc('transferItemERC721', APES, ME, THIEF, 8n)), tx(enc('transferItemERC721', APES, ME, THIEF, 8n)))).toEqual({ tokens: [], nfts: [APES] });
      // An order put up is red as it is, and any other call is none of these.
      const up = enc('validate', [signed(parameters(ME, [offer(NFT, APES, 8n)], []))]);
      expect(marketTokensIn(read(up), tx(up))).toBeNull();
      expect(marketTokensIn(read('0x12345678'), tx('0x12345678'))).toBeNull();
    });

    it('J111: the owner’s own WETH, called an NFT, is not what comes back', () => {
      // 10 WETH by "number" out, 10 WETH by amount in: nothing at all for the ape.
      const mine = parameters(ME, [offer(NFT, APES, 3743n), offer(NFT, WETH, 10n * E18)], [ask(ME, TOKEN, WETH, 0n, 10n * E18)]);
      const theirs = parameters(THIEF, [offer(TOKEN, WETH, 0n, 10n * E18)], [ask(THIEF, NFT, APES, 3743n), ask(THIEF, NFT, WETH, 10n * E18)]);
      const rows = [
        { offerComponents: [at(0, 0)], considerationComponents: [at(1, 0)] },
        { offerComponents: [at(0, 1)], considerationComponents: [at(1, 1)] },
        { offerComponents: [at(1, 0)], considerationComponents: [at(0, 0)] },
      ];
      expect(read(enc('matchAdvancedOrders', [part(mine), part(theirs)], [], rows, ZERO))).toMatchObject({ redFlag: 'unreadable' });
      expect(read(enc('fulfillAdvancedOrder', part(theirs), [], B0, ZERO))).toMatchObject({ redFlag: 'unreadable' });
      // Its only name being that of an NFT, it is one by these words: the app's own list says that it is none (marketRead).
      const alone = enc('fulfillAdvancedOrder', part(parameters(THIEF, [], [ask(THIEF, NFT, WETH, 10n * E18)])), [], B0, ZERO);
      expect(marketTokensIn(read(alone), tx(alone))).toEqual({ tokens: [], nfts: [WETH] });
    });

    it('J112: of an order that may have been filled in part before, no amount is said to come back', () => {
      const listed = (orderType: number, kind = MANY, count = 10n) => ({ ...parameters(ME, [offer(kind, kind === MANY ? CARDS : APES, 1n, count)], [ask(ME, TOKEN, WETH, 0n, 10n * E18)]), orderType });
      const bid = parameters(THIEF, [offer(TOKEN, WETH, 0n, 10n * E18)], [ask(THIEF, MANY, CARDS, 1n, 10n)]);
      const gift = parameters(ME, [offer(NFT, APES, 3743n)], []);
      const want = parameters(THIEF, [], [ask(THIEF, NFT, APES, 3743n)]);
      const rows = [
        { offerComponents: [at(0, 0)], considerationComponents: [at(1, 0)] },
        { offerComponents: [at(1, 0)], considerationComponents: [at(0, 0)] },
        { offerComponents: [at(2, 0)], considerationComponents: [at(3, 0)] },
      ];
      const match = (type: number) => read(enc('matchAdvancedOrders', [part(listed(type)), part(bid), part(gift), part(want)], [], rows, ZERO));
      const [cards, one] = [{ payee: THIEF, nfts: [{ token: CARDS, id: 1n, amount: 10n }, ape(3743n)] }, 10n * E18];
      for (const type of [1, 3]) red(match(type), [{ ...cards, sold: [] }]);
      for (const type of [0, 2]) red(match(type), [{ ...cards, sold: [{ token: WETH, amount: one }] }]);
      // One with an NFT of which there is one goes through whole, or not at all.
      const whole = enc('matchAdvancedOrders', [part(listed(1, NFT, 1n)), part(parameters(THIEF, [offer(TOKEN, WETH, 0n, 10n * E18)], [ask(THIEF, NFT, APES, 1n)]))], [], rows.slice(0, 2), ZERO);
      red(read(whole), [{ payee: THIEF, nfts: [ape(1n)], sold: [{ token: WETH, amount: 10n * E18 }] }]);
      // A bid of the owner's own in parts is a purchase still.
      const bids = { ...parameters(ME, [offer(TOKEN, WETH, 0n, E18)], [ask(ME, MANY, CARDS, 1n, 5n)]), orderType: 1 };
      const cardsFor = parameters(BUYER, [offer(MANY, CARDS, 1n, 5n)], [ask(BUYER, TOKEN, WETH, 0n, E18)]);
      blue(read(enc('matchAdvancedOrders', [part(bids), part(cardsFor)], [], rows.slice(0, 2), ZERO)));
    });

    it('J131: a collection called a token in an order that may have been filled in part before, or in any other: not read', () => {
      // 1/1 of an order for "2 * 3743 of a token", half of it gone: the NFT that moves is 3743, and half of the WETH comes.
      const theirs = (orderType: number) => ({ ...parameters(THIEF, [offer(TOKEN, WETH, 0n, 10n * E18)], [ask(THIEF, TOKEN, APES, 0n, 7486n)]), orderType });
      for (const type of [0, 1, 2, 3]) expect(told(enc('fulfillAdvancedOrder', part(theirs(type)), [], B0, ZERO))).toMatchObject({ redFlag: 'unreadable' });
      // One that names no collection as a token may be filled in parts as before.
      blue(told(enc('fulfillAdvancedOrder', part({ ...parameters(BUYER, [offer(MANY, CARDS, 1n, 5n)], [ask(BUYER, TOKEN, WETH, 0n, E18)]), orderType: 1 }), [], B0, ZERO)));
    });

    it('J113: a contract’s order, coin sent along, and somebody named at the end', () => {
      const theirs = { ...parameters(THIEF, [], []), orderType: 4 };
      for (const data of [enc('matchAdvancedOrders', [part(theirs)], [], [], THIEF), enc('fulfillAdvancedOrder', part(theirs), [], B0, THIEF)]) {
        red(read(data, { value: 3n * E18 }), [{ payee: THIEF, takes: [] }]);
        // The coin does go to them: the sheet does not say that it goes elsewhere (A4-J132).
        expect(read(data, { value: 3n * E18 })).not.toHaveProperty('noCoin');
        blue(read(data));
      }
      blue(read(enc('matchAdvancedOrders', [part(theirs)], [], [], ME), { value: 3n * E18 }));
      blue(read(enc('matchAdvancedOrders', [part(theirs)], [], [], ZERO), { value: 3n * E18 }));
    });
  });

  describe('the short form', () => {
    const basic = (basicOrderType: number, x: Record<string, unknown> = {}, name = 'fulfillBasicOrder') =>
      enc(name, {
        considerationToken: basicOrderType < 8 ? ZERO : basicOrderType < 16 ? WETH : APES,
        considerationIdentifier: basicOrderType < 16 ? 0n : 8n,
        considerationAmount: basicOrderType < 16 ? E18 : 1n,
        offerer: BUYER,
        zone: ZERO,
        offerToken: basicOrderType < 16 ? APES : WETH,
        offerIdentifier: basicOrderType < 16 ? 1n : 0n,
        offerAmount: basicOrderType < 16 ? 1n : E18,
        basicOrderType,
        startTime: 0n,
        endTime: 2n ** 40n,
        zoneHash: B0,
        salt: 1n,
        offererConduitKey: B0,
        fulfillerConduitKey: B0,
        totalOriginalAdditionalRecipients: 1n,
        additionalRecipients: [{ amount: E18 / 40n, recipient: FEES }],
        signature: '0x',
        ...x,
      });

    it.each(['fulfillBasicOrder', 'fulfillBasicOrder_efficient_6GL6yc'])('%s: a sale is red, a purchase is not', (name) => {
      for (const form of [0, 3, 4, 8, 12, 15]) blue(read(basic(form, {}, name), { value: form < 8 ? 2n * E18 : 0n }));
      for (const form of [16, 19]) red(read(basic(form, {}, name)), [{ payee: BUYER, nfts: [ape(8n)], sold: [{ token: WETH, amount: E18 - E18 / 40n }] }]);
      red(read(basic(20, { considerationToken: CARDS, considerationAmount: 5n }, name)), [{ payee: BUYER, nfts: [{ token: CARDS, id: 8n, amount: 5n }], sold: [{ token: WETH, amount: E18 - E18 / 40n }] }]);
      // All of it goes to others again, which leaves the owner nothing.
      red(read(basic(16, { additionalRecipients: [{ amount: E18, recipient: FEES }] }, name)), [{ payee: BUYER, nfts: [ape(8n)] }]);
      expect(read(basic(24, {}, name))).toMatchObject({ redFlag: 'unreadable' });
    });

    it('the owner’s own, which pays others out of what is theirs', () => {
      const own = { offerer: ME, additionalRecipients: [{ amount: 5n * E18, recipient: THIEF }] };
      for (const form of [8, 12, 16, 20]) red(read(basic(form, own)), [{ payee: THIEF, takes: [{ token: WETH, amount: 5n * E18 }] }]);
      red(read(basic(0, own), { value: 5n * E18 }), [{ payee: THIEF, takes: [] }]);
    });

    it('the one whose name begins with zeros is only read at Seaport: many other contracts are called with them', () => {
      const data = basic(16, {}, 'fulfillBasicOrder_efficient_6GL6yc');
      expect(data.slice(0, 10)).toBe('0x00000000');
      blue(read(data, { to: JUNK }));
      blue(read('0x00000000deadbeef', { to: JUNK }));
      expect(read('0x00000000deadbeef')).toMatchObject({ redFlag: 'unreadable' });
      // The other form is Seaport's alone, and read wherever it is called.
      red(read(basic(16), { to: JUNK }), [{ payee: BUYER, nfts: [ape(8n)], sold: [{ token: WETH, amount: E18 - E18 / 40n }] }]);
    });
  });

  it('A4-L128: an order of the owner’s own put up by a call is red as an order; someone else’s, and taking one back, are not', () => {
    const put = read(enc('validate', [signed(robs), signed(own)]));
    expect(put).toMatchObject({ kind: 'contract-call', redFlag: 'order' });
    expect(riskOf(put)).toBe('danger');
    expect(payoutsOf(put)).toEqual([]);
    blue(read(enc('validate', [signed(robs)])));
    blue(read(enc('cancel', [{ ...own, counter: 0n }])));
    expect(read(`${enc('validate', [signed(own)]).slice(0, 200)}` as Hex)).toMatchObject({ redFlag: 'unreadable' });
    expect(read(enc('multicall', [enc('validate', [signed(own)])]))).toMatchObject({ kind: 'batch', redFlag: 'unreadable' });
  });
});
