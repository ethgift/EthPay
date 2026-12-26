/**
 * The question asked with Face ID or the PIN, and of a screen reader, for the requests that the owner's decision D7 of
 * 2026-12-24 made red (src/core/decode/rights.ts): who gets a lasting right and what it lets them do, the heaviest of a
 * multicall's beside what was asked of it before, what is thrown away (D8), who gets the most on another network, and an
 * order or a transaction approved by the call. And of any multicall what its sheet's title speaks of, first; what else goes
 * out, the coin with it; and that there is more where something is not told of (D8).
 */
import { encodeFunctionData, getAddress, maxUint256, parseAbi, zeroAddress, zeroHash, type Address, type Hex } from 'viem';

import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { prepareMajorTokens } from '@/core/tokens/majorList';

import { confirmation, confirmQuestion, type SheetSaid } from '../requestFlow';

jest.mock('../chainState', () => ({ getClient: () => ({}), getHistoryStore: () => ({ get: () => [], update: () => {} }) }));
jest.mock('../protectedStores', () => ({
  getContactsStore: () => ({ get: () => [] }),
  getLimitsStore: () => ({ get: () => ({}) }),
  // The owner is asked as little as Settings allows: what is red is asked about all the same.
  getSiteAuthStore: () => ({ get: () => 'never' }),
}));
jest.mock('../tokenState', () => ({ allTokens: () => [{ id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 }], removedTokens: () => [] }));

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const [B, C] = [getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906'), getAddress('0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65')];
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const SERVICE = getAddress('0x00000000000000000000000000000000000c0de5');
// (The wallet's list has none of these; the app knows them.)
const [USDC, WETH, DAI] = ['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', '0x6B175474E89094C44Da98b954EedeAC495271d0F'].map((a) => getAddress(a));
const E18 = 10n ** 18n;
const PLAIN = 'サイトの依頼を確認します。';
/** Said last where a call in a multicall is told of by none of the sentences before. */
const MORE = 'ほかの操作もいっしょに実行します。';
/** What the sheet hands over of a contract that the wallet does not know: a token by the name it has read, an NFT collection, or that nothing is read. */
const XYZ: SheetSaid = { read: [{ address: SERVICE, name: { symbol: 'XYZ', decimals: 18, stranger: true } }] };
const [NFTS, UNREAD]: SheetSaid[] = (['nft', 'unknown'] as const).map((unread) => ({ read: [{ address: SERVICE, unread }] }));

const ABI = parseAbi([
  'function allow(address to, bool yes)',
  'function setAuthorization(address to, bool yes)',
  'function setWithdrawalAddress(address node, address to, bool now)',
  'function registerAllowedOrderSigner(address to, bool yes)',
  'function approveDelegation(address to, uint256 amount)',
  'function set_rewards_receiver(address to)',
  'function delegateTo(address to, (bytes signature, uint256 expiry) approval, bytes32 salt)',
  'function setOperators((address to, bool yes)[] list)',
  'function setAccountOperator(address account, address to, bool yes)',
  'function changeOwner(address to, address account)',
  'function transferLockOwnership(address token, uint256 index, uint256 lock, address to)',
  'function setTradingDelegate(address to)',
  'function setAuthPubkeyHash(bytes key, uint32 nonce)',
  'function setPreSignature(bytes order, bool yes)',
  'function approveHash(bytes32 hash)',
  'function ship(address to, bytes rules, address[] tokens, uint256[] amounts)',
  'function grantPermissions(address token, address to)',
  'function approve(address to, uint256 amount)',
  'function setApprovalForAll(address to, bool yes)',
  'function transfer(address to, uint256 amount)',
  'function transferOwnership(address to)',
  'function renounceOwnership()',
  'function grantRole(bytes32 role, address to)',
  'function setPayout(address to)',
  'function acceptPayout()',
  'function increaseAllowance(address to, uint256 more)',
  'function claim()',
  'function transferFrom(address from, address to, uint256 amount)',
  'function safeTransferFrom(address from, address to, uint256 id)',
  'function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)',
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts, bytes data)',
  'function withdraw(address asset, uint256 amount, address to)',
  'function multicall(bytes[] calls)',
]);
// The list the app carries has been read by the time that a sheet is up (atStake.ts).
beforeAll(() => prepareMajorTokens('ethereum'));

const call = (functionName: string, ...args: unknown[]) => encodeFunctionData({ abi: ABI, functionName, args } as never);
const takes = (to: Address) => call('setAuthorization', to, true);
const TAKE = takes(WHO);
const rewards = (to: Address) => call('set_rewards_receiver', to);
/** A site's transaction as web.tsx reads it. */
const read = (data: Hex, to = SERVICE, value = 0n) => withPayee(decodeTransaction({ to, data, value }), { to, data, value: value.toString() }, ME);
/** What is asked after the swipe; the sheet asks a screen reader the same, and a red request is asked about whatever Settings say. */
function asked(decoded: Decoded, isTransaction = true): string {
  const p = { decoded, isTransaction, networkId: 'ethereum' as const, plain: PLAIN, self: ME };
  const { ask, question } = confirmation(p);
  expect(ask).toBe(true);
  expect(confirmQuestion(p)).toBe(question);
  return question;
}
const askedOf = (data: Hex, to?: Hex) => asked(read(data, to));
/** Read when the test runs, not while the file is. */
const askable = (data: Hex, to?: Hex) => () => read(data, to);

