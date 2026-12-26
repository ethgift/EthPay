import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { getAddress, type Address } from 'viem';

import {
  addAccount,
  addMnemonicWallet,
  EMPTY,
  addPrivateKeyWallet,
  originOf,
  removeAccount as dropAccount,
  repairAccount as putRight,
  secretErased,
  setActive,
  setBackup,
  updateAccount,
  usedIndexes,
  type Account,
  type AccountsState,
  type BackupState,
} from '@/core/accounts/accounts';
import { createAccountsStore, type AccountsStore } from '@/core/accounts/store';
import { bytesToHex, hexToBytes } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';
import { clockIsStrong, lastLeave, monotonicNow, onClockSet, safeClockNow, type Stamp } from '@/core/guard/clock';
import { gap } from '@/core/guard/stamp';
import { isKeyMissing } from '@/core/vault/keyTrouble';
import { secureStorage } from '@/core/vault/secureStorage';
import { memoryStorage } from '@/core/vault/storage';
import { isStorageFull } from '@/core/vault/storageFull';
import { screenLock } from '@/core/guard/screenLock';
import { SecretUnread, Vault, type Secret, type VaultMode, type VaultSession } from '@/core/vault/vault';
import { addressFromPrivateKey, deriveAddresses, derivePrivateKey, seedFromMnemonic } from '@/core/wallet/derive';
import { generateMnemonic, normalizeMnemonic } from '@/core/wallet/mnemonic';
import { wipe } from '@/core/wallet/wipe';
import { t } from '@/i18n';
import { installMarked, markInstall } from '@/store/db/installMark';
import { DataUnreadable } from '@/store/db/unreadable';
import { defaultSettings, getSettingsStore } from '@/store/settings';

import { addressCheck, useAddressCheck, type AddressStatus } from './addressCheck';
import { forgetAiKeys, loadAiKeys } from './aiKeys';
import { appDriver, driverPersists } from './appDriver';
import { clearGrants, consume, consumePasscode } from './authGate';
import { a11yGuard } from './a11yGuard';
import { activeNotice } from './activeNotice';
import { bioNotice } from './bioNotice';
import { getSitesStore } from './browserState';
import { AI_EXTENSIONS } from './features';
import { forgetIntegrity, getSignedAccountsStore, integrityLoaded, loadIntegrityKey, walletsListed } from './protectedStores';
import { autoLockSeconds } from './lockSettings';
import { getHistoryStore } from './chainState';
import { getNetworkStore, moveRpcUrls } from './networkState';
import { tellAway, tellBack, tellLocked, tellOpened } from './lockSignal';
import { openingCover } from './openingCover';
import { phoneKeepsKey } from './phoneLock';
import { whenNotInBackground } from './inFront';
import { getTokenStore } from './tokenState';
import { customRpcIds, dropCustomRpc, forgetRpcKeys, loadRpcKeys } from './rpcKeys';
import { forbidAllSites } from './siteNotifyState';
import { forgetTillKeys } from './tillKeys';
import { markUnlocked, trustedNow } from './unlockClock';
import { unlockMark } from './unlockTiming';
import { weakPinNotice } from './weakPinNotice';

/**
 * App-level wallet state: is there a vault, is it unlocked, the accounts
 * list, and the onboarding hand-offs. Screens call these actions; they never
 * touch the vault or secret words directly.
 *
 * The unlocked data key lives in `sessionRef` (and, between an unlock the
 * vault accepted and its screen's commit after the done ring, in
 * `openingRef`: audit A2-L36) and is wiped on lock(), which also happens
 * automatically after the auto-lock time in the background.
 */

export type WalletStatus = 'loading' | 'new' | 'locked' | 'unlocked' | 'unreadable';

/**
 * Why the app could not start (status 'unreadable', audit A4-M9): it does not know that there is no wallet, so it does
 * not show the welcome screen. 'unread': the phone's key store did not answer, and trying again may work. 'gone': the
 * wallet's key is lost for good, or its vault is missing while its addresses are listed; the owner can start over.
 * 'moved': the latter on an iPhone, where it is most of all a new iPhone set up from the old one's backup.
 * 'full': no free space for what the first start saves. 'data': the app's database could not be opened or read, with a
 * vault on the phone; 'no-data': the same without one (audits A4-L27, A4-L28).
 * 'lost': the phone erased the wallet's key with its screen lock, and the spare key is not there either
 * (docs/DEVICE_LOCK.md 5.5); found at the start, or as the lock screen opens the wallet.
 */
export type StartProblem = 'unread' | 'gone' | 'moved' | 'full' | 'data' | 'no-data' | 'lost';

/**
 * Why the phone's own lock did not open the wallet. `cancelled`: the owner closed the prompt. `stuck`: they passed it,
 * and the key did not open; `unread`: the phone did not say: again, or openStuck. `again`: neither
 * said, and there is only trying again; `full`: no free space for a new key. `passcode`: the phone has no screen
 * lock any more: a passcode of the app's own has to be set (resetPasscode). `lost`: see StartProblem.
 */
export type DeviceRefusal = 'cancelled' | 'stuck' | 'unread' | 'again' | 'full' | 'passcode' | 'lost';

/** A wallet being set up, held in memory until there is a vault to encrypt it into. */
export type Pending =
  | { kind: 'mnemonic'; words: string; backup: BackupState; picks: { index: number; address: string }[] }
  | { kind: 'privateKey'; hex: string; address: string };

/** Why the wallet locked itself, when the lock screen should say so: 'clock', the phone's clock was set (D83). */
export type LockReason = 'clock';

