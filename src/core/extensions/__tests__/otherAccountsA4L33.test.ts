/**
 * A4-L33 (docs/security/AUDIT_2026-12-23.md; development builds only): in the conversation about a recipe only the
 * address in use was taken out of what the AI reads. Another account of the same wallet, in a contract's answer, name
 * or source, went to the AI company as it was, and to Sourcify when the AI looked it up. It has a mark of its own now,
 * and is never looked up. The check of a site's request takes them all out in one go: one after another, the owner's
 * mark was read as a fake one.
 */
import type { Address } from 'viem';

import type { AgentTool } from '@/core/ai/agent';
import { decodeTransaction } from '@/core/decode/decode';

import { fakeSourcify, PLAIN, UNKNOWN } from '../__fixtures__/sourcify';
import { HELD_MARK, hideAddresses, OWNER_MARK, recipeTools, type ToolDeps } from '../aiTools';
import { DEV_BOARD, DEV_TOKEN, DEV_VAULT } from '../devFixture';
import { recipeInstructions } from '../instructions';
import { sigCheckInstructions, sigCheckPrompt, sigCheckTools } from '../sigCheck';
import { createSourceBook } from '../source';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
/** Two more accounts of the wallet. */
const SAVINGS = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
const PLAY = '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65';
const STRANGER = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';
const has = (text: string, address: string) => text.toLowerCase().includes(address.slice(2).toLowerCase());

function setup(over: Partial<ToolDeps> = {}) {
  const deps: ToolDeps = {
    book: createSourceBook({ fetcher: fakeSourcify().fetcher, chainId: 31337, fixture: true }),
    self: ME,
    // As the wallet hands them over: the one in use is among them.
    others: () => [ME, SAVINGS, PLAY],
    read: async () => 0n,
    simulate: async () => ({ kind: 'none' }),
    now: () => 1_800_000_000,
    onDraft: () => {},
    ...over,
  };
  const tools = recipeTools(deps);
  return async (name: string, input: unknown = {}) => {
    const out = await (tools.find((t) => t.name === name) as AgentTool).run(input);
    return { ...out, json: JSON.parse(out.content) as Record<string, unknown> };
  };
}
/** What the AI is handed when a contract answers this. */
const answered = async (answer: unknown) => (await setup({ read: async () => answer })('read_contract', { address: DEV_TOKEN, function: 'name()', args: [] })).content;

