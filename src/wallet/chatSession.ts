import { useSyncExternalStore } from 'react';
import type { Address } from 'viem';

import { runAgent, type AgentEvent, type AgentTool } from '@/core/ai/agent';
import type { AiProviderId } from '@/core/ai/providers';
import { addUsage, AiError, NO_USAGE, scrub, type AiErrorCode, type AiTurn, type AiUsage, type WebTool } from '@/core/ai/types';
import type { Network } from '@/core/chain/networks';
import { hideAddress, recipeTools } from '@/core/extensions/aiTools';
import { recipeInstructions } from '@/core/extensions/instructions';
import type { InfoPage } from '@/core/extensions/page';
import { PAGE_ROUNDS, PAGE_WEB, pageInstructions, pageTools } from '@/core/extensions/pageTools';
import type { Recipe } from '@/core/extensions/recipe';
import { looksLikeApiKey, looksLikeSecret } from '@/core/extensions/secretLike';
import { chainReader, simulate, type Simulation } from '@/core/extensions/simulate';
import { createSourceBook, type SourceBook } from '@/core/extensions/source';
import type { Extension } from '@/core/extensions/store';
import { guideIndex } from '@/core/guide/guide';
import { guideInstructions, guideTools } from '@/core/guide/tools';
import { language } from '@/i18n';

import { aiClient, sourceFetcher } from './aiClient';
import { aiKeyFor } from './aiKeys';
import { getClient } from './chainState';
import { getAccountsStore } from './WalletProvider';

/**
 * One conversation with the owner's AI about one extension (AI拡張 相談の
 * 画面). Kept in memory only: it is gone when the app closes or a new
 * conversation starts, and nothing of it is written to the phone. The AI
 * gets the tools of core/extensions/aiTools.ts and nothing else.
 */
export type ChatItem =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string }
  /** A tool the AI used, and whether it worked. */
  | { kind: 'tool'; name: string; state: 'running' | 'ok' | 'error' }
  /** A recipe that passed every check: the owner may look it over and register it. */
  | { kind: 'draft'; recipe: Recipe }
  /** An information page that passed every check (a conversation about a page). */
  | { kind: 'page'; page: InfoPage }
  /** The AI company's own tool (web search, web fetch) at work: it runs on the company's servers. */
  | { kind: 'web'; name: string }
  | { kind: 'note'; tone: 'error' | 'info'; code: AiErrorCode | 'max_tokens' | 'refusal' | 'too-many-rounds' | 'secret' | 'stopped' | 'cut-off' | 'waiting'; detail?: string | null };

/**
 * What a conversation makes. 'recipe': an extension that sends, with the
 * tools that read contracts and the chain and no access to the web.
 * 'page': an information page, with Claude's web search and web fetch and no
 * access to contracts, the chain or recipes. 'guide': questions about how
 * to use the app, with only the tools that read the usage guide the app
 * carries (no web, no chain, nothing of the wallet). One conversation is only
 * ever one of these: what the AI read on the web can never steer a recipe.
 */
export type ChatMode = 'recipe' | 'page' | 'guide';

export type ChatSession = {
  mode: ChatMode;
  provider: AiProviderId;
  model: string;
  network: Network;
  /** The account the conversation was begun as: trial runs are made as this address, and it is kept out of what the AI is sent. */
  owner: Address;
  /** Set when an existing extension is being changed. */
  editing: Extension | null;
  items: ChatItem[];
  /** The answer being written right now. */
  streaming: string;
  busy: boolean;
  /** The latest recipe that passed every check, and what trying it showed (if the AI tried it). */
  draft: Recipe | null;
  trial: Simulation | null;
  /** The latest page that passed every check (a conversation about a page). */
  page: InfoPage | null;
  /** What the conversation has used so far, as the AI company counts it (the company bills the owner for it). */
  usage: AiUsage;
};

let session: ChatSession | null = null;
let turns: AiTurn[] = [];
let book: SourceBook | null = null;
let tools: AgentTool[] = [];
let web: readonly WebTool[] = [];
let abort: AbortController | null = null;
/**
 * What the owner has typed lately, as typed, in this conversation and the
 * ones before it since the app started (for telling a secret that comes in
 * pieces, also over a new conversation). Memory only; the last few dozen.
 */
let typed: string[] = [];
const TYPED_KEPT = 40;
/**
 * Which conversation is the current one. Anything still running for an
 * earlier one (an answer being written, a tool waiting on the chain) checks
 * this before it touches the screen or the history, and finds it is no
 * longer wanted.
 */
let generation = 0;
/** Trial runs left for the owner's current message, and for the whole conversation (see ToolDeps.mayTry). */
let triesLeft = 0;
let triesLeftInAll = 0;
const TRIES_PER_MESSAGE = 3;
const TRIES_PER_CONVERSATION = 12;
const listeners = new Set<() => void>();

function set(patch: Partial<ChatSession>) {
  if (!session) return;
  session = { ...session, ...patch };
  listeners.forEach((l) => l());
}
const push = (item: ChatItem) => session && set({ items: [...session.items, item] });

