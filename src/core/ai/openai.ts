// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { sseEvents } from './sse';
import {
  AiError,
  errorForStatus,
  type AiClient,
  type AiEvent,
  type AiReply,
  type AiRequest,
  type AiStop,
  type AiToolCall,
  type AiTurn,
  type AiUsage,
  type HttpResponse,
  type HttpTransport,
  type KeyStatus,
} from './types';

/**
 * OpenAI, through the Responses API over plain HTTP (the official SDK does
 * not support React Native; docs/TECH.md). The shapes are the ones in the
 * official SDK's type definitions (openai 7.69.0, read 2026-12-04):
 * `POST /v1/responses` with `stream: true`, answered as server-sent events.
 *
 * Not yet tried against the real API: it is offered in development builds
 * only until the owner has checked it with a key (core/ai/providers.ts).
 */
const BASE = 'https://api.openai.com/v1';

type Item = { type?: string; [key: string]: unknown };

const headers = (key: string): Record<string, string> => ({ 'content-type': 'application/json', authorization: `Bearer ${key}` });

function errorDetail(body: string): { code: string | null; type: string | null; message: string | null } {
  try {
    const e = (JSON.parse(body) as { error?: { code?: unknown; type?: unknown; message?: unknown } }).error;
    return { code: typeof e?.code === 'string' ? e.code : null, type: typeof e?.type === 'string' ? e.type : null, message: typeof e?.message === 'string' ? e.message : null };
  } catch {
    return { code: null, type: null, message: null };
  }
}

async function failure(res: HttpResponse): Promise<AiError> {
  const d = errorDetail(await res.text().catch(() => ''));
  // Out of quota arrives as "too many requests": say what it is.
  if (d.code === 'insufficient_quota' || d.type === 'insufficient_quota') return new AiError('billing', d.message, res.status);
  if (d.code === 'context_length_exceeded') return new AiError('too-large', d.message, res.status);
  const retry = Number(res.header('retry-after'));
  return errorForStatus(res.status, d.message, Number.isFinite(retry) && retry > 0 ? retry : undefined);
}

/** An error reported inside the stream (a failed response, or an `error` event). */
function streamError(code: string | null, message: string | null): AiError {
  const c =
    code === 'rate_limit_exceeded' ? 'rate' : code === 'insufficient_quota' ? 'billing' : code === 'context_length_exceeded' ? 'too-large' : code === 'server_error' || code === null ? 'server' : 'bad-request';
  return new AiError(c, message);
}

/** The model's own items go back as they came, without the one field that only responses carry. */
function replay(item: Item): Item {
  const { created_by: _createdBy, ...rest } = item;
  return rest;
}

function input(turns: AiTurn[]): unknown[] {
  return turns.flatMap((turn): unknown[] => {
    if (turn.role === 'user') return [{ role: 'user', content: turn.text }];
    // Every item of the answer in its order: leaving out a reasoning or tool-call item makes the next request fail.
    if (turn.role === 'assistant') return (turn.raw as Item[]).map(replay);
    return turn.results.map((r) => ({ type: 'function_call_output', call_id: r.id, output: r.content }));
  });
}

export function openaiRequestBody(req: AiRequest): Record<string, unknown> {
  return {
    model: req.model,
    instructions: req.system,
    input: input(req.turns),
    tools: req.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.inputSchema, strict: false })),
    stream: true,
    // The conversation is kept on the phone, not at the provider; so the model's reasoning comes back encrypted, to be sent along next time.
    store: false,
    include: ['reasoning.encrypted_content'],
  };
}

