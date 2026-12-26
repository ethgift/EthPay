// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useSyncExternalStore } from 'react';
import type { Address, Hex } from 'viem';

import type { ExtensionRequest, SheetRequest } from '@/components/browser/RequestSheet';
import type { FeeQuote } from '@/core/chain/fees';
import type { Network } from '@/core/chain/networks';
import { functionName } from '@/core/activity/activity';
import { alreadyKnown, numberGone, outbid, turnedAway } from '@/core/chain/sendErrors';
import { decodeTransaction, riskOf, type Decoded } from '@/core/decode/decode';
import { describeSimulation, describeStep, fixedOfBuilt, shortAddress, type SimulationView } from '@/core/extensions/describe';
import type { Recipe } from '@/core/extensions/recipe';
import { buildStep, buildSteps, RunError, type BuiltStep, type InputValue, type RunEnv } from '@/core/extensions/run';
import { chainReader, simulate } from '@/core/extensions/simulate';
import type { Extension } from '@/core/extensions/store';
import { nativeToken } from '@/core/tokens/registry';
import { t } from '@/i18n';

import { getClient } from './chainState';
import { guardedQuote } from './feeQuote';
import { waitAndSettle } from './outcome';
import { learnTokens, viewContext } from './extensionState';
import { mustAuthorize, type ConfirmProof } from './humanCheck';
import { getExtensionsStore } from './protectedStores';
import { confirmation, recordSent } from './requestFlow';
import { whenLocked } from './lockSignal';
import { sendForNumber, sendNow, type Sent, type Signing } from './txActivity';
import { textsOf, typedTexts } from './typedTexts';

/**
 * One run of an extension, from the confirmation screen to the last step
 * (AI拡張 8-6). It is kept here and not in the screen: a step that has been
 * sent stays sent whatever happens to the screen (the owner goes back, the
 * wallet locks while a step is waited for), so the run's progress has to
 * outlive it. Memory only.
 *
 * Each step is built with fresh reads, tried on its own, shown on the
 * wallet's own confirmation sheet, and sent only after the owner's swipe
 * and (by the same rules as a site's request) Face ID or the PIN. The next
 * step starts only once the one before is in a block.
 */
export type RunPhase =
  /** Reading the chain and trying the whole run. */
  | { kind: 'preparing' }
  /** Shown to the owner; nothing has been sent. */
  | { kind: 'ready' }
  /** The run cannot be built from what was entered, or the chain did not answer. */
  | { kind: 'problem'; message: string }
  /** A step is on the confirmation sheet. */
  | { kind: 'asking'; index: number }
  | { kind: 'sending'; index: number }
  /** Sent; waiting for it to be included before the next step. */
  | { kind: 'waiting'; index: number }
  /** Sent, but not included after a long wait. */
  | { kind: 'slow'; index: number }
  /**
   * Not sent, or not known to have been. `final`: whether this step ran
   * cannot be told, and it is never sent again (the owner looks in the
   * history and closes the run).
   */
  /** `unsure`: no node said it has the step's transaction; it may be out (audit M10), and is not said to have failed. */
  | { kind: 'failed'; index: number; message: string; final?: true; unsure?: true }
  /** The owner closed the sheet without swiping. */
  | { kind: 'stopped'; index: number }
  | { kind: 'done' };

type SignRequest = Extract<SheetRequest, { kind: 'sign' }>;

export type Asked = {
  request: SignRequest;
  step: BuiltStep;
  decoded: Decoded;
  /** When it was put on the sheet (ms). */
  at: number;
};