describe('A4-L33: another account of the wallet in what comes from outside', () => {
  it('has a mark of its own in a contract’s answer; the one in use keeps its, and a stranger stays', async () => {
    const said = JSON.parse(await answered([ME, SAVINGS, STRANGER, PLAY])) as { result: string[] };
    expect(said.result).toEqual([`0x${OWNER_MARK}`, `0x${HELD_MARK}`, STRANGER, `0x${HELD_MARK}`]);
  });

  it('is found in every form the one in use is found in', async () => {
    const hex = SAVINGS.slice(2);
    for (const form of [hex.toUpperCase(), hex.match(/..../g)!.join(' '), `${hex.slice(0, 20)}\n${hex.slice(20)}`, [...hex].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join(''), BigInt(SAVINGS).toString(), BigInt(SAVINGS).toLocaleString('en-US')]) {
      const out = await answered(`owner: ${form}`);
      expect(out).toContain(HELD_MARK);
      expect(out.toLowerCase()).not.toContain(form.slice(8, 20).toLowerCase());
    }
    expect(await answered(`data:application/json;base64,${btoa(JSON.stringify({ name: 'Pass', owner: SAVINGS }))}`)).toContain(`[base64 data holding ${HELD_MARK}, withheld]`);
  });

  it('both in one run of bytes, side by side, are each taken out with their own mark', () => {
    const letters = [...`${ME.slice(2)}${SAVINGS.slice(2)} and more`].map((c) => c.charCodeAt(0).toString(16)).join('');
    const out = hideAddresses(`0x${letters}`, [{ address: ME, mark: OWNER_MARK }, { address: SAVINGS, mark: HELD_MARK }]);
    expect(out).toBe(`0x[hex data holding ${OWNER_MARK}, withheld][hex data holding ${HELD_MARK}, withheld]${[...' and more'].map((c) => c.charCodeAt(0).toString(16)).join('')}`);
  });

  it('is taken out of a contract’s name, its functions and its source', async () => {
    const base = fakeSourcify().fetcher;
    const book = createSourceBook({
      chainId: 1,
      fetcher: async (url, init) => {
        const res = await base(url, init);
        if (url.includes('fields=sources')) return { status: 200, json: async () => ({ sources: { 'contracts/Vault.sol': { content: `address constant OWNER = ${SAVINGS}; // ${ME}` } } }) };
        return { status: res.status, json: async () => ({ ...((await res.json()) as object), compilation: { name: SAVINGS.slice(2) } }) };
      },
    });
    const run = setup({ book });
    const contract = await run('get_contract', { address: PLAIN });
    expect(contract.json.name).toBe(HELD_MARK);
    expect(has(contract.content, SAVINGS)).toBe(false);
    const source = await run('read_source', { address: PLAIN, file: 'contracts/Vault.sol' });
    expect(has(source.content, SAVINGS) || has(source.content, ME)).toBe(false);
    expect(source.json.text).toContain(HELD_MARK);
    expect(source.json.text).toContain(OWNER_MARK);
  });

  it('is not looked up, and is answered as any address with nothing published', async () => {
    const asked: string[] = [];
    const base = fakeSourcify().fetcher;
    const run = setup({ book: createSourceBook({ fetcher: async (url, init) => (asked.push(url), base(url, init)), chainId: 1 }), read: async () => Promise.reject(new Error('no code')) });
    for (const [tool, input] of [
      ['get_contract', (address: string) => ({ address })],
      ['read_source', (address: string) => ({ address })],
      ['read_contract', (address: string) => ({ address, function: 'owner()', args: [] })],
      ['read_contract', (address: string) => ({ address, function: 'decimals()', args: [] })],
    ] as const) {
      const theirs = await run(tool, input(SAVINGS));
      const other = await run(tool, input(UNKNOWN));
      expect(theirs.content.split(SAVINGS).join('X')).toBe(other.content.split(UNKNOWN).join('X'));
    }
    expect(asked.some((url) => has(url, SAVINGS))).toBe(false);
    expect(asked.length).toBeGreaterThan(0);
  });

  it('an account added while the conversation is open counts too', async () => {
    const accounts: Address[] = [ME];
    const run = setup({ others: () => accounts, read: async () => SAVINGS });
    const ask = async () => (await run('read_contract', { address: DEV_VAULT, function: 'asset()', args: [] })).json.result;
    expect(await ask()).toBe(SAVINGS);
    accounts.push(SAVINGS);
    expect(await ask()).toBe(`0x${HELD_MARK}`);
  });

  it('written by the AI into a read: it comes back as written, right or wrong, and the rest is still taken out', async () => {
    const run = setup({ read: async (call) => [call.args[0], ME, PLAY] });
    const ask = async (address: string) => (await run('read_contract', { address: DEV_TOKEN, function: 'balanceOf(address)', args: [address] })).json.result;
    expect(await ask(SAVINGS)).toEqual([SAVINGS, `0x${OWNER_MARK}`, `0x${HELD_MARK}`]);
    expect(await ask(STRANGER)).toEqual([STRANGER, `0x${OWNER_MARK}`, `0x${HELD_MARK}`]);
    // The address in use, guessed: the wallet's others are still not told.
    expect(await ask(ME)).toEqual([ME, ME, `0x${HELD_MARK}`]);
  });

  it('a contract that writes the mark itself does not get it read as the app’s', async () => {
    const out = await answered(`admin: ${HELD_MARK} and （An  address held back）`);
    expect(out).not.toContain(HELD_MARK);
    expect(out.match(/\(an address held back, as written outside the app\)/g)).toHaveLength(2);
  });

  it('in the recipe the owner is changing it stays as registered (it could not be changed else); the one in use does not', async () => {
    const step = { kind: 'call', to: { address: DEV_BOARD }, function: { type: 'function', name: 'send', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'from', type: 'address' }], outputs: [] }, args: [{ address: SAVINGS }, { address: ME }] };
    const current = { version: 1, chainId: 31337, name: '貯金へ', description: '', contracts: [], inputs: [], values: [], steps: [step] } as unknown as ToolDeps['current'];
    const out = (await setup({ current })('get_current_recipe')).content;
    expect(has(out, SAVINGS)).toBe(true);
    expect(has(out, ME)).toBe(false);
  });

  it('the AI is told what the marks are, and not to write them into a recipe', () => {
    expect(recipeInstructions({ chainName: 'Ethereum', chainId: 1 })).toContain(`"${HELD_MARK}"`);
    expect(sigCheckInstructions()).toContain(`"${HELD_MARK}"`);
  });
});

describe('A4-L33: the check of a site’s request', () => {
  it('takes every account of the wallet out, and leaves the owner’s mark the app’s own', () => {
    const data = `0x23b872dd${[ME, SAVINGS].map((a) => a.slice(2).toLowerCase().padStart(64, '0')).join('')}${'1'.padStart(64, '0')}` as const;
    const tx = { to: DEV_TOKEN as Address, value: 0n, data };
    const { text } = sigCheckPrompt({ site: 'app.example', chainId: 1, chainName: 'Ethereum', method: 'eth_sendTransaction', tx, decoded: decodeTransaction(tx, { self: ME } as never), appRisk: 'danger', appWarning: 'move', self: ME, others: [SAVINGS, PLAY] });
    expect(has(text, ME) || has(text, SAVINGS)).toBe(false);
    expect(text).toContain(OWNER_MARK);
    expect(text).not.toContain('as written outside the app');
  });

  it('does not look the other accounts up either', async () => {
    const asked: string[] = [];
    const base = fakeSourcify().fetcher;
    const book = createSourceBook({ fetcher: async (url, init) => (asked.push(url), base(url, init)), chainId: 1 });
    const tools = sigCheckTools({ book, self: ME, others: [SAVINGS], appRisk: 'caution', onAssessment: () => {} });
    const out = await tools.find((t) => t.name === 'get_contract')!.run({ address: SAVINGS });
    expect(JSON.parse(out.content)).toMatchObject({ verified: false });
    expect(asked).toEqual([]);
  });
});
