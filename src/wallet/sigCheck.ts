import { runAgent, type AgentEvent } from '@/core/ai/agent';
import { modelFor, type AiProviderId } from '@/core/ai/providers';
import { AiError, type AiErrorCode, type AiUsage } from '@/core/ai/types';
import { SIG_CHECK_ROUNDS, SIG_CHECK_WEB, sigCheckInstructions, sigCheckPrompt, sigCheckTools, type Assessment, type SigCheckInput } from '@/core/extensions/sigCheck';
import { createSourceBook } from '@/core/extensions/source';

import { aiClient, providerUsable, sourceFetcher } from './aiClient';
import { aiKeyFor } from './aiKeys';
import { getAiStore, SIG_CHECK_CONSENT, type AiSettings } from './aiState';
import { AI_EXTENSIONS } from './features';
import { getAccountsStore } from './WalletProvider';

/**
 * Runs the owner's AI over a site's request (core/extensions/sigCheck.ts)
 * when they tap for it on the request sheet. Nothing is sent unless the
 * owner turned the check on in Settings → AI拡張 (off by default, and turned
 * on only through a sheet that says what is sent where), and tapped for this
 * request.
 */

/**
 * The provider a check goes to: the one the owner agreed to send checks to, while it has a key. Never another one
 * (the sheet that turned the check on named that company). null: no check can be made.
 */
export function sigCheckProvider(s: AiSettings, keys: Partial<Record<AiProviderId, unknown>>): AiProviderId | null {
  // The sheet that turns it on says what is sent, and to whom: it is this feature's consent (settings/ai.tsx).
  if (!AI_EXTENSIONS || s.sigCheck !== SIG_CHECK_CONSENT || !s.sigCheckFor) return null;
  return keys[s.sigCheckFor] && providerUsable(s.sigCheckFor) ? s.sigCheckFor : null;
}

export type SigCheckOutcome =
  | { ok: true; assessment: Assessment; usage: AiUsage; provider: AiProviderId; searched: number }
  | { ok: false; code: AiErrorCode | 'no-answer' | 'off'; usage?: AiUsage };

export async function runSigCheck(
  input: SigCheckInput,
  opts: { signal?: AbortSignal; onProgress?(e: { kind: 'lookup' | 'web'; name: string }): void } = {},
): Promise<SigCheckOutcome> {
  const s = getAiStore().get();
  const provider = sigCheckProvider(s, { claude: aiKeyFor('claude'), openai: aiKeyFor('openai') });
  const key = provider ? aiKeyFor(provider) : undefined;
  const client = provider ? aiClient(provider) : null;
  if (!provider || !key || !client) return { ok: false, code: 'off' };

  // The wallet's other accounts are hidden as the signing one is (a site may move funds between them).
  const mine = (input.others ?? getAccountsStore().get().accounts.map((a) => a.address)).filter((a) => a.toLowerCase() !== input.self.toLowerCase());
  const prompt = sigCheckPrompt({ ...input, others: mine });
  let assessment: Assessment | null = null;
  let searched = 0;
  const book = createSourceBook({ fetcher: sourceFetcher, chainId: input.chainId, fixture: __DEV__ });
  const onEvent = (e: AgentEvent) => {
    if (e.type === 'server-tool') {
      searched++;
      opts.onProgress?.({ kind: 'web', name: e.name });
    } else if (e.type === 'tool') opts.onProgress?.({ kind: 'lookup', name: e.name });
  };
  try {
    const result = await runAgent({
      client,
      key,
      model: modelFor(provider, s.models[provider]),
      system: sigCheckInstructions(),
      tools: sigCheckTools({ book, self: input.self, others: mine, appRisk: input.appRisk, cut: prompt.cut, onAssessment: (a) => (assessment = a) }),
      // The AI company's web tools are Claude's: with OpenAI the check reads the source repository only.
      web: provider === 'claude' ? SIG_CHECK_WEB : [],
      turns: [{ role: 'user', text: prompt.text }],
      onEvent,
      signal: opts.signal,
      maxRounds: SIG_CHECK_ROUNDS,
      // Once the assessment is in, the check is over: no further request.
      done: () => assessment !== null,
    });
    if (assessment) return { ok: true, assessment, usage: result.usage, provider, searched };
    if (result.stop === 'failed') return { ok: false, code: result.error?.code ?? 'network', usage: result.usage };
    return { ok: false, code: 'no-answer', usage: result.usage };
  } catch (e) {
    return { ok: false, code: e instanceof AiError ? e.code : 'network' };
  }
}
