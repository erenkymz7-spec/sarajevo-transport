import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { theme } from '@/lib/theme';

export default function RootLayout() {
  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="wallet" />
        <Stack.Screen name="pass" />
        <Stack.Screen name="topup" options={{ presentation: 'modal' }} />
        <Stack.Screen name="buy" options={{ presentation: 'modal' }} />
        <Stack.Screen name="card" options={{ presentation: 'modal' }} />
      </Stack>
    </>
  );
}