type Ctx = {
  status: WalletStatus;
  /**
   * What opens EthPay (docs/DEVICE_LOCK.md 3): 'device', the phone's own lock, as from the first run; 'app', a passcode of
   * its own, turned on in Settings or needed on a phone without a screen lock. Null while there is no wallet.
   */
  mode: VaultMode | null;
  /** Set while the status is 'unreadable'. */
  startProblem: StartProblem | null;
  /** Starts again after a start that failed; also done by itself when the app comes back in front ('unread'). */
  retryStart(): Promise<void>;
  /**
   * Lets go of a wallet whose key the phone lost ('gone' and 'moved' only), and starts as at the first run: what was
   * saved under a key that is gone goes too (audit A4-J182). Only after 「消してやり直す」 (StartProblemScreen).
   */
  startOver(): Promise<void>;
  /** Set when the wallet locked itself for a reason the lock screen tells; cleared on unlock. */
  lockReason: LockReason | null;
  /**
   * The wallets and addresses, without any address the vault did not give at the check after unlock (audit L31):
   * such an address is never in use (`activeId` is then null) and never offered. See `unverified`.
   */
  accounts: AccountsState;
  /** Addresses in the saved list that the vault does not give: shown on the wallets screen, used nowhere else. */
  unverified: Account[];
  /**
   * How many secrets the vault keeps that the saved list does not name (audit A4, C307): an older copy of the app's data
   * was put back, say. Found after each unlock; Home says so. Never erased for that.
   */
  unlisted: number;
  /** Puts those back into the list, each with its first address. Needs authorize(…, 'wallet.add'). */
  listAgain(): Promise<void>;
  /** Whether an address was derived again from the vault since the unlock (addressCheck). */
  addressStatus(id: string): AddressStatus;
  /** The same for the address in use as saved ('none': there is none), for the receive screens. */
  activeStatus: AddressStatus | 'none';
  /** The id of the wallet that the backup screens are working on. */
  backupWalletId: string | null;
  /** First run: makes 12 new words in memory (nothing is saved yet). */
  startNewWallet(): void;
  /** Import: a checked phrase plus the addresses the user picked. */
  startImport(p: Pending): void;
  hasPending(): boolean;
  /**
   * Counts the times the first run was started over (D107): away from the app for longer than the auto-lock time
   * (measured as the auto-lock measures it) before the PIN was set, the wallet being set up is let go, and the
   * first-run screens go back to the first one ((onboarding)/_layout). Never moves once the PIN has been typed the
   * second time (confirmingSetup) or finishSetup has begun.
   */
  setupRound: number;
  /**
   * The PIN step's second (confirming) sixth digit was typed (`true`), or the two did not match (`false`). From the
   * first, a lock keeps the wallet being set up, and finishSetup then saves it and leads to the lock screen (audit
   * A2-L36), as the owner set the PIN before leaving; not a new start (D107). Returns lockCount(), for `since`. With
   * `false` and the `since` of that digit: a lock that came in between (kept the wallet, as the PIN might have been
   * set) starts the first run over now, as it would have (review of D107).
   */
  confirmingSetup(on: boolean, since?: number): number;
  /** Adds a wallet while already unlocked (wallet management → add / import). Needs authorize(…, 'wallet.add'). */
  addWallet(p: Pending): Promise<void>;
  /** The address the wallet uses now (receive, copy, sites). Asks for nothing (owner, 2026-12-23); only while unlocked. */
  setActiveAccount(id: string): void;
  /** An address's name, icon or colour. Needs authorize(…, 'account.edit') (audit R2-M3). */
  editAccount(id: string, patch: Partial<Pick<Account, 'name' | 'icon' | 'color'>>): void;
  /**
   * Encrypts the pending wallet into a new vault: with the PIN given, or, with null, behind the phone's own lock, which
   * asks the owner nothing (docs/DEVICE_LOCK.md 5.1). The app switches to unlocked when `commit()` runs, so the screen
   * can finish its done animation first.
   * `since`: lockCount() when the PIN was typed (default: now). If the wallet locked after it, `commit()` opens
   * nothing, the first run goes to the lock screen, and it returns false (audit A2-L36).
   */
  finishSetup(pin: string | null, since?: number): Promise<{ needsBackup: boolean; commit: () => boolean }>;
  /** `since` and `commit()` as for finishSetup: a lock after `since` keeps the wallet locked (audit A2-L36). */
  unlockWithPin(pin: string, since?: number): Promise<{ ok: true; commit: () => boolean } | { ok: false; reason: 'wrong' | 'wait'; waitMs: number }>;
  unlockWithBiometrics(): Promise<{ ok: true; commit: () => boolean } | { ok: false }>;
  /** Mode 'device': the phone's own prompt, Face ID / a fingerprint or its passcode. */
  unlockWithDevice(): Promise<{ ok: true; commit: () => boolean } | { ok: false; reason: DeviceRefusal }>;
  /**
   * The key behind the phone's lock does not open ('stuck', 'unread'): the phone's own question, and the spare key
   * (docs/DEVICE_LOCK.md 1.5). After true, resetPasscode has to follow: nothing is open before it. A lock ends it.
   */
  openStuck(): Promise<boolean>;
  /** Mode 'app', the passcode forgotten: Face ID / the fingerprint (3.4). After true, resetPasscode, as for openStuck. */
  openForgotten(): Promise<boolean>;
  /**
   * From the lock screen: a new passcode for the app, after openStuck or openForgotten, or for a phone that has no screen
   * lock any more ('passcode'). `since` and `commit()` as for unlockWithPin.
   */
  resetPasscode(pin: string, since?: number): Promise<{ commit: () => boolean }>;
  /**
   * Settings: a passcode of the app's own on, for the open wallet (3.3). Needs a leave for 'passcode.on', or the visit, except when
   * the phone deleted its key (needsPasscode): nothing can be asked then.
   */
  passcodeOn(pin: string): Promise<void>;
  /**
   * Off again: the phone's lock opens EthPay. Needs a leave for 'passcode.off', or the visit; then the phone's prompt, which
   * is no question of who it is: only passing it shows that the new key opens, before the passcode's goes (3.3).
   * 'nolock': the phone has no screen lock, so the passcode stays. 'strict': the red band is up. 'failed': cancelled, or
   * the key was not kept.
   */
  passcodeOff(): Promise<'ok' | 'nolock' | 'strict' | 'failed'>;
  /** Mode 'device', and the phone deleted its key with its screen lock: without a passcode the next unlock asks for one. */
  needsPasscode(): Promise<boolean>;
  /** How many times the wallet has locked, the auto-lock included, also with nothing open (audit A2-L36). */
  lockCount(): number;
  biometricsOn(): boolean;
  /**
   * Turns Face ID / fingerprint unlock on (stores the key behind it) or off, after the app PIN, which is checked
   * here under the same attempt limit as the lock screen: someone who knows only the phone's passcode cannot tie
   * their own finger to EthPay (audit L3, D55). 'wrong' / 'wait': the PIN. 'weak': the phone only has Android's
   * weak (Class 2 or lower) face unlock, which Android will not let guard a key. 'none': nothing enrolled.
   * 'failed': the prompt was cancelled or the key could not be stored.
   */
  setBiometrics(
    on: boolean,
    pin: string,
  ): Promise<'ok' | BiometricProblem | 'failed' | { reason: 'wrong' | 'wait'; waitMs: number }>;
  biometricSupport(): Promise<'ok' | BiometricProblem>;
  /** What to call it on this phone, for when biometricSupport() is 'ok'. */
  biometricLabel(): Promise<string>;
  lock(): void;
  /**
   * Whether one wallet's secret words may be shown now without asking: right
   * after setup (the PIN was set seconds ago), or after the owner confirmed
   * (useAuthorize), for {@link WORDS_GRANT_MS} at
   * most. Ended by a lock (a yes heard after a lock starts a new one: see
   * lockFor), by the app going to the background, and by a backup being
   * marked done. The phone's own passcode counts only while it is what opens
   * EthPay (audit M2, docs/DEVICE_LOCK.md 7.3).
   */
  hasWordsGrant(walletId: string): boolean;
  /** Records that the owner just confirmed (useAuthorize) to see these words. */
  grantWords(walletId: string): void;
  /** Reads one wallet's words for the backup screens. Requires unlock. */
  readWords(walletId: string): Promise<string[]>;
  /**
   * Confirms it is the owner before a send or a protected change: the
   * biometric prompt when it is on. Returns false when it is off or was
   * cancelled; the caller then asks for the PIN (useAuthorize).
   */
  confirmWithBiometrics(prompt: string): Promise<boolean>;
  /**
   * The same in mode 'device': the phone's own prompt, once (`biometricOnly`: not for its passcode, 4.2). 'gone': the phone
   * has no screen lock any more (needsPasscode); 'failed': nobody closed the prompt, and the key did not open; 'full': no
   * free space for a new key. 'strict', only for `biometricOnly`: the phone has a new screen lock, and a new key behind it
   * asks for its passcode, which cannot be asked now.
   */
  confirmWithDevice(prompt: string, opts?: { biometricOnly?: boolean }): Promise<'yes' | 'no' | 'gone' | 'failed' | 'full' | 'strict'>;
  /** Sets a new PIN. Needs a leave for 'passcode.change', or the visit of settings/passcode-way (authGate). */
  changePin(newPin: string): Promise<void>;
  /** Checks the app PIN (same attempt limit as the lock screen) without changing the lock state. */
  checkPin(pin: string): Promise<{ ok: true } | { ok: false; reason: 'wrong' | 'wait'; waitMs: number }>;
  /**
   * Runs `fn` with the private key of one address, then drops it. The key
   * is derived from the vault only for this call. JS strings cannot be
   * wiped, so the hex copy viem needs lives only inside `fn`.
   */
  withSigningKey<T>(accountId: string, fn: (key: `0x${string}`) => Promise<T>): Promise<T>;
  markBackedUp(walletId: string, how: BackupState): void;
  /** Points the backup screens at one phrase (from Wallets' 「バックアップ未完了」). */
  startBackup(walletId: string): void;
  /** Adds the next address of a phrase wallet that is in no card yet. */
  addAddress(walletId: string): Promise<void>;
  /** Whether another card holds the same words as this phrase wallet: they then stay on the phone without it (C338). */
  phraseElsewhere(walletId: string): Promise<boolean>;
  /** Makes another new phrase while unlocked; it then needs a backup like the first. Needs authorize(…, 'wallet.add'). */
  createAnotherWallet(): Promise<void>;
  /**
   * このアドレスを使うのをやめる (audit R2-L8): the address leaves the list; a wallet left with none is removed with
   * its secret. Sites connected to it are disconnected. The last address the vault gives is never removed
   * (`LastAddress`); when the one in use goes, the next one the vault gives is used. Needs authorize(…, 'account.remove').
   */
  removeAccount(id: string): Promise<void>;
  /**
   * 正しいアドレスに戻す (audit L31): an address the vault did not give (`unverified`) is made again from its wallet's
   * secret, at its index (or the first free one); it only leaves the list when its wallet is not in it, or when that
   * address is in the list already. Never erases a secret. Needs authorize(…, 'account.repair').
   */
  repairAccount(id: string): Promise<'fixed' | 'removed'>;
  waitMs(): Promise<number>;
};

export type BiometricProblem = 'weak' | 'none';

/** removeAccount: it is the last address the vault gives; one has to stay. */
export class LastAddress extends Error {
  constructor() {
    super('The last address stays.');
    this.name = 'LastAddress';
  }
}

const WalletContext = createContext<Ctx | null>(null);

// The web build is only for checking layouts in a browser during development:
// it has no OS keystore, so its vault lives in memory and is gone on reload.
const vault = new Vault({ storage: Platform.OS === 'web' ? memoryStorage() : secureStorage });

/**
 * The biometric key is gone or turned off. 'invalidated': the phone's fingerprints or faces changed (the system
 * drops the key then), so the home screen says so once (accessibility-secrets.md §9). Turning it on again needs
 * the app PIN.
 */
function biometricsLost(reason: 'off' | 'invalidated' | 'cancelled'): void {
  if (reason === 'cancelled') return;
  try {
    getSettingsStore().set('biometrics', false);
    if (reason === 'invalidated') bioNotice.raise();
  } catch {
    // No free space (audit A4, C391): the vault itself says that there is no key behind the prompt.
  }
}

let accountsStore: AccountsStore | null = null;
/** The address list, signed (audit L31). Opened once the integrity key is loaded. */
function openAccountsStore(): AccountsStore {
  if (!accountsStore) accountsStore = createAccountsStore(getSignedAccountsStore());
  return accountsStore;
}
/** Before the integrity key is loaded (the app is still starting): nothing yet. */
const NOT_LOADED: AccountsStore = {
  get: () => EMPTY,
  update: () => {
    throw new Error('Accounts not loaded.');
  },
  subscribe: () => () => {},
  takeRenamed: () => null,
  tampered: () => false,
};
function accountsStoreRW(): AccountsStore {
  return accountsStore ?? (integrityLoaded() ? openAccountsStore() : NOT_LOADED);
}