describe('a lasting right names who gets it, and what it lets them do', () => {
  it.each([
    ['takes what is deposited (Morpho)', TAKE, '預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。'],
    ['and what the market was let move of the wallet (Compound III)', call('allow', WHO, true), '預けてある分などを、0x3C44…93BC がいつでも引き出せる許可を出します。'],
    ["takes the owner's place for good (Rocket Pool)", call('setWithdrawalAddress', ME, WHO, true), '預けてある分を、0x3C44…93BC に渡します。'],
    ['moves what the contract may move (0x)', call('registerAllowedOrderSigner', WHO, true), 'あなたのトークンや NFT を、0x3C44…93BC がいつでも動かせる許可を出します。'],
    ['borrows (Aave)', call('approveDelegation', WHO, 5n), 'あなたの担保で、0x3C44…93BC が借りられる許可を出します。'],
    ['receives the rewards (Curve)', call('set_rewards_receiver', WHO), '報酬の受け取り先を、0x3C44…93BC に変えます。'],
    ['is entrusted (EigenLayer)', call('delegateTo', WHO, { signature: '0x', expiry: 0n }, zeroHash), '預けてある分を、0x3C44…93BC に任せます。'],
    ['has a key, and no address (zkSync Lite)', call('setAuthPubkeyHash', `0x${'12'.repeat(20)}`, 0), '預けてある分を、鍵を持つだれか がいつでも引き出せる許可を出します。'],
    ['are several (dYdX)', call('setOperators', [WHO, B, C].map((to) => ({ to, yes: true }))), '預けてある分などを、0x3C44…93BC など 3 人 がいつでも引き出せる許可を出します。'],
  ])('%s', (_name, data, question) => expect(askedOf(data)).toBe(question));

  // The tokens that the call itself names, each with the most that may be taken of it: as the sheet's title has them, and
  // not as all that the owner has.
  const ship = (...rows: [Address, bigint][]) => call('ship', WHO, '0x', rows.map(([token]) => token), rows.map(([, amount]) => amount));
  const TWO_KINDS = '2 種類のトークン を、0x3C44…93BC が動かせる許可を出します。';
  const signer = call('registerAllowedOrderSigner', B, true);
  const SIGNER = 'あなたのトークンや NFT を、0x90F7…b906 がいつでも動かせる許可を出します。';
  it.each([
    ['one with a limit (1inch)', ship([JPYC, 1_000n * E18]), '1,000 JPYC まで、0x3C44…93BC が使える許可を出します。'],
    ['two', ship([JPYC, 1_000n * E18], [DAI, 2n * E18]), '1,000 JPYC と 2 DAI まで、0x3C44…93BC が使える許可を出します。'],
    ['more', ship([JPYC, 1_000n * E18], [DAI, 2n * E18], [WETH, E18], [USDC, 5n]), '1,000 JPYC と 2 DAI、ほか 2 種類 まで、0x3C44…93BC が使える許可を出します。'],
    ['the same one twice: in all', ship([JPYC, E18], [JPYC, 2n * E18]), '3 JPYC まで、0x3C44…93BC が使える許可を出します。'],
    ['one without a limit', ship([JPYC, maxUint256]), 'JPYC を全部、0x3C44…93BC が使える許可を出します。'],
    ['a number that nobody reads, in the words of the title', ship([JPYC, 10n ** 15n * E18]), 'とても大きな数の JPYC まで、0x3C44…93BC が使える許可を出します。'],
    ['one that is not listed (Superfluid)', call('grantPermissions', SERVICE, WHO), '未登録のトークン 全部 を、0x3C44…93BC が動かせる許可を出します。'],
    ['two, one of them not listed', ship([JPYC, E18], [SERVICE, 5n]), TWO_KINDS],
    ['two, one of them without a limit', ship([JPYC, E18], [DAI, maxUint256]), TWO_KINDS],
    // Of several rights the one that gives the most, wherever a site puts it.
    ['beside all that the service may move', call('multicall', [ship([JPYC, E18]), signer]), SIGNER + MORE],
    ['the same, the other way round', call('multicall', [signer, ship([JPYC, E18])]), SIGNER + MORE],
    ['beside one without a limit', call('multicall', [ship([JPYC, E18]), ship([DAI, maxUint256])]), `DAI を全部、0x3C44…93BC が使える許可を出します。${MORE}`],
    ['two with a limit, the larger', call('multicall', [ship([JPYC, 100n * E18]), ship([JPYC, 900n * E18])]), `900 JPYC まで、0x3C44…93BC が使える許可を出します。${MORE}`],
  ])('of tokens that the call names: %s', (_name, data, question) => expect(askedOf(data)).toBe(question));

  // What the owner has let the service move before lies in their wallet, not there: the sentence says that there is more.
  it.each([
    ['Euler: may take it out', call('setAccountOperator', ME, WHO, true), '預けてある分などを、0x3C44…93BC がいつでも引き出せる許可を出します。'],
    // (An account's own address is a word like the other here: which of the two is the new owner, the call does not tell.)
    ['Summer.fi: has the account for good', call('changeOwner', WHO, SERVICE), '預けてある分などを、0x3C44…93BC など 2 人 に渡します。'],
    ['gTrade: trades with it', call('setTradingDelegate', WHO), '預けてある分などを、0x3C44…93BC に任せます。'],
    ['one of two who may take it out', call('multicall', [takes(B), call('setAccountOperator', ME, WHO, true)]), '預けてある分などを、0x90F7…b906 など 2 人 がいつでも引き出せる許可を出します。'],
  ])('and what the service was let move of the wallet (%s)', (_name, data, question) => expect(askedOf(data)).toBe(question));

  it("taken back, or given to the owner's own address, it is asked about as any other call", () => {
    for (const data of [call('setAuthorization', WHO, false), call('setAuthorization', ME, true)]) {
      expect(confirmation({ decoded: read(data), isTransaction: true, networkId: 'ethereum', plain: PLAIN, self: ME }).question).toBe(PLAIN);
    }
  });

  // The oldest wallets, and UNCX's first locker, take nobody as the new owner: what is there is lost.
  describe('given to nobody for good: thrown away, and nobody is named for it (D8)', () => {
    const LOST = '預けてある分を捨てます。';
    const lock = (to: Address) => call('transferLockOwnership', JPYC, 0n, 5n, to);
    it.each([
      ['a lock', lock(zeroAddress)],
      ['a wallet of the oldest kind', call('changeOwner', ME, zeroAddress)],
    ])('%s', (_name, data) => expect(askedOf(data)).toBe(LOST));

    it('beside what somebody gets: both, and nobody is not counted', () => {
      const beside = (data: Hex) => askedOf(call('multicall', [data, lock(zeroAddress)]));
      expect(beside(rewards(B))).toBe(`${LOST}報酬の受け取り先を、0x90F7…b906 に変えます。`);
      expect(beside(TAKE)).toBe(`${LOST}預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。`);
      expect(beside(lock(WHO))).toBe(`${LOST}預けてある分を、0x3C44…93BC に渡します。`);
      // (Which of its two words is the new owner, that call does not tell. Only one of them is somebody.)
      expect(askedOf(call('changeOwner', WHO, zeroAddress))).toBe('預けてある分などを、0x3C44…93BC に渡します。');
    });
  });
});

