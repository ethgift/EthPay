// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { gcm } from '@noble/ciphers/aes.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { generateMnemonic, mnemonicToSeedSync } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { Button, Card, Screen } from '@/components/ui';
import { hasNativeCrypto, nativeCrypto } from '@/core/crypto/native';
import { hasSecureRandom, randomBytes } from '@/core/crypto/random';
import { NEW_KEY_TYPE } from '@/core/pq/keyType';
import { proveKeyPair } from '@/core/pq/selfTest';
import { slhDsaKeyPair, slhDsaSign, slhDsaVerify, type HashKeyPair } from '@/core/pq/slhDsa';
import { setBip32Backend } from '@/core/wallet/bip32';
import { deriveAddresses } from '@/core/wallet/derive';
import { useTheme } from '@/theme';

type Row = { name: string; ms?: number; error?: string };
type Ctx = {
  pin: Uint8Array;
  salt: Uint8Array;
  blob: Uint8Array;
  mnemonic: string;
  seed: Uint8Array;
  native?: string[];
  /** A throwaway hash-based key pair and a signature made with it. */
  pq?: HashKeyPair;
  pqSig?: Uint8Array;
};

const PQ_MESSAGE = new TextEncoder().encode('bench');

/**
 * M1-1: times the candidate key-derivation settings and the wallet maths on
 * the device itself, so the PIN KDF can be chosen from real numbers. The
 * first run showed pure-JS scrypt at ~78 s on Android, so the KDFs are timed
 * natively; the JS rows left are the ones the wallet would still run in JS.
 * Uses throwaway inputs only — nothing here is a real key or PIN.
 */
const CASES: { name: string; run: (ctx: Ctx) => void | Promise<void> }[] = [
  { name: '[N] scrypt N=2^14 r=8', run: (c) => nativeCrypto().scryptSync(c.pin, c.salt, 32, { N: 2 ** 14, r: 8, p: 1 }) },
  { name: '[N] scrypt N=2^15 r=8', run: (c) => nativeCrypto().scryptSync(c.pin, c.salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }) },
  { name: '[N] scrypt N=2^16 r=8', run: (c) => nativeCrypto().scryptSync(c.pin, c.salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }) },
  { name: '[N] argon2id 19MiB t=2', run: (c) => argon(c, 19456, 2) },
  { name: '[N] argon2id 46MiB t=1', run: (c) => argon(c, 47104, 1) },
  { name: '[N] argon2id 64MiB t=3', run: (c) => argon(c, 65536, 3) },
  {
    name: '[N] AES-256-GCM',
    run: (c) => {
      const q = nativeCrypto();
      const key = randomBytes(32);
      const iv = randomBytes(12);
      const enc = q.createCipheriv('aes-256-gcm', key, iv);
      const ct = enc.update(c.blob);
      enc.final();
      const tag = enc.getAuthTag();
      const dec = q.createDecipheriv('aes-256-gcm', key, iv);
      dec.setAuthTag(tag);
      dec.update(ct);
      dec.final();
    },
  },
  { name: '[N] 言葉→シード (PBKDF2)', run: (c) => nativeSeed(c) },
  { name: '[JS] 12語を作る', run: (c) => void (c.mnemonic = generateMnemonic(wordlist, 128)) },
  {
    name: '[JS] AES-256-GCM',
    run: (c) => {
      const key = randomBytes(32);
      const nonce = randomBytes(12);
      gcm(key, nonce).decrypt(gcm(key, nonce).encrypt(c.blob));
    },
  },
  {
    name: '[N] アドレス5つの導出 (選ぶ画面)',
    run: (c) => {
      if (!c.seed.length) nativeSeed(c);
      c.native = deriveAddresses(c.seed, 0, 5).map((x) => x.address);
    },
  },
  {
    name: '[JS] アドレス5つの導出 (比べる用)',
    run: (c) => {
      if (!c.seed.length) nativeSeed(c);
      setBip32Backend('js');
      try {
        const js = deriveAddresses(c.seed, 0, 5).map((x) => x.address);
        if (c.native && js.join() !== c.native.join()) throw new Error('ネイティブと結果がちがいます');
      } finally {
        setBip32Backend(null);
      }
    },
  },
  {
    name: '[JS] 署名1回 (secp256k1)',
    run: () => {
      const sk = secp256k1.utils.randomSecretKey();
      secp256k1.sign(new Uint8Array(32), sk);
    },
  },
  { name: '[JS] 言葉→シード (PBKDF2)', run: (c) => void mnemonicToSeedSync(c.mnemonic) },
  // The new (hash-based) key, from a throwaway random root. The JS rows are slow: see core/pq/slhDsa.
  { name: `[JS] 新しい鍵を1つ作る (${NEW_KEY_TYPE})`, run: (c) => void (c.pq = slhDsaKeyPair(randomBytes(64), NEW_KEY_TYPE, 0)) },
  {
    name: '[N+JS] 新しい鍵を確かめる (OpenSSLで署名、JSで検証)',
    run: async (c) => {
      if (!c.pq) throw new Error('鍵がありません');
      const r = await proveKeyPair(NEW_KEY_TYPE, c.pq.secretKey, c.pq.publicKey);
      if (r.how !== 'openssl+js') throw new Error('ネイティブがありません');
      if (!r.pair || !r.signature) throw new Error('確かめられませんでした');
    },
  },
  {
    name: '[JS] 新しい鍵で署名1回',
    run: (c) => {
      if (!c.pq) throw new Error('鍵がありません');
      c.pqSig = slhDsaSign(NEW_KEY_TYPE, c.pq.secretKey, PQ_MESSAGE);
    },
  },
  {
    name: '[JS] 新しい鍵の署名を検証1回',
    run: (c) => {
      if (!c.pq || !c.pqSig) throw new Error('署名がありません');
      if (!slhDsaVerify(NEW_KEY_TYPE, c.pq.publicKey, PQ_MESSAGE, c.pqSig)) throw new Error('検証できませんでした');
    },
  },
];

