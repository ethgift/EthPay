import * as Clipboard from 'expo-clipboard';
import { usePreventRemove, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useToast } from '@/components/motion/Toast';
import { Button, Screen, TextField } from '@/components/ui';
import { addedNetworkName, addedNetworkSymbol, knownTokenSymbol, NAME_TAKEN, nameOfBuiltinNetwork, realNetworkName, SYMBOL_TAKEN } from '@/core/chain/networkAdd';
import { networkWithChainId } from '@/core/chain/networks';
import { checkRpcHost, HOST_REFUSED } from '@/core/chain/rpcHosts';
import { probeChainId } from '@/core/chain/rpcUrl';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { addCustomNetwork } from '@/wallet/networkState';

type Step = 'rpc' | 'name' | 'symbol';

const UNKNOWN_NETWORK = msg('知らないネットワークでは、偽のトークンや残高が表示されることがあります。信頼できるところが公開している URL だけを入れてください。');

/**
 * ネットワークの追加 (no mockup yet): one item per step. The RPC URL first;
 * its chain ID is read from it (so it cannot be typed wrong), then a name
 * and the currency symbol.
 */
export default function NetworkAddScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const authorize = useAuthorize();
  const [step, setStep] = useState<Step>('rpc');
  // Steps that have been on screen, for the step bar.
  const [visited, setVisited] = useState<number[]>([1]);
  const go = (to: Step) => {
    const n = to === 'rpc' ? 1 : to === 'name' ? 2 : 3;
    setVisited((v) => (v.includes(n) ? v : [...v, n]));
    setStep(to);
  };
  // The phone's own way back goes one step back too, with what was typed kept (C316).
  const [added, setAdded] = useState(false);
  usePreventRemove(step !== 'rpc' && !added, () => go(step === 'symbol' ? 'name' : 'rpc'));
  // The next draw, with the guard off.
  useEffect(() => {
    if (added) router.back();
  }, [added, router]);
  const [rpc, setRpc] = useState('');
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('ETH');
  const [probe, setProbe] = useState<{ for: string; chainId: number | null } | null>(null);
  /** Pasted again, the same URL is asked again (audit A4-J47), as where the owner's own endpoint is pasted. */
  const [tries, setTries] = useState(0);
  const typed = /^https:\/\/[^\s/]+\.[^\s]+$/i.test(rpc.trim()) ? rpc.trim() : null;
  // No local address, IP, user name, odd port or look-alike letters (audit H3, R2-L2). A well-formed host EthPay
  // does not know is taken here, with the warning and the PIN as before (D80).
  const verdict = typed ? checkRpcHost(typed) : null;
  const url = verdict?.ok ? typed : null;

  useEffect(() => {
    if (!url) return;
    let live = true;
    probeChainId(url).then((id) => live && setProbe({ for: url, chainId: id === 'unreached' ? null : id }));
    return () => {
      live = false;
    };
  }, [url, tries]);

  const chainId = url && probe?.for === url ? probe.chainId : undefined;
  // A chain id the app has already: not taken. A test network is refused in every build, and is in no list of a
  // release build: there the line says it cannot be used, not that it is already in.
  const taken = chainId ? networkWithChainId(chainId, __DEV__) : null;
  const known = taken?.network;

  if (step === 'rpc') {
    return (
      <Screen
        scroll
        stagger={false}
        title={tl('接続先のURL')}
        step={[1, 3, visited]}
        onSwipeNext={chainId && !known ? () => go('name') : undefined}
        back
        footer={
          <Button
            label={tl('つぎへ')}
            disabled={!chainId || !!known}
            onPress={() => go('name')}
          />
        }
      >
        <TextField label={tl('https:// で始まる URL')} value={rpc} onChangeText={setRpc} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        <Button
          label={tl('貼り付ける')}
          variant="secondary"
          icon="paste"
          onPress={async () => {
            setRpc((await Clipboard.getStringAsync()).trim());
            setProbe(null);
            setTries((n) => n + 1);
          }}
        />
        {verdict && !verdict.ok ? <Text style={[styles.msg, { color: t.colors.danger }]}>{tl(HOST_REFUSED[verdict.reason])}</Text> : null}
        {url && chainId === undefined ? <Text style={[styles.msg, { color: t.colors.ink }]}>{tl('たしかめています…')}</Text> : null}
        {chainId === null ? <Text style={[styles.msg, { color: t.colors.danger }]}>{tl('つながりませんでした')}</Text> : null}
        {taken ? (
          <Text style={[styles.msg, { color: t.colors.danger }]}>
            {taken.listed ? tl('{network} はもう入っています', { network: taken.network.name }) : tl('{network} は、このアプリでは使えません', { network: taken.network.name })}
          </Text>
        ) : null}
        {chainId && !known ? <Text style={[styles.msg, { color: t.colors.ok }]}>{tl('チェーンID {id} につながりました', { id: chainId })}</Text> : null}
        <Text style={[styles.note, { color: t.colors.sub }]}>
          {tl(UNKNOWN_NETWORK)}
        </Text>
      </Screen>
    );
  }

  // A built-in network's name, or a token the app knows for the fee currency, is refused (D138, audit A2-L51).
  // Compared, asked and kept without the characters drawn as nothing (audit A3-L16, A3-L17).
  const kept = addedNetworkName(name);
  const nameTaken = !!kept && nameOfBuiltinNetwork(kept);
  const symbolTaken = !!symbol.trim() && knownTokenSymbol(symbol);
  // Said to be for testing, but the number of a network with real money: what is sent there is real (audit A4-L65).
  const real = chainId ? realNetworkName(chainId) : null;
  const realNote = real && tl('この番号は {name}（本物のお金のネットワーク）のものです', { name: real });

  if (step === 'name') {
    const nameOk = !!kept && !nameTaken;
    return (
      <Screen
        scroll
        stagger={false}
        title={tl('ネットワークの名前')}
        step={[2, 3, visited]}
        onSwipeNext={nameOk ? () => go('symbol') : undefined}
        footer={<Button label={tl('つぎへ')} disabled={!nameOk} onPress={() => go('symbol')} />}
      >
        <TextField label={tl('名前（たとえば Arbitrum）')} value={name} maxLength={24} onChangeText={setName} />
        {nameTaken ? <Text style={[styles.msg, { color: t.colors.danger }]}>{tl(NAME_TAKEN)}</Text> : null}
        <Button label={tl('もどる')} variant="secondary" onPress={() => go('rpc')} />
      </Screen>
    );
  }

  return (
    <Screen
      scroll
      stagger={false}
      title={tl('手数料に使う通貨')}
      step={[3, 3, visited]}
      footer={
        <Button
          label={tl('追加する')}
          disabled={!addedNetworkSymbol(symbol) || !chainId || symbolTaken || nameTaken}
          onPress={async () => {
            if (!chainId || !url || symbolTaken || nameTaken) return;
            // With what the screens before it warned of (C290).
            const warning = [realNote, tl(UNKNOWN_NETWORK)].filter(Boolean).join('\n');
            if (!(await authorize(authPrompts.networkAdd({ name: kept, chainId, rpc: url }), 'network.add', { warning }))) return;
            try {
              // The endpoint goes to the Keychain (D134): a write there can fail. Full-width letters kept as half-width:
              // ＥＴＨ is ETH, in ETH's colour and mark (D138).
              await addCustomNetwork({ chainId, name: kept, rpc: url, symbol: addedNetworkSymbol(symbol), explorer: null });
            } catch {
              toast.show(tl('追加できませんでした'));
              return;
            }
            toast.show(tl('{name} を追加しました', { name: kept }));
            setAdded(true);
          }}
        />
      }
    >
      <TextField label={tl('通貨の記号（たとえば ETH）')} value={symbol} maxLength={8} autoCapitalize="characters" onChangeText={setSymbol} />
      {symbolTaken ? <Text style={[styles.msg, { color: t.colors.danger }]}>{tl(SYMBOL_TAKEN)}</Text> : null}
      <View style={{ gap: 4 }}>
        <Text style={[styles.note, { color: t.colors.sub }]}>{kept}</Text>
        <Text style={[styles.note, { color: t.colors.sub }]}>{tl('チェーンID {id}', { id: chainId ?? '' })}</Text>
        {realNote ? <Text style={[styles.note, { color: t.colors.warn }]}>{realNote}</Text> : null}
      </View>
      <Button label={tl('もどる')} variant="secondary" onPress={() => go('name')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  msg: { fontSize: 17, fontWeight: '800' },
  note: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
});
