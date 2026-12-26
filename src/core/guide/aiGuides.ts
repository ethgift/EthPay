// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import type { AiProviderId } from '@/core/ai/providers';

import type { GuideStep } from './rpcGuides';

/**
 * Step-by-step guides for getting your own AI API key (AI拡張, like the
 * RPC guides of docs/SCREENS.md 3-2): the AI company's own site in the
 * clean browser, with these steps in a sheet. The wording of each site's
 * buttons is to be checked against the live sites before release, as the
 * RPC guides' is (docs/PLAN.md M4-6), and so are the sign-in and payment
 * hosts in `hosts` (audit R2-L2).
 */
export type AiGuide = { id: AiProviderId; name: string; url: string; hosts: readonly string[]; steps: GuideStep[] };

export const AI_GUIDES: Record<AiProviderId, AiGuide> = {
  claude: {
    id: 'claude',
    name: 'Claude',
    url: 'https://platform.claude.com/',
    // console.anthropic.com answers with a redirect here; Stripe's own checkout page for buying credits.
    hosts: ['platform.claude.com', 'console.anthropic.com', 'checkout.stripe.com'],
    steps: [
      { title: 'メールで登録する', text: 'Google で続けるボタンは、このブラウザでは使えません。メールアドレスを入れて登録してください。' },
      { title: 'メールを確かめる', text: '届いたメールのリンクを開いて、登録を終えます。終わったら、このブラウザに戻ってログインします。' },
      { title: '支払いを設定する', text: 'API は、月額のチャットのプラン（Claude Pro など）とは別に支払います。「Billing」でクレジットを買うか、支払い方法を登録します。使った分だけかかります。' },
      { title: 'APIキーを作る', text: '「API keys」を開いて「Create Key」を押し、名前（たとえば EthPay）を入れます。' },
      { title: 'キーをコピーする', text: 'sk-ant- で始まる長い文字が出ます。表示されるのは一度だけなので、コピーのボタンを押します。' },
      { title: 'EthPay に貼り付ける', text: '下の「APIキーを登録する」から貼り付けると、使えるか自動で確かめます。' },
    ],
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    url: 'https://platform.openai.com/api-keys',
    hosts: ['platform.openai.com', 'auth.openai.com', 'checkout.stripe.com'],
    steps: [
      { title: 'メールで登録する', text: 'ほかのサービスでのログインは、このブラウザでは使えません。メールアドレスとパスワードで登録してください。' },
      { title: 'メールを確かめる', text: '届いたメールのリンクを開いて、登録を終えます。' },
      { title: '支払いを設定する', text: 'API は、ChatGPT Plus などのプランとは別に支払います。「Billing」で支払い方法を登録します。使った分だけかかります。' },
      { title: 'APIキーを作る', text: '「API keys」で「Create new secret key」を押し、名前（たとえば EthPay）を入れます。' },
      { title: 'キーをコピーする', text: 'sk- で始まる長い文字が出ます。表示されるのは一度だけなので、コピーのボタンを押します。' },
      { title: 'EthPay に貼り付ける', text: '下の「APIキーを登録する」から貼り付けると、使えるか自動で確かめます。' },
    ],
  },
};