export type RunState = {
  extensionId: string;
  recipe: Recipe;
  network: Network;
  account: { id: string; address: Address };
  /** The wallet's other accounts, as they were when the run began: no step may call one (audit A3B-I1). */
  own?: Address[];
  /** What the input screens gathered, as it was when the run began. */
  inputs: Record<string, InputValue>;
  phase: RunPhase;
  steps: BuiltStep[] | null;
  /** What trying the whole run showed, before anything was sent. */
  overview: SimulationView | null;
  asked: Asked | null;
  /** The hash of each step sent so far, in order. */
  hashes: Hex[];
  /**
   * The transaction number (nonce) of each step, read once when the step is
   * first sent and kept for every later try of it. Two transactions with
   * one number cannot both be carried out, so a step sent again (after an
   * error, with fresh reads and a fresh fee) can never run twice, whatever
   * became of the first try.
   */
  nonces: (number | undefined)[];
  /** The hash of every transaction signed for each step (a step may have been signed more than once). */
  attempts: Hex[][];
  /** Each step's record in the wallet's activity list (txActivity), where every try of it is written before it goes. */
  lines: (string | undefined)[];
  /**
   * Tries the node turned away outright (too little for the fee, a number
   * already used, a fee too low to replace): those are known not to be out.
   * Any other try may be.
   */
  refused: Hex[];
  /** Set once when a step had to be shown again because time had passed; the screen says so and clears it. */
  shownAgain: boolean;
  /** What was typed on this extension's text screens on earlier runs, as it was when this run began (audit L14). */
  earlier: string[];
};

type Signer = Signing;
type Authorize = (question: string, action?: undefined, opts?: { high?: boolean }) => Promise<boolean>;

/** A step on the sheet for longer than this is built again before it is sent: the chain has moved on. */
const STALE_AFTER_MS = 3 * 60_000;
/** A deadline this close (seconds) would likely pass before the transaction is in a block. */
const DEADLINE_MARGIN = 30n;

let state: RunState | null = null;
/** Which run (and which pass over it) is current; an answer that arrives for an earlier one is dropped. */
let seq = 0;
/** One swipe, one send. */
let approving = false;
const listeners = new Set<() => void>();