function argon(c: Ctx, memoryKiB: number, passes: number) {
  nativeCrypto().argon2Sync('argon2id', {
    message: c.pin,
    nonce: c.salt,
    parallelism: 1,
    tagLength: 32,
    memory: memoryKiB,
    passes,
  });
}

/** BIP39 seed = PBKDF2-HMAC-SHA512(mnemonic, "mnemonic", 2048) — same as @scure/bip39. */
function nativeSeed(c: Ctx) {
  if (!c.mnemonic) c.mnemonic = generateMnemonic(wordlist, 128);
  c.seed = new Uint8Array(nativeCrypto().pbkdf2Sync(c.mnemonic.normalize('NFKD'), 'mnemonic', 2048, 64, 'sha512'));
}

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 30));

export function CryptoBench() {
  const t = useTheme();
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);

  async function run() {
    setRunning(true);
    setRows([]);
    const ctx: Ctx = {
      pin: new TextEncoder().encode('000000'),
      salt: randomBytes(16),
      blob: new Uint8Array(200),
      mnemonic: '',
      seed: new Uint8Array(0),
    };
    const done: Row[] = [];
    for (const c of CASES) {
      await nextFrame();
      const start = performance.now();
      try {
        await c.run(ctx);
        done.push({ name: c.name, ms: Math.round(performance.now() - start) });
      } catch (e) {
        done.push({ name: c.name, error: e instanceof Error ? e.message : String(e) });
      }
      setRows([...done]);
    }
    setRunning(false);
    // Timings only (no keys or inputs), so they can be read from the dev server log.
    console.log(
      `[crypto-bench] ${Platform.OS} ${String(Platform.Version)}\n` +
        done.map((r) => `  ${r.name}: ${r.error ? `error ${r.error}` : `${r.ms} ms`}`).join('\n'),
    );
  }

  const engine = (globalThis as { HermesInternal?: unknown }).HermesInternal ? 'Hermes' : 'JS';
  return (
    <Screen
      title="暗号の速さ"
      back
      scroll
      footer={<Button label={running ? '測っています…' : '測る'} onPress={run} disabled={running} />}
    >
      <Text style={[t.type.small, { color: t.colors.sub }]}>
        {Platform.OS} {String(Platform.Version)} · {engine} · 乱数 {hasSecureRandom() ? 'OK' : 'なし'} · ネイティブ{' '}
        {hasNativeCrypto() ? 'OK' : 'なし'}
      </Text>
      <Card style={{ gap: 10 }}>
        {(rows.length ? rows : CASES.map((c) => ({ name: c.name }) as Row)).map((r) => (
          <View key={r.name} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
            <Text style={[t.type.body, { color: t.colors.ink, flexShrink: 1 }]}>{r.name}</Text>
            <Text style={[t.type.bodyBold, { color: r.error ? t.colors.danger : t.colors.ink }]}>
              {r.error ? 'エラー' : r.ms === undefined ? '—' : `${r.ms} ms`}
            </Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