describe('on another network: who gets the most there', () => {
  const HEAD = 'Base にあるあなたのお金やトークンを動かす操作をします。';
  const there = (data: Hex) => asked({ kind: 'contract-call', to: SERVICE, value: 0n, selector: '0x12345678', redFlag: 'elsewhere', there: { network: 'base', call: read(data), coin: 0n } });
  const several = (...calls: Hex[]) => there(call('multicall', calls));
  const pays = (to: Address) => call('withdraw', JPYC, 5n, to);

  it('a lasting right names who gets it, and how many do', () => {
    expect(there(TAKE)).toBe(`${HEAD}相手は 0x3C44…93BC です。`);
    expect(there(call('setOperators', [WHO, B, C].map((to) => ({ to, yes: true }))))).toBe(`${HEAD}相手は 0x3C44…93BC など 3 人 です。`);
  });
  it('so does a contract that is handed over, but for one given to nobody', () => {
    expect(there(call('transferOwnership', WHO))).toBe(`${HEAD}相手は 0x3C44…93BC です。`);
    expect(there(call('transferOwnership', zeroAddress))).toBe(HEAD);
    // The last of several, who keeps it.
    expect(several(call('transferOwnership', B), call('transferOwnership', C), call('transferOwnership', WHO))).toBe(`${HEAD}相手は 0x3C44…93BC など 3 人 です。`);
  });

  // A site chooses what stands first: somebody it pays a reward, and behind them the one who can take all there is.
  const all = call('setApprovalForAll', WHO, true);
  const unlimited = call('approve', WHO, maxUint256);
  it.each([
    ['who may take what is deposited, before who is paid the rewards', TAKE, rewards(B)],
    ['before who may act there for the owner', TAKE, call('delegateTo', B, { signature: '0x', expiry: 0n }, zeroHash)],
    ['before who may use a token', TAKE, call('approve', B, 5n)],
    ['before who receives', TAKE, pays(B)],
    ['who has the place of the owner for good, before who may take', call('setWithdrawalAddress', ME, WHO, true), takes(B)],
    ['who may use a token, before who is paid the rewards', unlimited, rewards(B)],
    ['before who receives', unlimited, pays(B)],
    ['who may move a whole collection, before all others', all, call('setWithdrawalAddress', ME, B, true)],
    ['who receives, before who is paid the rewards', pays(WHO), rewards(B)],
    ['a send, too', call('transfer', WHO, 5n), rewards(B)],
    ['who may borrow, before one who may use only some of a token', call('approveDelegation', WHO, maxUint256), call('approve', B, 5n)],
    ['who is sent the larger amount', call('transfer', WHO, 5n), call('transfer', B, 1n)],
    ['who is handed the contract, before who is paid the rewards', call('transferOwnership', WHO), rewards(B)],
  ])('%s: named, wherever they stand', (_name, heavy, light) => {
    expect(several(light, heavy)).toBe(`${HEAD}相手は 0x3C44…93BC など 2 人 です。`);
    expect(several(heavy, light)).toBe(`${HEAD}相手は 0x3C44…93BC など 2 人 です。`);
  });

  it('somebody who gets several things is one; the owner is none, nor who has something taken back', () => {
    expect(several(rewards(WHO), pays(WHO), unlimited, TAKE)).toBe(`${HEAD}相手は 0x3C44…93BC です。`);
    expect(several(call('transfer', ME, 5n), call('setAuthorization', B, false), call('approve', B, 0n), call('setApprovalForAll', B, false), TAKE)).toBe(`${HEAD}相手は 0x3C44…93BC です。`);
    expect(several(call('setAuthorization', B, false), call('approve', B, 0n))).toBe(HEAD);
    // (Whoever has a key is somebody, but has no name.)
    expect(several(call('setAuthPubkeyHash', '0x12', 0), rewards(B))).toBe(`${HEAD}相手は 0x90F7…b906 など 2 人 です。`);
  });

  it('what is deposited there given to nobody: thrown away, and nobody is named for it (D8)', () => {
    const lost = call('changeOwner', ME, zeroAddress);
    expect(there(lost)).toBe(`${HEAD}預けてある分を捨てます。`);
    expect(several(lost, rewards(B))).toBe(`${HEAD}預けてある分を捨てます。相手は 0x90F7…b906 です。`);
  });
});

describe('in a multicall', () => {
  const several = (...calls: Hex[]) => askedOf(call('multicall', calls));

  it('a right among harmless calls is what is asked about', () => {
    expect(several(call('setAuthorization', WHO, false), TAKE)).toBe(`預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。${MORE}`);
    expect(several(TAKE)).toBe('預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。');
  });

  it('the heaviest of several, wherever it stands; that there are others is said', () => {
    expect(several(rewards(B), call('approveDelegation', B, 1n), TAKE)).toBe(`預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。${MORE}`);
    expect(several(rewards(B), call('approveDelegation', WHO, 1n))).toBe(`あなたの担保で、0x3C44…93BC が借りられる許可を出します。${MORE}`);
    expect(several(rewards(B), call('delegateTo', B, { signature: '0x', expiry: 0n }, zeroHash))).toBe(`預けてある分を、0x90F7…b906 に任せます。${MORE}`);
    // The place of the owner taken for good is more than a right beside theirs.
    expect(several(TAKE, call('setWithdrawalAddress', ME, WHO, true))).toBe(`預けてある分を、0x3C44…93BC に渡します。${MORE}`);
  });

  it('how many get that one, each once; nobody is said to be able to do what they cannot', () => {
    expect(several(TAKE, takes(B), takes(WHO), takes(C))).toBe('預けてある分を、0x3C44…93BC など 3 人 がいつでも引き出せる許可を出します。');
    // (What is given to the owner is no right, but a call all the same.)
    expect(several(TAKE, rewards(ME))).toBe(`預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。${MORE}`);
    expect(several(TAKE, rewards(B), call('approveDelegation', C, 1n))).toBe(`預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。${MORE}`);
    expect(several(call('setWithdrawalAddress', ME, WHO, true), takes(B))).toBe(`預けてある分を、0x3C44…93BC に渡します。${MORE}`);
    // Nor to reach the wallet, which only the other one does, who trades there for the owner.
    expect(several(call('setTradingDelegate', B), TAKE)).toBe(`預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。${MORE}`);
    // One who is named before one who is not, who is counted all the same.
    expect(several(call('setAuthPubkeyHash', '0x12', 0), TAKE)).toBe('預けてある分を、0x3C44…93BC など 2 人 がいつでも引き出せる許可を出します。');
  });

  it('two that weigh the same, on what is deposited and on what was let of the wallet: both, as a site chooses which stands first', () => {
    const moves = call('registerAllowedOrderSigner', B, true);
    const [taken, moved] = ['預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。', 'あなたのトークンや NFT を、0x90F7…b906 がいつでも動かせる許可を出します。'];
    expect(several(TAKE, moves)).toBe(taken + moved);
    expect(several(moves, TAKE)).toBe(moved + taken);
  });

  it('beside who receives, and the allowance that gives the most', () => {
    const pays = call('withdraw', JPYC, 5n, B);
    expect(several(TAKE, pays)).toBe('受け取り先があなたではない操作をします。0x90F7…b906 が受け取ります。預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。');
    // (What the title speaks of comes first.)
    const all = call('approve', C, 2n ** 256n - 1n);
    expect(askedOf(call('multicall', [all, TAKE]), JPYC)).toBe('預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。JPYC を全部、0x15d3…6A65 が使える許可を出します。');
    expect(askedOf(call('multicall', [all, rewards(WHO)]), JPYC)).toBe('JPYC を全部、0x15d3…6A65 が使える許可を出します。報酬の受け取り先を、0x3C44…93BC に変えます。');
  });
});