function set(patch: Partial<RunState>) {
  if (!state) return;
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

/** How dangerous a step's sheet is (the same rule the sheet draws by): red for unpublished source or a step that would fail. */
function stepRisk(request: SignRequest) {
  const ext = request.extension;
  return ext && (ext.view.contract.standing === 'unknown' || ext.simulation?.kind === 'fails') ? ('danger' as const) : riskOf(request.decoded);
}

/** What went wrong while building a run, in words the owner can act on. */
function problemText(e: unknown): string {
  if (e instanceof RunError) {
    switch (e.code) {
      case 'input':
        return '入力がそろっていません。前の画面にもどって、入れ直してください。';
      case 'read':
        return 'チェーンから値を読み取れませんでした。電波のよいところで、もう一度ためしてください。';
      case 'calc':
        return '入力した値では計算できませんでした。前の画面にもどって、値を見直してください。';
      case 'range':
        return '値が大きすぎるか、この関数に合いません。前の画面にもどって、値を見直してください。';
      case 'secret':
        return '秘密鍵かひみつの言葉のような文字が入っています。実行しません。';
      case 'refused':
        return 'このレシピは、許されていない種類の取引を作ろうとしました。実行しません。';
    }
  }
  return 'つながりませんでした。電波のよいところで、もう一度ためしてください。';
}

/** Why a step could not be signed or sent, in words the owner can act on. Never includes key material. */
function sendError(e: unknown): string {
  const m = e instanceof Error ? e.message.toLowerCase() : '';
  if (m.includes('insufficient funds')) return '手数料をふくめると、残高が足りません。';
  if (m.includes('locked')) return 'ウォレットがロックされました。ロックを解いてから、もう一度実行してください。';
  if (m.includes('underpriced') || m.includes('base fee') || m.includes('fee cap')) return '手数料の相場が変わりました。もう一度実行すると、見積もり直します。';
  return '送れませんでした。もう一度実行してください。うまくいかない時は、電波のよいところでためしてください。';
}

/**
 * Said when no node said it has a step's transaction (an answer lost on the way, a time-out): it may be out. (The
 * screen adds that running it again cannot make the step run twice.)
 */
const MAYBE_OUT = 'まだ確かめられません。届いていることがあります。';

/** Said when a step's transaction number was used and none of its tries can be found: it may have run. */
const MAY_HAVE_RUN =
  'この手順の取引番号が、もう使われていました。この手順が実行されたのか、ほかの取引に使われたのかを、確かめられませんでした。二重にならないよう、この手順はもう送りません。送金の履歴で確かめてから、とじてください。';

/** Which of the transactions signed for a step the node knows (waiting or carried out), if any. */
async function findSent(s: RunState, hashes: Hex[]): Promise<Hex | null> {
  const client = getClient(s.network.id);
  for (const hash of [...hashes].reverse()) {
    try {
      if (await client.getTransaction({ hash })) return hash;
    } catch {
      // Not known to the node (or the node cannot be asked): try the next.
    }
  }
  return null;
}

/** What decides a run's transactions: everything of a recipe but its name and description. */
const substance = (r: Recipe) => JSON.stringify({ ...r, name: '', description: '' });

/**
 * Whether the extension this run was begun from is still there, still
 * allowed to run, and still the same in substance. A run does not go on
 * with a recipe that was removed, stopped (the saved list failed its
 * check) or changed since.
 */
function stillStands(s: RunState): boolean {
  const now = getExtensionsStore()
    .get()
    .find((e) => e.id === s.extensionId);
  return !!now && !now.disabled && (now.recipe === s.recipe || substance(now.recipe) === substance(s.recipe));
}
const GONE = 'このレシピは、消されたか、止められたか、中身が変わりました。つづきは実行しません。';

const env = (s: RunState): RunEnv => ({ self: s.account.address, own: s.own, inputs: s.inputs, now: Math.floor(Date.now() / 1000), read: chainReader(getClient(s.network.id)), earlier: s.earlier });

/** The tokens a run may have to name on screen, so their symbols and decimals are known before anything is shown. */
function tokensToName(recipe: Recipe, inputs: Record<string, InputValue>): Address[] {
  const out: Address[] = recipe.contracts.map((c) => c.address);
  for (const v of Object.values(inputs)) {
    if (v.kind === 'token') out.push(v.address);
    if (v.kind === 'amount' && v.token) out.push(v.token);
  }
  return out;
}

/** The count of transactions this account has sent or has waiting, as the node sees it; null when it cannot be asked. */
async function sentCount(s: RunState): Promise<number | null> {
  try {
    return await getClient(s.network.id).getTransactionCount({ address: s.account.address, blockTag: 'pending' });
  } catch {
    return null;
  }
}

/** Reads what the recipe reads, builds every step, and tries the whole run in order. */
async function prepare(): Promise<void> {
  const s = state;
  if (!s) return;
  const mine = ++seq;
  set({ phase: { kind: 'preparing' }, steps: null, overview: null, asked: null });
  try {
    const [built] = await Promise.all([buildSteps(s.recipe, env(s)), learnTokens(s.network, tokensToName(s.recipe, s.inputs))]);
    const sim = await simulate(getClient(s.network.id), s.account.address, built.map((b) => b.tx));
    if (mine !== seq) return;
    set({ steps: built, overview: describeSimulation(sim, viewContext(s.network), built.length), phase: { kind: 'ready' } });
  } catch (e) {
    if (mine === seq) set({ phase: { kind: 'problem', message: problemText(e) } });
  }
}

/** One step: built again with fresh reads, tried on its own, then put on the confirmation sheet. */
async function ask(index: number): Promise<void> {
  const s = state;
  if (!s) return;
  const mine = ++seq;
  if (!stillStands(s)) return set({ asked: null, phase: { kind: 'failed', index, message: GONE } });
  set({ phase: { kind: 'asking', index }, asked: null });
  let step: BuiltStep;
  try {
    step = await buildStep(s.recipe, index, env(s));
  } catch (e) {
    if (mine === seq) set({ phase: { kind: 'failed', index, message: problemText(e) } });
    return;
  }
  if (mine !== seq) return;
  const ctx = viewContext(s.network);
  let decoded: Decoded;
  let extension: ExtensionRequest;
  try {
    decoded = decodeTransaction({ to: step.tx.to, value: step.tx.value, data: step.tx.data });
    const tokenOf = decoded.kind === 'send-token' || decoded.kind === 'approve' ? { facts: ctx.token(decoded.token), address: decoded.token } : null;
    extension = {
      name: s.recipe.name,
      view: describeStep(s.recipe, step, s.account.address, s.inputs, ctx),
      simulation: null,
      // The heading names the token: one the wallet does not list goes by its address, not by what it calls itself.
      ...(tokenOf?.facts ? { token: { symbol: tokenOf.facts.listed === false ? `（${shortAddress(tokenOf.address)} のトークン）` : tokenOf.facts.symbol, decimals: tokenOf.facts.decimals } } : null),
    };
  } catch {
    // Nothing was shown and nothing sent: the step can be asked for again.
    return set({ asked: null, phase: { kind: 'failed', index, message: 'この手順を、画面に出せませんでした。もう一度ためしてください。' } });
  }
  const request: SignRequest = { kind: 'sign', host: '', decoded, isTransaction: true, fee: null, feeSymbol: nativeToken(s.network.id).symbol, self: s.account.address, extension };
  // `at`: when the step was built (its reads and its deadline date from then).
  set({ asked: { request, step, decoded, at: Date.now() } });

  // The trial and the fee are asked side by side and answer in any order. Each writes only its own part:
  // what the trial found is never replaced by a guess made from the fee quote failing.
  const client = getClient(s.network.id);
  let trial: SimulationView | null = null;
  let fee: FeeQuote | null = null;
  let feeFailed = false;
  const show = () => {
    if (mine !== seq || !state?.asked || state.asked.step !== step) return;
    // No fee could be worked out. For a step the trial says would fail, the sheet already says why. Otherwise the
    // sheet cannot be swiped and has nothing to say: it is closed, and the owner can try the step again.
    if (feeFailed && trial && trial.kind !== 'fails') {
      return set({ asked: null, phase: { kind: 'failed', index, message: '手数料を見積もれませんでした。電波のよいところで、もう一度ためしてください。' } });
    }
    set({ asked: { ...state.asked, request: { ...state.asked.request, fee, extension: { ...extension, simulation: trial } } } });
  };
  void simulate(client, s.account.address, [step.tx]).then((sim) => {
    trial = describeSimulation(sim, ctx);
    show();
  });
  guardedQuote(s.network, step.tx).then(
    (f) => {
      fee = f;
      show();
    },
    () => {
      feeFailed = true;
      show();
    },
  );
}

/** Waits for a sent step; only once it is in does the next one start. */
async function settle(index: number, hash: Hex): Promise<void> {
  const s = state;
  if (!s) return;
  const mine = ++seq;
  set({ phase: { kind: 'waiting', index } });
  const outcome = await waitAndSettle(s.network, hash);
  if (mine !== seq) return;
  if (outcome === 'failed') return set({ phase: { kind: 'failed', index, message: '失敗しました。手数料だけかかりました。' } });
  if (outcome === 'unsure') return set({ phase: { kind: 'failed', index, message: 'まだ確かめられません。もう一度しないでください。届いていることがあります。' } });
  if (outcome === 'pending') return set({ phase: { kind: 'slow', index } });
  if (index + 1 < s.recipe.steps.length) {
    // The next step comes up on the sheet only while the run's screen is in front. Otherwise it waits, and is
    // brought up by a tap when the owner comes back (audit R2-L13).
    if (watching > 0) return void ask(index + 1);
    return set({ asked: null, phase: { kind: 'stopped', index: index + 1 } });
  }
  set({ phase: { kind: 'done' } });
}

/** How many of the run's screens are in front (0 or 1). */
let watching = 0;

/** A step on the sheet is taken off it, unless it is being signed or sent. */
function takeOffSheet(): void {
  const p = state?.phase;
  if (p?.kind !== 'asking' || approving) return;
  seq++;
  set({ asked: null, phase: { kind: 'stopped', index: p.index } });
}

export const extensionRun = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },

  /**
   * Whether a run has sent something, or may have, and is not finished: it
   * is gone back to, never started over or forgotten. A step counts from
   * the moment it is signed (its answer may be lost while it is out), and a
   * send in flight counts too.
   */
  underWay(): boolean {
    const s = state;
    return !!s && s.phase.kind !== 'done' && (approving || s.hashes.length > 0 || s.attempts.some((a) => a.some((h) => !s.refused.includes(h))));
  },

  /** Whether a step is being signed or sent this very moment: nothing else may be done to the run until it is through. */
  sending(): boolean {
    return approving;
  },

  /**
   * Begins a run of this extension with what the input screens gathered.
   * While a run that has already sent a step (or may have) is not
   * finished, this does nothing: that run is gone back to, or given up
   * with `close`.
   */
  begin(p: { extension: Extension; network: Network; account: { id: string; address: Address }; own?: Address[]; inputs: Record<string, InputValue> }): void {
    if (extensionRun.underWay()) return;
    seq++;
    state = {
      extensionId: p.extension.id,
      recipe: p.extension.recipe,
      network: p.network,
      account: p.account,
      own: [...(p.own ?? [])],
      inputs: { ...p.inputs },
      phase: { kind: 'preparing' },
      steps: null,
      overview: null,
      asked: null,
      hashes: [],
      nonces: [],
      attempts: [],
      lines: [],
      refused: [],
      shownAgain: false,
      earlier: typedTexts.of(),
    };
    listeners.forEach((l) => l());
    void prepare();
  },

  /** Reads and tries everything again (after a problem; nothing has been sent yet). */
  retry(): void {
    if (state && !extensionRun.underWay() && (state.phase.kind === 'problem' || state.phase.kind === 'ready')) void prepare();
  },

  /** Puts a step on the sheet: the first one from 実行する, or the same one again after it was stopped or failed. */
  start(): void {
    const s = state;
    if (!s || approving) return;
    const p = s.phase;
    if (p.kind === 'ready') void ask(0);
    // A step that was sent is never asked for again.
    // (`ask` itself refuses when the extension is gone or changed.)
    else if ((p.kind === 'stopped' || (p.kind === 'failed' && !p.final)) && s.hashes.length <= p.index) void ask(p.index);
  },

  /** The owner closed the sheet without swiping. */
  reject(): void {
    // (After the swipe the sheet slides away for a moment and can still be touched: that is no longer a "no".)
    if (state?.phase.kind !== 'asking' || approving) return;
    seq++;
    set({ asked: null, phase: { kind: 'stopped', index: state.phase.index } });
  },

  /**
   * After the swipe: Face ID or the PIN by the same rules as a site's
   * request (always, for a step that carries an address the extension wrote
   * in), then sign, send and keep the record.
   */
  async approve(wallet: Signer, authorize: Authorize, proof?: ConfirmProof): Promise<void> {
    const s = state;
    const a = s?.asked;
    if (!s || !a || !a.request.fee || s.phase.kind !== 'asking' || approving) return;
    // Only a step that was tried and did not fail is sent (the sheet offers no swipe otherwise; this is the same rule, held here too).
    const trial = a.request.extension?.simulation;
    if (!trial || trial.kind === 'fails') return;
    const index = s.phase.index;
    const fee = a.request.fee;
    // What must hold right up to the send: the extension is still there and unchanged, and the step is not stale.
    // Time passes while the owner reads, and again while Face ID or the PIN is asked for: what the step read may no
    // longer hold, and a deadline it carries may be about to pass. Then it is built and shown again, not sent.
    const gone = () => !stillStands(s);
    const stale = () => {
      const now = BigInt(Math.floor(Date.now() / 1000));
      const deadlines = a.step.values.flatMap((v) => (v.kind === 'deadline' && typeof v.value === 'bigint' ? [v.value] : []));
      return Date.now() - a.at > STALE_AFTER_MS || deadlines.some((d) => d - now < DEADLINE_MARGIN);
    };
    const again = () => {
      set({ shownAgain: true });
      void ask(index);
    };
    if (gone()) return set({ asked: null, phase: { kind: 'failed', index, message: GONE } });
    if (stale()) return again();

    approving = true;
    // From here on nothing else can be done to this run (`begin`, `close`, `reject` and `start` all wait), so the
    // run that is sent for is the run the owner swiped for.
    const mine = ++seq;
    const mineStill = () => mine === seq && !!state;
    const fail = (message: string) => set({ asked: null, phase: { kind: 'failed', index, message } });
    const mayHaveRun = () => set({ asked: null, phase: { kind: 'failed', index, message: MAY_HAVE_RUN, final: true } });
    const sent = (hash: Hex) => {
      try {
        recordSent({ account: s.account, networkId: s.network.id, decoded: a.decoded }, hash);
      } catch {
        // It is out already: the run must not come to think it was not sent (audit A4-L40).
      }
      // What was typed is on the chain now: the next runs, of this recipe or another, are looked at together with it (audit A2-L66).
      typedTexts.keep(textsOf(s.recipe, s.inputs));
      set({ hashes: [...(state?.hashes ?? []), hash] });
      void settle(index, hash);
    };
    try {
      set({ asked: null });
      const { ask: needsAuth, question } = confirmation({
        decoded: a.decoded,
        step: stepRisk(a.request),
        isTransaction: true,
        networkId: s.network.id,
        plain: t('レシピ「{name}」を実行します。', { name: s.recipe.name }),
      });
      // A step that carries an address the extension itself supplies (who receives, who is given power) is confirmed
      // with Face ID or the PIN every time, whatever the owner's setting for small amounts. Read from the very bytes
      // that are signed: also an address packed into a number read or worked out (audit M18).
      const carriesFixed = fixedOfBuilt(s.recipe, a.step).length > 0;
      // (A screen reader's double tap on the swipe has passed パスワード認証 already: not asked twice.)
      const allowed = !mustAuthorize(needsAuth || carriesFixed, proof) || (await authorize(question, undefined, { high: needsAuth || carriesFixed }));
      if (!mineStill()) return;
      if (!allowed) return set({ phase: { kind: 'stopped', index } });
      if (gone()) return fail(GONE);
      if (stale()) return again();
      set({ phase: { kind: 'sending', index } });

      // The step's transaction number: handed out by the account's line (txActivity) the first time the step is sent,
      // and the same for every later try while an earlier try may be out (two transactions with one number cannot both
      // run). Before another try is signed for it, the number is looked at again: if the account has sent past it,
      // either one of this step's tries ran (it is found and followed, not sent again) or something else took the
      // number, and then whether this step ran cannot be told: it is not sent again. While every earlier try was turned
      // away, nothing of the step is out, and it takes a new number.
      const outstanding = (state?.attempts[index] ?? []).filter((h) => !(state?.refused ?? []).includes(h));
      const nonce = outstanding.length ? s.nonces[index] : undefined;
      if (nonce !== undefined) {
        const count = await sentCount(s);
        if (!mineStill()) return;
        if (count === null) return fail('つながりませんでした。電波のよいところで、もう一度実行してください。');
        if (count > nonce) {
          const found = await findSent(s, outstanding);
          if (!mineStill()) return;
          return found ? sent(found) : mayHaveRun();
        }
      }

      // From the moment it is signed the step may be out: its hash is kept (here, and in the activity list) before a
      // single byte is sent.
      const keep = (hash: Hex, w: { nonce: number; id: string }) => {
        const nonces = [...(state?.nonces ?? [])];
        nonces[index] = w.nonce;
        const attempts = [...(state?.attempts ?? [])];
        attempts[index] = [...(attempts[index] ?? []), hash];
        const lines = [...(state?.lines ?? [])];
        lines[index] = w.id;
        set({ nonces, attempts, lines });
      };
      const p = { signer: wallet, accountId: s.account.id, from: s.account.address, networkId: s.network.id, tx: a.step.tx, fee, fn: functionName(a.decoded), site: null, kind: 'ext' as const, record: keep };
      let out: Sent;
      try {
        out = nonce === undefined ? await sendNow(p) : await sendForNumber({ ...p, nonce, id: s.lines[index] });
      } catch (e) {
        // Nothing was signed or written (no number could be had, the wallet locked): nothing of this try is out.
        if (!mineStill()) return;
        return fail(sendError(e));
      }
      if (!mineStill()) return;
      if (out.outcome !== 'accepted') {
        // The answer may have been lost on the way back, or an earlier try of this step may have gone through after
        // all: ask the node which of the step's transactions it knows.
        const others = outstanding.filter((h) => h !== out.hash);
        const known = out.errors.some(alreadyKnown) ? out.hash : await findSent(s, [...others, out.hash]);
        if (!mineStill()) return;
        if (known) return sent(known);
        // The number is taken, and none of this step's tries can be found: one of them (this one too, through another
        // node a moment before) may be what took it. Whether the step ran cannot be told, so it is not sent again.
        if (out.errors.some(numberGone) || out.errors.some(outbid)) return mayHaveRun();
        // Turned away by every node for what it is: this try is known not to be out.
        if (out.outcome === 'refused') {
          set({ refused: [...(state?.refused ?? []), out.hash] });
          return fail(sendError(out.errors.find(turnedAway) ?? out.errors[0]));
        }
        // Otherwise perhaps out: never said to have failed (audit M10). Running it again is safe: it is signed for the
        // same number, and the number is looked at first, so the step can never run twice.
        return set({ asked: null, phase: { kind: 'failed', index, message: MAYBE_OUT, unsure: true } });
      }
      sent(out.hash);
    } catch (e) {
      // Signing or the confirmation itself fell over: the phase is not left hanging.
      if (mineStill()) fail(sendError(e));
    } finally {
      approving = false;
    }
  },

  /** Looks again for a step that was sent but not yet seen in a block. */
  recheck(): void {
    const s = state;
    if (s?.phase.kind === 'slow' && s.hashes[s.phase.index]) void settle(s.phase.index, s.hashes[s.phase.index]);
  },

  /**
   * The run's screen has come to the front; the returned function is for
   * when it leaves it. A step that is on the sheet as the screen comes (back)
   * to the front was put there while nobody was looking: it is taken off,
   * and brought up again only by a tap (audit R2-L13: a link, a notice or
   * the tab's つづきを見る never lands the owner straight on a sheet).
   */
  watch(): () => void {
    watching++;
    takeOffSheet();
    let left = false;
    return () => {
      if (left) return;
      left = true;
      watching = Math.max(0, watching - 1);
    };
  },

  /**
   * The owner left the run's screens, or the wallet locked: a run that has
   * sent nothing is forgotten; one under way stays (it is gone back to from
   * the tab), but with no step on the sheet (audit R2-L13).
   */
  putAside(): void {
    if (approving) return;
    if (!extensionRun.underWay()) {
      if (state) extensionRun.close();
      return;
    }
    takeOffSheet();
  },

  /** The message from the screen that it has told the owner a step was shown again. */
  seenAgain(): void {
    if (state?.shownAgain) set({ shownAgain: false });
  },

  /**
   * Ends the run and forgets it. What was sent stays sent. While a step is
   * being signed or sent this cannot be done (it answers false): the run
   * must still be there when the send comes back.
   */
  close(): boolean {
    if (approving) return false;
    seq++;
    state = null;
    listeners.forEach((l) => l());
    return true;
  },
};

// Locking puts the run aside (audit R2-L13).
whenLocked(() => extensionRun.putAside());

export function useExtensionRun(): RunState | null {
  return useSyncExternalStore(extensionRun.subscribe, extensionRun.get, extensionRun.get);
}
