import { useLocalSearchParams, useRouter } from 'expo-router';

import { GuideBrowser } from '@/components/browser/GuideBrowser';
import { isAiProviderId } from '@/core/ai/providers';
import { AI_GUIDES } from '@/core/guide/aiGuides';

/**
 * AI の APIキーの取り方 (like 3-2): the AI company's own site in the guide's
 * browser (components/browser/GuideBrowser) with a step sheet. The last
 * step opens the paste screen.
 */
export default function AiGuideScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ provider?: string }>();
  const id = isAiProviderId(params.provider) ? params.provider : 'claude';
  const guide = AI_GUIDES[id];
  return (
    <GuideBrowser
      key={id}
      url={guide.url}
      hosts={guide.hosts}
      steps={guide.steps}
      onClose={() => router.back()}
      onDone={() => router.push({ pathname: '/settings/ai-key', params: { provider: id } })}
    />
  );
}