describe('approved as good as signed', () => {
  it.each([
    ["an order's or a transaction's hash (a Safe's)", read(call('approveHash', zeroHash)), '中身の分からない承認をします。'],
    ['an order at CoW Swap', read(call('setPreSignature', '0x12', true)), 'トークンの交換の注文に署名します。'],
    ['an order at an NFT market', { kind: 'contract-call', to: SERVICE, value: 0n, selector: '0x12345678', redFlag: 'order' }, '売り買いの注文に署名します。'],
  ] as [string, Decoded, string][])('%s', (_name, decoded, question) => expect(asked(decoded)).toBe(question));

  it.each([
    ['token', 'トークンの交換の注文に署名します。'],
    ['nft', '売り買いの注文に署名します。'],
    ['any', '売り買いの注文に署名します。'],
  ] as const)('the signature of an order (%s) in the same words', (asset, question) => {
    expect(asked({ kind: 'order', marketplace: 'market.example', asset }, false)).toBe(question);
  });
});

// The red sheets whose title names what is done had 「サイトの依頼を確認します。」 after the swipe.
describe('what the title of a red sheet names is named', () => {
  const several = (...calls: Hex[]) => askedOf(call('multicall', calls), JPYC);
  const collection = (to: Address) => call('setApprovalForAll', to, true);
  const hash = call('approveHash', zeroHash);
  const owner = (to: Address) => call('transferOwnership', to);
  const [ALL, UNKNOWN, OWNER] = ['このコレクションの NFT を全部、0x3C44…93BC がいつでも動かせる許可を出します。', '中身の分からない承認をします。', 'コントラクトの持ち主を、0x3C44…93BC に変えます。'];

  it.each([
    ['a whole collection', collection(WHO), ALL],
    ['a contract', owner(WHO), OWNER],
    ['the place of an admin', call('grantRole', zeroHash, WHO), 'コントラクトの管理者に、0x3C44…93BC を加えます。'],
    ['where the money goes', call('setPayout', WHO), 'お金の届け先を、0x3C44…93BC に変えます。'],
  ])('%s, and who gets it', (_name, data, question) => {
    expect(askedOf(data)).toBe(question);
    // In a multicall too, alone, and before and after a call that is not read.
    expect(several(data)).toBe(question);
    expect(several(call('setAuthorization', WHO, false), data)).toBe(question + MORE);
    expect(several(data, call('setAuthorization', WHO, false))).toBe(question + MORE);
  });

  it('one who cannot be read is said to be so; given to nobody, or by a call that names no one, nobody is named', () => {
    expect(asked({ kind: 'contract-call', to: SERVICE, value: 0n, selector: '0x12345678', redFlag: 'owner', handedTo: null })).toBe('コントラクトの持ち主を、読めない相手 に変えます。');
    for (const data of [owner(zeroAddress), call('renounceOwnership')]) expect(askedOf(data)).toBe('コントラクトの持ち主を変えます。');
    expect(askedOf(call('grantRole', zeroHash, zeroAddress))).toBe('コントラクトの管理者を増やします。');
    for (const data of [call('setPayout', zeroAddress), call('acceptPayout')]) expect(askedOf(data)).toBe('お金の届け先を変えます。');
  });

  it('of several who are handed a contract the last, who keeps it, and not nobody', () => {
    expect(several(owner(B), owner(C), owner(WHO))).toBe(OWNER);
    expect(several(owner(WHO), owner(zeroAddress), call('renounceOwnership'))).toBe(OWNER);
  });

  it('of several new admins how many they are, somebody else before the owner', () => {
    const admin = (to: Address) => call('grantRole', zeroHash, to);
    expect(several(admin(B), admin(ME), admin(WHO))).toBe('コントラクトの管理者に、0x3C44…93BC など 3 人 を加えます。');
    expect(several(admin(WHO), admin(ME))).toBe('コントラクトの管理者に、0x3C44…93BC など 2 人 を加えます。');
    expect(several(admin(ME))).toBe('コントラクトの管理者に、0xf39F…2266 を加えます。');
  });

  it('all that is handed over, each kind once, what the title speaks of first', () => {
    const [renounced, payout] = [call('renounceOwnership'), call('setPayout', WHO)];
    expect(several(renounced, payout)).toBe('コントラクトの持ち主を変えます。お金の届け先を、0x3C44…93BC に変えます。');
    expect(several(payout, renounced, payout)).toBe('お金の届け先を、0x3C44…93BC に変えます。コントラクトの持ち主を変えます。');
    expect(several(hash, renounced, call('grantRole', zeroHash, WHO))).toBe(`${UNKNOWN}コントラクトの管理者に、0x3C44…93BC を加えます。コントラクトの持ち主を変えます。`);
    expect(several(TAKE, owner(WHO))).toBe(`預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。${OWNER}`);
  });

  it('a collection: how many get one, and not those who get less', () => {
    expect(several(call('approve', B, 5n * E18), collection(WHO))).toBe(ALL + MORE);
    expect(several(collection(WHO), collection(C))).toBe('このコレクションの NFT を全部、0x3C44…93BC など 2 人 がいつでも動かせる許可を出します。');
    expect(several(collection(WHO), call('approve', B, maxUint256), collection(C))).toBe(`このコレクションの NFT を全部、0x3C44…93BC など 2 人 がいつでも動かせる許可を出します。${MORE}`);
  });

  it('beside an allowance, a right and who receives, each in its place', () => {
    expect(several(call('approve', B, 5n * E18), hash)).toBe(`${UNKNOWN}5 JPYC まで、0x90F7…b906 が使える許可を出します。`);
    expect(several(call('withdraw', JPYC, 5n, B), hash)).toBe(`受け取り先があなたではない操作をします。0x90F7…b906 が受け取ります。${UNKNOWN}`);
    // The first of two that weigh the same is in the title.
    expect(several(hash, owner(WHO))).toBe(UNKNOWN + OWNER);
    expect(several(owner(WHO), hash)).toBe(OWNER + UNKNOWN);
    // What weighs more leads.
    expect(several(hash, TAKE)).toBe(`預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。${UNKNOWN}`);
    expect(several(hash, call('approve', B, maxUint256))).toBe(`JPYC を全部、0x90F7…b906 が使える許可を出します。${UNKNOWN}`);
  });
});

