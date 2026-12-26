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
  type WebTool,
  type WebToolName,
} from './types';

/**
 * Claude, through the Messages API over plain HTTP (the official SDK does
 * not support React Native; docs/TECH.md). Shapes are the documented ones:
 * `POST /v1/messages` with `stream: true`, answered as server-sent events.
 */
const BASE = 'https://api.anthropic.com';
const VERSION = '2026-10-21';
/** Room for the answer and the model's own thinking. Streamed, so a large ceiling does not risk a timeout. */
const MAX_TOKENS = 64_000;
const EFFORT = 'medium';
/**
 * Models whose safety classifiers may decline a request and that can then
 * hand it to another model on the server (`fallbacks: "default"`, beta).
 * Claude Haiku 5.5 has no such fallback and must not be sent the field.
 */
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']);
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
/**
 * The web tools Anthropic runs on its servers. The 2026-02-09 versions filter
 * what they find (with code the server runs) before it reaches the
 * conversation; they need Claude Opus or Sonnet of 4.6 and later. Haiku gets
 * the plain versions. Web search is billed by the AI company to the owner
 * ($10 per 1,000 searches, 2026-12-16); web fetch costs only its tokens.
 */
const FILTERING_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']);
/**
 * The most of a fetched page that enters the conversation (tokens): a long page is cut, not paid for whole. (A PDF
 * is not cut, the AI company says: callers ask for none, and core/ai/agent.ts stops a run grown too big.)
 */
const FETCH_TOKENS = 20_000;

/** The request's web tools as the Messages API names them. */
export function webToolSpecs(model: string, web: readonly WebTool[] | undefined): Record<string, unknown>[] {
  const filtering = FILTERING_MODELS.has(model);
  return (web ?? []).map((w) => ({
    type: w.name === 'web_search' ? (filtering ? 'web_search_20260209' : 'web_search_20250305') : filtering ? 'web_fetch_20260209' : 'web_fetch_20250910',
    name: w.name,
    max_uses: w.maxUses,
    ...(w.domains?.length ? { allowed_domains: [...w.domains] } : null),
    ...(w.name === 'web_fetch' ? { max_content_tokens: FETCH_TOKENS } : null),
  }));
}

type Block = { type: string; [key: string]: unknown };

const headers = (key: string, beta?: string): Record<string, string> => ({
  'content-type': 'application/json',
  'x-api-key': key,
  'anthropic-version': VERSION,
  ...(beta ? { 'anthropic-beta': beta } : null),
});

/** What the API's error body says, as far as it can be read. */
function errorDetail(body: string): { type: string | null; message: string | null } {
  try {
    const j = JSON.parse(body) as { error?: { type?: unknown; message?: unknown } };
    return { type: typeof j.error?.type === 'string' ? j.error.type : null, message: typeof j.error?.message === 'string' ? j.error.message : null };
  } catch {
    return { type: null, message: null };
  }
}

async function failure(res: HttpResponse): Promise<AiError> {
  const d = errorDetail(await res.text().catch(() => ''));
  const retry = Number(res.header('retry-after'));
  const e = errorForStatus(res.status, d.message, Number.isFinite(retry) && retry > 0 ? retry : undefined);
  // Not enough credit arrives as a plain bad request: say what it is.
  if (e.code === 'bad-request' && d.message && /credit balance|billing/i.test(d.message)) return new AiError('billing', d.message, res.status);
  // A key whose organization has web search or web fetch turned off (an admin's setting in the Claude Console).
  if (e.code === 'bad-request' && d.message && /web[ _](search|fetch)\b.*(not enabled|disabled|turned off)/i.test(d.message)) return new AiError('web-off', d.message, res.status);
  // So does a conversation that no longer fits the model.
  if (e.code === 'bad-request' && d.message && /prompt is too long|context (window|length)|too many (input )?tokens/i.test(d.message)) return new AiError('too-large', d.message, res.status);
  return e;
}

