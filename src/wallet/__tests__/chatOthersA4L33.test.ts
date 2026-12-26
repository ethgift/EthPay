/**
 * A4-L33, over a whole conversation about a recipe (a stand-in for the AI company, no real call): what of the wallet's
 * accounts and of a network the owner added goes out, to the AI and to Sourcify.
 */
import { type AiClient, type AiReply, type AiRequest } from '@/core/ai/types';
import { NETWORKS, type Network } from '@/core/chain/networks';

import { chat } from '../chatSession';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
/** Another account of the wallet, and someone else. */
const SAVINGS = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
const STRANGER = '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65';
const SAFE = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const mockSeen: AiRequest[] = [];
const mockScript: AiReply[] = [];
const mockLookups: string[] = [];
const mockClient: AiClient = {
  checkKey: async () => 'ok',
  send: async (_key, req) => {
    mockSeen.push(JSON.parse(JSON.stringify(req)) as AiRequest);
    return mockScript.shift()!;
  },
};
jest.mock('../aiClient', () => ({
  aiClient: () => mockClient,
  sourceFetcher: async (url: string) => {
    mockLookups.push(url);
    if (!url.toLowerCase().includes('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc')) return { status: 404, json: async () => ({}) };
    return {
      status: 200,
      json: async () => ({ match: 'exact_match', compilation: { name: 'Safe' }, abi: [{ type: 'function', name: 'getOwners', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'address[]' }] }] }),
    };
  },
}));
jest.mock('../aiKeys', () => ({ aiKeyFor: () => `sk-ant-api03-${'t'.repeat(40)}` }));
jest.mock('../chainState', () => ({
  getClient: () => ({ readContract: async () => ['0x70997970C51812dc3A010C7d01b50e0d17dc79C8', '0x90F79bf6EB2c4f870365E785982E1f101E93b906', '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65'] }),
}));
const mockAccounts = { wallets: [], accounts: [{ address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }, { address: '0x90F79bf6EB2c4f870365E785982E1f101E93b906' }], activeId: null };
jest.mock('../WalletProvider', () => ({ getAccountsStore: () => ({ get: () => mockAccounts }) }));

const call = (id: string, name: string, input: unknown): AiReply => ({ turn: { role: 'assistant', text: '', calls: [{ id, name, input }], raw: [{ type: 'tool_use', id, name, input }] }, stop: 'tools' });
const say = (text: string): AiReply => ({ turn: { role: 'assistant', text, calls: [], raw: [{ type: 'text', text }] }, stop: 'end' });
const start = (network: Network) => chat.start({ provider: 'claude', model: 'claude-opus-5-5', network, owner: ME });

beforeEach(() => {
  chat.forget();
  mockSeen.length = 0;
  mockScript.length = 0;
  mockLookups.length = 0;
});

it('neither account of the wallet goes out with a contract’s answer, nor is asked of Sourcify', async () => {
  start(NETWORKS.ethereum);
  mockScript.push(call('a', 'read_contract', { address: SAFE, function: 'getOwners()', args: [] }), call('b', 'get_contract', { address: SAVINGS }), say('はい'));
  chat.send(`この金庫 ${SAFE} に入金する機能を作りたい`);
  await chat.done();
  const answer = JSON.stringify(mockSeen[1].turns.at(-1));
  expect(answer).toContain('…(the user)…');
  expect(answer).toContain('…(an address held back)…');
  expect(answer).toContain(STRANGER);
  expect(JSON.stringify(mockSeen[1]).toLowerCase()).not.toContain(SAVINGS.slice(2).toLowerCase());
  expect(JSON.stringify(mockSeen).toLowerCase()).not.toContain(ME.slice(2).toLowerCase());
  expect(mockLookups.length).toBeGreaterThan(0);
  expect(mockLookups.some((url) => url.toLowerCase().includes(SAVINGS.slice(2).toLowerCase()))).toBe(false);
});

it('what the owner writes goes as they wrote it: another account of theirs is not turned into the one in use', async () => {
  start(NETWORKS.ethereum);
  mockScript.push(say('はい'));
  chat.send(`貯金の ${SAVINGS} に送る機能を作りたい。${ME} ではなく`);
  await chat.done();
  expect((mockSeen[0].turns[0] as { text: string }).text).toBe(`貯金の ${SAVINGS} に送る機能を作りたい。0x…(the user)… ではなく`);
});

it('a network the owner added is told by its number, not by the name they gave it', async () => {
  start({ ...NETWORKS.ethereum, id: 'custom:4242', name: '田中花子の自宅ノード', chain: { ...NETWORKS.ethereum.chain, id: 4242 } } as Network);
  mockScript.push(say('はい'));
  chat.send('こんにちは');
  await chat.done();
  const sent = JSON.stringify(mockSeen[0]);
  expect(sent).not.toContain('田中花子');
  expect(sent).toContain('Chain: a network the user added (chain id 4242)');
  start(NETWORKS.ethereum);
  mockScript.push(say('はい'));
  chat.send('こんにちは');
  await chat.done();
  expect(JSON.stringify(mockSeen[1])).toContain('Chain: Ethereum (chain id 1)');
});