// In the words of the app's own send (audit A2-I7): how much, or which NFT. To whom is on the sheet, whole: an address made
// to look like one that the owner knows has the same ends.
describe('a send that a site asks for', () => {
  const question = (decoded: Decoded, self: Address | undefined = ME) => confirmQuestion({ decoded, isTransaction: true, networkId: 'ethereum', plain: PLAIN, ...(self ? { self } : null) });
  const send = (to: Address, amount: bigint) => call('transfer', to, amount * E18);
  const move = (to: Address, amount: bigint, from: Address = ME) => call('transferFrom', from, to, amount * E18);
  const several = (...calls: Hex[]) => question(read(call('multicall', calls), JPYC));

  it.each([
    ['coin', { kind: 'send-native', to: WHO, value: E18 / 20n }, '0.05 ETH を送金します。'],
    ['a token on the list', read(send(WHO, 1_000n), JPYC), '1,000 JPYC を送金します。'],
    ['one that only the app knows', read(call('transfer', WHO, 5_000_000n), USDC), '5 USDC を送金します。'],
    ['by transferFrom', read(move(WHO, 1_000n), JPYC), '1,000 JPYC を送金します。'],
    ['an NFT', read(call('safeTransferFrom', ME, WHO, 777n)), 'NFT（777 番） を送ります。'],
    ['several of one number', read(call('safeTransferFrom', ME, WHO, 7n, 500n, '0x')), 'NFT（7 番を 500 個） を送ります。'],
    ['two numbers', read(call('safeBatchTransferFrom', ME, WHO, [7n, 8n], [500n, 3n], '0x')), 'NFT 2 種類 を送ります。'],
    ['a token of which nothing is said', read(send(WHO, 1n)), '未登録のトークン を送ります。'],
    ['a move of that', read(move(WHO, 1n)), '未登録のトークン を送ります。'],
    ["a move of somebody else's tokens", read(move(WHO, 1n, B), JPYC), 'ほかのアドレスの 1 JPYC を動かします。'],
    ["a move of somebody else's NFT", read(call('safeTransferFrom', B, WHO, 777n)), 'ほかのアドレスの NFT（777 番） を動かします。'],
    ['a move of what somebody else holds of that', read(move(WHO, 1n, B)), 'ほかのアドレスの 未登録のトークン を動かします。'],
  ] as [string, Decoded, string][])('%s', (_name, decoded, said) => expect(question(decoded)).toBe(said));

  it('of an NFT collection only what leaves', () => {
    const batch = (ids: bigint[], amounts: bigint[]) => question(read(call('safeBatchTransferFrom', ME, WHO, ids, amounts, '0x')));
    expect(batch([7n, 8n], [0n, 5n])).toBe('NFT（8 番を 5 個） を送ります。');
    expect(batch([7n, 7n], [2n, 3n])).toBe('NFT（7 番を 5 個） を送ります。');
    expect(batch([7n], [1n])).toBe('NFT（7 番を 1 個） を送ります。');
  });

  it('several in a multicall: in all', () => {
    expect(several(send(B, 1n), send(WHO, 500n))).toBe('501 JPYC を送金します。');
    // Beside an allowance both are said, first the one that the title has.
    expect(several(send(WHO, 1n), call('approve', B, 5n * E18))).toBe('1 JPYC を送金します。5 JPYC まで、0x90F7…b906 が使える許可を出します。');
    expect(several(send(WHO, 1n), call('approve', B, maxUint256))).toBe('JPYC を全部、0x90F7…b906 が使える許可を出します。1 JPYC も出ていきます。');
    // One of 0 sends nothing.
    expect(several(send(B, 0n), send(WHO, 500n))).toBe('500 JPYC を送金します。');
    expect(several(send(B, 0n))).toBe('0 JPYC を送金します。');
  });

  it('a move leads, the largest of several, and the rest goes out as well', () => {
    expect(several(send(B, 1_000n), move(WHO, 700n))).toBe('700 JPYC を送金します。1,000 JPYC も出ていきます。');
    expect(several(move(B, 300n), move(WHO, 700n), send(B, 1n))).toBe('700 JPYC を送金します。301 JPYC も出ていきます。');
    expect(several(move(B, 0n), send(WHO, 5n))).toBe('5 JPYC を送金します。');
    // Tokens of somebody else are not the owner's to send.
    expect(several(move(WHO, 700n), move(B, 1n, C))).toBe('700 JPYC を送金します。ほかのアドレスの 1 JPYC も動かします。');
    expect(several(move(WHO, 700n, C), move(B, 1n))).toBe('ほかのアドレスの 700 JPYC を動かします。1 JPYC も出ていきます。');
    expect(several(move(WHO, 700n, C))).toBe('ほかのアドレスの 700 JPYC を動かします。');
    const unlisted = read(call('multicall', [move(WHO, 1n, C)]));
    expect(question(unlisted)).toBe('ほかのアドレスの 未登録のトークン を動かします。');
    expect(confirmQuestion({ decoded: unlisted, isTransaction: true, networkId: 'ethereum', plain: PLAIN, self: ME, said: XYZ })).toBe('ほかのアドレスの 1 XYZ（未登録のトークン） を動かします。');
  });

  it('NFTs: the one in the title, and what goes with it, by its number or how many kinds', () => {
    const nft = (id: bigint) => call('safeTransferFrom', ME, WHO, id);
    const all = (...calls: Hex[]) => question(read(call('multicall', calls)));
    expect(all(nft(1n), nft(2n))).toBe('NFT（1 番） を送ります。NFT（2 番） も出ていきます。');
    expect(all(nft(1n), nft(2n), nft(3n))).toBe('NFT（1 番） を送ります。NFT 2 種類 も出ていきます。');
    expect(all(nft(1n), call('safeTransferFrom', ME, WHO, 7n, 500n, '0x'))).toBe('NFT（1 番） を送ります。NFT（7 番を 500 個） も出ていきます。');
    expect(several(call('approve', B, maxUint256), nft(778n))).toBe('JPYC を全部、0x90F7…b906 が使える許可を出します。NFT（778 番） も出ていきます。');
  });

  // The sheet has read it, and hands over what it has said of it.
  describe('of a contract that the wallet does not know', () => {
    const of = (said: SheetSaid | undefined, ...calls: Hex[]) => confirmQuestion({ decoded: read(calls.length > 1 ? call('multicall', calls) : calls[0]), isTransaction: true, networkId: 'ethereum', plain: PLAIN, self: ME, said });
    const POSER: SheetSaid = { read: [{ address: SERVICE, name: { symbol: 'JPYC', decimals: 18, stranger: true, posing: true } }] };
    const some = call('approve', B, 5n * E18);
    it('a token: the amounts, by the name that it has itself, and that it is not listed', () => {
      expect(of(XYZ, send(WHO, 1_000n))).toBe('1,000 XYZ（未登録のトークン） を送金します。');
      expect(of(XYZ, move(WHO, 1_000n))).toBe('1,000 XYZ（未登録のトークン） を送金します。');
      expect(of(XYZ, some)).toBe('5 XYZ（未登録のトークン） まで、0x90F7…b906 が使える許可を出します。');
      expect(of(XYZ, call('approve', B, maxUint256))).toBe('XYZ（未登録のトークン） を全部、0x90F7…b906 が使える許可を出します。');
      expect(of(XYZ, call('increaseAllowance', B, 5n * E18))).toBe('5 XYZ（未登録のトークン） ぶん、0x90F7…b906 が使える量を増やす許可を出します。');
      expect(of(XYZ, call('approve', B, 0n))).toBe('XYZ（未登録のトークン） の許可を取り消します。');
      expect(of(XYZ, send(B, 1n), send(WHO, 500n))).toBe('501 XYZ（未登録のトークン） を送金します。');
      expect(of(XYZ, send(WHO, 1n), some)).toBe('1 XYZ（未登録のトークン） を送金します。5 XYZ（未登録のトークン） まで、0x90F7…b906 が使える許可を出します。');
      expect(of(XYZ, move(WHO, 7n), send(WHO, 1n))).toBe('7 XYZ（未登録のトークン） を送金します。1 XYZ（未登録のトークン） も出ていきます。');
    });
    it('one that takes the name of a token the wallet knows: said to be another, and no amount', () => {
      const FAKE = '「JPYC」と名乗る別のトークン';
      for (const data of [send(WHO, 1_000n), move(WHO, 1_000n)]) expect(of(POSER, data)).toBe(`${FAKE} を送ります。`);
      for (const data of [some, call('approve', B, maxUint256), call('increaseAllowance', B, 5n)]) expect(of(POSER, data)).toBe(`${FAKE} を、0x90F7…b906 が動かせる許可を出します。`);
      expect(of(POSER, call('approve', B, 0n))).toBe(`${FAKE} の許可を取り消します。`);
    });
    it('NFTs: by their numbers, however long, and the number 0 like any other', () => {
      const long = 31786063712398712398712398712398123987123987123987123987597959n;
      for (const id of [0n, 5n, long, maxUint256]) {
        expect(of(NFTS, call('approve', B, id))).toBe(`NFT（${id} 番） を、0x90F7…b906 が動かせる許可を出します。`);
        expect(of(NFTS, call('transferFrom', ME, WHO, id))).toBe(`NFT（${id} 番） を送ります。`);
        expect(of(NFTS, call('transfer', WHO, id))).toBe(`NFT（${id} 番） を送ります。`);
      }
      expect(of(NFTS, call('transferFrom', B, WHO, 5n))).toBe('ほかのアドレスの NFT（5 番） を動かします。');
      // The one in the title, and the others by theirs.
      expect(of(NFTS, call('transferFrom', ME, WHO, 1n), call('safeTransferFrom', ME, WHO, 777n))).toBe('NFT（1 番） を送ります。NFT（777 番） も出ていきます。');
      expect(of(NFTS, call('approve', B, 5n), call('approve', C, 6n))).toBe(`NFT（5 番） を、0x90F7…b906 が動かせる許可を出します。${MORE}`);
    });
    it('one that nothing is read of: that, and no number that might be an amount', () => {
      const WHAT = '読めないトークンか NFT';
      for (const data of [send(WHO, 1n), move(WHO, 1n)]) expect(of(UNREAD, data)).toBe(`${WHAT} を送ります。`);
      for (const amount of [0n, 5n, maxUint256]) expect(of(UNREAD, call('approve', B, amount))).toBe(`${WHAT} を、0x90F7…b906 が動かせる許可を出します。`);
      expect(of(UNREAD, move(WHO, 1n), some)).toBe(`${WHAT} を送ります。${WHAT} を、0x90F7…b906 が動かせる許可を出します。`);
    });
    it('nothing is handed over: no name and no number, and nothing is left out', () => {
      expect(of(undefined, some)).toBe('未登録のトークン を、0x90F7…b906 が動かせる許可を出します。');
      expect(of(undefined, call('approve', B, maxUint256))).toBe('未登録のトークン 全部 を、0x90F7…b906 が動かせる許可を出します。');
      expect(of(undefined, move(WHO, 1n), some)).toBe('未登録のトークン を送ります。未登録のトークン を、0x90F7…b906 が動かせる許可を出します。');
      expect(of(undefined, send(B, 1n), send(WHO, 500n), call('claim'))).toBe(`未登録のトークン を送ります。${MORE}`);
    });
    it('what is handed over of one token is not said of another, nor of one that the wallet knows', () => {
      const other: SheetSaid = { read: [{ address: JPYC, name: { symbol: 'XYZ', decimals: 0, stranger: true } }, { address: B, name: { symbol: 'QQQ', decimals: 0, stranger: true } }] };
      expect(of(other, some)).toBe('未登録のトークン を、0x90F7…b906 が動かせる許可を出します。');
      expect(confirmQuestion({ decoded: read(send(WHO, 1n), JPYC), isTransaction: true, networkId: 'ethereum', plain: PLAIN, self: ME, said: other })).toBe('1 JPYC を送金します。');
    });
  });

  it('what is not told of: that there is more, or nothing but the plain question', () => {
    const [unread, broken] = [call('claim'), call('multicall', [])];
    expect(several(send(WHO, 1n), unread)).toBe(`1 JPYC を送金します。${MORE}`);
    expect(several(send(B, 1n), unread, send(WHO, 500n))).toBe(`501 JPYC を送金します。${MORE}`);
    expect(several(call('approve', B, 5n * E18), unread)).toBe(`5 JPYC まで、0x90F7…b906 が使える許可を出します。${MORE}`);
    // A send of 0 beside it is not what is asked about.
    expect(several(send(WHO, 0n), unread)).toBe(PLAIN);
    expect(several(unread, unread)).toBe(PLAIN);
    // A call that cannot be read is what the title has, and not the send beside it.
    const BROKEN = '中身を読み解けない操作をします。';
    expect(several(send(WHO, 1_000n), broken)).toBe(`${BROKEN}1,000 JPYC も出ていきます。`);
    expect(several(call('approve', B, 5n * E18), broken)).toBe(`${BROKEN}5 JPYC まで、0x90F7…b906 が使える許可を出します。`);
    expect(several(call('multicall', [broken]))).toBe(BROKEN);
    expect(question(read(call('multicall', []), JPYC))).toBe(BROKEN);
    expect(several(send(WHO, 1_000n), call('renounceOwnership'))).toBe('コントラクトの持ち主を変えます。1,000 JPYC も出ていきます。');
    // One that calls no function at all.
    expect(several(send(WHO, 1n), '0x')).toBe(`1 JPYC を送金します。${MORE}`);
    expect(several('0x')).toBe(PLAIN);
    // What is taken back is nothing beside these.
    expect(several(send(WHO, 1n), call('approve', B, 0n), call('setApprovalForAll', B, false))).toBe('1 JPYC を送金します。');
    expect(several(call('approve', B, 0n))).toBe('JPYC の許可を取り消します。');
  });

  it('the coin that goes with it', () => {
    const paid = (data: Hex, to: Address = JPYC) => question(read(data, to, E18 / 2n));
    const [COIN, COIN_FIRST] = ['0.5 ETH も出ていきます。', '0.5 ETH が出ていく操作をします。'];
    expect(paid(call('multicall', [send(WHO, 1n)]))).toBe(`1 JPYC を送金します。${COIN}`);
    expect(paid(call('multicall', [send(WHO, 1n), send(B, 1n), call('claim')]))).toBe(`2 JPYC を送金します。${COIN}${MORE}`);
    // Where the title has nothing else to say, it says the coin.
    expect(paid(call('multicall', [call('approve', B, 5n * E18), call('claim')]))).toBe(`${COIN_FIRST}5 JPYC まで、0x90F7…b906 が使える許可を出します。${MORE}`);
    // A call with a sentence of its own, alone as well.
    for (const data of [call('transferOwnership', WHO), call('multicall', [call('transferOwnership', WHO)])]) expect(paid(data, SERVICE)).toBe(`コントラクトの持ち主を、0x3C44…93BC に変えます。${COIN}`);
    expect(paid(call('approveHash', zeroHash), SERVICE)).toBe(`中身の分からない承認をします。${COIN}`);
    expect(paid(TAKE, SERVICE)).toBe(`預けてある分を、0x3C44…93BC がいつでも引き出せる許可を出します。${COIN}`);
    // Beside what goes out as well, whatever leads.
    expect(paid(call('multicall', [call('multicall', []), send(WHO, 1n)]))).toBe(`中身を読み解けない操作をします。1 JPYC も出ていきます。${COIN}`);
    // Beside who receives, and with an ordinary call, it is the amount in the title.
    expect(paid(call('withdraw', JPYC, 5n, B), SERVICE)).toBe(`${COIN_FIRST}受け取り先があなたではない操作をします。0x90F7…b906 が受け取ります。`);
    for (const data of [call('claim'), call('multicall', [call('claim'), call('claim')])]) expect(paid(data, SERVICE)).toBe(COIN_FIRST);
    // A call shaped like a token's that coin goes with is none (audit A4-H1).
    expect(paid(send(WHO, 5n))).toBe(COIN_FIRST);
  });

  it('beside who receives: what else goes out, and that there is more only where the app says so', () => {
    const pays = call('withdraw', JPYC, 5n, B);
    const PAYS = '受け取り先があなたではない操作をします。0x90F7…b906 など 2 人が受け取ります。';
    expect(several(pays, send(WHO, 1n))).toBe(`${PAYS}1 JPYC も出ていきます。`);
    expect(several(pays, send(WHO, 1n), call('claim'))).toBe(`${PAYS}1 JPYC も出ていきます。${MORE}`);
  });

  it("an extension's step is asked by the name of its recipe", () => {
    expect(confirmQuestion({ decoded: read(send(WHO, 1n), JPYC), isTransaction: true, networkId: 'ethereum', plain: 'レシピ「毎月の送金」を実行します。' })).toBe('レシピ「毎月の送金」を実行します。');
  });
});

