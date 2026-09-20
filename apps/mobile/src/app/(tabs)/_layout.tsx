import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, Tabs } from 'expo-router';
import { StyleSheet } from 'react-native';
import { useEffect } from 'react';

import { colors, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { useChatsQuery } from '@/hooks/use-chats';
import { useNotificationUnreadCountQuery } from '@/hooks/use-notifications';
import { setApplicationNotificationBadge } from '@/services/chat-notifications';
import { useAuthStore } from '@/stores/auth-store';

/** Solid glyphs mark the tab you are on; outlines mark the ones you are not. */
const icons: Record<string, { active: keyof typeof Ionicons.glyphMap; idle: keyof typeof Ionicons.glyphMap }> = {
  index: { active: 'home', idle: 'home-outline' },
  trips: { active: 'book', idle: 'book-outline' },
  map: { active: 'map', idle: 'map-outline' },
  chats: { active: 'chatbubbles', idle: 'chatbubbles-outline' },
  profile: { active: 'person-circle', idle: 'person-circle-outline' },
};

const TAB_ITEM_LIFT = StyleSheet.hairlineWidth * 3;

export default function TabsLayout() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const chatsQuery = useChatsQuery(user?.status === 'active');
  const notificationCountQuery = useNotificationUnreadCountQuery(user?.status === 'active');
  const totalUnread = chatsQuery.data?.pages[0]?.totalUnread ?? 0;
  const activityUnread = notificationCountQuery.data ?? 0;
  useEffect(() => {
    setApplicationNotificationBadge(totalUnread + activityUnread);
  }, [activityUnread, totalUnread]);
  if (user?.status !== 'active') return <Redirect href={user ? '/(auth)/pending' : '/(auth)/login'} />;

  return <Tabs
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
    minHeight: 53,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  item: { transform: [{ translateY: -TAB_ITEM_LIFT }] },
  label: { ...type.caption, fontSize: 11, lineHeight: 15, fontWeight: '600' },
  badge: { backgroundColor: colors.coral, color: colors.white, fontSize: 10 },
});
