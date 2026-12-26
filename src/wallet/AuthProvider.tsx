import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { AppState, Platform, StyleSheet, Text, View } from "react-native";

import { BottomSheet } from "@/components/motion/BottomSheet";
import { Button } from "@/components/ui";
import { CautionNote } from "@/components/wallet/CautionNote";
import { PinPad, type PinResult } from "@/components/wallet/PinPad";
import { protect, release } from "@/core/guard/protect";
import { PHONE_AUTH } from "@/core/limits/words";
import { NOT_CHECKED_TEXT } from "@/core/vault/keyTrouble";
import { STORAGE_FULL_CHECK_TEXT } from "@/core/vault/storageFull";
import { t as tl, useLanguage } from "@/i18n";
import { getSettingsStore } from "@/store/settings";
import { useTheme } from "@/theme";

import { a11yGuard, openAccessibilitySettings, serviceNames } from "./a11yGuard";
import { grant } from "./authGate";
import { askForPasscode } from "./askPasscode";
import {
  AskPinContext,
  AuthContext,
  setOnScreenAuthorize,
  type AskPin,
  type Authorize,
} from "./authorizeContext";
import { whenNotInBackground } from "./inFront";
import { lockedNow, whenLocked } from "./lockSignal";
import { holdSiteNotices, releaseSiteNotices, useHoldSiteNotices } from "./siteNotice";
import { useWallet } from "./WalletProvider";

export { useAskPin, useAuthorize } from "./authorizeContext";

/** The capture guard held while the PIN sheet is up. */
const SHEET_KEY = "pin:auth-sheet";
/**
 * The provider whose sheet last took SHEET_KEY. When the app's screen is made anew (Android), the old provider and the
 * new one share the key: a provider lets it go (as it goes, or as its sheet is answered or closed) only if no other has
 * taken it since (audit A2-L48).
 */
let sheetBy: object | null = null;
function letSheetGo(by: object): void {
  if (sheetBy !== by) return;
  sheetBy = null;
  void release(SHEET_KEY);
}

/**
 * Below Android 14 nothing keeps the PIN pad from an accessibility service. From 14 SensitiveView keeps it only from
 * services that do not declare themselves a tool (each decides that itself), and on 14 and 15 gestures a service
 * injects still reach the keys (audit A2-M1). While a service the app does not know is on, it could cancel the
 * fingerprint prompt to bring the PIN pad up, then read the PIN off it (audit R2-M4) or press in a PIN it has learnt.
 * So on every Android version a high confirmation is then not let down to the PIN: Face ID / the fingerprint only, or
 * it cannot be done (D44, made every version by D94).
 */
function pinExposed(high: boolean): boolean {
  return high && Platform.OS === "android" && a11yGuard.strict();
}

/**
 * In place of the PIN sheet when it is not used: try Face ID / the fingerprint again, or (without one) cannot.
 * `question`: what is asked, said in it too when the question is read before anything (AuthOptions.sheetFirst, audit
 * A2-L11): the phone's own prompt may not show all of it. Said when it cannot be done as well, so a refused question
 * (a fee asked again while the red band shows, D94 with D116) still says what was refused (cross-lane review).
 */
type Hold =
  | { kind: "again"; label: string; names: string; warning?: string; question?: string }
  | { kind: "refused"; names: string; question?: string }
  /** The phone's own lock opens EthPay, and the phone has none any more: a passcode of the app's own comes first. */
  | { kind: "gone" }
  /** The same, and the key behind it did not open, though nobody closed the prompt. */
  | { kind: "failed" }
  /** The same, for want of free space. */
  | { kind: "full" };

/**
 * Said in the PIN sheet before anything is confirmed (AuthOptions.warning), and Face ID / the fingerprint's key. `phone`:
 * the sheet leads to the phone's own prompt (mode 'device'), by this name, and has no PIN pad. Fixed as the sheet opens:
 * turning the passcode off changes the mode under the sheet that does it. `high`: as asked (pinExposed), looked at as
 * long as the sheet is up (cutIfExposed).
 */