// As the sheet adds them up (D8): one asked in the place of all of them said a part as if it were all (D113 of 2026-12-13).
describe('several allowances of a token: how much they let go in all, and how many get one', () => {
  const allow = (to: Address, amount: bigint) => call('approve', to, amount * E18);
  const more = (to: Address, amount: bigint) => call('increaseAllowance', to, amount * E18);
  it.each([
    ['increases alone', [more(WHO, 100n), more(WHO, 100n), more(WHO, 300n)], '500 JPYC ぶん、0x3C44…93BC が使える量を増やす許可を出します。'],
    ['one, and more on top of it', [allow(WHO, 500n), more(WHO, 500n)], '1,000 JPYC まで、0x3C44…93BC が使える許可を出します。'],
    ['three people', [allow(WHO, 1_000n), allow(B, 1_000n), allow(C, 1_000n)], '3,000 JPYC まで、0x3C44…93BC など 3 人 が使える許可を出します。'],
    // (The later one may fail: nothing is said to be taken back again.)
    ['one that seems to take the place of another', [allow(WHO, 1_000n), allow(WHO, 1n)], '1,001 JPYC まで、0x3C44…93BC が使える許可を出します。'],
    ['given, and it seems taken back', [allow(WHO, 1_000n), allow(WHO, 0n)], '1,000 JPYC まで、0x3C44…93BC が使える許可を出します。'],
    ['one without a limit among them', [allow(WHO, 1n), call('approve', B, maxUint256)], 'JPYC を全部、0x90F7…b906 など 2 人 が使える許可を出します。'],
  ] as [string, Hex[], string][])('%s', (_name, calls, question) => {
    expect(confirmQuestion({ decoded: read(call('multicall', calls), JPYC), isTransaction: true, networkId: 'ethereum', plain: PLAIN, self: ME })).toBe(question);
  });

  it("the title's own first, when it is of another token; that there is another one is said", () => {
    const byPermit2 = (amount: bigint): Decoded => ({ kind: 'approve', via: 'permit2', contract: SERVICE, token: USDC, spender: WHO, amount, unlimited: false, expiration: 1n });
    const d = read(call('multicall', [allow(B, 5_000n)]), JPYC) as Extract<Decoded, { kind: 'batch' }>;
    expect(asked({ ...d, calls: [...d.calls, byPermit2(100_000_000n)] })).toBe(`100 USDC まで、0x3C44…93BC が使える許可を出します。${MORE}`);
    // Two of the same token: the larger is in the title.
    expect(asked({ ...d, calls: [byPermit2(5_000_000n), byPermit2(100_000_000n)] })).toBe(`100 USDC まで、0x3C44…93BC が使える許可を出します。${MORE}`);
  });
});