export const chat = {
  get: () => session,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },

  /** Begins a new conversation (or, with `editing`, one about changing that extension). */
  start(p: { provider: AiProviderId; model: string; network: Network; owner: Address; editing?: Extension | null; mode?: ChatMode }) {
    abort?.abort();
    const mine = ++generation;
    const live = () => mine === generation;
    turns = [];
    const mode: ChatMode = p.mode ?? 'recipe';
    if (mode === 'guide') {
      // The guide the app carries, and nothing else: no chain, no web, no source book, no owner's address in reach.
      book = null;
      web = [];
      tools = guideTools({ language });
      session = { mode, provider: p.provider, model: p.model, network: p.network, owner: p.owner, editing: null, items: [], streaming: '', busy: false, draft: null, trial: null, page: null, usage: NO_USAGE };
      listeners.forEach((l) => l());
      return;
    }
    if (mode === 'page') {
      // No source book, no chain, no owner's address in reach: only the page's own tool and the AI company's web tools.
      book = null;
      web = PAGE_WEB;
      tools = pageTools({
        now: () => Math.floor(Date.now() / 1000),
        onDraft: (page) => {
          if (!live()) return;
          set({ page });
          push({ kind: 'page', page });
        },
      });
      session = { mode, provider: p.provider, model: p.model, network: p.network, owner: p.owner, editing: null, items: [], streaming: '', busy: false, draft: null, trial: null, page: null, usage: NO_USAGE };
      listeners.forEach((l) => l());
      return;
    }
    web = [];
    triesLeftInAll = TRIES_PER_CONVERSATION;
    const owner = p.owner;
    const node = () => getClient(p.network.id);
    // In development builds the development chain's contracts are known from the app's own fixture.
    book = createSourceBook({ fetcher: sourceFetcher, chainId: p.network.chain.id, fixture: __DEV__ });
    // The tools live as long as the conversation: the draft accepted in one message can be tried in the next.
    tools = recipeTools({
      book,
      self: owner,
      others: () => getAccountsStore().get().accounts.map((a) => a.address),
      read: (call) => chainReader(node())(call),
      simulate: (txs) => simulate(node(), owner, txs),
      // Shown only for the draft it tried: a trial that lands after a newer draft was handed in says nothing about that one.
      onTrial: (recipe, sim) => {
        if (live() && session?.draft === recipe) set({ trial: sim });
      },
      now: () => Math.floor(Date.now() / 1000),
      onDraft: (recipe) => {
        // A tool of an earlier conversation that answers late has no say in this one.
        if (!live()) return;
        // A new draft replaces the old one; what was tried before was another recipe.
        set({ draft: recipe, trial: null });
        push({ kind: 'draft', recipe });
      },
      // Both limits are looked at before either is used up: a trial refused for one does not count against the other.
      mayTry: () => {
        if (!live() || triesLeft <= 0 || triesLeftInAll <= 0) return false;
        triesLeft--;
        triesLeftInAll--;
        return true;
      },
      ...(p.editing ? { current: p.editing.recipe } : null),
    });
    session = { mode, provider: p.provider, model: p.model, network: p.network, owner, editing: p.editing ?? null, items: [], streaming: '', busy: false, draft: null, trial: null, page: null, usage: NO_USAGE };
    listeners.forEach((l) => l());
  },

  /** Forgets the conversation. */
  end() {
    abort?.abort();
    generation++;
    session = null;
    turns = [];
    book = null;
    tools = [];
    web = [];
    listeners.forEach((l) => l());
  },

  stop() {
    abort?.abort();
  },

  /** Ends the conversation and forgets what was typed lately too (the wallet being reset; a test starting clean). */
  forget() {
    chat.end();
    typed = [];
  },

  /**
   * Whether a message would be sent on as it is: not when it holds a
   * private key or a secret phrase (also not in pieces, over the messages
   * of this conversation and the ones just before it), nor an API key. The screen asks this first, so
   * that a message that is not sent stays in the box to be changed.
   */
  wouldSend(text: string): boolean {
    const message = text.trim();
    if (looksLikeSecret(message) || looksLikeApiKey(message)) return false;
    return !looksLikeSecret([...typed, message].join(' '));
  },

  /**
   * Sends the owner's message, and answers whether it was taken: the
   * screen empties its box only then (a message that is not sent stays to
   * be changed or sent again).
   */
  send(text: string): boolean {
    const s = session;
    const message = text.trim();
    if (!s || s.busy || !message || (s.mode === 'recipe' && !book)) return false;
    // What is typed here goes to the AI company.
    if (!chat.wouldSend(message)) {
      push({ kind: 'note', tone: 'error', code: 'secret' });
      return false;
    }
    const key = aiKeyFor(s.provider);
    const client = aiClient(s.provider);
    if (!key || !client) {
      push({ kind: 'note', tone: 'error', code: 'auth' });
      return false;
    }
    typed = [...typed, message].slice(-TYPED_KEPT);
    running = converse(s, message, key, client);
    return true;
  },

  /** Settles when the exchange under way (if any) is over. */
  done(): Promise<void> {
    return running;
  },
};

