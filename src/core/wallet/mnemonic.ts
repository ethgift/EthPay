import { entropyToMnemonic, validateMnemonic as scureValidate } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

import { randomBytes } from '@/core/crypto/random';

import { wipe } from './wipe';

/** 12 words = 128 bits of entropy, 24 words = 256 bits (BIP39). */
export type WordCount = 12 | 24;

export const WORDLIST: readonly string[] = wordlist;

/**
 * Makes a new secret phrase from the OS CSPRNG, entirely on the device.
 * The entropy buffer is wiped as soon as the words exist.
 */
export function generateMnemonic(words: WordCount = 12): string {
  const entropy = randomBytes(words === 24 ? 32 : 16);
  try {
    return entropyToMnemonic(entropy, wordlist);
  } finally {
    wipe(entropy);
  }
}

/**
 * Turns whatever the user typed or pasted into canonical form: lower case,
 * NFKD, single spaces. Full-width spaces and line breaks from a paste count
 * as separators.
 */
export function normalizeMnemonic(input: string): string {
  return input.normalize('NFKD').toLowerCase().trim().split(/[\s　]+/u).filter(Boolean).join(' ');
}

export function splitWords(input: string): string[] {
  const n = normalizeMnemonic(input);
  return n ? n.split(' ') : [];
}

export type MnemonicCheck =
  | { ok: true; mnemonic: string }
  | { ok: false; reason: 'count' | 'unknown-word' | 'checksum'; badIndex?: number };

/**
 * Checks a phrase for import: right length, every word in the BIP39 list,
 * and a valid checksum. Reports which word is wrong so the screen can mark it.
 */
export function checkMnemonic(input: string): MnemonicCheck {
  const words = splitWords(input);
  if (words.length !== 12 && words.length !== 24) return { ok: false, reason: 'count' };
  const badIndex = words.findIndex((w) => !isWord(w));
  if (badIndex !== -1) return { ok: false, reason: 'unknown-word', badIndex };
  const mnemonic = words.join(' ');
  if (!scureValidate(mnemonic, wordlist)) return { ok: false, reason: 'checksum' };
  return { ok: true, mnemonic };
}

const WORD_SET = new Set(wordlist);

export function isWord(word: string): boolean {
  return WORD_SET.has(word.normalize('NFKD').toLowerCase().trim());
}

/**
 * Words starting with what the user has typed so far, for the one-word-at-a-
 * time import screen. BIP39 words are unique by their first four letters, so
 * four letters always narrow it to one.
 */
export function suggestWords(prefix: string, limit = 4): string[] {
  const p = prefix.normalize('NFKD').toLowerCase().trim();
  if (!p) return [];
  const out: string[] = [];
  for (const w of wordlist) {
    if (w.startsWith(p)) {
      out.push(w);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * Picks `count` distinct positions (0-based, sorted) for the "check your
 * words" step, using the CSPRNG so the order cannot be predicted.
 */
export function pickCheckPositions(wordCount: number, count = 3): number[] {
  const picked = new Set<number>();
  while (picked.size < Math.min(count, wordCount)) {
    const [b] = randomBytes(1);
    // Reject values that would bias the modulo.
    const limit = 256 - (256 % wordCount);
    if (b < limit) picked.add(b % wordCount);
  }
  return [...picked].sort((a, b) => a - b);
}

export type WordQuestion = { position: number; answer: string; choices: string[] };

/**
 * The "check your words" quiz (1-2 → word check): for each picked position,
 * the right word plus three other BIP39 words, in random order. Decoys are
 * never words from the user's own phrase, so a guess from the phrase does
 * not help.
 */
export function makeWordQuiz(words: string[], positions = pickCheckPositions(words.length, 3)): WordQuestion[] {
  const own = new Set(words);
  return positions.map((position) => {
    const answer = words[position];
    const choices = new Set([answer]);
    while (choices.size < 4) {
      const w = wordlist[randomIndex(wordlist.length)];
      if (!own.has(w)) choices.add(w);
    }
    return { position, answer, choices: shuffle([...choices]) };
  });
}

function randomIndex(n: number): number {
  // 32-bit draw with rejection to avoid modulo bias.
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  for (;;) {
    const b = randomBytes(4);
    const v = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    if (v < limit) return v % n;
  }
}

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}
