import { Ionicons } from '@expo/vector-icons';
import { Redirect, Tabs } from 'expo-router';
import { Platform, StyleSheet } from 'react-native';

import { colors, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';

/** Solid glyphs mark the tab you are on; outlines mark the ones you are not. */
const icons: Record<string, { active: keyof typeof Ionicons.glyphMap; idle: keyof typeof Ionicons.glyphMap }> = {
  index: { active: 'home', idle: 'home-outline' },
  trips: { active: 'book', idle: 'book-outline' },
  map: { active: 'map', idle: 'map-outline' },
  profile: { active: 'person-circle', idle: 'person-circle-outline' },
};

export default function TabsLayout() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  if (user?.status !== 'active') return <Redirect href={user ? '/(auth)/pending' : '/(auth)/login'} />;

  return <Tabs
    screenOptions={({ route }) => ({
      headerShown: false,
      tabBarActiveTintColor: colors.primary,
      tabBarInactiveTintColor: colors.faint,
      tabBarStyle: styles.bar,
      tabBarItemStyle: styles.item,
      tabBarLabelStyle: styles.label,
      tabBarIcon: ({ color, focused, size }) => {
        const glyph = icons[route.name];
        return <Ionicons
          color={color}
          name={focused ? glyph?.active ?? 'ellipse' : glyph?.idle ?? 'ellipse-outline'}
          size={size}
        />;
      },
    })}
  >
    <Tabs.Screen name="index" options={{ title: t('Home') }} />
    <Tabs.Screen name="trips" options={{ title: t('Journal') }} />
    <Tabs.Screen name="map" options={{ title: t('Map') }} />
    <Tabs.Screen name="profile" options={{ title: t('Profile') }} />
  </Tabs>;
}

const styles = StyleSheet.create({
  bar: {
    height: Platform.OS === 'ios' ? 84 : 68,
    paddingTop: spacing.sm,
    paddingBottom: Platform.OS === 'ios' ? spacing.xl : spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  item: { paddingVertical: 2 },
  label: { ...type.caption, fontSize: 11, fontWeight: '600' },
});
