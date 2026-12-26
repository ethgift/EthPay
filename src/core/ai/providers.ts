// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
/**
 * The AI companies an owner can bring their own API key for (AI拡張,
 * docs/AI_EXTENSIONS.md). The app calls the company straight from the
 * phone with that key: the operator supplies no AI and runs no server.
 */
export type AiProviderId = 'claude' | 'openai';

export type AiModel = { id: string; name: string; note: string };

export type AiProvider = {
  id: AiProviderId;
  /** What the owner knows it as. */
  name: string;
  /** Who the conversation is sent to. */
  company: string;
  /** The API's host: the only place the key and the conversation are sent. */
  host: string;
  models: AiModel[];
  defaultModel: string;
  /**
   * False while talking to this provider has not been checked with a real key. It is then offered in
   * development builds only (to be checked there), and listed as not available yet in a release.
   */
  available: boolean;
};

export const AI_PROVIDERS: Record<AiProviderId, AiProvider> = {
  claude: {
    id: 'claude',
    name: 'Claude',
    company: 'Anthropic',
    host: 'api.anthropic.com',
    models: [
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: 'おすすめ' },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', note: '速くて安い' },
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: 'いちばん安い' },
    ],
    defaultModel: 'claude-opus-5-5',
    available: true,
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    company: 'OpenAI',
    host: 'api.openai.com',
    models: [{ id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', note: '' }],
    defaultModel: 'gpt-6.2-sol',
    available: false,
  },
};

export const AI_PROVIDER_IDS = Object.keys(AI_PROVIDERS) as AiProviderId[];

export function isAiProviderId(v: unknown): v is AiProviderId {
  return v === 'claude' || v === 'openai';
}

/** The model to use: the one chosen if this provider still offers it, else the provider's default. */
export function modelFor(provider: AiProviderId, chosen: string | undefined): string {
  const p = AI_PROVIDERS[provider];
  return p.models.some((m) => m.id === chosen) ? chosen! : p.defaultModel;
}

export type KeyCheck = 'ok' | 'empty' | 'format' | 'other-provider' | 'admin';

/**
 * Whether pasted text has the shape of this provider's API key. Only the
 * shape: whether the key works is found out by asking the provider.
 */
export function checkKeyShape(provider: AiProviderId, text: string): KeyCheck {
  const s = text.trim();
  if (!s) return 'empty';
  if (!/^[A-Za-z0-9_-]{20,300}$/.test(s) || !s.startsWith('sk-')) return 'format';
  // An admin key manages an organization; it is not for conversations and should not be put in an app.
  if (s.startsWith('sk-ant-admin') || s.startsWith('sk-admin-')) return 'admin';
  const anthropic = s.startsWith('sk-ant-');
  if (provider === 'claude') return anthropic ? 'ok' : 'other-provider';
  return anthropic ? 'other-provider' : 'ok';
}

/** "sk-ant-••••wxyz": enough to tell two keys apart, never enough to use one. */
export function maskAiKey(key: string): string {
  const s = key.trim();
  const head = s.startsWith('sk-ant-') ? 'sk-ant-' : 'sk-';
  return s.length >= 24 ? `${head}••••${s.slice(-4)}` : '••••';
}