/** The exchange under way, or the last one. */
let running: Promise<void> = Promise.resolve();

/** One exchange: the owner's message, the AI's answer and the tools it uses, until the answer is complete. */
async function converse(s: ChatSession, message: string, key: string, client: NonNullable<ReturnType<typeof aiClient>>): Promise<void> {
  const controller = new AbortController();
  abort = controller;
  const mine = generation;
  const live = () => mine === generation && !!session;
  triesLeft = TRIES_PER_MESSAGE;
  const before = turns;
  // The owner's own address, should they type it, goes as the same marker the tools use: the AI is to use
  // {"self": true} for it and has no need of the address itself. Another account of theirs goes as they wrote it, as
  // the consent says: 「貯金の 0x… に送る」 is not a send to the account in use (audit A4-L33).
  turns = [...turns, { role: 'user', text: hideOwner(message, s.owner) }];
  set({ items: [...s.items, { kind: 'user', text: message }], busy: true, streaming: '' });

  // Text arrives in small pieces: it is shown as it comes, and becomes one message when a tool starts or the answer ends.
  let written = '';
  const flush = () => {
    if (written.trim()) push({ kind: 'assistant', text: written.trim() });
    written = '';
    set({ streaming: '' });
  };
  const onEvent = (e: AgentEvent) => {
    if (!live() || !session) return;
    if (e.type === 'text') {
      written += e.delta;
      set({ streaming: written });
    } else if (e.type === 'server-tool') {
      flush();
      push({ kind: 'web', name: e.name });
    } else if (e.type === 'tool') {
      flush();
      push({ kind: 'tool', name: e.name, state: 'running' });
    } else if (e.type === 'tool-done') {
      // Tools run in the order they were asked for: the first one of this name still running is the one that finished.
      const items = [...session.items];
      const i = items.findIndex((it) => it.kind === 'tool' && it.name === e.name && it.state === 'running');
      if (i >= 0) items[i] = { ...(items[i] as Extract<ChatItem, { kind: 'tool' }>), state: e.isError ? 'error' : 'ok' };
      set({ items });
    } else if (e.type === 'waiting') {
      push({ kind: 'note', tone: 'info', code: 'waiting', detail: String(e.seconds) });
    }
  };
  const fail = (e: unknown) => {
    const code = e instanceof AiError ? e.code : 'network';
    push({ kind: 'note', tone: code === 'aborted' ? 'info' : 'error', code: code === 'aborted' ? 'stopped' : code, detail: e instanceof AiError && e.detail ? scrub(e.detail, key) : null });
  };

  try {
    const result = await runAgent({
      client,
      key,
      model: s.model,
      // The recipe being changed is not in the instructions: the AI reads it with get_current_recipe, as data (audit L16).
      system:
        s.mode === 'guide'
          ? guideInstructions({ index: guideIndex(), language: language() })
          : s.mode === 'page'
            ? pageInstructions()
            : hideOwner(recipeInstructions({ chainName: networkForAi(s.network), chainId: s.network.chain.id, editing: !!s.editing }), s.owner),
      tools,
      web,
      turns,
      onEvent,
      signal: controller.signal,
      // A page message: a few rounds (each sends the pages read so far again).
      ...(s.mode === 'page' ? { maxRounds: PAGE_ROUNDS } : null),
    });
    // A conversation that was closed or replaced while this ran: its answer belongs to nobody.
    if (!live()) return;
    // A declined answer: the message that was declined is not sent again with every later one, and nothing of
    // the exchange is kept. The owner words it differently and sends anew.
    turns = result.stop === 'refusal' ? before : [...turns, ...result.added];
    if (session) set({ usage: addUsage(session.usage, result.usage) });
    flush();
    if (result.stop === 'failed') fail(result.error);
    else if (result.stop === 'context') push({ kind: 'note', tone: 'error', code: 'too-large' });
    else if (result.stop === 'other') push({ kind: 'note', tone: 'info', code: 'cut-off' });
    else if (result.stop === 'max_tokens' || result.stop === 'refusal' || result.stop === 'too-many-rounds') push({ kind: 'note', tone: 'info', code: result.stop });
  } catch (e) {
    if (!live()) return;
    // The message that failed is taken back out of what will be sent next time; the owner can send it again.
    turns = turns.slice(0, -1);
    flush();
    fail(e);
  } finally {
    if (abort === controller) abort = null;
    // A tool still marked as running was cut off.
    if (live() && session) set({ busy: false, items: session.items.map((it) => (it.kind === 'tool' && it.state === 'running' ? { ...it, state: 'error' as const } : it)) });
  }
}

/** A network the owner added is told by its number only: the name they typed is theirs (as RequestSheet does; audit A4-L33). */
const networkForAi = (n: Network): string => (n.id.startsWith('custom:') ? 'a network the user added' : n.name);

/** The same hiding the tools do (core/extensions/aiTools.ts): also the address split by a space or a line end, or as a number. */
const hideOwner = (text: string, owner: Address): string => hideAddress(text, owner);

export function useChat(): ChatSession | null {
  return useSyncExternalStore(chat.subscribe, chat.get, chat.get);
}
