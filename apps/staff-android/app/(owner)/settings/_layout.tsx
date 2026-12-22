import { Stack } from "expo-router";

export default function OwnerSettingsStack() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="rooms-rates" />
      <Stack.Screen name="qr-print" />
      <Stack.Screen name="staff" />
    </Stack>
  );
}
