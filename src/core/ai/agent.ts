// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { addUsage, AiError, NO_USAGE, type AiClient, type AiEvent, type AiStop, type AiToolResult, type AiToolSpec, type AiTurn, type AiUsage, type WebTool, type WebToolName } from './types';

/**
 * The loop around a conversation with tools: send, run the tools the AI
 * asked for on the phone, send their results, until the AI has an answer
 * for the owner. The tools are whatever the caller passes in; this loop
 * gives the AI nothing else.
 */
export type AgentTool = AiToolSpec & {
  /**
   * Runs the tool. It checks its own input (the AI's JSON is not trusted)
   * and answers with text for the AI. `signal` is set off when the owner
   * stops the answer or the tool's time is up: a tool that waits on the
   * network should give up then.
   */
  run(input: unknown, signal?: AbortSignal): Promise<{ content: string; isError?: boolean }>;
};

export type AgentEvent = AiEvent | { type: 'tool-done'; name: string; isError: boolean } | { type: 'waiting'; seconds: number };

export type AgentResult = {
  /** The turns added to the conversation by this run, in order. */
  added: AiTurn[];
  /**
   * 'failed': a request failed after earlier rounds of this run had worked.
   * What those rounds found is kept in `added` (the conversation goes on
   * from there), and `error` says what went wrong.
   */
  stop: AiStop | 'too-many-rounds' | 'failed';
  error?: AiError;
  /** What every request of this run used, added up. */
  usage: AiUsage;
};

/** Rounds of tool use allowed for one message from the owner: a runaway loop costs the owner money. */
export const MAX_ROUNDS = 12;
/** Tools one answer may ask for at once: more than this is the AI going in circles on the owner's money. */
export const MAX_CALLS_PER_ANSWER = 8;
/** The longest one tool may take (seconds). A lookup that hangs must not leave the conversation stuck. */
export const TOOL_SECONDS = 45;
/** A request the provider turned away for being busy is tried again this many times, after a wait. */
export const MAX_RETRIES = 2;
const RETRY_WAITS = [2, 6];
/** The longest wait the app sits through on its own when the provider names one. */
const LONGEST_WAIT = 30;

/**
 * The most one run may send in one request (input tokens): past it, the run stops instead of sending the whole
 * conversation again (pages read on the web pile up fast, and every round sends them all).
 */
export const MAX_RUN_INPUT = 300_000;

/** The AI company's own tool uses in an answer as sent back (Claude's server_tool_use blocks), by tool. */
function webUsesIn(raw: unknown): Partial<Record<WebToolName, number>> {
  const n: Partial<Record<WebToolName, number>> = {};
  if (!Array.isArray(raw)) return n;
  for (const b of raw) {
    if (!b || typeof b !== 'object') continue;
    const { type, name } = b as { type?: unknown; name?: unknown };
    if (type === 'server_tool_use' && (name === 'web_search' || name === 'web_fetch')) n[name] = (n[name] ?? 0) + 1;
  }
  return n;
}

const sleepFor = (seconds: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new AiError('aborted'));
    const stop = () => {
      clearTimeout(id);
      reject(new AiError('aborted'));
    };
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, seconds * 1000);
    signal?.addEventListener('abort', stop, { once: true });
  });

/**
 * Runs one tool, but not for ever: it is given up on when the owner stops
 * the answer or when its time is up (the tool is told through its signal,
 * and the loop goes on without waiting for it).
 */
async function runTool(tool: AgentTool, input: unknown, stop: AbortSignal | undefined, seconds: number): Promise<{ content: string; isError?: boolean }> {
  const own = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onStop: (() => void) | undefined;
  const cut = new Promise<{ content: string; isError: true }>((resolve) => {
    timer = setTimeout(() => {
      own.abort();
      resolve({ content: 'The tool took too long and was given up on. Try again, or tell the user it could not be done.', isError: true });
    }, seconds * 1000);
    onStop = () => {
      own.abort();
      resolve({ content: 'Stopped by the user while this ran.', isError: true });
    };
    stop?.addEventListener('abort', onStop);
  });
  try {
    return await Promise.race([
      // A tool's failure is told to the AI in plain words; nothing from inside the app leaks into the conversation.
      tool.run(input, own.signal).catch(() => ({ content: 'The tool failed. Try again, or tell the user it could not be done.', isError: true as const })),
      cut,
    ]);
  } finally {
    clearTimeout(timer);
    if (onStop) stop?.removeEventListener('abort', onStop);
  }
}

