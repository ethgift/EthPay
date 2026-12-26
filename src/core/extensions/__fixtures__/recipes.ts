import type { Address } from 'viem';

import type { ContractRef, Recipe, RecipeFunction } from '../recipe';

/** Public development addresses only (anvil's defaults and made-up contracts). */
export const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
export const VAULT = '0x1111111111111111111111111111111111111111';
export const BOARD = '0x2222222222222222222222222222222222222222';
export const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
export const FRIEND = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

export const fn = {
  transfer: {
    type: 'function',
    name: 'transfer',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  deposit: {
    type: 'function',
    name: 'deposit',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'assets', type: 'uint256' },
      { name: 'minShares', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ],
    outputs: [{ name: 'shares', type: 'uint256' }],
  },
  previewDeposit: {
    type: 'function',
    name: 'previewDeposit',
    stateMutability: 'view',
    inputs: [{ name: 'assets', type: 'uint256' }],
    outputs: [{ name: 'shares', type: 'uint256' }],
  },
  post: {
    type: 'function',
    name: 'post',
    stateMutability: 'payable',
    inputs: [
      { name: 'topic', type: 'uint256' },
      { name: 'message', type: 'string' },
    ],
    outputs: [],
  },
  approve: {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
} satisfies Record<string, RecipeFunction>;

const contract = (address: Address, name: string): ContractRef => ({ address, name, verified: 'exact', checkedAt: 1 });

/** Send a fixed token to an address typed on a screen. */
export const sendToken = {
  version: 1,
  name: 'Send JPYC',
  description: 'Sends the token to an address.',
  chainId: 31337,
  contracts: [contract(TOKEN, 'MockToken')],
  inputs: [
    { id: 'to', kind: 'address', label: 'Recipient' },
    { id: 'amount', kind: 'amount', label: 'Amount', token: { address: TOKEN } },
  ],
  values: [],
  steps: [{ kind: 'call', to: { address: TOKEN }, function: fn.transfer, args: [{ input: 'to' }, { input: 'amount' }] }],
} as const satisfies Recipe;

/** Allow the vault to take the typed amount, then deposit it with a floor worked out from a read. */
export const depositWithFloor = {
  version: 1,
  name: 'Deposit',
  description: 'Deposits into the vault and asks for at least 99.5% of the shares it quotes.',
  chainId: 31337,
  contracts: [contract(TOKEN, 'MockToken'), contract(VAULT, 'MockVault')],
  inputs: [{ id: 'amount', kind: 'amount', label: 'Amount', token: { address: TOKEN } }],
  values: [
    { id: 'quote', kind: 'read', label: 'Shares quoted', to: { address: VAULT }, function: fn.previewDeposit, args: [{ input: 'amount' }] },
    { id: 'scaled', kind: 'calc', op: 'mul', a: { value: 'quote' }, b: { uint: '995' } },
    { id: 'floor', kind: 'calc', label: 'Least shares', op: 'div', a: { value: 'scaled' }, b: { uint: '1000' } },
    { id: 'until', kind: 'deadline', seconds: 600 },
  ],
  steps: [
    { kind: 'approve', token: { address: TOKEN }, spender: { address: VAULT }, amount: { input: 'amount' } },
    { kind: 'call', to: { address: VAULT }, function: fn.deposit, args: [{ input: 'amount' }, { value: 'floor' }, { value: 'until' }] },
  ],
} as const satisfies Recipe;

/** A payable call with a number and a text. */
export const postMessage = {
  version: 1,
  name: 'Post',
  description: 'Posts a message under a topic number, with a tip.',
  chainId: 31337,
  contracts: [contract(BOARD, 'MockBoard')],
  inputs: [
    { id: 'topic', kind: 'number', label: 'Topic' },
    { id: 'message', kind: 'text', label: 'Message', maxLength: 140 },
    { id: 'tip', kind: 'amount', label: 'Tip', token: { native: true } },
  ],
  values: [],
  steps: [{ kind: 'call', to: { address: BOARD }, function: fn.post, args: [{ input: 'topic' }, { input: 'message' }], value: { input: 'tip' } }],
} as const satisfies Recipe;

/** Send a token picked on a screen. */
export const sendPicked = {
  version: 1,
  name: 'Send a token',
  description: '',
  chainId: 31337,
  contracts: [],
  inputs: [
    { id: 'token', kind: 'token', label: 'Token' },
    { id: 'to', kind: 'address', label: 'Recipient' },
    { id: 'amount', kind: 'amount', label: 'Amount', token: { input: 'token' } },
  ],
  values: [],
  steps: [{ kind: 'call', to: { input: 'token' }, function: fn.transfer, args: [{ input: 'to' }, { input: 'amount' }] }],
} as const satisfies Recipe;

/** A deep copy that tests may change freely. */
export function copy<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