export function createOpenAiClient(transport: HttpTransport, base: string = BASE): AiClient {
  return {
    async checkKey(key, model, signal): Promise<KeyStatus> {
      let res: HttpResponse;
      try {
        res = await transport({ url: `${base}/models/${encodeURIComponent(model)}`, method: 'GET', headers: headers(key), signal });
      } catch {
        return 'failed';
      }
      if (res.status === 200) return 'ok';
      if (res.status === 401) return 'invalid';
      if (res.status === 404 || res.status === 403) return 'model';
      return 'failed';
    },

    async send(key, req, onEvent: (e: AiEvent) => void, signal): Promise<AiReply> {
      // The web tools are Claude's only in this app (the information pages, the check of a site's request): asked of
      // OpenAI, the request is not sent at all rather than sent without them.
      if (req.web?.length) throw new AiError('web-off', 'The web tools are offered with Claude only.');
      let res: HttpResponse;
      try {
        res = await transport({ url: `${base}/responses`, method: 'POST', headers: headers(key), body: JSON.stringify(openaiRequestBody(req)), signal });
      } catch {
        throw new AiError(signal?.aborted ? 'aborted' : 'network');
      }
      if (res.status !== 200) throw await failure(res);

      const items: Item[] = [];
      let stop: AiStop | null = null;
      let usage: AiUsage | undefined;
      // The finished response says what it used. (Field names as in the SDK's types; not yet seen from the real API.)
      const count = (u: unknown) => {
        const x = u as { input_tokens?: unknown; output_tokens?: unknown; input_tokens_details?: { cached_tokens?: unknown } } | null | undefined;
        if (!x || typeof x.input_tokens !== 'number' || typeof x.output_tokens !== 'number') return;
        usage = { input: x.input_tokens, output: x.output_tokens, cached: typeof x.input_tokens_details?.cached_tokens === 'number' ? x.input_tokens_details.cached_tokens : 0 };
      };
      try {
        for await (const sse of sseEvents(res.chunks())) {
          let e: { type?: string; delta?: unknown; item?: Item; response?: { error?: { code?: string; message?: string } | null; incomplete_details?: { reason?: string } | null; usage?: unknown }; code?: string | null; message?: string };
          try {
            e = JSON.parse(sse.data);
          } catch {
            continue;
          }
          if (!e || typeof e !== 'object') continue;
          switch (e.type) {
            case 'response.output_text.delta':
              if (typeof e.delta === 'string') onEvent({ type: 'text', delta: e.delta });
              break;
            case 'response.output_item.added':
              if (e.item?.type === 'function_call') onEvent({ type: 'tool', name: String(e.item.name ?? '') });
              else if (e.item?.type === 'reasoning') onEvent({ type: 'thinking' });
              break;
            case 'response.output_item.done':
              // The finished item is the one to keep (a reasoning item is only complete here).
              if (e.item) items.push(e.item);
              break;
            case 'response.completed':
              stop = 'end';
              count(e.response?.usage);
              break;
            case 'response.incomplete':
              count(e.response?.usage);
              stop = e.response?.incomplete_details?.reason === 'max_output_tokens' ? 'max_tokens' : e.response?.incomplete_details?.reason === 'content_filter' ? 'refusal' : 'other';
              break;
            case 'response.failed':
              throw streamError(e.response?.error?.code ?? null, e.response?.error?.message ?? null);
            case 'error':
              throw streamError(e.code ?? null, e.message ?? null);
            default:
              break;
          }
        }
      } catch (err) {
        if (err instanceof AiError) throw err;
        throw new AiError(signal?.aborted ? 'aborted' : 'network');
      }
      if (!stop) throw new AiError(signal?.aborted ? 'aborted' : 'network');

      const calls: AiToolCall[] = [];
      let text = '';
      let refused = false;
      for (const item of items) {
        if (item.type === 'function_call') {
          const raw = typeof item.arguments === 'string' ? item.arguments : '';
          let parsed: unknown;
          try {
            parsed = raw.trim() ? JSON.parse(raw) : {};
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
            calls.push({ id: String(item.call_id ?? ''), name: String(item.name ?? ''), input: parsed });
          } catch {
            calls.push({ id: String(item.call_id ?? ''), name: String(item.name ?? ''), invalid: raw });
          }
        } else if (item.type === 'message' && Array.isArray(item.content)) {
          for (const part of item.content as { type?: string; text?: unknown }[]) {
            if (part.type === 'output_text' && typeof part.text === 'string') text += part.text;
            if (part.type === 'refusal') refused = true;
          }
        }
      }
      const outcome: AiStop = stop !== 'end' ? stop : refused ? 'refusal' : calls.length ? 'tools' : 'end';
      // An answer cut short or declined may hold a tool call that will never get its result: only its finished
      // messages are kept, and none of its tool calls are run.
      if (outcome !== 'end' && outcome !== 'tools') {
        return { turn: { role: 'assistant', text, calls: [], raw: items.filter((item) => item.type === 'message' && item.status !== 'incomplete') }, stop: outcome, ...(usage ? { usage } : null) };
      }
      return { turn: { role: 'assistant', text, calls, raw: items }, stop: outcome, ...(usage ? { usage } : null) };
    },
  };
}