export async function runAgent(p: {
  client: AiClient;
  key: string;
  model: string;
  system: string;
  tools: AgentTool[];
  /** The AI company's own web tools for this conversation, if any (they run on its servers, never on the phone). */
  web?: readonly WebTool[];
  turns: AiTurn[];
  onEvent: (e: AgentEvent) => void;
  signal?: AbortSignal;
  maxRounds?: number;
  /** Waits between tries; tests pass their own. */
  sleep?: (seconds: number, signal?: AbortSignal) => Promise<void>;
  /** Seconds one tool may take; tests pass a short one. */
  toolSeconds?: number;
  /** Once true (checked after the tools of a round ran), the run ends: the AI handed in what it was asked for. */
  done?: () => boolean;
}): Promise<AgentResult> {
  const added: AiTurn[] = [];
  let usage = NO_USAGE;
  // The web tools' uses are a budget for the whole run, not for each request: every round would otherwise get the
  // whole allowance again (the AI company counts max_uses per request).
  const usedWeb: Partial<Record<WebToolName, number>> = {};
  const webLeft = (): WebTool[] =>
    (p.web ?? []).map((w) => ({ ...w, maxUses: w.maxUses - (usedWeb[w.name] ?? 0) })).filter((w) => w.maxUses > 0);
  // A paused answer is kept only while the run goes on to finish it: one left at the end of the conversation (the
  // next request failed, was stopped, or the rounds ran out) would make every later message fail.
  const paused = new WeakSet<AiTurn>();
  const settled = () => {
    while (added.length && paused.has(added[added.length - 1])) added.pop();
    return added;
  };
  const specs: AiToolSpec[] = p.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  const sleep = p.sleep ?? sleepFor;
  const stopped = () => {
    if (p.signal?.aborted) throw new AiError('aborted');
  };

  /** One request, tried again a little later when the provider is busy (it says so before any of the answer arrives). */
  const send = async () => {
    for (let attempt = 0; ; attempt++) {
      stopped();
      try {
        const web = webLeft();
        return await p.client.send(p.key, { model: p.model, system: p.system, tools: specs, turns: [...p.turns, ...added], ...(web.length ? { web } : null) }, p.onEvent, p.signal);
      } catch (e) {
        const busy = e instanceof AiError && (e.code === 'rate' || e.code === 'overloaded' || e.code === 'server') && e.status !== undefined;
        const wait = e instanceof AiError && e.retryAfter ? Math.ceil(e.retryAfter) : RETRY_WAITS[attempt];
        if (!busy || attempt >= MAX_RETRIES || wait > LONGEST_WAIT) throw e;
        p.onEvent({ type: 'waiting', seconds: wait });
        await sleep(wait, p.signal);
      }
    }
  };

  for (let round = 0; round < (p.maxRounds ?? MAX_ROUNDS); round++) {
    let reply;
    try {
      reply = await send();
    } catch (e) {
      settled();
      // Nothing of this run to keep: the caller takes the owner's message back and it can be sent again.
      if (!added.length || !(e instanceof AiError)) throw e;
      // Rounds that worked are kept, also when the owner stops a later one: the AI remembers what it looked up and
      // the draft it handed in, and what those rounds used is counted (the AI company bills them either way).
      return { added, stop: 'failed', error: e, usage };
    }
    usage = addUsage(usage, reply.usage);
    for (const [name, n] of Object.entries(webUsesIn(reply.turn.raw)) as [WebToolName, number][]) usedWeb[name] = (usedWeb[name] ?? 0) + n;
    // The AI company's own tools (web search) ran long and the answer paused: it is kept whole and asked for again,
    // and the company goes on from where it stopped. Each pause counts as a round: a search that never ends cannot
    // spend the owner's money without end.
    if (reply.stop === 'pause') {
      if (Array.isArray(reply.turn.raw) && reply.turn.raw.length && (reply.usage?.input ?? 0) <= MAX_RUN_INPUT) {
        paused.add(reply.turn);
        added.push(reply.turn);
        continue;
      }
      return { added: settled(), stop: 'other', usage };
    }
    // An answer with neither words nor tool calls is not kept: an empty turn cannot be sent back.
    if (reply.turn.text.trim() || reply.turn.calls.length) added.push(reply.turn);
    // Tools run only on a clean request for them: an answer cut short or declined carries no tool calls (the
    // clients drop them), so nothing half-written is ever run.
    // (A continuation that ends with nothing to keep, cut short or past the model's window, leaves no paused turn
    // behind either: review of the fixes, A5-9.)
    if (reply.stop !== 'tools' || !reply.turn.calls.length) return { added: settled(), stop: reply.stop === 'tools' ? 'end' : reply.stop, usage };
    const results: AiToolResult[] = [];
    for (const [n, call] of reply.turn.calls.entries()) {
      const tool = p.tools.find((t) => t.name === call.name);
      let out: { content: string; isError?: boolean };
      // Stopped by the owner: the remaining tools are not run. Every call still gets an answer, so the turn can be kept.
      if (p.signal?.aborted) out = { content: 'Stopped by the user before this ran.', isError: true };
      else if (n >= MAX_CALLS_PER_ANSWER) out = { content: `Too many tool calls in one answer (at most ${MAX_CALLS_PER_ANSWER}). This one was not run.`, isError: true };
      else if (call.invalid !== undefined) out = { content: JSON.stringify({ INVALID_JSON: call.invalid.slice(0, 2000) }), isError: true };
      else if (!tool) out = { content: 'There is no tool of that name.', isError: true };
      else out = await runTool(tool, call.input, p.signal, p.toolSeconds ?? TOOL_SECONDS);
      results.push({ id: call.id, name: call.name, content: out.content, ...(out.isError ? { isError: true } : null) });
      p.onEvent({ type: 'tool-done', name: call.name, isError: !!out.isError });
    }
    added.push({ role: 'tool', results });
    if (p.signal?.aborted) return { added, stop: 'failed', error: new AiError('aborted'), usage };
    // What was asked for is in: no further request (it would cost the owner a whole round for nothing).
    if (p.done?.()) return { added, stop: 'end', usage };
    // The conversation has grown too big to send again and again.
    if ((reply.usage?.input ?? 0) > MAX_RUN_INPUT) return { added, stop: 'too-many-rounds', usage };
  }
  return { added: settled(), stop: 'too-many-rounds', usage };
}
