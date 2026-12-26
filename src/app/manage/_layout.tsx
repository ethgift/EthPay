import { Stack } from 'expo-router';

export default function GroupLayout() {
  return <Stack screenOptions={{ headerShown: false, animation: 'ios_from_right' }} />;
}
