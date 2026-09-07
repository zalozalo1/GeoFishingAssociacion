import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Easing, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';

import { Button } from './buttons';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * A placeholder shaped like the content that is coming.
 *
 * A skeleton keeps the layout still while the first page loads, so the screen settles
 * instead of jumping from a centred spinner to a full list.
 */
export function Skeleton({ width, height, radius = radii.sm, style }: {
  width?: number | `${number}%`;
  height: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const [pulse] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 720, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 720, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return <Animated.View
    style={[
      styles.skeleton,
      { width, height, borderRadius: radius },
      { opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0.9] }) },
      style,
    ]}
  />;
}

/** The shape of one trip post, used while the journal's first page arrives. */
export function PostSkeleton() {
  return <View style={styles.postSkeleton}>
    <View style={styles.postSkeletonHead}>
      <Skeleton height={42} width={42} radius={21} />
      <View style={styles.postSkeletonCopy}>
        <Skeleton height={13} width="52%" />
        <Skeleton height={11} width="34%" />
      </View>
    </View>
    <Skeleton height={220} radius={0} />
    <View style={styles.postSkeletonBody}>
      <Skeleton height={16} width="62%" />
      <Skeleton height={12} width="94%" />
      <Skeleton height={12} width="78%" />
    </View>
  </View>;
}

export function FeedSkeleton({ count = 3 }: { count?: number }) {
  const { t } = useTranslation();
  return <View accessibilityLabel={t('Loading trips')} accessibilityRole="progressbar" style={styles.feedSkeleton}>
    {Array.from({ length: count }, (_, index) => <PostSkeleton key={index} />)}
  </View>;
}

export function EmptyState({ icon = 'sparkles-outline', title, body, action }: {
  icon?: IconName;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return <View style={styles.state}>
    <View style={styles.stateIcon}><Ionicons color={colors.primary} name={icon} size={30} /></View>
    <Text style={styles.stateTitle}>{title}</Text>
    <Text style={styles.stateBody}>{body}</Text>
    {action ? <View style={styles.stateAction}>{action}</View> : null}
  </View>;
}

export function LoadingState({ label }: { label?: string }) {
  const { t } = useTranslation();
  const resolvedLabel = label ?? t('Loading');
  return <View accessibilityLabel={resolvedLabel} accessibilityRole="progressbar" style={styles.state}>
    <ActivityIndicator color={colors.primary} size="large" />
    <Text style={styles.stateBody}>{resolvedLabel}</Text>
  </View>;
}

export function ErrorState({ title, body, onRetry }: {
  title?: string;
  body: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return <View style={styles.state}>
    <View style={[styles.stateIcon, styles.stateIconDanger]}>
      <Ionicons color={colors.danger} name="cloud-offline-outline" size={30} />
    </View>
    <Text accessibilityLiveRegion="polite" style={styles.stateTitle}>{title ?? t('Could not load')}</Text>
    <Text style={styles.stateBody}>{body}</Text>
    <View style={styles.stateAction}>
      <Button icon="refresh" title={t('Try again')} variant="secondary" onPress={onRetry} />
    </View>
  </View>;
}

/** A non-blocking banner: the screen already has content, this refresh simply failed. */
export function InlineError({ body, onRetry }: { body: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return <View accessibilityRole="alert" style={styles.inlineError}>
    <Ionicons color={colors.danger} name="alert-circle" size={19} />
    <View style={styles.inlineCopy}>
      <Text style={styles.inlineTitle}>{t('Could not refresh')}</Text>
      <Text style={styles.inlineBody}>{body}</Text>
    </View>
    <Button size="sm" title={t('Retry')} variant="ghost" onPress={onRetry} />
  </View>;
}

const styles = StyleSheet.create({
  skeleton: { backgroundColor: colors.surfaceSunken },
  feedSkeleton: { gap: spacing.sm },
  postSkeleton: { backgroundColor: colors.surface, paddingVertical: spacing.md, gap: spacing.md },
  postSkeletonHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  postSkeletonCopy: { flex: 1, gap: 7 },
  postSkeletonBody: { paddingHorizontal: spacing.lg, gap: 9 },
  state: { paddingVertical: spacing.huge, paddingHorizontal: spacing.xl, alignItems: 'center', gap: spacing.sm },
  stateIcon: {
    width: 64, height: 64, borderRadius: 32, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xs,
  },
  stateIconDanger: { backgroundColor: colors.dangerSoft },
  stateTitle: { ...type.heading, color: colors.ink, textAlign: 'center' },
  stateBody: { ...type.body, color: colors.muted, textAlign: 'center', maxWidth: 320 },
  stateAction: { marginTop: spacing.md, minWidth: 180 },
  inlineError: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md,
    borderRadius: radii.md, borderWidth: 1, borderColor: '#F3CFCB', backgroundColor: colors.dangerSoft,
    marginBottom: spacing.md,
  },
  inlineCopy: { flex: 1, gap: 1 },
  inlineTitle: { ...type.callout, fontWeight: '700', color: colors.danger },
  inlineBody: { ...type.caption, color: colors.inkSoft },
});
