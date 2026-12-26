// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useEffect, useState } from 'react';
import { AppState, Platform, Text, View } from 'react-native';

import { Button, Card, Screen } from '@/components/ui';
import { openScreenLockSettings, screenLock } from '@/core/guard/screenLock';
import type { VaultSession } from '@/core/vault/vault';
import { useTheme } from '@/theme';

import { CHECK_ID, CHECK_PIN, CHECK_SECRET, CHECKS, takeRefusal } from './deviceLockVault';

const PROMPT = '開発用の確かめ（ウォレットではありません）';

/** Kept outside the screen: the checks leave the app for the phone's settings, and the app may lock meanwhile. */
let lines: string[] = [];

const said = (e: unknown) => {
  const { code, message } = e as { code?: string; message?: string };
  return `× ${code ? `${code} ` : ''}${(message ?? String(e)).slice(0, 160)}`;
};

type Which = keyof typeof CHECKS;

async function check(which: Which, session: VaultSession): Promise<string> {
  const secret = await CHECKS[which].vault.getSecret(session, CHECK_ID);
  session.lock();
  return JSON.stringify(secret) === JSON.stringify(CHECK_SECRET) ? '○ 開きました' : '× 中身がちがいます';
}

const DEVICE_STATE = {
  ready: 'ふつうに開ける',
  toApp: '予備で開いて、番号を決める（画面ロックなし）',
  toDevice: '予備で開いて、画面ロックに戻す（付け直した）',
  lost: '鍵がなくなった（予備もない）',
  retry: '今は分からない',
};

/** Asks nothing: what the phone says of the lock and of each key. */
async function look(which: Which): Promise<string> {
  const { storage, vault } = CHECKS[which];
  if (!storage.places) return '× パッチが入っていないビルドです（★8）';
  if (!(await vault.exists())) return `画面ロック=${screenLock()}、まだ作っていません`;
  const probe = (key: string, place: 'device' | 'spare') =>
    storage.places!.probe(key, place).then((a) => (a === 'present' ? 'ある' : 'なくなった'), (e: unknown) => said(e));
  return [
    `画面ロック=${screenLock()}`,
    `モード=${await vault.mode()}`,
    `いつもの鍵=${await probe('vault.device', 'device')}`,
    `予備=${await probe('vault.spare', 'spare')}`,
    `判断=${DEVICE_STATE[await vault.deviceState()]}`,
  ].join('、');
}

/**
 * Writes the key and does not open it. Whether the phone asked is for the eye to say; the time is written down beside it: a
 * question takes seconds, a silent write does not.
 */
async function make(which: Which): Promise<string> {
  const { vault } = CHECKS[which];
  if (await vault.exists()) await vault.destroy();
  const from = Date.now();
  const session = await vault.createWithDevice();
  const ms = Date.now() - from;
  await vault.putSecret(session, CHECK_ID, CHECK_SECRET);
  return `${await check(which, session)}（作るのに ${ms} ミリ秒。ここまで何も聞かれなければ ○）`;
}

async function open(which: Which, biometricOnly = false): Promise<string> {
  const r = await CHECKS[which].vault.unlockWithDevice(PROMPT, { biometricOnly });
  if (r.ok) return check(which, r.session);
  return r.reason === 'stuck' ? '× 鍵はあるのに開きません（stuck）。この行を伝えてください' : `× 開きません（${r.reason}）`;
}

async function withPin(): Promise<string> {
  const r = await CHECKS.main.vault.unlockWithPin(CHECK_PIN);
  return r.ok ? check('main', r.session) : `× 開きません（${r.reason}）`;
}

async function passcodeOff(): Promise<string> {
  const { vault } = CHECKS.main;
  const r = await vault.unlockWithPin(CHECK_PIN);
  if (!r.ok) return `× ${r.reason}`;
  await vault.disableAppPasscode(r.session, PROMPT);
  return check('main', r.session);
}

/**
 * The ★ checks of docs/DEVICE_LOCK.md 10.4, for a real phone. Throwaway keys in places of their own (deviceLockVault): the
 * wallet is neither read nor changed. Each line of the record says what was pressed and what the phone answered; no key is
 * in it.
 */