/** The address list, to read. Changes go through the wallet (useWallet), which asks for the PIN where needed. */
export function getAccountsStore(): Omit<AccountsStore, 'update'> {
  return accountsStoreRW();
}

const same = (a: string, b: string) => {
  try {
    return getAddress(a) === getAddress(b);
  } catch {
    return false;
  }
};

/**
 * Derives the given addresses again from the vault (audit L31): an address in the saved list is the wallet's own
 * only if its wallet's secret gives it, at its index. A missing secret, an index on an imported key or none on a
 * phrase, another address: bad. A secret the phone did not hand out says nothing: unread (audit A4, C254).
 */
async function deriveAgain(session: VaultSession, state: AccountsState, todo: Account[]): Promise<{ ok: string[]; bad: string[]; unread: string[] }> {
  const ok: string[] = [];
  const bad: string[] = [];
  const unread: string[] = [];
  const walletIds = [...new Set(todo.map((a) => a.walletId))];
  for (const walletId of walletIds) {
    const mine = todo.filter((a) => a.walletId === walletId);
    let secret: Secret;
    try {
      if (!state.wallets.some((w) => w.id === walletId)) throw new Error('No wallet.');
      secret = await vault.getSecret(session, walletId);
    } catch (e) {
      (e instanceof SecretUnread ? unread : bad).push(...mine.map((a) => a.id));
      continue;
    }
    if (secret.kind === 'privateKey') {
      let address: string | null = null;
      try {
        const key = hexToBytes(secret.hex);
        address = addressFromPrivateKey(key);
        wipe(key);
      } catch {
        address = null;
      }
      for (const a of mine) (a.index === null && address !== null && same(address, a.address) ? ok : bad).push(a.id);
    } else {
      const seed = seedFromMnemonic(secret.words);
      try {
        for (const a of mine) {
          let good = false;
          try {
            good = a.index !== null && same(deriveAddresses(seed, a.index, 1)[0].address, a.address);
          } catch {
            good = false;
          }
          (good ? ok : bad).push(a.id);
        }
      } finally {
        wipe(seed);
      }
    }
    // Lets the screen draw between phrases: each costs a key stretch.
    await new Promise((r) => setTimeout(r, 0));
  }
  return { ok, bad, unread };
}

/** A secret that is in the vault and not in the list, with the first address of it that is not listed either. */
type Unlisted = { walletId: string; address: Address; index: number | null };

/**
 * What the vault keeps and the list does not name (audit A4, C307). Not one whose removal was asked for and is still to
 * be done, nor a second copy of a phrase that is listed. `unread`: those the phone does not hand out now, which says
 * nothing of whether they are missing from the list (audit A4, J55).
 */
async function findUnlisted(session: VaultSession, state: AccountsState): Promise<{ found: Unlisted[]; unread: string[] }> {
  const known = new Set([...state.wallets.map((w) => w.id), ...(state.erase ?? [])]);
  const out: Unlisted[] = [];
  const unread: string[] = [];
  for (const walletId of (await vault.ids()).filter((id) => !known.has(id))) {
    const secret = await vault.getSecret(session, walletId).catch((e: unknown) => {
      if (e instanceof SecretUnread) unread.push(walletId);
      return null;
    });
    if (!secret) continue;
    const listed = (address: string) => state.accounts.find((a) => same(a.address, address));
    if (secret.kind === 'privateKey') {
      const key = hexToBytes(secret.hex);
      const address = getAddress(addressFromPrivateKey(key));
      wipe(key);
      if (!listed(address) && !out.some((u) => u.address === address)) out.push({ walletId, address, index: null });
      continue;
    }
    const seed = seedFromMnemonic(secret.words);
    try {
      for (let index = 0; ; index++) {
        const address = getAddress(deriveAddresses(seed, index, 1)[0].address);
        const there = listed(address);
        if (!there && !out.some((u) => u.address === address)) out.push({ walletId, address, index });
        if (!there || there.index !== null) break;
      }
    } finally {
      wipe(seed);
    }
  }
  return { found: out, unread };
}

/** The pauses before a secret that could not be read is asked for again (C254); a connect waits 5 s (addressCheck.settled). */
const ASK_AGAIN_MS = [300, 1000, 2500];

/** Checks every address not checked yet since the unlock, with this session; dropped if it is no longer the one open. */
async function checkAddresses(session: VaultSession, current: () => VaultSession | null, tries = 0): Promise<void> {
  if (session.locked) return;
  const known = addressCheck.get();
  const state = accountsStoreRW().get();
  const todo = state.accounts.filter((a) => !known.ok.has(a.id) && !known.bad.has(a.id));
  if (!todo.length) return;
  unlockMark('addresses-checking');
  const r = await deriveAgain(session, state, todo);
  unlockMark('addresses-checked');
  if (current() !== session || session.locked) return;
  addressCheck.mark(r.ok, r.bad);
  if (!r.unread.length) return;
  if (tries === ASK_AGAIN_MS.length) return addressCheck.markUnread(r.unread);
  await new Promise((done) => setTimeout(done, ASK_AGAIN_MS[tries]));
  return checkAddresses(session, current, tries + 1);
}

/**
 * Erases the secrets of the wallets the owner took off the list, and of no other: only an id the list itself says is to
 * be erased (AccountsState.erase), never one that is just not in it. One that could not be erased is tried again at the
 * next unlock (audit A4, C304).
 */
async function eraseSecrets(store: AccountsStore): Promise<void> {
  for (const id of store.get().erase ?? []) {
    try {
      if (store.get().wallets.some((w) => w.id === id)) continue;
      await vault.deleteSecret(id);
      store.update((s) => secretErased(s, id));
    } catch {
      // Still in `erase`.
    }
  }
}

/** The list as the screens see it: an address the vault did not give is left out, and is never in use. */
function withoutUnverified(state: AccountsState, bad: ReadonlySet<string>): AccountsState {
  if (!bad.size || !state.accounts.some((a) => bad.has(a.id))) return state;
  return {
    ...state,
    accounts: state.accounts.filter((a) => !bad.has(a.id)),
    activeId: state.activeId !== null && bad.has(state.activeId) ? null : state.activeId,
  };
}

const INSTALL_MARK = 'install.v1';
/** The mark's value once it is in install.db as well (store/db/installMark). */
const INSTALLED = '2';

/**
 * There was a wallet, and the phone cannot open it any more (audit A4-M9). 'key': the key its vault is encrypted with is
 * gone. 'vault': addresses are listed and there is no vault (the list is only ever saved after it). 'device': the data key
 * went with the phone's screen lock, and so did its spare (docs/DEVICE_LOCK.md 5.5).
 */
class VaultGone extends Error {
  constructor(readonly what: 'key' | 'vault' | 'device') {
    super('The vault cannot be opened any more.');
    this.name = 'VaultGone';
  }
}

/**
 * The vault (Keychain/Keystore) and the address list (app database) can
 * drift apart: on iOS the Keychain survives an uninstall but the database
 * does not. On the first start of an install, a vault left by an earlier
 * install is erased rather than unlocked into an empty wallet. Such a start is
 * one with neither of the install's two marks (audit A4-L27). (An address
 * list without a vault: see VaultGone.) Returns whether a vault exists, and
 * says it to `found` as soon as it is known; throws when the phone could not
 * say (audit A4-M9), or the data cannot be read (A4-L28).
 */
async function reconcile(found: (vault: boolean) => void): Promise<boolean> {
  const d = appDriver();
  let exists = await vault.exists().catch((e: unknown) => {
    throw isKeyMissing(e) ? new VaultGone('key') : e;
  });
  found(exists);
  // Without the database nothing is started, made or added: a wallet made then would have its key saved and nothing else,
  // and the next start would have erased it as an earlier install's (audits A4-L27, A4-L28). Not on the web build, whose
  // vault is in memory too.
  if (!driverPersists() && Platform.OS !== 'web') throw new DataUnreadable();
  const mark = driverPersists() ? d.get(INSTALL_MARK) : INSTALLED;
  if (!mark) {
    // Marked in the other file: ethpay.db was lost, and the vault is this install's.
    if (exists && installMarked()) throw new DataUnreadable();
    if (exists) await vault.destroy();
    // An AI key left in the Keychain by an earlier install goes too (the feature being on or off makes no difference).
    await forgetAiKeys().catch(() => {});
    // So do the owner's own endpoints (with their API keys) and the till keys of shops (development builds): on iOS
    // they outlive the app, and the new wallet would ask the earlier install's endpoint first (audit A2-L50).
    await forgetRpcKeys().catch(() => {});
    await forgetTillKeys().catch(() => {});
    // So do the key and the versions of its signed settings: else everything it had saved would look removed,
    // and a copy of its rows put back would pass (audit L33). What a failed removal leaves, loadIntegrityKey() at this
    // start does not use (A2-L54); this is forgetIntegrity()'s only caller.
    await forgetIntegrity();
    exists = false;
    d.set(INSTALL_MARK, '1');
  }
  // In the other file too, once ('1': in this one only, as before A4-L27).
  if (mark !== INSTALLED && markInstall()) d.set(INSTALL_MARK, INSTALLED);
  return exists;
}

