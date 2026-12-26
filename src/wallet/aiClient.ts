import { fetch as expoFetch } from 'expo/fetch';

import { createClaudeClient } from '@/core/ai/claude';
import { createOpenAiClient } from '@/core/ai/openai';
import { AI_PROVIDERS, type AiProviderId } from '@/core/ai/providers';
import type { AiClient, HttpTransport } from '@/core/ai/types';
import type { Fetcher } from '@/core/extensions/source';

import { devLoopback } from './devLoopback';

/**
 * How AI拡張 reaches the outside: `expo/fetch`, which can read an answer as
 * it arrives (docs/TECH.md). Requests go straight from the phone to the AI
 * company's own host with the owner's key; there is no server of the
 * operator's in between.
 */
const transport: HttpTransport = async (req) => {
  // A redirect is an error, not followed: the key rides in a header, and must not travel on to another host.
  const res = await expoFetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal: req.signal, redirect: 'error' });
  return {
    status: res.status,
    header: (name) => res.headers.get(name),
    text: () => res.text(),
    async *chunks() {
      const reader = res.body?.getReader();
      if (!reader) return;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          if (value) yield value;
        }
      } finally {
        reader.releaseLock();
      }
    },
  };
};

/**
 * Development builds only: a stand-in for the AI company on the same machine
 * (scripts/dev-ai-stub.mjs), switched on in Settings → AI拡張 → 開発用, until
 * the app is closed (audit L36, src/wallet/devLoopback.ts). A release build
 * has no such switch: the key only ever goes to its provider.
 */
const DEV_STUB = 'http://127.0.0.1:8098';

/** Whether a key can be set for this provider in this build (see AiProvider.available). */
export function providerUsable(provider: AiProviderId): boolean {
  return AI_PROVIDERS[provider].available || __DEV__;
}

/**
 * What the stand-in is sent in place of a key: it is not the AI company, so
 * the owner's real key (pasted or stored) never goes to it. It accepts any
 * key of this shape.
 */
export const STUB_KEY = 'sk-ant-stand-in-not-a-real-key-000000000000';

/** A client that talks to the stand-in, with the stand-in's own made-up key whatever key it is handed. */
function standIn(client: AiClient): AiClient {
  return {
    checkKey: (_key, model, signal) => client.checkKey(STUB_KEY, model, signal),
    send: (_key, req, onEvent, signal) => client.send(STUB_KEY, req, onEvent, signal),
  };
}

/** The client for a provider; null while the app cannot talk to it. */
/** One client per provider (and per stand-in), kept for the app's life: what a client learns about a key (that it has no use of a beta, say) is not learnt again on every message. */
const clients = new Map<string, AiClient>();

export function aiClient(provider: AiProviderId): AiClient | null {
  if (!providerUsable(provider)) return null;
  const stub = provider === 'claude' && __DEV__ && devLoopback.stub();
  const name = `${provider}${stub ? ':stand-in' : ''}`;
  const known = clients.get(name);
  if (known) return known;
  const made = provider === 'openai' ? createOpenAiClient(transport) : stub ? standIn(createClaudeClient(transport, DEV_STUB)) : createClaudeClient(transport);
  clients.set(name, made);
  return made;
}

/** The longest a lookup in the source repository may take (ms): a request that hangs is given up on. */
const SOURCE_TIMEOUT_MS = 20_000;

/** The public repository of verified source code is asked with the same fetch. */
export const sourceFetcher: Fetcher = async (url, init) => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), SOURCE_TIMEOUT_MS);
  try {
    const res = await expoFetch(url, { method: 'GET', headers: init.headers, signal: stop.signal });
    const body: unknown = await res.json();
    return { status: res.status, json: async () => body };
  } finally {
    clearTimeout(timer);
  }
};
