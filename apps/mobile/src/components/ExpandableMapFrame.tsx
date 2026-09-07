import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Keyboard, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, radii, shadow, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';

interface ExpandableMapFrameProps {
  height: number;
  title: string;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  renderMap: (expanded: boolean) => ReactNode;
}

export function ExpandableMapFrame({
  height,
  title,
  expanded,
  onExpandedChange,
  renderMap,
}: ExpandableMapFrameProps) {
  const { t } = useTranslation();
  const close = () => onExpandedChange(false);
  const open = () => { Keyboard.dismiss(); onExpandedChange(true); };

  return <>
    <View style={[styles.frame, { height }]}>
      {!expanded ? renderMap(false) : null}
      <Pressable
        accessibilityHint={t('Opens a larger map with more room for gestures')}
        accessibilityLabel={t('Expand %{title}', { title })}
        accessibilityRole="button"
        onPress={open}
        style={({ pressed }) => [styles.expandButton, pressed && styles.pressed]}
      >
        <Ionicons color={colors.primaryDark} name="expand-outline" size={23} />
      </Pressable>
    </View>
    <Modal
      animationType="fade"
      onRequestClose={close}
      presentationStyle="fullScreen"
      statusBarTranslucent={false}
      visible={expanded}
    >
      <SafeAreaView accessibilityViewIsModal style={styles.modal}>
        <View style={styles.modalHeader}>
          <View style={styles.modalTitleCopy}>
            <Text style={styles.modalEyebrow}>{t('FULL-SCREEN MAP')}</Text>
            <Text numberOfLines={1} style={styles.modalTitle}>{title}</Text>
          </View>
          <Pressable
            accessibilityLabel={t('Close full-screen map')}
            accessibilityRole="button"
            onPress={close}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons color={colors.white} name="close" size={26} />
          </Pressable>
        </View>
        <View style={styles.fullMap}>{expanded ? renderMap(true) : null}</View>
      </SafeAreaView>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden', borderRadius: radii.lg, borderWidth: 1, borderColor: colors.borderSoft,
    backgroundColor: colors.backgroundAlt,
  },
  expandButton: {
    position: 'absolute', zIndex: 5, right: spacing.md, top: spacing.md, width: 44, height: 44,
    borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.glass,
    ...shadow.md,
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.96 }] },
  modal: { flex: 1, backgroundColor: colors.navyDeep },
  modalHeader: {
    minHeight: 68, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.navyDeep,
  },
  modalTitleCopy: { flex: 1, gap: 2 },
  modalEyebrow: { ...type.overline, color: '#8FCFC7' },
  modalTitle: { ...type.subhead, color: colors.white },
  closeButton: {
    width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  fullMap: { flex: 1, overflow: 'hidden', backgroundColor: colors.backgroundAlt },
});
