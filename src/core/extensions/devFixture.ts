// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { parseAbi, type Address } from 'viem';

import { erc20Function, FIXTURE_CHAIN_ID, type ContractRef, type Recipe, type RecipeFunction } from './recipe';

/**
 * The local development chain (anvil, scripts/dev-chain.sh) has no public
 * source repository, so in development builds this stands in for one: the
 * names, ABIs and source text of the contracts the script deploys, and a few
 * hand-written recipes that use them. Never used on a real network.
 */
export const DEV_CHAIN_ID = FIXTURE_CHAIN_ID;

export const DEV_TOKEN: Address = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
export const DEV_VAULT: Address = '0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35';
export const DEV_BOARD: Address = '0xA15BB66138824a1c7167f5E85b957d04Dd34E468';
/** Anvil's public development account #2: the receiver written into the sample that shows a written-in address. */
export const DEV_FRIEND: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const functions = (signatures: readonly string[]): RecipeFunction[] =>
  (parseAbi(signatures) as unknown as RecipeFunction[]).filter((x) => x.type === 'function').map((f) => ({
    type: 'function',
    name: f.name,
    stateMutability: f.stateMutability,
    inputs: f.inputs.map((p) => ({ name: p.name ?? '', type: p.type })),
    outputs: f.outputs.map((p) => ({ name: p.name ?? '', type: p.type })),
  }));

const TOKEN_ABI = functions([
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function transfer(address to, uint256 value) returns (bool)',
  'function approve(address spender, uint256 value) returns (bool)',
  'function transferFrom(address from, address to, uint256 value) returns (bool)',
]);

const VAULT_ABI = functions([
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function asset() view returns (address)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function previewDeposit(uint256 assets) pure returns (uint256 shares)',
  'function deposit(uint256 assets, uint256 minShares, uint256 deadline) returns (uint256 shares)',
  'function withdraw(uint256 shares) returns (uint256 assets)',
  'function transfer(address to, uint256 value) returns (bool)',
]);

const BOARD_ABI = functions([
  'function posts() view returns (uint256)',
  'function yes(uint256 proposal) view returns (uint256)',
  'function no(uint256 proposal) view returns (uint256)',
  'function voted(uint256 proposal, address who) view returns (bool)',
  'function post(uint256 topic, string message) payable',
  'function vote(uint256 proposal, bool support)',
]);

export type DevContract = { address: Address; name: string; abi: RecipeFunction[]; file: string; note: string };

/** What the development chain's contracts are, as a source repository would describe them. */
export const DEV_CONTRACTS: DevContract[] = [
  { address: DEV_TOKEN, name: 'MockToken', abi: TOKEN_ABI, file: 'MockToken.sol', note: 'A minimal ERC-20 (mock JPYC) for the local development chain.' },
  {
    address: DEV_VAULT,
    name: 'MockVault',
    abi: VAULT_ABI,
    file: 'MockVault.sol',
    note: 'A small vault: deposit(assets, minShares, deadline) takes the token (allow it first) and gives 98% as shares; previewDeposit(assets) quotes the shares; withdraw(shares) gives one token per share.',
  },
  {
    address: DEV_BOARD,
    name: 'MockBoard',
    abi: BOARD_ABI,
    file: 'MockBoard.sol',
    note: 'A notice board: post(topic, message) is payable (the coin sent is a tip); vote(proposal, support) once per address.',
  },
];

export function devContract(address: string): DevContract | undefined {
  return DEV_CONTRACTS.find((c) => c.address.toLowerCase() === address.toLowerCase());
}

const fn = (abi: RecipeFunction[], name: string): RecipeFunction => {
  const f = abi.find((x) => x.name === name);
  if (!f) throw new Error(`No ${name} in the fixture.`);
  return f;
};
const ref = (c: DevContract): ContractRef => ({ address: c.address, name: c.name, verified: 'fixture', checkedAt: 0 });
const [token, vault, board] = DEV_CONTRACTS;

