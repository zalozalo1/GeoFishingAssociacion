import { Ionicons } from '@expo/vector-icons';
import { Redirect, Tabs } from 'expo-router';

import { colors } from '@/constants/colors';
import { useAuthStore } from '@/stores/auth-store';

export default function TabsLayout() {
  const user = useAuthStore((state) => state.user);
  if (user?.status !== 'active') return <Redirect href={user ? '/(auth)/pending' : '/(auth)/login'} />;
  return <Tabs screenOptions={({ route }) => ({ headerShown: false, tabBarActiveTintColor: colors.primary,
    tabBarInactiveTintColor: colors.muted, tabBarStyle: { height: 72, paddingTop: 7, paddingBottom: 9, backgroundColor: colors.surface,
      borderTopColor: colors.border },
    tabBarLabelStyle: { fontSize: 12, fontWeight: '700' }, tabBarIcon: ({ color, size }) => {
      const icons: Record<string, keyof typeof Ionicons.glyphMap> = { index: 'home', trips: 'book', map: 'map', profile: 'person' };
      return <Ionicons name={icons[route.name] ?? 'ellipse'} color={color} size={size} />;
    } })}>
    <Tabs.Screen name="index" options={{ title: 'Home' }} /><Tabs.Screen name="trips" options={{ title: 'Journal' }} />
    <Tabs.Screen name="map" options={{ title: 'Map' }} /><Tabs.Screen name="profile" options={{ title: 'Profile' }} />
  </Tabs>;
}
