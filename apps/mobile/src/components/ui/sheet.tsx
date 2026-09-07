import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Animated,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, layout, radii, shadow, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';

type IconName = keyof typeof Ionicons.glyphMap;

interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  /** Turn off when the sheet holds its own scrolling list. */
  scrollable?: boolean;
}

/**
 * A sheet anchored to the bottom of the screen.
 *
 * Secondary choices belong next to the thumb, not in a dialog floating in the middle of
 * the screen: the sheet arrives from the edge it can be dismissed towards, and a drag on
 * the grabber closes it without hunting for a button.
 */
export function BottomSheet({ visible, onClose, title, subtitle, children, scrollable = true }: BottomSheetProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [progress] = useState(() => new Animated.Value(0));
  const [drag] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!visible) {
      // Reset rather than animate away: the modal's own fade already covers the exit.
      progress.setValue(0);
      drag.setValue(0);
      return;
    }
    Animated.spring(progress, { toValue: 1, useNativeDriver: true, speed: 16, bounciness: 3 }).start();
  }, [drag, progress, visible]);

  // Dragging the grabber down dismisses the sheet, the same direction it arrived from.
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) => gesture.dy > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderMove: (_event, gesture) => { if (gesture.dy > 0) drag.setValue(gesture.dy); },
    onPanResponderRelease: (_event, gesture) => {
      if (gesture.dy > 90 || gesture.vy > 0.8) onClose();
      else Animated.spring(drag, { toValue: 0, useNativeDriver: true, speed: 20, bounciness: 4 }).start();
    },
  }), [drag, onClose]);

  if (!visible) return null;

  const translateY = Animated.add(
    progress.interpolate({ inputRange: [0, 1], outputRange: [420, 0] }),
    drag,
  );

  return <Modal animationType="fade" onRequestClose={onClose} transparent visible>
    <View style={styles.root}>
      <Pressable
        accessibilityLabel={t('Close')}
        accessibilityRole="button"
        onPress={onClose}
        style={styles.backdrop}
      />
      <Animated.View
        accessibilityViewIsModal
        style={[
          styles.sheet,
          shadow.lg,
          { paddingBottom: Math.max(insets.bottom, spacing.lg), transform: [{ translateY }] },
        ]}
      >
        <View {...pan.panHandlers} style={styles.grabArea}>
          <View style={styles.grabber} />
        </View>
        {title ? <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>{title}</Text>
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          </View>
          <Pressable
            accessibilityLabel={t('Close')}
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.close, pressed && styles.pressed]}
          >
            <Ionicons color={colors.inkSoft} name="close" size={20} />
          </Pressable>
        </View> : null}
        {scrollable
          ? <KeyboardAwareScrollView
            bottomOffset={spacing.md}
            contentContainerStyle={styles.body}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {children}
          </KeyboardAwareScrollView>
          : <View style={styles.body}>{children}</View>}
      </Animated.View>
    </View>
  </Modal>;
}

/** One choice inside a sheet used as a menu. */
export function SheetAction({ icon, label, description, onPress, tone = 'default' }: {
  icon: IconName;
  label: string;
  description?: string;
  onPress: () => void;
  tone?: 'default' | 'danger';
}) {
  const accent = tone === 'danger' ? colors.danger : colors.primaryDark;
  return <Pressable
    accessibilityRole="button"
    onPress={onPress}
    style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
  >
    <View style={[styles.actionIcon, tone === 'danger' && styles.actionIconDanger]}>
      <Ionicons color={accent} name={icon} size={20} />
    </View>
    <View style={styles.actionCopy}>
      <Text style={[styles.actionLabel, tone === 'danger' && { color: colors.danger }]}>{label}</Text>
      {description ? <Text style={styles.actionDescription}>{description}</Text> : null}
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: {
    width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center', maxHeight: '86%',
    borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, backgroundColor: colors.surface,
  },
  grabArea: { paddingTop: spacing.sm, paddingBottom: spacing.xs, alignItems: 'center' },
  grabber: { width: 42, height: 5, borderRadius: 3, backgroundColor: colors.border },
  header: {
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.md,
  },
  headerCopy: { flex: 1, gap: 2 },
  title: { ...type.heading, color: colors.ink },
  subtitle: { ...type.caption, color: colors.muted },
  close: {
    width: 34, height: 34, borderRadius: 17, backgroundColor: colors.surfaceSunken,
    alignItems: 'center', justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
  body: { paddingHorizontal: spacing.lg, gap: spacing.xs },
  action: {
    minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, borderRadius: radii.md,
  },
  actionPressed: { backgroundColor: colors.surfaceSunken },
  actionIcon: {
    width: 40, height: 40, borderRadius: radii.sm, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center',
  },
  actionIconDanger: { backgroundColor: colors.dangerSoft },
  actionCopy: { flex: 1, gap: 1 },
  actionLabel: { ...type.bodyStrong, color: colors.ink },
  actionDescription: { ...type.caption, color: colors.muted },
});