/** Hand-written recipes for the development chain. Between them they use every input screen and every kind of value. */
export const DEV_RECIPES: Recipe[] = [
  {
    version: 1,
    name: 'JPYC を送る',
    description: 'テスト用の JPYC を、入力したアドレスに送ります。',
    chainId: DEV_CHAIN_ID,
    contracts: [ref(token)],
    inputs: [
      { id: 'to', kind: 'address', label: '送り先' },
      { id: 'amount', kind: 'amount', label: '送る額', token: { address: DEV_TOKEN } },
    ],
    values: [],
    steps: [{ kind: 'call', label: '送る', to: { address: DEV_TOKEN }, function: fn(TOKEN_ABI, 'transfer'), args: [{ input: 'to' }, { input: 'amount' }] }],
  },
  {
    version: 1,
    name: '金庫に預ける',
    description: 'テスト用の金庫に JPYC を預けます。受け取る持ち分が、見積もりの 99.5% を下回る時は失敗させます。',
    chainId: DEV_CHAIN_ID,
    contracts: [ref(token), ref(vault)],
    inputs: [{ id: 'amount', kind: 'amount', label: '預ける額', token: { address: DEV_TOKEN } }],
    values: [
      { id: 'quote', kind: 'read', label: '持ち分の見積もり', to: { address: DEV_VAULT }, function: fn(VAULT_ABI, 'previewDeposit'), args: [{ input: 'amount' }] },
      { id: 'scaled', kind: 'calc', op: 'mul', a: { value: 'quote' }, b: { uint: '995' } },
      { id: 'floor', kind: 'calc', label: '持ち分の下限', op: 'div', a: { value: 'scaled' }, b: { uint: '1000' } },
      { id: 'until', kind: 'deadline', label: '期限', seconds: 600 },
    ],
    steps: [
      { kind: 'approve', label: '金庫に使う許可を出す', token: { address: DEV_TOKEN }, spender: { address: DEV_VAULT }, amount: { input: 'amount' } },
      { kind: 'call', label: '預ける', to: { address: DEV_VAULT }, function: fn(VAULT_ABI, 'deposit'), args: [{ input: 'amount' }, { value: 'floor' }, { value: 'until' }] },
    ],
  },
  {
    version: 1,
    name: '掲示板に書く',
    description: 'テスト用の掲示板に、話題の番号を付けてメッセージを書きます。チップを添えられます。',
    chainId: DEV_CHAIN_ID,
    contracts: [ref(board)],
    inputs: [
      { id: 'topic', kind: 'number', label: '話題の番号' },
      { id: 'message', kind: 'text', label: 'メッセージ', maxLength: 140 },
      { id: 'tip', kind: 'amount', label: 'チップ', token: { native: true } },
    ],
    values: [],
    steps: [{ kind: 'call', label: '書き込む', to: { address: DEV_BOARD }, function: fn(BOARD_ABI, 'post'), args: [{ input: 'topic' }, { input: 'message' }], value: { input: 'tip' } }],
  },
  {
    version: 1,
    name: '賛成に投票する',
    description: 'テスト用の掲示板で、番号の提案に賛成の票を入れます。1つの提案に1回だけです。',
    chainId: DEV_CHAIN_ID,
    contracts: [ref(board)],
    inputs: [{ id: 'proposal', kind: 'number', label: '提案の番号' }],
    values: [],
    steps: [{ kind: 'call', label: '投票する', to: { address: DEV_BOARD }, function: fn(BOARD_ABI, 'vote'), args: [{ input: 'proposal' }, { bool: true }] }],
  },
  {
    version: 1,
    name: 'トークンを選んで送る',
    description: 'ウォレットにあるトークンから1つ選んで、入力したアドレスに送ります。',
    chainId: DEV_CHAIN_ID,
    contracts: [],
    inputs: [
      { id: 'token', kind: 'token', label: '送るトークン' },
      { id: 'to', kind: 'address', label: '送り先' },
      { id: 'amount', kind: 'amount', label: '送る額', token: { input: 'token' } },
    ],
    values: [],
    // On a token the owner picks, the function is the standard's own.
    steps: [{ kind: 'call', label: '送る', to: { input: 'token' }, function: erc20Function('transfer(address,uint256)')!, args: [{ input: 'to' }, { input: 'amount' }] }],
  },
  {
    version: 1,
    name: '決まった相手に送る',
    description: 'テスト用の JPYC を、このレシピに書きこまれたアドレス（開発用のアカウント #2）に送ります。書きこまれた値が、どう見えるかを確かめるための見本です。',
    chainId: DEV_CHAIN_ID,
    contracts: [ref(token)],
    inputs: [{ id: 'amount', kind: 'amount', label: '送る額', token: { address: DEV_TOKEN } }],
    values: [],
    // The receiver is not typed by the owner: the screens warn about it, and the step always asks for Face ID or the PIN.
    steps: [{ kind: 'call', label: '送る', to: { address: DEV_TOKEN }, function: fn(TOKEN_ABI, 'transfer'), args: [{ address: DEV_FRIEND }, { input: 'amount' }] }],
  },
];
