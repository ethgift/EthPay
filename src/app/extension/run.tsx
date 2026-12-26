// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Text } from 'react-native';
import type { Address } from 'viem';

import { AddressStep, AmountStep, NumberStep, TextStep, TokenStep } from '@/components/extensions/InputSteps';
import { Button, Screen } from '@/components/ui';
import { activeAccount } from '@/core/accounts/accounts';
import type { InputDef } from '@/core/extensions/recipe';
import type { InputValue } from '@/core/extensions/run';
import { useTheme } from '@/theme';
import { networkOfChain, useExtensions } from '@/wallet/extensionState';
import { useFlowSteps } from '@/wallet/flowSteps';
import { runDraft, useRunDraft } from '@/wallet/runDraft';
import { typedTexts } from '@/wallet/typedTexts';
import { useWallet } from '@/wallet/WalletProvider';

/** The token an amount step is of, as picked so far: an address, null for the network's own coin, undefined when not picked yet. */
function amountToken(def: Extract<InputDef, { kind: 'amount' }>, inputs: Record<string, InputValue>): Address | null | undefined {
  if ('native' in def.token) return null;
  if ('address' in def.token) return def.token.address;
  const picked = inputs[def.token.input];
  return picked?.kind === 'token' ? picked.address : undefined;
}

/**
 * One input screen of an extension's run: the recipe's inputs are asked for
 * one per screen, in order, with the app's own ready-made screens (number
 * pad, text, one of my tokens, an amount I hold, an address). What is typed
 * is kept while going back and forward. After the last one comes the
 * confirmation.
 */
export default function RunStepScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const params = useLocalSearchParams<{ id?: string; step?: string }>();
  const extension = useExtensions().find((e) => e.id === params.id);
  const draft = useRunDraft();
  const index = Math.max(0, Number(params.step ?? 0) || 0);
  const total = (extension?.recipe.inputs.length ?? 0) + 1;
  const visited = useFlowSteps('extension', index + 1);
  const account = activeAccount(wallet.accounts);
  const network = extension ? networkOfChain(extension.recipe.chainId) : null;
  const def = extension?.recipe.inputs[index];

  if (!extension || extension.disabled || !def || !account || !network || draft.id !== extension.id) {
    return (
      <Screen title="実行できません" back="close">
        <Text style={[t.type.body, { color: t.colors.sub }]}>
          {extension && !network ? 'このレシピのネットワークが、ウォレットにありません。' : 'このレシピは、いまは実行できません。'}
        </Text>
      </Screen>
    );
  }

  const value = draft.inputs[def.id];
  const set = (v: InputValue | null) => runDraft.setInput(def.id, v);
  const last = index === extension.recipe.inputs.length - 1;
  const next = () => {
    if (!runDraft.get().inputs[def.id]) return;
    if (last) router.push({ pathname: '/extension/confirm', params: { id: extension.id } });
    else router.push({ pathname: '/extension/run', params: { id: extension.id, step: String(index + 1) } });
  };
  // An amount of a token that has not been picked yet cannot be gone on from, whatever was kept from before.
  const unpicked = def.kind === 'amount' && amountToken(def, draft.inputs) === undefined;
  const footer = <Button label={last ? '確認へ' : 'つぎへ'} trailingIcon="arrowRight" disabled={!value || unpicked} onPress={next} />;
  const frame = {
    title: def.label,
    back: index === 0 ? ('close' as const) : true,
    step: [index + 1, total, visited] as [number, number, readonly number[]],
  };

  // The number pads fill the screen; the other steps scroll.
  if (def.kind === 'number') {
    return (
      <Screen {...frame}>
        <NumberStep key={def.id} def={def} value={value} onChange={set} />
        {footer}
      </Screen>
    );
  }
  if (def.kind === 'amount') {
    const token = amountToken(def, draft.inputs);
    return (
      <Screen {...frame}>
        {token === undefined ? (
          <Text style={[t.type.body, { color: t.colors.sub, flex: 1 }]}>先に、トークンを選んでください。</Text>
        ) : (
          <AmountStep key={`${def.id}:${token}`} def={def} value={value} onChange={set} network={network} owner={account.address} token={token} />
        )}
        {footer}
      </Screen>
    );
  }
  return (
    <Screen {...frame} scroll onSwipeNext={value ? next : undefined} footer={footer}>
      {def.kind === 'text' ? (
        <TextStep
          key={def.id}
          def={def}
          value={value}
          onChange={set}
          // What was typed on the other text screens of this run, and on earlier runs of any recipe (audits L14, A2-L66).
          others={[
            ...typedTexts.of(),
            ...extension.recipe.inputs.flatMap((d) => {
              const v = d.id === def.id ? undefined : draft.inputs[d.id];
              return v?.kind === 'text' ? [v.value] : [];
            }),
          ]}
        />
      ) : def.kind === 'token' ? (
        <TokenStep key={def.id} def={def} value={value} onChange={set} network={network} owner={account.address} />
      ) : (
        <AddressStep key={def.id} def={def} value={value} onChange={set} />
      )}
    </Screen>
  );
}