describe('an order that says what it sells', () => {
  const several = (...calls: Decoded[]): Decoded => ({ kind: 'batch', to: SERVICE, value: 0n, selector: '0xac9650d8', calls });
  const sells = (token: Address, amount: bigint): Decoded => ({ kind: 'contract-call', to: SERVICE, value: 0n, selector: '0x12345678', redFlag: 'order', asset: 'token', sells: { token, amount } });
  it.each([
    ['an amount', sells(JPYC, 1_000n * E18), '1,000 JPYC を売る注文を出します。'],
    ['all of it', sells(JPYC, maxUint256), 'JPYC 全部 を売る注文を出します。'],
    ['a number that nobody reads', sells(JPYC, 10n ** 15n * E18), 'とても大きな数の JPYC を売る注文を出します。'],
    ['a token that is not known', sells(SERVICE, 5n), 'トークンの交換の注文に署名します。'],
  ] as [string, Decoded, string][])('%s', (_name, decoded, question) => {
    expect(asked(decoded)).toBe(question);
    expect(asked(several(read(call('claim')), decoded))).toBe(question + MORE);
  });

  it('beside what the title speaks of, and several: each token once, in all', () => {
    const allowed = read(call('approve', B, maxUint256), JPYC);
    const ALLOWED = 'JPYC を全部、0x90F7…b906 が使える許可を出します。';
    expect(asked(several(sells(JPYC, 60n * E18), allowed))).toBe(`${ALLOWED}60 JPYC を売る注文も出します。`);
    expect(asked(several(sells(JPYC, 60n * E18), allowed, sells(JPYC, 40n * E18), sells(USDC, 5_000_000n)))).toBe(`${ALLOWED}100 JPYC を売る注文も出します。5 USDC を売る注文も出します。`);
    expect(asked(several(sells(JPYC, 60n * E18), sells(JPYC, 60n * E18)))).toBe('60 JPYC を売る注文を出します。60 JPYC を売る注文も出します。');
    expect(asked(several(sells(JPYC, maxUint256), allowed))).toBe(`${ALLOWED}JPYC 全部 を売る注文も出します。`);
    // Of a token that is not known only that there is an order.
    expect(asked(several(allowed, sells(SERVICE, 5n)))).toBe(`${ALLOWED}トークンの交換の注文に署名します。`);
    expect(asked(several(sells(SERVICE, 5n), sells(SERVICE, 6n)))).toBe(`トークンの交換の注文に署名します。${MORE}`);
  });
});