type Extra = { warning?: string; bio: string | null; phone?: string; high?: boolean };

/** What the hold says of the services that are on: by name (「A」) when they could be named, else the plain words. */
const appsText = (again: boolean, names: string) =>
  again
    ? names
      ? tl("画面を読めるアプリ{names}が有効なので、パスコードは使えません。", { names })
      : tl("画面を読めるアプリが有効なので、パスコードは使えません。")
    : names
      ? tl("画面を読めるアプリ{names}が有効な間は、この操作はできません。そのアプリを止めてから、もう一度してください。", { names })
      : tl("画面を読めるアプリが有効な間は、この操作はできません。そのアプリを止めてから、もう一度してください。");

/** Numbers each confirmation's hold on site notices (audit A2-L44): one never lets go of another's. */
let holds = 0;

/**
 * How long a question waits after the one before it was answered in a sheet: about the time the sheet takes to slide
 * away (BottomSheet, 350 ms). So the next comes up as a sheet of its own, never in the place of the one before (audit
 * A2-L4, D103).
 */
export const NEXT_SHEET_MS = 400;

/**
 * Asks the owner to confirm before a send or a protected change
 * (docs/SPEC.md: 署名のたびに認証). Face ID / fingerprint when it is on;
 * otherwise, or when that is cancelled, the app PIN in a sheet that draws
 * up from the bottom, so the screen being confirmed stays in view behind it.
 * The sheet is always headed 「パスワード認証」; the `prompt` is one plain
 * sentence saying what is being confirmed, shown small under that heading
 * (and as the message of the Face ID / fingerprint dialog).
 *
 * While the phone's own lock opens EthPay (mode 'device', docs/DEVICE_LOCK.md 4.1) there is no PIN: the phone's prompt is
 * the whole question, asked once, and closing it is a no. What has to be read first (a warning, a question the app asks by
 * itself) stands in the same sheet, with a button to the prompt in place of the number pad.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const wallet = useWallet();
  const device = wallet.mode === "device";
  // The sheet is drawn by this provider, which is kept when the language changes: drawn again in the new one.
  useLanguage();
  // This provider, told from the one of a screen made anew (audit A2-L48).
  const [me] = useState(() => ({}));
  const [prompt, setPrompt] = useState<string | null>(null);
  // Kept while the sheet slides away, so its title does not blank out.
  const [lastPrompt, setLastPrompt] = useState("");
  const [lastExtra, setLastExtra] = useState<Extra | null>(null);
  const resolveRef = useRef<((ok: boolean) => void) | null>(null);
  // Which opening of the sheet is up (0: none): a PIN typed in it answers that confirmation only (audit A2-L4).
  const shownRef = useRef(0);
  const [shown, setShown] = useState(0);
  const openedRef = useRef(0);
  // Openings whose guard (the one SHEET_KEY) is still on its way: no sheet lets the key go meanwhile, since each of
  // them shows its sheet and lets the key go when that closes (audit A2-L57).
  const comingRef = useRef(0);
  // The sheet was taken away for a service that reads the screen, turned on while it was up (cutIfExposed); and whether an
  // answer given in it is being checked now.
  const cutRef = useRef(false);
  const checkingRef = useRef(false);
  // What the PIN typed in the sheet is for: checked for a confirmation, or handed to a change (askPin).
  const onPinRef = useRef<((pin: string) => Promise<PinResult>) | null>(null);
  const [hold, setHold] = useState<Hold | null>(null);
  const holdRef = useRef<((choice: "again" | "stop") => void) | null>(null);
  // How many times the wallet has locked: an answer given in the PIN sheet after a lock is not taken (audit A2-L17).
  const locks = useRef(0);
  // No site's notice over the PIN sheet (audit L27): they wait until it has gone.
  useHoldSiteNotices(prompt !== null || hold !== null);
  // The provider has gone (the activity was made anew): a late call to it is answered no at once. It holds nothing, as
  // nothing may answer it, asks nothing (not even Face ID / the fingerprint) and draws nothing (audit A2-L48). Set by
  // the effect that lets go of its holds on site notices, below.
  const gone = useRef(false);

  // How many times the app was left, now and as the question being asked began. Once it was left, that question draws no
  // sheet any more: a PIN pad there as the owner comes back is taken for the lock screen, and what somebody else had
  // prepared gets the PIN (audit A4 C289). 'background' only: Face ID itself makes the app 'inactive'.
  const leaves = useRef(0);
  const askedAt = useRef(0);
  const away = useCallback(() => leaves.current !== askedAt.current || AppState.currentState === "background", []);

  // Whether the question being asked has drawn a sheet (the PIN sheet, the hold sheet): the next waits for it to go.
  const drewSheet = useRef(false);

  const askHold = useCallback(
    (h: Hold) =>
      new Promise<"again" | "stop">((resolve) => {
        // A provider that has gone draws nothing (audit A2-L48); nothing is asked while the wallet is locked (A2-L17).
        // Nor once the app was left (C289).
        if (gone.current || lockedNow() || away()) return resolve("stop");
        holdRef.current?.("stop");
        holdRef.current = resolve;
        drewSheet.current = true;
        setHold(h);
      }),
    [away],
  );
  const endHold = (choice: "again" | "stop") => {
    holdRef.current?.(choice);
    holdRef.current = null;
    setHold(null);
  };

  const finish = (ok: boolean, sheet?: number) => {
    // A PIN pad answers only the opening it was shown for, never one opened since (audit A2-L4).
    if (sheet !== undefined && sheet !== shownRef.current) return;
    resolveRef.current?.(ok);
    resolveRef.current = null;
    checkingRef.current = false;
    shownRef.current = 0;
    setPrompt(null);
    // A sheet on its way holds the same key: it lets the key go when it closes (audit A2-L57). Only while this provider
    // was the last to take it: the late done ring of a PIN pad in a provider that has gone, or in the old screen's still
    // there, never takes the key off the new screen's sheet (audit A2-L48, cross-lane review).
    if (comingRef.current === 0) letSheetGo(me);
  };
  /**
   * A service the app does not know was turned on while the sheet of a high confirmation is up: the sheet goes before
   * anything more is typed in it (review of the device lock, 3), and what asked goes on as if it had been on from the start.
   * An answer that is being checked was given before; the next one is not.
   */
  const cutIfExposed = (): boolean => {
    if (!resolveRef.current || checkingRef.current || !pinExposed(lastExtra?.high === true)) return false;
    cutRef.current = true;
    finish(false);
    return true;
  };
  const onServices = useEffectEvent(() => void cutIfExposed());
  const sheetUp = prompt !== null;
  useEffect(() => {
    if (!sheetUp) return;
    onServices();
    return a11yGuard.subscribe(() => onServices());
  }, [sheetUp]);
  /** Whether that is why the last sheet was answered no; the sheet that says so waits for it to be off the screen. */
  const wasCut = useCallback(async (): Promise<boolean> => {
    if (!cutRef.current) return false;
    cutRef.current = false;
    await new Promise((r) => setTimeout(r, NEXT_SHEET_MS));
    return true;
  }, []);
  // Not left on if the provider goes while the sheet is up. What it was still asked is answered no, so that nothing
  // waits for ever on a screen that has gone (audit A2-L48). A site's transaction whose fee was asked about keeps
  // waiting all the same (its signer went with the screen: txActivity), and is asked about in the new screen; a site's
  // request asked here counts as one refusal toward that site's pause, which needs three.
  useEffect(
    () => () => {
      resolveRef.current?.(false);
      resolveRef.current = null;
      holdRef.current?.("stop");
      holdRef.current = null;
      letSheetGo(me);
    },
    [me],
  );

  // A lock answers every question open in a sheet (the PIN sheet, the hold sheet) no and takes the sheets away:
  // nothing of them is left over the lock screen, to be read there or answered with the PIN (audit A2-L17).
  // A Face ID / fingerprint prompt asked in place of a sheet is not answered by it: authorize takes its yes, unless
  // the prompt was started from the PIN sheet's own key (that sheet is still open under it, and the lock's no is its
  // answer).
  const onLocked = useEffectEvent(() => {
    locks.current += 1;
    if (resolveRef.current) finish(false);
    if (holdRef.current) endHold("stop");
  });
  useEffect(() => whenLocked(() => onLocked()), []);
  // Leaving the app answers them no too (audit A4 C289).
  const onLeft = useEffectEvent(() => {
    leaves.current += 1;
    if (resolveRef.current) finish(false);
    if (holdRef.current) endHold("stop");
  });
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "background" && onLeft());
    return () => sub.remove();
  }, []);

  const openSheet = useCallback(
    async (p: string, onPin: ((pin: string) => Promise<PinResult>) | null, extra: Extra | null = null) => {
      // A provider that has gone draws nothing: no is the answer (audit A2-L48).
      if (gone.current || away()) return false;
      const n = ++openedRef.current;
      cutRef.current = false;
      // Before the sheet is made: its window copies the app's FLAG_SECURE only when it is created (audit R2-M4).
      // Other apps' windows are kept off it too (audit L34).
      sheetBy = me;
      comingRef.current += 1;
      try {
        await protect(SHEET_KEY, { overlays: true });
      } finally {
        comingRef.current -= 1;
      }
      // Gone meanwhile (audit A2-L48), or locked or left while its guard was on its way (audits A2-L17, C289): no sheet. The key is
      // let go as a closing sheet lets it go: not while another opening is on its way (audit A2-L57).
      if (gone.current || lockedNow() || away()) {
        if (comingRef.current === 0) letSheetGo(me);
        return false;
      }
      return new Promise<boolean>((resolve) => {
        resolveRef.current?.(false);
        resolveRef.current = resolve;
        drewSheet.current = true;
        shownRef.current = n;
        setShown(n);
        onPinRef.current = onPin;
        setLastPrompt(p);
        setLastExtra(extra);
        setPrompt(p);
      });
    },
    [me, away],
  );

  /** Face ID / the fingerprint, when it is turned on (the phone's own lock always takes it) and can be used now. */
  const biometricUsable = useCallback(
    async () => (device || getSettingsStore().get("biometrics")) && (await wallet.biometricSupport()) === "ok",
    [wallet, device],
  );

  /** The phone's own prompt, once, for mode 'device'. 'said': no answer to be had, and a sheet has told the owner why. */
  const askDevice = useCallback(
    async (p: string, biometricOnly = false): Promise<"yes" | "no" | "said"> => {
      const r = await wallet.confirmWithDevice(p, { biometricOnly });
      if (r === "yes" || r === "no") return r;
      await askHold(r === "strict" ? { kind: "refused", names: serviceNames(a11yGuard.get().untrusted) } : { kind: r });
      return "said";
    },
    [wallet, askHold],
  );

  /**
   * Face ID / the fingerprint only, offered again until it passes or the owner stops; false without one (D44).
   * `question`: said in its sheet as well (audit A2-L11).
   */
  const biometricOnly = useCallback(
    async (p: string, warning?: string, question?: string): Promise<boolean> => {
      const names = serviceNames(a11yGuard.get().untrusted);
      if (!(await biometricUsable())) {
        await askHold({ kind: "refused", names, question });
        return false;
      }
      const label = await wallet.biometricLabel();
      while ((await askHold({ kind: "again", label, names, warning, question })) === "again") {
        const r = device ? await askDevice(p, true) : (await wallet.confirmWithBiometrics(p)) ? "yes" : "no";
        if (r !== "no") return r === "yes";
      }
      return false;
    },
    [wallet, device, askHold, askDevice, biometricUsable],
  );

  const extraFor = useCallback(
    async (warning: string | undefined, high: boolean): Promise<Extra> => {
      const label = (await biometricUsable()) ? await wallet.biometricLabel() : null;
      return device ? { warning, bio: null, phone: label ?? tl(PHONE_AUTH), high } : { warning, bio: label, high };
    },
    [wallet, device, biometricUsable],
  );

  const authorizeNow = useCallback<Authorize>(
    async (p, action, opts) => {
      // Nothing is asked while the wallet is locked (audit A2-L17): since a lock (told at once), or since the start.
      if (lockedNow() || wallet.status === "locked") return false;
      const at = locks.current;
      const high = !!action || opts?.high === true;
      const warning = opts?.warning;
      let ok: boolean;
      // Whether the answer is Face ID / the fingerprint's own, not one given in the PIN sheet (see below).
      let direct: boolean;
      if (warning || opts?.sheetFirst) {
        // Read before anything is confirmed (audit R2-L9; a question the app asks by itself, A2-L11): the sheet with
        // the warning or the question comes first, and Face ID / the fingerprint is offered from its key, not put over
        // it at once. While the strict guard keeps the PIN away, its sheet says the question too.
        direct = pinExposed(high);
        ok = direct
          ? await biometricOnly(p, warning, opts?.sheetFirst ? p : undefined)
          : await openSheet(p, null, await extraFor(warning, high));
        if (!ok && (await wasCut())) {
          direct = true;
          ok = await biometricOnly(p, warning, opts?.sheetFirst ? p : undefined);
        }
      } else if (device) {
        // One prompt, and closing it is a no. The strict guard's takes no passcode of the phone's, which a service that
        // reads the screen would learn (4.2); without Face ID / a fingerprint it cannot be done.
        direct = true;
        const strict = pinExposed(high);
        const r = strict && !(await biometricUsable()) ? "no" : await askDevice(p, strict);
        ok = r === "yes" || (r === "no" && strict && (await biometricOnly(p)));
      } else {
        ok = await wallet.confirmWithBiometrics(p);
        direct = true;
        if (!ok) {
          direct = pinExposed(high);
          ok = direct ? await biometricOnly(p) : await openSheet(p, null, { bio: null, high });
          if (!ok && (await wasCut())) {
            direct = true;
            ok = await biometricOnly(p);
          }
        }
      }
      // An answer given in the PIN sheet (its PIN, or Face ID / the fingerprint from its key) after a lock is not taken:
      // the lock answered the sheet no and took it away (audit A2-L17). A yes straight from Face ID / the fingerprint
      // (the first try, or the strict guard's in place of the PIN) is taken as it always was, even if the wallet locked
      // while it was asked: the owner's change is not lost to that (the owner's rule; the prompt itself no longer locks
      // on iOS with auto-lock 「すぐ」, WalletProvider's promptsRef).
      // Nothing is signed while locked all the same: the keys are gone, and a site's transaction handed over after the
      // lock ends unsent (txActivity, D108).
      if (!direct && (locks.current !== at || lockedNow())) return false;
      // The leave for the one change this was asked for (authGate; audit H3, R2-M3, L32).
      if (ok && action) grant(action);
      return ok;
    },
    [wallet, device, askDevice, openSheet, wasCut, extraFor, biometricOnly, biometricUsable],
  );

  const askPinNow = useCallback<AskPin>(
    async (p, onPin) => {
      // Nothing is asked while the wallet is locked (audit A2-L17).
      if (lockedNow() || device) return false;
      // A change made with the PIN itself (biometric unlock on or off) is a protected one: high.
      const refused = async () => {
        await askHold({ kind: "refused", names: serviceNames(a11yGuard.get().untrusted) });
        return false;
      };
      if (pinExposed(true)) return refused();
      const ok = await openSheet(p, onPin, { bio: null, high: true });
      return !ok && (await wasCut()) ? refused() : ok;
    },
    [device, openSheet, wasCut, askHold],
  );

  // No site's notice during any of a confirmation (audit A2-L44): not over the phone's own Face ID / fingerprint
  // prompt, nor between its steps, as over the PIN sheet (L27). Each call holds them back until it has its answer.
  const holding = useRef(new Set<string>());
  const heldWhile = useCallback(
    async (fn: () => Promise<boolean>) => {
      // A provider that has gone asks nothing, not even the phone's own prompt: no (audit A2-L48).
      if (gone.current) return false;
      const key = `auth-confirm:${++holds}`;
      holding.current.add(key);
      holdSiteNotices(key);
      try {
        return await fn();
      } finally {
        holding.current.delete(key);
        releaseSiteNotices(key);
      }
    },
    [],
  );
  // Questions wait in the order they came (audit A2-L4, D103): one is asked only once the one before it has its answer,
  // so a question that comes while a sheet is up (a site's transaction whose fee went up) never takes that sheet's
  // place, nor answers it no; it comes after it, in a sheet of its own (NEXT_SHEET_MS). The same for the strict
  // guard's sheet in place of the PIN, and for the phone's own prompt (it takes one at a time). A question still in
  // line when the provider goes is answered no, and so is one in line when the wallet locks, even if it is open again
  // by its turn (audit A2-L17).
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const inLine = useCallback((fn: () => Promise<boolean>, stillWanted?: () => boolean): Promise<boolean> => {
    const at = locks.current;
    const run = () => {
      // Gone while it waited (audit A2-L48), or locked: no, and nothing is asked, not even the phone's own prompt. So
      // too when what it asks about has gone meanwhile (a site's transaction ended, its network removed: D99, D103).
      if (gone.current || locks.current !== at || (stillWanted && !stillWanted())) return Promise.resolve(false);
      drewSheet.current = false;
      askedAt.current = leaves.current;
      return fn();
    };
    const mine = line.current.then(run, run);
    const after = () => (drewSheet.current ? new Promise<void>((r) => setTimeout(r, NEXT_SHEET_MS)) : undefined);
    line.current = mine.then(after, after);
    return mine;
  }, []);

  // Not kept back for ever when the provider goes before an answer.
  useEffect(() => {
    gone.current = false;
    const held = holding.current;
    return () => {
      gone.current = true;
      for (const key of held) releaseSiteNotices(key);
      held.clear();
    };
  }, []);
  // A question the app asks by itself (the fee of a site's request that went up): leaving the app is no answer to it.
  // It is asked again once the app is back in front (audit A4 C289).
  const askUntilAnswered = useCallback<Authorize>(
    async (p, action, opts) => {
      const at = locks.current;
      for (;;) {
        await whenNotInBackground();
        if (gone.current || locks.current !== at || (opts?.stillWanted && !opts.stillWanted())) return false;
        askedAt.current = leaves.current;
        const ok = await authorizeNow(p, action, opts);
        if (ok || askedAt.current === leaves.current) return ok;
      }
    },
    [authorizeNow],
  );
  const authorize = useCallback<Authorize>(
    (p, action, opts) => heldWhile(() => inLine(() => (opts?.sheetFirst ? askUntilAnswered : authorizeNow)(p, action, opts), opts?.stillWanted)),
    [heldWhile, inLine, authorizeNow, askUntilAnswered],
  );
  const askPin = useCallback<AskPin>(
    (p, onPin) => heldWhile(() => inLine(() => askPinNow(p, onPin))),
    [heldWhile, inLine, askPinNow],
  );

  // The confirmation of the screen open now, while the wallet is open (authorizeOnScreen): a site's transaction that
  // waited asks it, not the screen it was approved in, which may have gone (audit A2-L48).
  const authorizeRef = useRef(authorize);
  useEffect(() => {
    authorizeRef.current = authorize;
  });
  const open = wallet.status === "unlocked";
  useEffect(() => {
    if (!open) return;
    return setOnScreenAuthorize((p, action, opts) => authorizeRef.current(p, action, opts));
  }, [open]);

  const onSubmit = async (pin: string): Promise<PinResult> => {
    // A second look, right before the digits are used: the service may not have been told of yet.
    if (cutIfExposed()) return { kind: "clear" };
    const mine = resolveRef.current;
    // Already answered: the last digits came while the sheet was sliding away.
    if (!mine) return { kind: "clear" };
    checkingRef.current = true;
    let r: PinResult | null = null;
    try {
      r = await answerOf(pin);
      return r;
    } finally {
      // The right one: the sheet stays for its done ring, whatever is turned on in it. Else more digits would follow.
      if (r?.kind !== "ok" && resolveRef.current === mine) {
        checkingRef.current = false;
        cutIfExposed();
      }
    }
  };
  const answerOf = async (pin: string): Promise<PinResult> => {
    const onPin = onPinRef.current;
    if (onPin) return onPin(pin);
    const at = locks.current;
    const r = await wallet.checkPin(pin);
    // Locked while it was checked: the sheet has gone, and the PIN answers nothing (audit A2-L17).
    if (locks.current !== at) return { kind: "clear" };
    if (r.ok) return { kind: "ok" };
    return r.waitMs > 0 ? { kind: "wait", ms: r.waitMs } : { kind: "wrong" };
  };

  // Mode 'device': the sheet's button. Closing the phone's prompt leaves the sheet up, as Face ID from the PIN sheet does.
  const onConfirm = async () => {
    // Only for the confirmation it was started for: one opened meanwhile is not passed by it.
    const mine = resolveRef.current;
    // Nor does the phone's passcode go to a service that reads the screen (docs/DEVICE_LOCK.md 4.2).
    if (!mine || cutIfExposed()) return;
    checkingRef.current = true;
    const r = await wallet.confirmWithDevice(lastPrompt).catch(() => "failed" as const);
    if (resolveRef.current !== mine) return;
    checkingRef.current = false;
    if (r === "no") return void cutIfExposed();
    finish(r === "yes");
    if (r !== "yes" && r !== "strict") setTimeout(() => void askHold({ kind: r }), NEXT_SHEET_MS);
  };

  return (
    <AuthContext.Provider value={authorize}>
      <AskPinContext.Provider value={askPin}>
        {children}
        <BottomSheet
          visible={prompt !== null}
          onClose={() => finish(false)}
          accessibilityLabel={lastExtra?.phone ? tl("確認する") : tl("パスワード認証")}
        >
          {lastExtra?.phone ? (
            <ConfirmBody key={shown} method={lastExtra.phone} detail={lastPrompt} warning={lastExtra.warning} onConfirm={onConfirm} onStop={() => finish(false, shown)} />
          ) : (
            <PinPad
              // A pad of its own for each opening: one left from an earlier opening never stands for it (audit A2-L4).
              key={prompt === null ? "closed" : `sheet:${shown}`}
              layout="sheet"
              title={tl("パスワード認証")}
              detail={lastPrompt}
              warning={lastExtra?.warning}
              biometric={
                lastExtra?.bio
                  ? {
                      label: lastExtra.bio,
                      onPress: () => {
                        // Only for the confirmation it was started for: one opened meanwhile is not passed by it.
                        const mine = resolveRef.current;
                        if (!mine) return;
                        void wallet.confirmWithBiometrics(lastPrompt).then((ok) => {
                          if (ok && resolveRef.current === mine) finish(true);
                        });
                      },
                    }
                  : undefined
              }
              onSubmit={onSubmit}
              onDone={() => finish(true, shown)}
            />
          )}
        </BottomSheet>
        <BottomSheet visible={hold !== null} onClose={() => endHold("stop")} accessibilityLabel={device ? tl("いまはできません") : tl("パスワード認証")}>
          {hold ? <HoldBody hold={hold} onChoose={endHold} /> : null}
        </BottomSheet>
      </AskPinContext.Provider>
    </AuthContext.Provider>
  );
}

