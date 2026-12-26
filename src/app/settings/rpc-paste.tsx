import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Screen, TextField } from '@/components/ui';
import { parseWebUrl } from '@/core/browser/siteUrl';
import { checkRpcHost, HOST_REFUSED, KNOWN_PROVIDERS } from '@/core/chain/rpcHosts';
import { normalizeRpcInput, probeChainId } from '@/core/chain/rpcUrl';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { useNetwork } from '@/wallet/chainState';
import { clearClipboard } from '@/wallet/clearClipboard';
import { OWN_RPC_NOT_HERE, ownRpcAllowed, setRpcUrl } from '@/wallet/rpcKeys';
import { trySave } from '@/wallet/trySave';

type Check = { for: string; state: 'checking' | 'ok' | 'wrong-chain' | 'fail' | 'unreached' };

/**
 * 7-6 APIキーの貼り付け: one field. A pasted URL (or bare key) is checked
 * with eth_chainId against the current network; only then 登録する
 * appears. Saved encrypted; shown masked from then on.
 */
export default function RpcPasteScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const authorize = useAuthorize();
  const [network] = useNetwork();
  const [text, setTextRaw] = useState('');
  const [check, setCheck] = useState<Check | null>(null);
  const [secretWarning, setSecretWarning] = useState(false);
  /** Pasted again, the same URL is asked again. */
  const [tries, setTries] = useState(0);
  // A private key or a secret phrase pasted here by mistake is dropped at once, from the clipboard too (audit A4-L32).
  const setText = (v: string) => {
    if (looksSecret(v)) {
      void clearClipboard();
      setTextRaw('');
      setSecretWarning(true);
      return;
    }
    setSecretWarning(false);
    setTextRaw(v);
  };
  const typed = normalizeRpcInput(text, network.id);
  // Only the five providers EthPay knows (audit H3, R2-L2, D80): another host is refused before anything is sent
  // to it, the key in its URL included.
  const verdict = typed ? checkRpcHost(typed) : null;
  const url = verdict?.ok && verdict.known && ownRpcAllowed(network.id) ? typed : null;

  useEffect(() => {
    if (!url) return;
    let live = true;
    Promise.resolve().then(() => live && setCheck({ for: url, state: 'checking' }));
    probeChainId(url).then((id) => {
      if (!live) return;
      setCheck({ for: url, state: id === null ? 'fail' : id === 'unreached' ? id : id === network.chain.id ? 'ok' : 'wrong-chain' });
    });
    return () => {
      live = false;
    };
  }, [url, network.chain.id, tries]);

  const state = url && check?.for === url ? check.state : null;

  // A network that takes no endpoint of the owner's own (an added one): nothing to paste, and nothing is asked of
  // any host. 接続先 does not lead here for it; this is for a way in that it does not know.
  if (!ownRpcAllowed(network.id)) {
    return (
      <Screen title={tl('接続先')} back>
        <Text testID="rpc-not-here" style={[styles.msg, { color: t.colors.ink }]}>
          {tl(OWN_RPC_NOT_HERE)}
        </Text>
      </Screen>
    );
  }

  return (
    <Screen
      scroll
      stagger={false}
      title={tl('APIキーを\n貼り付けてください')}
      back
      footer={
        state === 'ok' && url ? (
          <Button
            label={tl('登録する')}
            onPress={async () => {
              // The endpoint answers for balances, receipts and fees: the PIN first (audit H3).
              const at = parseWebUrl(url);
              if (!(await authorize(authPrompts.rpcSet(network.name, at.ok ? at.url.host : url), 'rpc.set'))) return;
              if (!(await trySave(toast, () => setRpcUrl(network.id, url)))) return;
              setText('');
              toast.show(tl('登録しました'));
              router.dismissTo('/settings');
            }}
          />
        ) : (
          <Button
            label={tl('貼り付ける')}
            icon="paste"
            onPress={async () => {
              setText((await Clipboard.getStringAsync()).trim());
              setTries((n) => n + 1);
            }}
          />
        )
      }
    >
      <TextField
        label={tl('接続用のAPIキーまたはURL')}
        value={text}
        onChangeText={setText}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="visible-password"
        secureTextEntry={false}
      />
      {secretWarning ? (
        <Text style={[styles.msg, { color: t.colors.danger }]}>
          {tl('秘密鍵かひみつの言葉のようです。ここには入れません（消しました）。')}
        </Text>
      ) : null}
      {text && !typed ? <Text style={[styles.msg, { color: t.colors.danger }]}>{tl('https:// で始まる URL か、APIキーを入れてください')}</Text> : null}
      {verdict && !verdict.ok ? <Text style={[styles.msg, { color: t.colors.danger }]}>{tl(HOST_REFUSED[verdict.reason])}</Text> : null}
      {verdict?.ok && !verdict.known ? (
        <Text style={[styles.msg, { color: t.colors.danger }]}>
          {tl('EthPay が知っている接続先（{providers}）だけ使えます。だれかに「ここに貼って」と言われたのなら、やめてください。', {
            providers: KNOWN_PROVIDERS.join(tl('・')),
          })}
        </Text>
      ) : null}
      {state === 'checking' ? <Text style={[styles.msg, { color: t.colors.ink }]}>{tl('たしかめています…')}</Text> : null}
      {state === 'ok' ? (
        <View style={styles.okRow}>
          <View style={[styles.okIcon, { backgroundColor: t.colors.okSoft }]}>
            <Icon name="check" size={20} color={t.colors.ok} />
          </View>
          <Text style={[styles.msg, { color: t.colors.ok }]}>{tl('{network} につながりました', { network: network.name })}</Text>
        </View>
      ) : null}
      {state === 'wrong-chain' ? <Text style={[styles.msg, { color: t.colors.danger }]}>{tl('{network} 用ではない接続先です', { network: network.name })}</Text> : null}
      {state === 'unreached' ? <Text style={[styles.msg, { color: t.colors.danger }]}>{tl('ネットワークにつながりませんでした。電波のよいところで、もう一度ためしてください。')}</Text> : null}
      {state === 'fail' ? <Text style={[styles.msg, { color: t.colors.danger }]}>{tl('つながりませんでした。キーをもう一度確かめてください')}</Text> : null}
      <Text style={[styles.note, { color: t.colors.sub }]}>
        {tl('これは接続用の鍵です。ウォレットの秘密鍵やひみつの言葉とはちがいます。ここに秘密鍵を入れないでください。')}
      </Text>
    </Screen>
  );
}

/** 64 hex characters (a private key) or 12+ lowercase words (a secret phrase). */
function looksSecret(v: string): boolean {
  const s = v.trim();
  return /^(0x)?[0-9a-fA-F]{64}$/.test(s) || s.split(/\s+/).filter((w) => /^[a-z]{3,8}$/.test(w)).length >= 12;
}

const styles = StyleSheet.create({
  msg: { fontSize: 17, fontWeight: '800' },
  okRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  okIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  note: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
});