/**
 * Starting over (audit A4, C392): the sites connected to the wallet that was let go, those that may notify with all they
 * have waiting, and what changed in it. Through their stores, so that what is in memory goes too; each on its own, and
 * nothing of it stops the start.
 */
function forgetSitesAndChanges(): void {
  for (const forget of [() => getSitesStore().update(() => []), () => activeNotice.answered(), () => void forbidAllSites().catch(() => {})]) {
    try {
      forget();
    } catch {
      // No free space: it stays.
    }
  }
}

const newId = () => bytesToHex(randomBytes(8));

/** The WalletProvider whose wallet was opened last: what is kept once for the whole app is its own (audit A4-I110). */
let openedBy: object | null = null;

/** The first setup began in this run of the app: a vault with nothing in it may be the one it is just making (C389). */
let setupBegan = false;

/** How long a confirmation lets the secret words be shown again (D48: 10 minutes), see hasWordsGrant. */
export const WORDS_GRANT_MS = 10 * 60 * 1000;

export function WalletProvider({ children }: { children: ReactNode }) {
  // The list is signed: it can be opened once the integrity key is loaded, a moment after start.
  const [listOpen, setListOpen] = useState(() => integrityLoaded());
  const store = listOpen ? accountsStoreRW() : NOT_LOADED;
  const saved = useSyncExternalStore(store.subscribe, store.get, store.get);
  const checked = useAddressCheck();
  const accounts = useMemo(() => withoutUnverified(saved, checked.bad), [saved, checked.bad]);
  const unverified = useMemo(() => saved.accounts.filter((a) => checked.bad.has(a.id)), [saved, checked.bad]);
  const savedActive = saved.activeId;
  const activeStatus: AddressStatus | 'none' = savedActive === null ? 'none' : checked.bad.has(savedActive) ? 'bad' : checked.ok.has(savedActive) ? 'ok' : checked.unread.has(savedActive) ? 'unread' : 'checking';
  const [status, setStatus] = useState<WalletStatus>('loading');
  const [mode, setMode] = useState<VaultMode | null>(null);
  const [startProblem, setStartProblem] = useState<StartProblem | null>(null);
  const goneRef = useRef<VaultGone | null>(null);
  const startingRef = useRef<Promise<void> | null>(null);
  const [lockReason, setLockReason] = useState<LockReason | null>(null);
  const [backupWalletId, setBackupWalletId] = useState<string | null>(null);
  const sessionRef = useRef<VaultSession | null>(null);
  // Unlocks the vault accepted that their screen has not committed yet (the PIN pad's done ring), and the count of
  // locks: a lock closes those, and an unlock started before a lock never opens the wallet (audit A2-L36).
  const openingRef = useRef(new Set<VaultSession>());
  const locksRef = useRef(0);
  /** Opened from the lock screen for resetPasscode alone; one of `openingRef`, so a lock closes it. */
  const heldRef = useRef<VaultSession | null>(null);
  /**
   * The phone's own prompts that EthPay asked for and that have no answer yet. On iOS such a prompt makes the app 'inactive',
   * which is no leaving: with auto-lock 「すぐ」, 'active' heard after the answer locked what the answer had just opened, again
   * and again (the review of 2026-12-26). Only that 'inactive' is passed over: 'background' is a leave as ever.
   */
  const promptsRef = useRef(new Set<object>());
  const asking = useCallback(async <T,>(ask: () => Promise<T>): Promise<T> => {
    const mine = {};
    promptsRef.current.add(mine);
    try {
      return await ask();
    } finally {
      promptsRef.current.delete(mine);
    }
  }, []);
  const pendingRef = useRef<Pending | null>(null);
  const [me] = useState(() => ({}));
  const goneFromScreen = useRef(false);
  // The status as of the last render, for the auto-lock's handler (D107), and whether the PIN was typed the second
  // time or finishSetup has begun: from then on a lock leads to the lock screen (audit A2-L36), not back to the
  // first-run screens.
  const statusRef = useRef<WalletStatus>('loading');
  const finishingRef = useRef(false);
  const [setupRound, setSetupRound] = useState(0);
  /** Whose words may be shown without asking, until when (monotonicNow), see hasWordsGrant. */
  const grantRef = useRef<{ walletId: string; boot: string; until: number } | null>(null);
  const grantWords = useCallback((walletId: string) => {
    const c = monotonicNow();
    grantRef.current = { walletId, boot: c.boot, until: c.ms + WORDS_GRANT_MS };
  }, []);

  // One start at a time; run again after one that failed (audit A4-M9). `letGo`: the owner starts over from a list of
  // addresses without a vault.
  const begin = useCallback((letGo: boolean): Promise<void> => {
    if (startingRef.current) return startingRef.current;
    // The keys are read only after the check for a left-over install: read beside it, a key that the check
    // is about to erase could still be taken into memory and be used until the app is closed. The same goes for
    // the versions of the signed settings (audit L33), and the owner's endpoints (A2-L50).
    let hasVault = false;
    const started = reconcile((v) => (hasVault = v)).then(async (found) => {
      let exists = found;
      // An address list without a vault is not cleared unasked: the phone lost the vault, and the owner is told (A4-M9).
      // Before anything is saved: where Android could not read the file of the secrets, the first save writes it anew
      // without them; left alone, the next start of the app may read it (audit A4, C274).
      const listed = walletsListed();
      if (!exists && !letGo && listed) throw new VaultGone('vault');
      // What the mode does not use, left by a change of it that was stopped or by a first setup that was: above all a spare
      // key beside a passcode (docs/DEVICE_LOCK.md 1.4, 3.3). Not waited for: it takes its turn after a write that goes on
      // (a screen made anew while the first wallet is being saved, C389), and nothing here reads what it takes away.
      void vault.tidy().catch(() => {});
      const opensWith = exists ? await vault.mode() : null;
      if (opensWith === 'device' && (await vault.deviceState()) === 'lost') throw new VaultGone('device');
      setMode(opensWith);
      const rpc = loadRpcKeys().catch(() => {});
      // Starting over, what the key does not vouch for goes before anything opens it (audit A4-J182).
      const anew = letGo && !exists;
      await loadIntegrityKey(anew);
      // Registers the added networks before anything reads the current one. Signed (D134): only now can it be opened.
      // The send history and the token list are opened here too: all are numbered at the first start, sent or added to or not, so that a
      // plain list put in later is never taken as the one from before signing (review of D134).
      getNetworkStore();
      getHistoryStore();
      getTokenStore();
      const list = openAccountsStore();
      if (anew) {
        await rpc;
        // Endpoints of added networks that went with their list just now (J182): nothing would show or remove them.
        for (const id of customRpcIds()) if (!getNetworkStore().get().some((n) => n.chainId === id)) dropCustomRpc(id);
        forgetSitesAndChanges();
        // Last: a start cut short before this asks again, and does the rest again (audit A4-J204).
        list.update(() => EMPTY);
      }
      // A first setup that failed on a full phone, and could not take its vault away either (audit A4, C389): no secret
      // in it (its name may be, J76) and no address listed. Only with both empty: with one of them the wallet stays as
      // it is (A4-L27, C307). Not removed: it is opened as it is, and nothing here stops the start.
      if (exists && !listed && !setupBegan && (await vault.isEmpty().catch(() => false))) {
        await vault.destroy().catch(() => {});
        exists = await vault.exists().catch(() => true);
      }
      setListOpen(true);
      if (AI_EXTENSIONS) await loadAiKeys().catch(() => {});
      await rpc;
      // Endpoints of added networks still in the database go to the Keychain, once (D134, auth-gates-rpc.md §7).
      await moveRpcUrls().catch(() => {});
      return exists;
    });
    const run = started
      .then(
        (exists) => {
          goneRef.current = null;
          setStartProblem(null);
          setStatus(exists ? 'locked' : 'new');
        },
        // Not 'new': a wallet that could not be read is not a phone without one (audit A4-M9).
        (e: unknown) => {
          // The key can also be found missing by the first thing saved here, with no vault to read. Not once a vault was
          // read at this start: its key was there a moment ago, and "missing" is then a Keystore that stopped (Android
          // 11 says the same of both; audit A4, J20).
          const gone = e instanceof VaultGone ? e : isKeyMissing(e) && !hasVault ? new VaultGone('key') : null;
          goneRef.current = gone;
          setStartProblem(gone ? (gone.what === 'device' ? 'lost' : gone.what === 'vault' && Platform.OS === 'ios' ? 'moved' : 'gone') : isStorageFull(e) ? 'full' : e instanceof DataUnreadable ? (hasVault ? 'data' : 'no-data') : 'unread');
          setStatus('unreadable');
        },
      )
      .finally(() => {
        startingRef.current = null;
      });
    startingRef.current = run;
    return run;
  }, []);
  const start = useCallback(() => begin(false), [begin]);
  useEffect(() => {
    // The owner's AI keys (AI拡張) are only read when that feature is switched on. Switched off, keys left by an
    // earlier build are removed (not waited for: it has no part in starting the wallet).
    if (!AI_EXTENSIONS) void forgetAiKeys();
    void start();
  }, [start]);
  // Started by the system while the phone was locked, or as its key store was starting again: tried again as the owner
  // opens the app.
  useEffect(() => {
    if (startProblem !== 'unread') return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void start();
    });
    return () => sub.remove();
  }, [startProblem, start]);
  const overRef = useRef<Promise<void> | null>(null);
  const startOver = useCallback((): Promise<void> => {
    // Once at a time: pressed again as the sheet goes away, the second run erased the install's mark that the first had
    // just set anew, and the wallet made then could not be opened at the next start (audit A4-J250).
    if (overRef.current) return overRef.current;
    const over = async () => {
      const gone = goneRef.current;
      if (!gone) return;
      // Without the vault, its list goes. That the key of the other items is lost too only shows as something is saved.
      if (gone.what === 'vault') await begin(true);
      const still = goneRef.current;
      if (still === null || still.what === 'vault') return;
      // Nothing saved with the lost key can be opened or checked again: all of it goes, as at a new install (reconcile).
      await vault.forget();
      forgetSitesAndChanges();
      appDriver().delete(INSTALL_MARK);
      await begin(false);
    };
    const run = over().finally(() => {
      overRef.current = null;
    });
    overRef.current = run;
    return run;
  }, [begin]);

  const lockFor = useCallback((reason: LockReason | null) => {
    const wasOpen = sessionRef.current !== null || openingRef.current.size > 0;
    // Also with nothing open: the app can leave while the PIN is checked or its ring plays (audit A2-L36).
    locksRef.current += 1;
    openingRef.current.forEach((s) => s.lock());
    openingRef.current.clear();
    heldRef.current = null;
    sessionRef.current?.lock();
    sessionRef.current = null;
    // Left standing over the lock screen, it kept the next unlock from being drawn at once: a lock in that moment found
    // the PIN pad waiting for a screen that never came (audit A4-I111).
    openingCover.drop();
    markUnlocked(null);
    // The next unlock derives the addresses again.
    addressCheck.reset();
    // After any lock, showing the words asks for the PIN again (R2-M1, M2), and so does any protected change. But a
    // Face ID / fingerprint yes for showing the words that is heard after the lock still grants the 10-minute leave, as
    // before A2-L17: after the next unlock, without leaving the app, the words then show without asking until the 10
    // minutes end. Leaving the app, another lock or the backup marked done clears it.
    grantRef.current = null;
    clearGrants();
    // A run of an extension is put aside and what its screens gathered is forgotten (audit R2-L13); every open
    // パスワード認証 sheet is answered no (audit A2-L17).
    tellLocked();
    // At the first run there is no key to drop: the wallet being set up (the words made or typed, the key read) is
    // let go instead, and the first-run screens start over (D107, D51; audit A2-L13). Not once the owner has typed
    // the PIN the second time: the vault is made with it, and the lock screen follows (A2-L36).
    if (statusRef.current === 'new' && !finishingRef.current) {
      pendingRef.current = null;
      setSetupRound((n) => n + 1);
    }
    if (wasOpen) setLockReason(reason);
    setStatus((s) => (s === 'unlocked' ? 'locked' : s));
  }, []);
  const lock = useCallback(() => lockFor(null), [lockFor]);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Auto-lock after the chosen time away (0 = as soon as it leaves), measured on the clock nobody can set: setting
  // the phone's clock back or forward neither keeps the wallet open nor shortens the time (audit M1). When the
  // time cannot be told, it locks.
  useEffect(() => {
    let left: Stamp | 'unknown' | null = null;
    // While there is no wallet yet, a first setup is let go after the time of a new phone (D107), whatever is saved: the
    // owner cannot change it before there is a wallet, and one that fails its check reads as 「すぐ」. A phone call, or
    // Google's own sheet, then took every word that was typed (audit A4-J181).
    const limitMs = () => (statusRef.current === 'new' ? defaultSettings.autoLockSeconds : autoLockSeconds()) * 1000;
    // The time away counts from the moment the app left as the native module took it, when that is earlier than this
    // handler: a site keeping the JS thread busy as the owner leaves no longer adds that time (audit A2-L58). A record
    // counts once, and not if it was there at the last return, is from another start, or is later than now.
    let seen = lastLeave()?.n;
    const leftAt = (now: Stamp | null): Stamp | 'unknown' => {
      if (!now) return 'unknown';
      const l = lastLeave();
      if (!l || l.n === seen) return now;
      seen = l.n;
      return l.boot === now.boot && l.ms <= now.ms ? { wall: l.wall, boot: l.boot, ms: l.ms } : now;
    };
    // Back in view: whether the time away locks.
    const back = () => {
      // A record written after the handler below (the hook ran late) never counts for a later leave (audit A2-L58).
      seen = lastLeave()?.n ?? seen;
      if (!left) return;
      const from = left;
      left = null;
      const now = safeClockNow();
      if (from === 'unknown' || !now) return lockFor(null);
      const g = gap(from, now);
      // Set while away. Without the native clock (a build without it), sleep looks the same: it locks, unexplained.
      if (g.moved) return lockFor(clockIsStrong || now.wall < from.wall ? 'clock' : null);
      if (g.ms >= limitMs()) lockFor(null);
    };
    // Made while the app is in view (Android drew the screen anew): the one before may have heard it leave only.
    if (AppState.currentState === 'active') tellBack();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background' || next === 'inactive') {
        // Left the app: the words are asked for again (a moment of 'inactive', a system prompt, keeps them), and
        // the leave for a protected change is gone.
        if (next === 'background') {
          grantRef.current = null;
          clearGrants();
          tellAway();
          // No prompt outlives this: an 'inactive' from here on is the owner's.
          promptsRef.current.clear();
        }
        // The app's own prompt over it, and nobody left (see promptsRef).
        if (next === 'inactive' && promptsRef.current.size > 0) return;
        if (!left) left = leftAt(safeClockNow());
        // "Immediately": the keys leave memory as the app goes, not when it comes back. Only on 'background':
        // 'inactive' is also a Face ID prompt or the notification shade (iOS).
        if (next === 'background' && limitMs() === 0) lockFor(null);
        return;
      }
      if (next !== 'active') return;
      back();
      // Only now may what waits go on: locked, nothing of it does (audit C264).
      tellBack();
    });
    // Set while the app is open (beside the settings app in split screen): measured from the unlock (M3).
    const off = onClockSet(() => {
      if (sessionRef.current && !trustedNow()) lockFor('clock');
    });
    return () => {
      sub.remove();
      off();
    };
  }, [lockFor]);

  // Android makes the screen anew when the font size, the display size or the language is changed: a new provider starts
  // locked, and this one takes its keys with it (audit A4-I110). It may end after the new one has started, and even
  // opened (A2-L48), so what is kept once for the whole app is only put back while it is still this one's. Not told as
  // a lock (tellLocked): a site's transaction that waits is asked about in the new screen (D121).
  useEffect(() => {
    goneFromScreen.current = false;
    const opening = openingRef.current;
    return () => {
      goneFromScreen.current = true;
      opening.forEach((s) => s.lock());
      opening.clear();
      sessionRef.current?.lock();
      sessionRef.current = null;
      pendingRef.current = null;
      grantRef.current = null;
      if (openedBy !== me) return;
      openedBy = null;
      markUnlocked(null);
      addressCheck.reset();
      clearGrants();
    };
  }, [me]);

  // In the vault and not in the list (audit A4, C307), looked for after each unlock.
  const [unlisted, setUnlisted] = useState<Unlisted[]>([]);
  const lookForUnlisted = useCallback(
    async (session: VaultSession) => {
      const looked = await findUnlisted(session, store.get()).catch(() => null);
      if (!looked || sessionRef.current !== session) return;
      // What was said before and cannot be read now is still said (audit A4, J55).
      setUnlisted((said) => [...looked.found, ...said.filter((u) => looked.unread.includes(u.walletId))]);
    },
    [store],
  );

  // Adds a wallet while unlocked. The callers check the leave for it first (authGate, 'wallet.add').
  const addWalletUnchecked = useCallback(
    async (p: Pending) => {
      const session = sessionRef.current;
      if (!session || session.locked) throw new Error('Locked.');
      const walletId = newId();
      const hex = p.kind === 'privateKey' ? p.hex.replace(/^0x/i, '').toLowerCase() : '';
      const secret: Secret = p.kind === 'mnemonic' ? { kind: 'mnemonic', words: p.words } : { kind: 'privateKey', hex };
      // The address listed for a key is the one the key gives (audit L31).
      if (p.kind === 'privateKey') {
        const key = hexToBytes(hex);
        const given = addressFromPrivateKey(key);
        wipe(key);
        if (!same(given, p.address)) throw new Error('Address does not match its key.');
      }
      // Check the address list first so a duplicate never leaves an orphan secret behind.
      const next =
        p.kind === 'mnemonic'
          ? addMnemonicWallet(store.get(), { walletId, backup: p.backup, picks: p.picks, now: Date.now(), newId })
          : addPrivateKeyWallet(store.get(), { walletId, address: p.address, now: Date.now(), newId });
      const before = store.get().activeId;
      try {
        await vault.putSecret(session, walletId, secret);
        store.update(() => next);
      } catch (e) {
        // Not in the list: its secret does not stay without it (audit A4-L27), nor what Android keeps in memory of one it
        // could not write (C390).
        await vault.deleteSecret(walletId).catch(() => {});
        throw e;
      }
      // Told after the next unlock, with how it came in (audit R2-L8).
      const added = next.wallets.find((w) => w.id === walletId);
      const first = next.accounts.find((a) => a.walletId === walletId);
      if (added && first) activeNotice.note({ kind: 'added', how: originOf(added), name: first.name, address: first.address });
      const now = next.accounts.find((a) => a.id === next.activeId);
      if (before !== null && now && next.activeId !== before) activeNotice.note({ kind: 'active', name: now.name, address: now.address });
      void checkAddresses(session, () => sessionRef.current);
      // It may be one the notice on Home speaks of (audit A4-J42).
      void lookForUnlisted(session);
      // No leave to see its words here: its backup asks for the PIN (M2).
      if (p.kind === 'mnemonic' && p.backup === 'none') setBackupWalletId(walletId);
    },
    [store, lookForUnlisted],
  );

  const unlocked = useCallback((s: VaultSession) => {
    sessionRef.current?.lock();
    sessionRef.current = s;
    openedBy = me;
    // At once, not in an effect: a screen that asks in its first effect after the unlock is not refused (audit A2-L17).
    tellOpened();
    markUnlocked(safeClockNow());
    // Every address in the list is derived again from the vault before it is shown to be paid to (audit L31).
    addressCheck.reset();
    void checkAddresses(s, () => sessionRef.current);
    void eraseSecrets(store);
    void lookForUnlisted(s);
    setLockReason(null);
    setStatus('unlocked');
    unlockMark('opened');
    // The address in use changed since the last unlock: the home screen says so once (audit R2-M3).
    activeNotice.raise();
  }, [me, store, lookForUnlisted]);

  // The commit of an unlock the vault accepted, for when its screen has played its done ring (audit A2-L36). If the
  // wallet locked since `since` (the app left meanwhile and the auto-lock locked it), the key goes and nothing opens:
  // the lock screen starts over, and a first run, whose vault now exists, goes to it. Returns whether it opened.
  const openLater = useCallback(
    (s: VaultSession, since: number) => {
      // Locked while the vault was checking: the key goes now, not after the ring. So it does when this screen has gone.
      if (locksRef.current !== since || goneFromScreen.current) s.lock();
      else openingRef.current.add(s);
      return () => {
        openingRef.current.delete(s);
        if (locksRef.current !== since || s.locked) {
          s.lock();
          setStatus((st) => (st === 'new' ? 'locked' : st));
          return false;
        }
        unlocked(s);
        return true;
      };
    },
    [unlocked],
  );

  const biometricSupport = useCallback(async (): Promise<'ok' | BiometricProblem> => {
    try {
      if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return 'none';
      if (Platform.OS !== 'android') return 'ok';
      // Keystore keys that need the user (SecureStore requireAuthentication)
      // only accept Class 3 biometrics; most phones' camera face unlock is weaker.
      const level = await LocalAuthentication.getEnrolledLevelAsync();
      if (level === LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG) return 'ok';
      return level === LocalAuthentication.SecurityLevel.BIOMETRIC_WEAK ? 'weak' : 'none';
    } catch {
      return 'none';
    }
  }, []);
  const canUseBiometrics = useCallback(async () => (await biometricSupport()) === 'ok', [biometricSupport]);

  /**
   * The phone deleted the key behind its lock (docs/DEVICE_LOCK.md 1.4). With a screen lock again, a new key is put behind
   * it and opened, which asks; the caller has the session then. Without one, a passcode is needed.
   */
  const keyGone = useCallback(async (prompt: string): Promise<VaultSession | DeviceRefusal> => {
    const state = await vault.deviceState();
    if (state === 'toDevice')
      return asking(() => vault.recoverToDevice(prompt)).catch((e: unknown) => {
        if (isStorageFull(e)) return 'full';
        const places = secureStorage.places;
        return places?.closed(e) || places?.notPassed?.(e) ? 'cancelled' : 'again';
      });
    return state === 'toApp' ? 'passcode' : state === 'lost' ? 'lost' : 'again';
  }, [asking]);

  /** Mode 'device', and the phone has lost its screen lock: nothing left to ask the owner with. */
  const nothingToAsk = useCallback(async (): Promise<boolean> => {
    const state = await vault.deviceState();
    return state === 'toApp' || state === 'lost' || screenLock() === 'none';
  }, []);

  /** Keeps a session opened from the lock screen until its new passcode is set, or a lock closes it. */
  const hold = useCallback((s: VaultSession): boolean => {
    heldRef.current?.lock();
    heldRef.current = null;
    if (goneFromScreen.current || sessionRef.current) {
      s.lock();
      return false;
    }
    openingRef.current.add(s);
    heldRef.current = s;
    return true;
  }, []);

  /** What the setting of Face ID / the fingerprint beside a passcode says; the vault itself knows whether there is a key. */
  const sayBiometrics = (on: boolean) => {
    try {
      getSettingsStore().set('biometrics', on);
      bioNotice.over();
    } catch {
      // No free space (audit A4, C391): the vault itself says whether there is a key behind the prompt.
    }
  };

  const value: Ctx = useMemo<Ctx>(
    () => ({
      status,
      mode,
      startProblem,
      retryStart: start,
      startOver,
      accounts,
      unverified,
      unlisted: unlisted.length,
      addressStatus: (id) => addressCheck.status(id),
      activeStatus,
      backupWalletId,
      startNewWallet() {
        const words = generateMnemonic(12);
        const seed = seedFromMnemonic(words);
        const [first] = deriveAddresses(seed, 0, 1);
        wipe(seed);
        pendingRef.current = { kind: 'mnemonic', words, backup: 'none', picks: [{ index: 0, address: first.address }] };
      },
      startImport(p) {
        pendingRef.current = p;
      },
      hasPending: () => pendingRef.current !== null,
      setupRound,
      confirmingSetup(on, since) {
        finishingRef.current = on;
        if (!on && since !== undefined && since !== locksRef.current && statusRef.current === 'new') {
          pendingRef.current = null;
          setSetupRound((n) => n + 1);
        }
        return locksRef.current;
      },
      async addWallet(p) {
        consume('wallet.add');
        return addWalletUnchecked(p);
      },
      async createAnotherWallet() {
        consume('wallet.add');
        const words = generateMnemonic(12);
        const seed = seedFromMnemonic(words);
        const [first] = deriveAddresses(seed, 0, 1);
        wipe(seed);
        await addWalletUnchecked({ kind: 'mnemonic', words, backup: 'none', picks: [{ index: 0, address: first.address }] });
      },
      async listAgain() {
        consume('wallet.add');
        const session = sessionRef.current;
        if (!session || session.locked) throw new Error('Locked.');
        // Looked for anew: since the unlock the owner may have added one of them by hand (audit A4-J42).
        const { found, unread } = await findUnlisted(session, store.get());
        if (sessionRef.current !== session || session.locked) throw new Error('Locked.');
        const now = Date.now();
        store.update((s) =>
          found
            .filter((u) => !s.wallets.some((w) => w.id === u.walletId) && !s.accounts.some((a) => same(a.address, u.address)))
            .reduce((l, u) => {
              if (u.index === null) return addPrivateKeyWallet(l, { walletId: u.walletId, address: u.address, now, newId });
              // Whether it was ever backed up is not known: asked for, as for a new one. Nor where the words came from:
              // never said to be made here, for then nobody else could know them (audit A4-J43).
              const next = addMnemonicWallet(l, { walletId: u.walletId, backup: 'none', picks: [{ index: u.index, address: u.address }], now, newId });
              return { ...next, wallets: next.wallets.map((w) => (w.id === u.walletId ? { ...w, origin: 'words' as const } : w)) };
            }, s),
        );
        void checkAddresses(session, () => sessionRef.current);
        // Not done while one of them could not be read: the notice stays, and it can be tried again (audit A4, J55).
        if (unread.length) throw new SecretUnread(unread);
        setUnlisted([]);
      },
      setActiveAccount(id) {
        const session = sessionRef.current;
        if (!session || session.locked) throw new Error('Locked.');
        const before = store.get().activeId;
        const next = store.update((s) => setActive(s, id));
        // Told once after the next unlock (audit R2-M3).
        const now = next.accounts.find((a) => a.id === id);
        if (before !== null && before !== id && now) activeNotice.note({ kind: 'active', name: now.name, address: now.address });
      },
      async removeAccount(id) {
        consume('account.remove');
        const session = sessionRef.current;
        if (!session || session.locked) throw new Error('Locked.');
        const before = store.get();
        const target = before.accounts.find((a) => a.id === id);
        if (!target) throw new Error('No such address.');
        const r = dropAccount(before, id);
        // One address the vault gives stays (or one not checked yet, a moment after the unlock).
        const left = r.state.accounts.filter((a) => addressCheck.status(a.id) !== 'bad');
        if (!left.length) throw new LastAddress();
        const usedNext = before.activeId === id ? (left.find((a) => addressCheck.status(a.id) === 'ok') ?? left[0]) : null;
        store.update(() => (usedNext ? { ...r.state, activeId: usedNext.id } : r.state));
        // The list first: an address without its secret is worse than a secret left behind, which goes at the next unlock.
        if (r.removedWalletId) {
          await eraseSecrets(store);
          setBackupWalletId((w) => (w === r.removedWalletId ? null : w));
        }
        // The sites it was given to are no longer connected to it.
        getSitesStore().update((l) => (l.some((x) => same(x.address, target.address)) ? l.filter((x) => !same(x.address, target.address)) : l));
        activeNotice.note({ kind: 'removed', name: target.name, address: target.address });
        if (usedNext) activeNotice.note({ kind: 'active', name: usedNext.name, address: usedNext.address });
      },
      async repairAccount(id) {
        consume('account.repair');
        const session = sessionRef.current;
        if (!session || session.locked) throw new Error('Locked.');
        const before = store.get();
        const target = before.accounts.find((a) => a.id === id);
        if (!target || addressCheck.status(id) !== 'bad') throw new Error('Not an address that failed its check.');
        let fix: { address: Address; index: number | null } | null = null;
        if (before.wallets.some((w) => w.id === target.walletId)) {
          // A secret that cannot be read stops here (nothing changes): only a wallet missing from the list lets the entry go.
          const secret = await vault.getSecret(session, target.walletId);
          if (secret.kind === 'privateKey') {
            const key = hexToBytes(secret.hex);
            try {
              fix = { address: getAddress(addressFromPrivateKey(key)), index: null };
            } finally {
              wipe(key);
            }
          } else {
            const others = new Set(usedIndexes({ ...before, accounts: before.accounts.filter((a) => a.id !== id) }, target.walletId));
            let index = target.index !== null && Number.isSafeInteger(target.index) && target.index >= 0 && target.index < 0x80000000 && !others.has(target.index) ? target.index : 0;
            if (index !== target.index) while (others.has(index)) index++;
            const seed = seedFromMnemonic(secret.words);
            try {
              fix = { address: getAddress(deriveAddresses(seed, index, 1)[0].address), index };
            } finally {
              wipe(seed);
            }
          }
        }
        const r = putRight(before, id, fix);
        // The address in use is never one that failed its check.
        const active = r.state.activeId;
        const usable = (a: Account) => a.id === id || addressCheck.status(a.id) !== 'bad';
        const activeId = active !== null && r.state.accounts.some((a) => a.id === active && usable(a)) ? active : (r.state.accounts.find(usable)?.id ?? null);
        store.update(() => ({ ...r.state, activeId }));
        addressCheck.forget([id]);
        // The sites given the address that was put there are no longer connected to it. The same address: they are.
        if (!fix || !same(fix.address, target.address)) getSitesStore().update((l) => (l.some((x) => same(x.address, target.address)) ? l.filter((x) => !same(x.address, target.address)) : l));
        if (r.outcome === 'removed') activeNotice.note({ kind: 'removed', name: target.name, address: target.address });
        void checkAddresses(session, () => sessionRef.current);
        return r.outcome;
      },
      editAccount(id, patch) {
        consume('account.edit');
        store.update((s) => updateAccount(s, id, patch));
      },
      async addAddress(walletId) {
        const session = sessionRef.current;
        if (!session || session.locked) throw new Error('Locked.');
        const secret = await vault.getSecret(session, walletId);
        if (secret.kind !== 'mnemonic') throw new Error('Not a phrase wallet.');
        const used = new Set(usedIndexes(store.get(), walletId));
        const listed = new Set(store.get().accounts.map((a) => a.address));
        const seed = seedFromMnemonic(secret.words);
        let index = 0;
        let address: Address;
        // A number whose address is listed already, under another card of the same words or as a key, is passed over: it
        // was refused, each time ＋ was pressed (C293).
        for (; ; index++) {
          if (used.has(index)) continue;
          address = deriveAddresses(seed, index, 1)[0].address;
          if (!listed.has(address)) break;
        }
        wipe(seed);
        store.update((s) => addAccount(s, { walletId, index, address, newId, now: Date.now() }));
        void checkAddresses(session, () => sessionRef.current);
      },
      async phraseElsewhere(walletId) {
        const session = sessionRef.current;
        if (!session || session.locked) return false;
        const wordsOf = async (id: string) => {
          const secret = await vault.getSecret(session, id).catch(() => null);
          return secret?.kind === 'mnemonic' ? normalizeMnemonic(secret.words) : null;
        };
        const words = await wordsOf(walletId);
        if (words === null) return false;
        for (const w of store.get().wallets) if (w.id !== walletId && w.kind === 'mnemonic' && (await wordsOf(w.id)) === words) return true;
        return false;
      },
      startBackup(walletId) {
        setBackupWalletId(walletId);
      },
      async finishSetup(pin, since = locksRef.current) {
        const p = pendingRef.current;
        if (!p) throw new Error('Nothing to set up.');
        // A lock from here on keeps what is being saved and leads to the lock screen (A2-L36), not to a new start (D107).
        finishingRef.current = true;
        // Not saved after all: the D107 rule is back, and a lock that came while it was being saved (and kept it for
        // the lock screen) starts the first run over now, as it would have (review of D107).
        const notSaved = () => {
          finishingRef.current = false;
          if (since !== locksRef.current) {
            pendingRef.current = null;
            setSetupRound((n) => n + 1);
          }
        };
        setupBegan = true;
        let session: VaultSession | null;
        try {
          session = (await vault.exists()) ? null : pin === null ? await vault.createWithDevice() : await vault.create(pin);
        } catch (e) {
          notSaved();
          throw e;
        }
        if (!session) {
          notSaved();
          throw new Error('A wallet already exists.');
        }
        const walletId = newId();
        const secret: Secret = p.kind === 'mnemonic' ? { kind: 'mnemonic', words: p.words } : { kind: 'privateKey', hex: p.hex };
        try {
          await vault.putSecret(session, walletId, secret);
          store.update((s) =>
            p.kind === 'mnemonic'
              ? addMnemonicWallet(s, { walletId, backup: p.backup, picks: p.picks, now: Date.now(), newId })
              : addPrivateKeyWallet(s, { walletId, address: p.address, now: Date.now(), newId }),
          );
        } catch (e) {
          // Not saved (no free space: D110, audit A2-L37; the list neither: A4-L27, A4-I68): no vault left behind without
          // its wallet, in memory or in the file, so that a retry sets the PIN again instead of finding "a wallet
          // already exists".
          session.lock();
          await vault.deleteSecret(walletId).catch(() => {});
          await vault.destroy().catch(() => {});
          notSaved();
          throw e;
        }
        pendingRef.current = null;
        setMode(pin === null ? 'device' : 'app');
        if (pin !== null && getSettingsStore().get('biometrics') && (await canUseBiometrics())) {
          // Asked for once the app is back in front: from the background the prompt never comes, nor any answer.
          await whenNotInBackground();
          try {
            await asking(() => vault.enableBiometrics(session, t('EthPay のロック解除に使います')));
          } catch {
            try {
              getSettingsStore().set('biometrics', false);
            } catch {
              // No free space (audit A4, C391): the wallet is saved, and that is no reason to say it is not. The lock
              // screen finds no key behind the prompt, and asks for the PIN.
            }
          }
        }
        const needsBackup = p.kind === 'mnemonic' && p.backup === 'none';
        setBackupWalletId(needsBackup ? walletId : null);
        // Made just now: the backup that follows shows the words without asking (again). Not after a lock since: it opens
        // from the lock screen, and the words ask too (audit A2-L36).
        if (needsBackup && locksRef.current === since) grantWords(walletId);
        else grantRef.current = null;
        return { needsBackup, commit: openLater(session, since) };
      },
      unlockWithPin: async (pin, since = locksRef.current) => {
        const r = await vault.unlockWithPin(pin, unlockMark);
        return r.ok ? { ok: true, commit: openLater(r.session, since) } : r;
      },
      async unlockWithBiometrics() {
        if (!getSettingsStore().get('biometrics')) return { ok: false };
        // From the background the prompt never comes, nor any answer, and every later one failed (audit A4-L36). With
        // auto-lock 「すぐ」 the lock screen is drawn there. Not once the wallet was opened meanwhile; a lock while it
        // waited (「すぐ」 locks again on the way back) leaves the same lock screen, and the question is still its own.
        await whenNotInBackground();
        // Nor for a screen that Android made anew meanwhile: the new one asks, and only one question can stand (J12).
        if (sessionRef.current || goneFromScreen.current) return { ok: false };
        const r = await asking(() => vault.unlockWithBiometrics(t('EthPay のロックを解除')));
        // Counted from the answer, not from the prompt (which can itself make the app 'inactive' on iOS): the lock
        // screen commits it at once (audit A2-L36).
        if (r.ok) return { ok: true, commit: openLater(r.session, locksRef.current) };
        biometricsLost(r.reason);
        return { ok: false };
      },
      async unlockWithDevice() {
        // As above, for the phone's own prompt.
        await whenNotInBackground();
        if (sessionRef.current || goneFromScreen.current) return { ok: false, reason: 'cancelled' };
        const prompt = t('EthPay のロックを解除');
        const r = await asking(() => vault.unlockWithDevice(prompt));
        const opened = r.ok ? r.session : r.reason === 'gone' ? await keyGone(prompt) : r.reason === 'off' ? 'unread' : r.reason;
        if (typeof opened !== 'string') return { ok: true, commit: openLater(opened, locksRef.current) };
        if (opened === 'lost') {
          goneRef.current = new VaultGone('device');
          setStartProblem('lost');
          setStatus('unreadable');
        }
        return { ok: false, reason: opened };
      },
      async openStuck() {
        await whenNotInBackground();
        const s = await asking(() => vault.openStuck(t('EthPay のロックを解除'))).catch(() => null);
        return s !== null && hold(s);
      },
      async openForgotten() {
        await whenNotInBackground();
        const r = await asking(() => vault.unlockWithBiometrics(t('パスコードを決め直します。')));
        if (r.ok) return hold(r.session);
        biometricsLost(r.reason);
        return false;
      },
      async resetPasscode(pin, since = locksRef.current) {
        const held = heldRef.current;
        let session = held;
        if (!held) session = await vault.recoverToApp(pin);
        else if ((await vault.mode()) === 'device') await vault.enableAppPasscode(held, pin);
        else await vault.changePin(held, pin);
        // The phone's lock was not to be relied on: nothing more is put behind it unasked.
        if (mode === 'device') sayBiometrics(false);
        setMode('app');
        heldRef.current = null;
        return { commit: openLater(session!, since) };
      },
      async passcodeOn(pin) {
        const s = sessionRef.current;
        if (!s || s.locked) throw new Error('Locked.');
        if (!(await nothingToAsk())) consumePasscode('passcode.on');
        await vault.enableAppPasscode(s, pin);
        setMode('app');
        let on = false;
        if (await canUseBiometrics()) {
          await whenNotInBackground();
          // Not kept, or cancelled: the passcode opens EthPay, and Settings can turn it on.
          on = await asking(() => vault.enableBiometrics(s, t('EthPay のロック解除に使います'))).then(
            () => true,
            () => false,
          );
        }
        sayBiometrics(on);
      },
      async passcodeOff() {
        const s = sessionRef.current;
        if (!s || s.locked) throw new Error('Locked.');
        if (!phoneKeepsKey()) return 'nolock';
        // The prompt below may take the phone's passcode, which such a service would learn (docs/DEVICE_LOCK.md 4.2).
        if (a11yGuard.strict()) return 'strict';
        consumePasscode('passcode.off');
        try {
          await whenNotInBackground();
          // The vault throws for a wallet that a lock closed, now or during the prompt.
          await asking(() => vault.disableAppPasscode(s, t('EthPay のロック解除に使います')));
          setMode('device');
          // For the next time a passcode is turned on; and nothing of the old one is left to say.
          sayBiometrics(true);
          weakPinNotice.drop();
          return 'ok';
        } catch {
          return 'failed';
        }
      },
      async needsPasscode() {
        return mode === 'device' && (await nothingToAsk());
      },
      biometricsOn: () => getSettingsStore().get('biometrics'),
      lockCount: () => locksRef.current,
      async setBiometrics(on, pin) {
        if (on) {
          const support = await biometricSupport();
          if (support !== 'ok') return support;
        }
        // The PIN, counted like any other try; the key is written with the session it opens, then that is closed.
        const at = locksRef.current;
        const r = await vault.unlockWithPin(pin);
        if (!r.ok) return { reason: r.reason, waitMs: r.waitMs };
        // A lock closes it too, while it waits for the app to be back in front (audit A4-I109).
        if (at !== locksRef.current || goneFromScreen.current) r.session.lock();
        else openingRef.current.add(r.session);
        try {
          if (!on) {
            await vault.disableBiometrics().catch(() => {});
            getSettingsStore().set('biometrics', false);
            return 'ok';
          }
          await whenNotInBackground();
          // Locked meanwhile: nothing is asked over the lock screen, and the switch stays off.
          if (r.session.locked) return 'failed';
          await asking(() => vault.enableBiometrics(r.session, t('EthPay のロック解除に使います')));
          getSettingsStore().set('biometrics', true);
          bioNotice.over();
          return 'ok';
        } catch {
          return 'failed';
        } finally {
          openingRef.current.delete(r.session);
          r.session.lock();
        }
      },
      biometricSupport,
      async biometricLabel() {
        const types = await LocalAuthentication.supportedAuthenticationTypesAsync().catch((): LocalAuthentication.AuthenticationType[] => []);
        const T = LocalAuthentication.AuthenticationType;
        // On Android a strong biometric is almost always the fingerprint, even
        // when a (weak) face unlock is also set up.
        if (Platform.OS === 'android') return types.includes(T.FINGERPRINT) ? t('指紋認証') : t('顔認証');
        return types.includes(T.FACIAL_RECOGNITION) ? 'Face ID' : 'Touch ID';
      },
      lockReason,
      lock,
      hasWordsGrant(walletId) {
        const g = grantRef.current;
        if (!g || g.walletId !== walletId) return false;
        const c = monotonicNow();
        return g.boot === c.boot && c.ms < g.until;
      },
      grantWords,
      async readWords(walletId) {
        const s = sessionRef.current;
        if (!s || s.locked) throw new Error('Locked.');
        const secret = await vault.getSecret(s, walletId);
        if (secret.kind !== 'mnemonic') throw new Error('Not a phrase wallet.');
        return secret.words.split(' ');
      },
      async confirmWithBiometrics(prompt) {
        if (!getSettingsStore().get('biometrics')) return false;
        // As above. Locked while it waited: the answer is no, and nothing is asked over the lock screen.
        const at = locksRef.current;
        await whenNotInBackground();
        if (at !== locksRef.current || goneFromScreen.current) return false;
        const r = await asking(() => vault.unlockWithBiometrics(prompt));
        if (r.ok) {
          r.session.lock();
          return true;
        }
        biometricsLost(r.reason);
        return false;
      },
      async confirmWithDevice(prompt, opts) {
        const at = locksRef.current;
        await whenNotInBackground();
        if (at !== locksRef.current || goneFromScreen.current) return 'no';
        const r = await asking(() => vault.unlockWithDevice(prompt, opts));
        // The strict guard's question is never put to the phone's passcode, which a new key would ask for.
        if (!r.ok && r.reason === 'gone' && opts?.biometricOnly) {
          const state = await vault.deviceState();
          return state === 'toDevice' ? 'strict' : state === 'toApp' || state === 'lost' ? 'gone' : 'failed';
        }
        const opened = r.ok ? r.session : r.reason === 'gone' ? await keyGone(prompt) : r.reason;
        if (typeof opened !== 'string') {
          opened.lock();
          return 'yes';
        }
        return opened === 'cancelled' ? 'no' : opened === 'passcode' || opened === 'lost' ? 'gone' : opened === 'full' ? 'full' : 'failed';
      },
      async changePin(newPin) {
        const s = sessionRef.current;
        if (!s || s.locked) throw new Error('Locked.');
        consumePasscode('passcode.change');
        await vault.changePin(s, newPin);
      },
      async checkPin(pin) {
        const r = await vault.unlockWithPin(pin);
        if (!r.ok) return r;
        r.session.lock();
        return { ok: true };
      },
      async withSigningKey(accountId, fn) {
        const s = sessionRef.current;
        if (!s || s.locked) throw new Error('Locked.');
        const account = store.get().accounts.find((a) => a.id === accountId);
        if (!account) throw new Error('Unknown address.');
        if (addressCheck.status(accountId) === 'bad') throw new Error('Address not given by the vault.');
        const secret = await vault.getSecret(s, account.walletId);
        let key: Uint8Array;
        if (secret.kind === 'mnemonic') {
          if (account.index === null) throw new Error('Address has no index.');
          const seed = seedFromMnemonic(secret.words);
          try {
            key = derivePrivateKey(seed, account.index);
          } finally {
            wipe(seed);
          }
        } else {
          key = hexToBytes(secret.hex);
        }
        try {
          // Never signs for an address its key does not give (audit L31): the list is not what decides.
          if (addressFromPrivateKey(key) !== getAddress(account.address)) throw new Error('Address does not match its key.');
          return await fn(`0x${bytesToHex(key)}`);
        } finally {
          wipe(key);
        }
      },
      markBackedUp(walletId, how) {
        store.update((s) => setBackup(s, walletId, how));
        setBackupWalletId((id) => (id === walletId ? null : id));
        // Backed up: showing the words asks for the PIN again (R2-M1).
        grantRef.current = null;
      },
      waitMs: () => vault.waitMs(),
    }),
    [status, mode, asking, keyGone, nothingToAsk, hold, startProblem, start, startOver, lockReason, accounts, unverified, unlisted, activeStatus, backupWalletId, setupRound, store, openLater, canUseBiometrics, biometricSupport, lock, grantWords, addWalletUnchecked],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): Ctx {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet must be used inside WalletProvider');
  return ctx;
}

/**
 * The phrase wallet to back up: the one just made, or the one the owner picked (startBackup), and no other. Null once
 * it is backed up: another phrase never takes its place (its words would be asked for, or saved, unpicked).
 */
export function useBackupTarget(): string | null {
  return useWallet().backupWalletId;
}
