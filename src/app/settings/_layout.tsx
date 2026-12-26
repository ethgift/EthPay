import { Stack } from 'expo-router';

import { AI_EXTENSIONS } from '@/wallet/features';

export default function GroupLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, animation: 'ios_from_right' }}>
      {/* AI拡張's settings (the AI key, how to get one) exist only with the feature switched on. */}
      <Stack.Protected guard={AI_EXTENSIONS}>
        <Stack.Screen name="ai" />
        <Stack.Screen name="ai-key" />
        <Stack.Screen name="ai-guide" />
      </Stack.Protected>
    </Stack>
  );
}
