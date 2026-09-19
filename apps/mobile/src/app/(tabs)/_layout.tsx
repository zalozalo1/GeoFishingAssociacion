import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, Tabs } from 'expo-router';
import { Platform, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, layout, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { useChatsQuery } from '@/hooks/use-chats';
import { useAuthStore } from '@/stores/auth-store';

/** Solid glyphs mark the tab you are on; outlines mark the ones you are not. */
const icons: Record<string, { active: keyof typeof Ionicons.glyphMap; idle: keyof typeof Ionicons.glyphMap }> = {
  index: { active: 'home', idle: 'home-outline' },
  trips: { active: 'book', idle: 'book-outline' },
  map: { active: 'map', idle: 'map-outline' },
  chats: { active: 'chatbubbles', idle: 'chatbubbles-outline' },
  profile: { active: 'person-circle', idle: 'person-circle-outline' },
};

const ANDROID_TAB_BAR_LIFT = 3;

export default function TabsLayout() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((state) => state.user);
  const chatsQuery = useChatsQuery(user?.status === 'active');
  const totalUnread = chatsQuery.data?.pages[0]?.totalUnread ?? 0;
  if (user?.status !== 'active') return <Redirect href={user ? '/(auth)/pending' : '/(auth)/login'} />;
  // Some Android devices report a zero bottom inset for the transparent three-button
  // navigation bar. Reserve its standard 56dp height when that happens, so labels and
  // targets stay entirely above the system controls.
  const tabBarSafeAreaInsets = {
    bottom: Math.max(
      insets.bottom,
      Platform.OS === 'ios' ? spacing.xl : layout.touch + spacing.md + ANDROID_TAB_BAR_LIFT,
    ),
  };

  return <Tabs
    safeAreaInsets={tabBarSafeAreaInsets}
    screenOptions={({ route }) => ({
      headerShown: false,
      tabBarActiveTintColor: colors.primary,
      tabBarInactiveTintColor: colors.faint,
      tabBarStyle: styles.bar,
      tabBarItemStyle: styles.item,
      tabBarLabelStyle: styles.label,
      tabBarHideOnKeyboard: true,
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
    <Tabs.Screen name="chats" options={{
      title: t('Chats'),
      tabBarBadge: totalUnread > 0 ? (totalUnread > 99 ? '99+' : totalUnread) : undefined,
      tabBarBadgeStyle: styles.badge,
    }} />
    <Tabs.Screen name="profile" options={{ title: t('Profile') }} />
  </Tabs>;
}

const styles = StyleSheet.create({
  bar: {
    paddingTop: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  item: { paddingVertical: 2 },
  label: { ...type.caption, fontSize: 11, fontWeight: '600' },
  badge: { backgroundColor: colors.coral, color: colors.white, fontSize: 10 },
});
