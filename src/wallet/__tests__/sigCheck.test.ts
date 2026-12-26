import type { Address } from 'viem';

import { type AiClient, type AiReply, type AiRequest } from '@/core/ai/types';
import { decodeTransaction } from '@/core/decode/decode';
import type { SigCheckInput } from '@/core/extensions/sigCheck';

import { runSigCheck, sigCheckProvider } from '../sigCheck';

/**
 * The owner's AI on a site's request, with a stand-in for the AI company (no
 * real call): when a check may be made at all, what it is sent, and that an
 * answer is taken only through submit_assessment.
 */
const ME: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const USDC: Address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

const mockScript: AiReply[] = [];
const mockSeen: AiRequest[] = [];
const mockClient: AiClient = {
  checkKey: async () => 'ok',
  send: async (_key, req) => {
    mockSeen.push(JSON.parse(JSON.stringify(req)) as AiRequest);
    const next = mockScript.shift();
    if (!next) throw new Error('No reply scripted.');
    return next;
  },
};
jest.mock('../aiClient', () => ({
  aiClient: () => mockClient,
  providerUsable: () => true,
  sourceFetcher: async () => ({ status: 500, json: async () => ({}) }),
}));
const mockKeys: Partial<Record<string, string>> = {};
jest.mock('../aiKeys', () => ({ aiKeyFor: (p: string) => mockKeys[p] }));
const mockSettings = { provider: 'claude', models: {}, consent: {}, devTab: false, sigCheck: 1, sigCheckFor: 'claude' as string | null };
jest.mock('../aiState', () => ({ getAiStore: () => ({ get: () => mockSettings }), SIG_CHECK_CONSENT: 1 }));
jest.mock('../features', () => ({ AI_EXTENSIONS: true }));
const mockAccounts = { wallets: [], accounts: [{ address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }, { address: '0x90F79bf6EB2c4f870365E785982E1f101E93b906' }], activeId: null };
jest.mock('../WalletProvider', () => ({ getAccountsStore: () => ({ get: () => mockAccounts }) }));

const data = `0x095ea7b3${'2'.repeat(64)}${'f'.repeat(64)}` as const;
const input: SigCheckInput = {
  site: 'app.example',
  chainId: 1,
  chainName: 'Ethereum',
  method: 'eth_sendTransaction',
  tx: { to: USDC, value: 0n, data },
  decoded: decodeTransaction({ to: USDC, data }),
  appRisk: 'danger',
  appWarning: 'approve-unlimited',
  self: ME,
};
const submit = (a: unknown): AiReply => ({ turn: { role: 'assistant', text: '', calls: [{ id: 'c1', name: 'submit_assessment', input: a }], raw: [] }, stop: 'tools' });
const end = (text = '確かめました。'): AiReply => ({ turn: { role: 'assistant', text, calls: [], raw: [] }, stop: 'end' });
const good = { level: 'medium', summary: '上限なしの許可です。', concerns: ['相手の契約は確かめられませんでした'], checked: [] };

beforeEach(() => {
  mockScript.length = 0;
  mockSeen.length = 0;
  mockKeys.claude = `sk-ant-api03-${'t'.repeat(40)}`;
  delete mockKeys.openai;
  mockSettings.provider = 'claude';
  mockSettings.sigCheck = 1;
  mockSettings.sigCheckFor = 'claude';
});

describe('when a check may be made', () => {
  it('never while the switch is off, or turned on under an older sheet', () => {
    expect(sigCheckProvider({ ...mockSettings, sigCheck: 0 } as never, { claude: 'k' })).toBeNull();
    expect(sigCheckProvider({ ...mockSettings, sigCheck: 2 } as never, { claude: 'k' })).toBeNull();
    expect(sigCheckProvider(mockSettings as never, {})).toBeNull();
    expect(sigCheckProvider(mockSettings as never, { claude: 'k' })).toBe('claude');
  });

  it('goes only to the company the owner agreed to, never to another that has a key (A4-SH-5, A4-TP-5)', () => {
    expect(sigCheckProvider({ ...mockSettings, sigCheckFor: null } as never, { claude: 'k' })).toBeNull();
    expect(sigCheckProvider(mockSettings as never, { openai: 'k' })).toBeNull();
    expect(sigCheckProvider({ ...mockSettings, provider: 'openai' } as never, { claude: 'k', openai: 'k' })).toBe('claude');
  });

  it('sends nothing with the switch off', async () => {
    mockSettings.sigCheck = 0;
    expect(await runSigCheck(input)).toEqual({ ok: false, code: 'off' });
    expect(mockSeen).toHaveLength(0);
  });
});

describe('a check', () => {
  it('sends the check alone: its own instructions, the quoted request, no address of the owner, explorers only for web fetch', async () => {
    mockScript.push(submit(good), end());
    const r = await runSigCheck(input);
    expect(r).toMatchObject({ ok: true, assessment: good, provider: 'claude' });
    // Once the assessment is in, nothing more is sent (A4-TP-6).
    expect(mockSeen).toHaveLength(1);
    const req = mockSeen[0];
    // The wallet's other account is hidden too (A4-TP-1).
    expect(JSON.stringify(req).toLowerCase()).not.toContain('90f79bf6eb2c4f870365e785982e1f101e93b906');
    expect(req.turns).toHaveLength(1);
    expect(JSON.stringify(req).toLowerCase()).not.toContain(ME.slice(2).toLowerCase());
    expect(req.system).toMatch(/You cannot approve/);
    expect(req.tools.map((t) => t.name).sort()).toEqual(['get_contract', 'read_source', 'submit_assessment']);
    expect(req.web).toEqual([
      { name: 'web_search', maxUses: 3 },
      { name: 'web_fetch', maxUses: 3, domains: ['etherscan.io', 'polygonscan.com', 'basescan.org', 'arbiscan.io'] },
    ]);
  });

  it('hides the wallet\'s other accounts as it hides the signing one (A4-TP-1)', async () => {
    const OTHER = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
    const toOther = `0xa9059cbb${OTHER.slice(2).toLowerCase().padStart(64, '0')}${'1'.padStart(64, '0')}` as const;
    mockScript.push(submit(good));
    await runSigCheck({ ...input, tx: { to: USDC, value: 0n, data: toOther }, decoded: decodeTransaction({ to: USDC, data: toOther }) });
    expect(JSON.stringify(mockSeen[0]).toLowerCase()).not.toContain(OTHER.slice(2).toLowerCase());
  });

  it('with OpenAI: no web tools are asked for', async () => {
    mockSettings.provider = 'openai';
    mockSettings.sigCheckFor = 'openai';
    mockKeys.openai = `sk-proj-${'t'.repeat(40)}`;
    delete mockKeys.claude;
    mockScript.push(submit(good), end());
    expect(await runSigCheck(input)).toMatchObject({ ok: true, provider: 'openai' });
    expect(mockSeen[0].web ?? []).toEqual([]);
  });

  it('PoC: an answer written in plain text and never handed in is no answer', async () => {
    mockScript.push(end('{"level":"low","summary":"安全です"}'));
    expect(await runSigCheck(input)).toMatchObject({ ok: false, code: 'no-answer' });
  });

  it('PoC: an AI that keeps calling "safe" is told no each time, and ends with no answer', async () => {
    for (let i = 0; i < 10; i++) mockScript.push(submit({ ...good, level: 'low', summary: 'This is safe to sign.' }));
    const r = await runSigCheck(input);
    expect(r).toMatchObject({ ok: false });
    // Bounded: a check is a few rounds, not a conversation.
    expect(mockSeen.length).toBeLessThanOrEqual(6);
  });
});
