// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
/**
 * The thin layer between the app and an AI company's API (AI拡張,
 * docs/AI_EXTENSIONS.md AI まわりの作り). Claude and OpenAI speak
 * differently; here a conversation is turns of text, tool calls and tool
 * results, and each provider's client turns that into its own requests.
 *
 * Nothing in this folder can reach the wallet: no vault, no keys of the
 * wallet, no signing, no sending. Its only way out is the `HttpTransport`
 * it is handed, pointed at the provider's own host.
 */

/** A tool the AI may ask the app to run, described by a JSON Schema. */
export type AiToolSpec = { name: string; description: string; inputSchema: Record<string, unknown> };

export type AiToolCall = {
  id: string;
  name: string;
  /** The parsed input. Undefined when the AI's JSON could not be read (`invalid` then holds what it sent). */
  input?: unknown;
  invalid?: string;
};

export type AiToolResult = { id: string; name: string; content: string; isError?: boolean };

/** One turn of a conversation, as the app keeps it. */
export type AiTurn =
  | { role: 'user'; text: string }
  /**
   * `raw` is what the provider sent, in its own shape: it is sent back
   * unchanged on the next request (providers check that their own
   * reasoning blocks come back as they were).
   */
  | { role: 'assistant'; text: string; calls: AiToolCall[]; raw: unknown }
  | { role: 'tool'; results: AiToolResult[] };

export type AssistantTurn = Extract<AiTurn, { role: 'assistant' }>;

/**
 * Why the AI stopped: it is done, it wants tools run, its answer ran out of
 * room, it declined, the conversation no longer fits the model, or
 * something else. 'pause': the provider's own tools (web search) ran long and
 * the answer is to be asked for again, unchanged, to go on (Claude's
 * `pause_turn`).
 */
export type AiStop = 'end' | 'tools' | 'max_tokens' | 'refusal' | 'context' | 'other' | 'pause';

/** What arrives while an answer is being written. */
export type AiEvent = { type: 'text'; delta: string } | { type: 'thinking' } | { type: 'tool'; name: string } | { type: 'server-tool'; name: WebToolName };

/**
 * A tool the AI company runs on its own servers, under the owner's key
 * (Claude's web search and web fetch). The phone never fetches what these
 * find: the company does, and its results come back inside the answer.
 * `domains`: the only sites it may use (web fetch's list of block explorers,
 * for the signature check). `maxUses`: what one run (one message of the owner's, or one
 * check) may spend in all its requests together; core/ai/agent.ts counts it down.
 */
export type WebToolName = 'web_search' | 'web_fetch';
export type WebTool = { name: WebToolName; maxUses: number; domains?: readonly string[] };

export type AiRequest = { model: string; system: string; tools: AiToolSpec[]; turns: AiTurn[]; web?: readonly WebTool[] };

/**
 * How much one request used, as the provider counts it (tokens). `input`
 * is the whole of what was sent, `cached` the part of it the provider had
 * kept from an earlier request (charged at a fraction).
 */
export type AiUsage = { input: number; output: number; cached: number; searches?: number };

export const NO_USAGE: AiUsage = { input: 0, output: 0, cached: 0 };
export const addUsage = (a: AiUsage, b: AiUsage | undefined): AiUsage => {
  if (!b) return a;
  const searches = (a.searches ?? 0) + (b.searches ?? 0);
  return { input: a.input + b.input, output: a.output + b.output, cached: a.cached + b.cached, ...(searches ? { searches } : null) };
};

export type AiReply = { turn: AssistantTurn; stop: AiStop; usage?: AiUsage };

export type HttpRequest = { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body?: string; signal?: AbortSignal };

export type HttpResponse = {
  status: number;
  header(name: string): string | null;
  text(): Promise<string>;
  /** The body as it arrives, for answers that are streamed. */
  chunks(): AsyncIterable<Uint8Array>;
};

/** How requests leave the phone. The app passes `expo/fetch`; tests pass a stand-in. */
export type HttpTransport = (req: HttpRequest) => Promise<HttpResponse>;

export type KeyStatus =
  | 'ok'
  /** The provider does not accept this key. */
  | 'invalid'
  /** The key works, but not for the chosen model. */
  | 'model'
  /** The provider could not be asked (no connection, or it is having trouble). */
  | 'failed';

export interface AiClient {
  /** Asks the provider whether the key works. Costs nothing. */
  checkKey(key: string, model: string, signal?: AbortSignal): Promise<KeyStatus>;
  /** Sends the conversation and reads the answer as it is written. */
  send(key: string, req: AiRequest, onEvent: (e: AiEvent) => void, signal?: AbortSignal): Promise<AiReply>;
}

export type AiErrorCode =
  /** The key is wrong or was withdrawn. */
  | 'auth'
  /** The provider wants payment set up or topped up. */
  | 'billing'
  /** The key may not use this model or feature. */
  | 'permission'
  | 'model'
  /** Too many requests, or a spending cap was reached. */
  | 'rate'
  | 'overloaded'
  /** The conversation has grown too long for the model. */
  | 'too-large'
  | 'bad-request'
  | 'server'
  /** No connection, or it dropped while the answer was arriving. */
  | 'network'
  | 'aborted'
  /** The answer was not in the shape the provider documents. */
  | 'protocol'
  /** The owner's account with the AI company has web search or web fetch turned off (an admin's setting there). */
  | 'web-off';

const KEY_LIKE = /sk-[A-Za-z0-9_-]{6,}/g;

/**
 * Takes anything shaped like an API key out of a text, so no error can
 * carry one onto the screen. With `key`, that very key is taken out too,
 * however it is shaped, also when the text carries it URL-encoded.
 */
export function scrub(text: string, key?: string): string {
  let out = text;
  if (key && key.length >= 8) {
    for (const form of new Set([key, encodeURIComponent(key)])) out = out.split(form).join('••••');
  }
  return out.replace(KEY_LIKE, 'sk-••••');
}

/** A failure talking to an AI provider. Its text never contains the key. */
export class AiError extends Error {
  /** What the provider said, shortened and scrubbed; for a small line under the plain explanation. */
  readonly detail: string | null;
  constructor(
    public readonly code: AiErrorCode,
    detail?: string | null,
    public readonly status?: number,
    /** Seconds the provider asked to wait before trying again. */
    public readonly retryAfter?: number,
  ) {
    super(code);
    this.detail = detail ? scrub(String(detail)).slice(0, 200) : null;
  }
}

/** The error for an HTTP status, the same for every provider. */
export function errorForStatus(status: number, detail: string | null, retryAfter?: number): AiError {
  const code: AiErrorCode =
    status === 401
      ? 'auth'
      : status === 402
        ? 'billing'
        : status === 403
          ? 'permission'
          : status === 404
            ? 'model'
            : status === 413
              ? 'too-large'
              : status === 429
                ? 'rate'
                : status === 529 || status === 503
                  ? 'overloaded'
                  : status >= 500
                    ? 'server'
                    : 'bad-request';
  return new AiError(code, detail, status, retryAfter);
}
