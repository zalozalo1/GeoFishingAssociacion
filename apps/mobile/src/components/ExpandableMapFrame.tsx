import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Keyboard, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, radii, spacing } from '@/constants/colors';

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
  const close = () => onExpandedChange(false);
  const open = () => { Keyboard.dismiss(); onExpandedChange(true); };

  return <>
    <View style={[styles.frame, { height }]}>
      {!expanded ? renderMap(false) : null}
      <Pressable
        accessibilityHint="Opens a larger map with more room for gestures"
        accessibilityLabel={`Expand ${title.toLowerCase()}`}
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
            <Text style={styles.modalEyebrow}>FULL-SCREEN MAP</Text>
            <Text numberOfLines={1} style={styles.modalTitle}>{title}</Text>
          </View>
          <Pressable
            accessibilityLabel="Close full-screen map"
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
  frame: { overflow: 'hidden', borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: '#DCEEEA' },
  expandButton: { position: 'absolute', zIndex: 5, right: spacing.sm, top: spacing.sm, width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255, 255, 255, 0.97)', borderWidth: 1, borderColor: colors.border, shadowColor: '#102A2E', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.18, shadowRadius: 5, elevation: 4 },
  pressed: { opacity: 0.78, transform: [{ scale: 0.96 }] },
  modal: { flex: 1, backgroundColor: colors.navy },
  modalHeader: { minHeight: 76, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.navy },
  modalTitleCopy: { flex: 1 }, modalEyebrow: { color: '#9DDDD3', fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  modalTitle: { color: colors.white, fontSize: 21, fontWeight: '900', marginTop: 2 },
  closeButton: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  fullMap: { flex: 1, overflow: 'hidden', backgroundColor: '#DCEEEA' },
});