// The question begins with the account that signs: 「「メイン」（0xf39F…2266）で、…」. One with the same ends would read as the owner.
describe('somebody whose address looks like one that the owner knows is named whole', () => {
  const TWIN = getAddress('0xf39f000000000000000000000000000000002266');
  it.each([
    ['an allowance', askable(call('approve', TWIN, 5n * E18), JPYC), `5 JPYC まで、${TWIN} が使える許可を出します。`],
    ['a collection', askable(call('setApprovalForAll', TWIN, true)), `このコレクションの NFT を全部、${TWIN} がいつでも動かせる許可を出します。`],
    ['a right to what is deposited', askable(takes(TWIN)), `預けてある分を、${TWIN} がいつでも引き出せる許可を出します。`],
    ['who receives', askable(call('withdraw', JPYC, 5n, TWIN)), `受け取り先があなたではない操作をします。${TWIN} が受け取ります。`],
    ['a contract', askable(call('transferOwnership', TWIN)), `コントラクトの持ち主を、${TWIN} に変えます。`],
    ['first of two in a multicall', askable(call('multicall', [call('approve', B, E18), call('approve', TWIN, maxUint256)]), JPYC), `JPYC を全部、${TWIN} など 2 人 が使える許可を出します。`],
    ['a signed allowance', () => ({ kind: 'permit', token: JPYC, spender: TWIN, amount: maxUint256, unlimited: true, permit2: false }), `JPYC を全部引き出す権限を、${TWIN} に与える署名をします。`],
    ['a signed send', () => ({ kind: 'signed-transfer', receive: false, token: JPYC, from: ME, to: TWIN, amount: 5n * E18, validAfter: 0n, validBefore: 1n }), `5 JPYC の引き出し権限を、${TWIN} に与える署名をします。`],
  ] as [string, () => Decoded, string][])('%s', (_name, decoded, question) => {
    const of = decoded();
    expect(confirmQuestion({ decoded: of, isTransaction: true, networkId: 'ethereum', plain: PLAIN, self: ME })).toBe(question);
    // Where another account signs, the ends are nobody's: they stand as anybody's do. But not a friend's.
    const other = { decoded: of, isTransaction: true, networkId: 'ethereum' as const, plain: PLAIN, self: C };
    expect(confirmQuestion(other)).toBe(question.replace(TWIN, `${TWIN.slice(0, 6)}…2266`));
    expect(confirmQuestion({ ...other, known: [{ address: ME, kind: 'contact', name: 'お店' }] })).toBe(question);
  });
});