/** In place of the PIN pad while the phone's own lock opens EthPay: what is confirmed, read before the phone's prompt. */
function ConfirmBody({ method, detail, warning, onConfirm, onStop }: { method: string; detail: string; warning?: string; onConfirm: () => Promise<void>; onStop: () => void }) {
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  return (
    <View testID="confirm-sheet" style={styles.hold}>
      <Text style={[t.type.title, styles.center, { color: t.colors.ink }]} accessibilityRole="header">
        {tl("{method}で確かめてください", { method })}
      </Text>
      <Text style={[t.type.body, styles.center, { color: t.colors.ink }]}>{detail}</Text>
      {warning ? <CautionNote testID="pin-warning" text={warning} /> : null}
      <Button
        label={tl("確認する")}
        disabled={busy}
        onPress={() => {
          setBusy(true);
          void onConfirm().finally(() => setBusy(false));
        }}
      />
      <Button label={tl("やめる")} variant="secondary" onPress={onStop} />
    </View>
  );
}

function HoldBody({ hold, onChoose }: { hold: Hold; onChoose: (choice: "again" | "stop") => void }) {
  const t = useTheme();
  if (hold.kind === "gone" || hold.kind === "failed" || hold.kind === "full") {
    return (
      <View testID={`hold-${hold.kind}`} style={styles.hold}>
        <Text style={[t.type.title, styles.center, { color: t.colors.ink }]} accessibilityRole="header">
          {tl("いまはできません")}
        </Text>
        <Text style={[t.type.body, styles.center, { color: t.colors.sub }]}>
          {hold.kind === "gone" ? tl("スマホの画面ロックがなくなりました。先に、EthPay のパスコードを設定してください。") : tl(hold.kind === "full" ? STORAGE_FULL_CHECK_TEXT : NOT_CHECKED_TEXT)}
        </Text>
        {hold.kind === "gone" ? (
          <Button
            label={tl("パスコードを設定する")}
            onPress={() => {
              onChoose("stop");
              askForPasscode();
            }}
          />
        ) : null}
        <Button label={tl("閉じる")} variant="secondary" onPress={() => onChoose("stop")} />
      </View>
    );
  }
  const again = hold.kind === "again";
  return (
    <View style={styles.hold}>
      <Text style={[t.type.title, styles.center, { color: t.colors.ink }]} accessibilityRole="header">
        {again ? tl("{method}で確かめてください", { method: hold.label }) : tl("いまはできません")}
      </Text>
      {hold.question ? (
        <Text testID="hold-question" style={[t.type.body, styles.center, { color: t.colors.ink }]}>
          {hold.question}
        </Text>
      ) : null}
      <Text style={[t.type.body, styles.center, { color: t.colors.sub }]}>
        {appsText(again, hold.names)}
      </Text>
      {again && hold.warning ? <CautionNote testID="pin-warning" text={hold.warning} /> : null}
      {again ? (
        <Button label={tl("もう一度")} onPress={() => onChoose("again")} />
      ) : (
        <Button
          label={tl("ユーザー補助の設定を開く")}
          onPress={() => {
            onChoose("stop");
            void openAccessibilitySettings();
          }}
        />
      )}
      <Button label={again ? tl("やめる") : tl("閉じる")} variant="secondary" onPress={() => onChoose("stop")} />
    </View>
  );
}

const styles = StyleSheet.create({
  hold: { gap: 14, paddingTop: 4 },
  center: { textAlign: "center" },
});
