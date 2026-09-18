import { router } from 'expo-router';
import { Pressable, type StyleProp, type ViewStyle } from 'react-native';
import type { ReactNode } from 'react';

import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';
import type { Author } from '@/types/models';

/** Makes an author identity consistently open the member's profile. */
export function MemberProfileLink({ member, children, style }: {
  member: Author;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation();
  const viewerId = useAuthStore((state) => state.user?.id);
  return <Pressable
    accessibilityHint={t("Opens %{name}'s profile", { name: member.name })}
    accessibilityLabel={t('%{name} profile picture', { name: member.name })}
    accessibilityRole="button"
    onPress={() => router.push(member.id === viewerId ? '/(tabs)/profile' : `/member/${member.id}` as never)}
    style={({ pressed }) => [style, pressed && { opacity: 0.7 }]}
  >
    {children}
  </Pressable>;
}
