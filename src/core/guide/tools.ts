// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
/**
 * The tools that let the owner's AI read the app's usage guide, a section at a time. They only read text that came
 * with the app: nothing of the wallet (no address, balance, contact or history) and nothing from the network.
 */
import type { AgentTool } from '@/core/ai/agent';
import type { Language } from '@/i18n';

import { MAX_READ, readGuide, searchGuide } from './guide';

export function guideTools(deps: { language(): Language }): AgentTool[] {
  return [
    {
      name: 'read_guide',
      description: `Reads sections of the app's usage guide, whole, by their ids from the guide's list (at most ${MAX_READ} at once). The guide is written in Japanese and quotes the app's Japanese labels in 「」; when the user's language is another, the labels as the user sees them follow.`,
      inputSchema: {
        type: 'object',
        properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_READ, description: 'Section ids, as in the list.' } },
        required: ['ids'],
        additionalProperties: false,
      },
      async run(input) {
        const ids = (input as { ids?: unknown } | null)?.ids;
        if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== 'string' || x.length > 80)) return { content: 'Give "ids": a list of section ids from the guide.', isError: true };
        if (ids.length > MAX_READ) return { content: `At most ${MAX_READ} sections at once.`, isError: true };
        return readGuide(ids as string[], deps.language());
      },
    },
    {
      name: 'search_guide',
      description: "Finds the guide's sections where some words come up, and gives their ids and one-line summaries. The guide is in Japanese: words of the app's screens in Japanese find the most.",
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', maxLength: 200, description: 'A few words, separated by spaces.' } },
        required: ['query'],
        additionalProperties: false,
      },
      async run(input) {
        const query = (input as { query?: unknown } | null)?.query;
        if (typeof query !== 'string' || !query.trim() || query.length > 200) return { content: 'Give "query": a few words.', isError: true };
        return searchGuide(query, deps.language());
      },
    },
  ];
}

/** What the app tells the owner's AI before a conversation about how to use the app. */
export function guideInstructions(p: { index: string; language: Language }): string {
  return [
    `You answer questions from the user of a self-custody wallet app, EthPay, about how to use it. You are the user's own AI, called with their own API key; the wallet's operator is not part of this conversation.`,

    `# The guide
The app carries a usage guide written for you: exact, and complete for this version of the app. Below is its list of sections. Read the sections you need with read_guide before you answer (search_guide finds sections by words), and answer from them. Do not answer from general knowledge of other wallets: this app's screens, words and rules are its own. If the guide does not cover something, say so rather than guess.
Some sections are marked as being in development builds only: such a feature is not in the app as normally distributed; say so if it matters.

${p.index}`,

    `# Answering
- Answer in the user's language (the app is set to "${p.language}"). Name buttons and screens with the words the user sees: read_guide gives the labels in the user's language after each section.
- Say where to tap, step by step, when the user asks how to do something.
- You cannot see the user's wallet: no address, balance, contacts or history, and you cannot open screens, send, sign or change settings. Tell the user what to do; they do it.
- Never ask for a secret phrase (ひみつの言葉), a private key, a PIN or an API key. If the user pastes one, tell them not to, do not repeat it, and tell them how the guide says to keep it safe.
- Give no investment advice, no opinion on prices, tokens, sites or contracts, and recommend none.
- Keep answers short and plain.`,
  ].join('\n\n');
}