export function DeviceLockCheck() {
  const t = useTheme();
  const [record, setRecord] = useState(lines);
  const [running, setRunning] = useState(false);
  /** The answer of the button pressed last, shown right under it: the record is far below, out of sight. */
  const [answer, setAnswer] = useState<{ label: string; text: string } | null>(null);

  const add = (line: string) => {
    const time = new Date().toTimeString().slice(0, 8);
    lines = [`${time} ${line}`, ...lines].slice(0, 60);
    setRecord(lines);
    console.log(`[device-lock] ${Platform.OS} ${String(Platform.Version)} ${line}`);
  };

  // ★6: whether the phone's own prompt makes the app look as if it had been left.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => add(`アプリの状態：${state}`));
    return () => sub.remove();
  }, []);

  const run = (label: string, fn: () => Promise<string>) => async () => {
    setRunning(true);
    setAnswer({ label, text: '…' });
    add(`${label} …`);
    takeRefusal();
    const text = await fn().catch(said);
    add(`${label} → ${text}`);
    const refused = takeRefusal();
    if (refused) add(`スマホの言葉：${refused}`);
    setAnswer({ label, text: refused ? `${text}\nスマホの言葉：${refused}` : text });
    setRunning(false);
  };
  const button = (label: string, fn: () => Promise<string>) => (
    <View key={label} style={{ gap: 6 }}>
      <Button label={label} variant="secondary" disabled={running} onPress={run(label, fn)} />
      {answer?.label === label ? (
        <Text selectable accessibilityLiveRegion="polite" style={[t.type.body, { color: t.colors.ink }]}>
          {answer.text}
        </Text>
      ) : null}
    </View>
  );
  const heading = (text: string) => (
    <Text accessibilityRole="header" style={[t.type.bodyBold, { color: t.colors.ink }]}>
      {text}
    </Text>
  );
  const note = (text: string) => <Text style={[t.type.small, { color: t.colors.sub }]}>{text}</Text>;

  return (
    <Screen title="端末のロックの確かめ" back scroll contentStyle={{ gap: 20 }}>
      <Card style={{ gap: 8 }}>
        {heading('使い捨ての鍵だけを使います')}
        {note(
          '本物のウォレットには触りません。ただし、画面ロックをなしにすると、銀行や支払いのアプリの登録、指紋・顔の登録が消えることがあります。お金の入ったウォレットがあるスマホではしないでください。',
        )}
      </Card>

      <View style={{ gap: 10 }}>
        {heading('1. 基本（★0a・0b・5・6・7・8）')}
        {note(
          '「作る」では、指紋・顔もパスコードも聞かれないはずです（★0a）。次に「開く」を押すと、1 回聞かれて開くはずです（★0b）。その後、指紋・顔をわざと失敗して、スマホのパスコードでも開いてください。何度も失敗して断られた時は、「スマホの言葉」の行を伝えてください。',
        )}
        {button('作る', () => make('main'))}
        {button('開く', () => open('main'))}
        {Platform.OS === 'android' ? button('指紋・顔だけで開く', () => open('main', true)) : null}
        {button('聞かずに調べる', () => look('main'))}
        {note('鍵が開かなかった時（stuck）だけ使えます。ふつうは「The key was not tried」と出れば正しいです（★0c）。')}
        {button('開かない鍵を、予備で開く', async () => check('main', await CHECKS.main.vault.openStuck(PROMPT)))}
      </View>

      <View style={{ gap: 10 }}>
        {heading('2. スマホの設定を変えた後（★1・2）')}
        {note('スマホのパスコードを変えた後、指紋・顔を足した後、消した後に、上の「開く」を押します。どれも開くはずです。')}
        {Platform.OS === 'android'
          ? button('画面ロックの設定を開く', async () => ((await openScreenLockSettings()) ? '開きました' : '× 開けません'))
          : null}
      </View>

      <View style={{ gap: 10 }}>
        {heading('3. 画面ロックをなしにした後（★3・4b）')}
        {note(`なしにしてから「聞かずに調べる」で「なくなった」と出ること。次に、予備で開きます。番号は ${CHECK_PIN} になります。`)}
        {button('予備で開いて、番号を決める', async () => check('main', await CHECKS.main.vault.recoverToApp(CHECK_PIN)))}
        {button('番号で開く', withPin)}
        {note('画面ロックを付け直した後、番号をやめて、スマホのロックに戻します。')}
        {button('番号をやめる', passcodeOff)}
      </View>

      <View style={{ gap: 10 }}>
        {heading('4. なしにして、すぐ付け直した後（★4c）')}
        {note('「作る」からやり直し、なしにして、EthPay を開かずに付け直してから押します。1 回聞かれて、元に戻ります。')}
        {button('予備で開いて、画面ロックに戻す', async () => check('main', await CHECKS.main.vault.recoverToDevice(PROMPT)))}
      </View>

      {Platform.OS === 'ios' ? (
        <View style={{ gap: 10 }}>
          {heading('5. ほかの置き方（★4）')}
          {note('作る → 「開く」→ パスコードをなしにして「開く」（開かないこと）→ 付け直して「開く」（開くこと）。両方そろえば、予備は要りません。')}
          {button('ほかの置き方で作る', () => make('other'))}
          {button('ほかの置き方で開く', () => open('other'))}
          {button('ほかの置き方を調べる', () => look('other'))}
        </View>
      ) : null}

      <View style={{ gap: 10 }}>
        {heading('終わったら')}
        {button('使い捨ての鍵を消す', async () => {
          await CHECKS.main.vault.destroy();
          await CHECKS.other.vault.destroy();
          return '消しました';
        })}
      </View>

      <Card style={{ gap: 6 }}>
        {heading(`記録（${Platform.OS} ${String(Platform.Version)}）`)}
        {record.length === 0 ? note('まだありません') : null}
        {record.map((line, i) => (
          <Text key={record.length - i} selectable style={[t.type.small, { color: t.colors.ink }]}>
            {line}
          </Text>
        ))}
      </Card>
    </Screen>
  );
}
