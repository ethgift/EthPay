import { AI_PROVIDERS, checkKeyShape, maskAiKey, modelFor } from '../providers';

// Made-up strings in the shape of keys. They open nothing.
const CLAUDE = `sk-ant-api03-${'a'.repeat(40)}wxyz`;
const OPENAI = `sk-proj-${'b'.repeat(40)}1234`;

describe('AI providers', () => {
  it('tells the shape of each provider\'s key', () => {
    expect(checkKeyShape('claude', CLAUDE)).toBe('ok');
    expect(checkKeyShape('openai', OPENAI)).toBe('ok');
    expect(checkKeyShape('claude', OPENAI)).toBe('other-provider');
    expect(checkKeyShape('openai', CLAUDE)).toBe('other-provider');
    expect(checkKeyShape('claude', `sk-ant-admin01-${'c'.repeat(40)}`)).toBe('admin');
    expect(checkKeyShape('claude', '')).toBe('empty');
    expect(checkKeyShape('claude', 'hello world')).toBe('format');
    expect(checkKeyShape('claude', `0x${'a'.repeat(64)}`)).toBe('format');
  });

  it('never shows more of a key than its last four characters', () => {
    expect(maskAiKey(CLAUDE)).toBe('sk-ant-••••wxyz');
    expect(maskAiKey(OPENAI)).toBe('sk-••••1234');
    expect(maskAiKey('short')).toBe('••••');
    expect(maskAiKey(CLAUDE)).not.toContain('a'.repeat(5));
  });

  it('falls back to the default model when the chosen one is gone', () => {
    expect(modelFor('claude', 'claude-sonnet-5-5')).toBe('claude-sonnet-5-5');
    expect(modelFor('claude', 'claude-2')).toBe(AI_PROVIDERS.claude.defaultModel);
    expect(modelFor('openai', undefined)).toBe(AI_PROVIDERS.openai.defaultModel);
  });
});