/** An error sent inside the stream, after the 200. */
function streamError(type: string | null, message: string | null): AiError {
  const code = type === 'overloaded_error' ? 'overloaded' : type === 'rate_limit_error' ? 'rate' : type === 'authentication_error' ? 'auth' : type === 'invalid_request_error' ? 'bad-request' : 'server';
  return new AiError(code, message);
}

/**
 * The assistant's blocks as they go back to the API. They go back unchanged,
 * with one documented exception: after the server switched models in the
 * middle of an answer (a `fallback` block), the thinking and tool-use
 * blocks from before the switch are left out, and the `fallback` block
 * stays exactly where it was.
 */
export function echoBlocks(blocks: Block[]): Block[] {
  const last = blocks.map((b) => b.type).lastIndexOf('fallback');
  if (last < 0) return blocks;
  return blocks.filter((b, i) => i >= last || b.type === 'text' || b.type === 'fallback');
}

function messages(turns: AiTurn[]): unknown[] {
  const out: { role: 'user' | 'assistant'; content: unknown }[] = [];
  for (const turn of turns) {
    if (turn.role === 'assistant') {
      // A text block with nothing in it (the model sometimes writes one before a tool call) is not accepted back.
      const blocks = echoBlocks(turn.raw as Block[]).filter((b) => b.type !== 'text' || (typeof b.text === 'string' && b.text.trim() !== ''));
      const last = out[out.length - 1];
      // An answer that paused while the AI company's own tools ran (pause_turn) and the answer that went on from it
      // are one turn of the AI's: sent back as one message, in order.
      if (last?.role === 'assistant') last.content = [...(last.content as Block[]), ...blocks];
      else out.push({ role: 'assistant', content: blocks });
      continue;
    }
    // Every result of one round goes back in one message.
    const blocks: Block[] =
      turn.role === 'user' ? [{ type: 'text', text: turn.text }] : turn.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, ...(r.isError ? { is_error: true } : null) }));
    const last = out[out.length - 1];
    // Two messages of the owner's side in a row (tool results, then what the owner typed next; or two things typed
    // after an answer that was not kept) are sent as one, the tool results first.
    if (last?.role === 'user') last.content = [...(typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : (last.content as Block[])), ...blocks];
    else out.push({ role: 'user', content: turn.role === 'user' ? turn.text : blocks });
  }
  return out;
}

export function claudeRequestBody(req: AiRequest): Record<string, unknown> {
  return {
    model: req.model,
    max_tokens: MAX_TOKENS,
    stream: true,
    // The instructions and tools are the same on every request of a conversation: cache them, and the conversation so far.
    cache_control: { type: 'ephemeral' },
    system: req.system,
    output_config: { effort: EFFORT },
    ...(FALLBACK_MODELS.has(req.model) ? { fallbacks: 'default' } : null),
    // Tool inputs are streamed as they are written; the app checks every input itself before using it.
    tools: [...req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema, eager_input_streaming: true })), ...webToolSpecs(req.model, req.web)],
    messages: messages(req.turns),
  };
}

const STOPS: Record<string, AiStop> = { end_turn: 'end', tool_use: 'tools', max_tokens: 'max_tokens', refusal: 'refusal', model_context_window_exceeded: 'context', pause_turn: 'pause' };
const WEB_TOOLS: ReadonlySet<string> = new Set<WebToolName>(['web_search', 'web_fetch']);

/**
 * `base` is Anthropic's API unless a development build points it at a stand-in on the same machine
 * (scripts/dev-ai-stub.mjs), to try the screens without a real key.
 */
export function createClaudeClient(transport: HttpTransport, base: string = BASE): AiClient {
  /** Set once the API has turned the fallback beta away for this key: later requests go without it. */
  let noFallback = false;
  return {
    async checkKey(key, model, signal): Promise<KeyStatus> {
      let res: HttpResponse;
      try {
        res = await transport({ url: `${base}/v1/models/${encodeURIComponent(model)}`, method: 'GET', headers: headers(key), signal });
      } catch {
        return 'failed';
      }
      if (res.status === 200) return 'ok';
      if (res.status === 401) return 'invalid';
      if (res.status === 404 || res.status === 403) return 'model';
      return 'failed';
    },

    async send(key, req, onEvent: (e: AiEvent) => void, signal): Promise<AiReply> {
      const post = async (fallback: boolean): Promise<HttpResponse> => {
        const { fallbacks: _left, ...plain } = claudeRequestBody(req);
        try {
          return await transport({
            url: `${base}/v1/messages`,
            method: 'POST',
            headers: headers(key, fallback ? FALLBACK_BETA : undefined),
            body: JSON.stringify(fallback ? claudeRequestBody(req) : plain),
            signal,
          });
        } catch {
          throw new AiError(signal?.aborted ? 'aborted' : 'network');
        }
      };
      const wantsFallback = FALLBACK_MODELS.has(req.model) && !noFallback;
      let res = await post(wantsFallback);
      if (res.status === 400 && wantsFallback) {
        // The fallback to another model is a beta that a key may not have. Then the request is turned away before
        // anything is written (and nothing is charged): it is sent once more without the beta, and so are later ones.
        const e = await failure(res);
        if (!/fallback|anthropic-beta|beta header|server-side-fallback/i.test(e.detail ?? '')) throw e;
        noFallback = true;
        res = await post(false);
      }
      if (res.status !== 200) throw await failure(res);

      const blocks: Block[] = [];
      const json = new Map<number, string>();
      let stop: string | null = null;
      let ended = false;
      // What the request used: the input counts come with the first event, the output count with the last.
      const counts: Record<string, number> = {};
      const count = (usage: unknown) => {
        if (!usage || typeof usage !== 'object') return;
        for (const [k, v] of Object.entries(usage)) if (typeof v === 'number' && Number.isFinite(v) && v >= 0) counts[k] = v;
        // The searches the AI company ran (billed to the owner apart from tokens).
        const server = (usage as { server_tool_use?: unknown }).server_tool_use;
        const searches = server && typeof server === 'object' ? (server as { web_search_requests?: unknown }).web_search_requests : undefined;
        if (typeof searches === 'number' && Number.isFinite(searches) && searches >= 0) counts.web_search_requests = searches;
      };
      try {
        for await (const sse of sseEvents(res.chunks())) {
          let e: { type?: string; index?: number; content_block?: Block; delta?: Record<string, unknown>; error?: { type?: string; message?: string }; message?: { usage?: unknown }; usage?: unknown };
          try {
            e = JSON.parse(sse.data);
          } catch {
            continue;
          }
          if (!e || typeof e !== 'object') continue;
          switch (e.type) {
            case 'content_block_start': {
              if (typeof e.index !== 'number' || !e.content_block) break;
              blocks[e.index] = { ...e.content_block };
              if (e.content_block.type === 'tool_use') {
                json.set(e.index, '');
                onEvent({ type: 'tool', name: String(e.content_block.name ?? '') });
              } else if (e.content_block.type === 'server_tool_use') {
                // The AI company's own tool: its input is sent back as it came (it is never run on the phone).
                const name = String(e.content_block.name ?? '');
                if (WEB_TOOLS.has(name)) onEvent({ type: 'server-tool', name: name as WebToolName });
              } else if (e.content_block.type === 'thinking') {
                onEvent({ type: 'thinking' });
              }
              break;
            }
            case 'content_block_delta': {
              const b = typeof e.index === 'number' ? blocks[e.index] : undefined;
              const d = e.delta;
              if (!b || !d) break;
              if (d.type === 'text_delta' && typeof d.text === 'string') {
                b.text = `${typeof b.text === 'string' ? b.text : ''}${d.text}`;
                onEvent({ type: 'text', delta: d.text });
              } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
                json.set(e.index!, (json.get(e.index!) ?? '') + d.partial_json);
              } else if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
                b.thinking = `${typeof b.thinking === 'string' ? b.thinking : ''}${d.thinking}`;
              } else if (d.type === 'signature_delta' && typeof d.signature === 'string') {
                b.signature = d.signature;
              } else if (d.type === 'citations_delta' && d.citation) {
                b.citations = [...(Array.isArray(b.citations) ? b.citations : []), d.citation];
              }
              break;
            }
            case 'message_start':
              count(e.message?.usage);
              break;
            case 'message_delta':
              if (typeof e.delta?.stop_reason === 'string') stop = e.delta.stop_reason;
              count(e.usage);
              break;
            case 'message_stop':
              ended = true;
              break;
            case 'error':
              throw streamError(e.error?.type ?? null, e.error?.message ?? null);
            default:
              break;
          }
        }
      } catch (err) {
        if (err instanceof AiError) throw err;
        throw new AiError(signal?.aborted ? 'aborted' : 'network');
      }
      if (!ended) throw new AiError(signal?.aborted ? 'aborted' : 'network');

      // Tool inputs: the pieces of JSON, read strictly once the block is complete.
      const invalid = new Map<number, string>();
      for (const [index, text] of json) {
        const b = blocks[index];
        if (!b) continue;
        try {
          const parsed: unknown = text.trim() ? JSON.parse(text) : {};
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
          b.input = parsed;
        } catch {
          b.input = {};
          invalid.set(index, text);
        }
      }

      const content = blocks.filter(Boolean);
      // Only what came after the last switch of models counts as this answer's tool calls.
      const from = content.map((b) => b.type).lastIndexOf('fallback') + 1;
      const calls: AiToolCall[] = [];
      blocks.forEach((b, index) => {
        if (!b || b.type !== 'tool_use' || content.indexOf(b) < from) return;
        const bad = invalid.get(index);
        calls.push({ id: String(b.id ?? ''), name: String(b.name ?? ''), ...(bad === undefined ? { input: b.input } : { invalid: bad }) });
      });
      const words = content.filter((b) => b.type === 'text' && typeof b.text === 'string' && b.text !== '');
      const text = words.map((b) => b.text as string).join('');
      // An answer that holds tool calls and says it has ended is still asking for them: each call must get its result.
      const named = STOPS[stop ?? ''] ?? 'other';
      // A paused answer that also holds a call for the app's own tools asks for that call first.
      const outcome: AiStop = (named === 'end' || named === 'pause') && calls.length ? 'tools' : named;
      const cached = counts.cache_read_input_tokens ?? 0;
      // The full size of what was sent is the three input counts together (the plain one is only the part not cached).
      const searches = counts.web_search_requests ?? 0;
      const usage: AiUsage = { input: (counts.input_tokens ?? 0) + (counts.cache_creation_input_tokens ?? 0) + cached, output: counts.output_tokens ?? 0, cached, ...(searches ? { searches } : null) };
      // An answer that was cut short, declined, or stopped for a reason this app does not know may hold half a tool
      // call or thinking with nothing after it. Sent back as it is, it would make every later request fail; so only
      // its words are kept, and none of its tool calls are run.
      // Of a declined answer nothing is kept at all (what was written before the model stopped is not to be sent back).
      if (outcome === 'refusal') return { turn: { role: 'assistant', text: '', calls: [], raw: [] }, stop: outcome, usage };
      // A paused answer is kept whole: it goes back exactly as it came, and the AI company goes on from it.
      if (outcome === 'pause') return { turn: { role: 'assistant', text, calls: [], raw: content }, stop: outcome, usage };
      if (outcome !== 'end' && outcome !== 'tools') return { turn: { role: 'assistant', text, calls: [], raw: words.filter((b) => (b.text as string).trim() !== '').map((b) => ({ type: 'text', text: b.text })) }, stop: outcome, usage };
      return { turn: { role: 'assistant', text, calls, raw: content }, stop: outcome, usage };
    },
  };
}
