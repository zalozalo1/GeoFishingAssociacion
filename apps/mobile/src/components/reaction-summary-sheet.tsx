import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet, InlineError, Skeleton } from '@/components/ui';
import { reactionStyles } from '@/constants/reactions';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useReactionSummaryQuery } from '@/hooks/use-social';
import { countLabel } from '@/i18n';
import { useTranslation } from '@/i18n/use-translation';
import { REACTIONS, type Reaction } from '@/types/models';

interface ReactionSummarySheetProps {
  tripId: string;
  spotName: string;
  visible: boolean;
  viewerReaction: Reaction | null;
  onClose: () => void;
  onReact: (reaction: Reaction | null) => void;
}

/**
 * The breakdown behind a trip's reaction total, plus a place to change your own.
 *
 * The total on a card answers "did this land?"; this sheet answers "how?", and it is also
 * the least fiddly way to switch a reaction — the options are full rows rather than a
 * long press onto a 42-point target.
 */
export function ReactionSummarySheet({
  tripId, spotName, visible, viewerReaction, onClose, onReact,
}: ReactionSummarySheetProps) {
  const { language, t } = useTranslation();
  const summaryQuery = useReactionSummaryQuery(tripId, visible);
  const counts = summaryQuery.data?.counts.filter((entry) => entry.count > 0) ?? [];
  const total = summaryQuery.data?.total ?? 0;

  return <BottomSheet
    onClose={onClose}
    subtitle={total
      ? t('%{members} reacted to %{spot}', { members: countLabel(total, 'member', language), spot: spotName })
      : spotName}
    title={t('Reactions')}
    visible={visible}
  >
    {summaryQuery.isPending ? <View style={styles.loading}>
      {[0, 1, 2].map((row) => <View key={row} style={styles.loadingRow}>
        <Skeleton height={38} radius={19} width={38} />
        <Skeleton height={12} width="46%" />
      </View>)}
    </View> : null}

    {summaryQuery.isError && !summaryQuery.data
      ? <InlineError body={summaryQuery.error.message} onRetry={() => void summaryQuery.refetch()} />
      : null}

    {summaryQuery.data ? <View style={styles.rows}>
      {counts.length ? counts.map((entry) => {
        const style = reactionStyles[entry.reaction];
        const share = total ? Math.round((entry.count / total) * 100) : 0;
        return <View
          accessibilityLabel={`${countLabel(entry.count, 'reaction', language)} · ${t(style.label)}`}
          key={entry.reaction}
          style={styles.row}
        >
          <View style={[styles.rowIcon, { backgroundColor: style.soft }]}>
            <Ionicons color={style.tint} name={style.icon} size={19} />
          </View>
          <View style={styles.rowCopy}>
            <View style={styles.rowHead}>
              <Text style={styles.rowLabel}>{t(style.label)}</Text>
              <Text style={styles.rowCount}>{entry.count}</Text>
            </View>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${Math.max(share, 4)}%`, backgroundColor: style.tint }]} />
            </View>
          </View>
        </View>;
      }) : <Text style={styles.empty}>{t('No reactions yet. Be the first.')}</Text>}
    </View> : null}

    <View style={styles.picker}>
      <Text style={styles.pickerTitle}>{t('Your reaction')}</Text>
      <View style={styles.pickerRow}>
        {REACTIONS.map((reaction) => {
          const style = reactionStyles[reaction];
          const selected = viewerReaction === reaction;
          return <Pressable
            accessibilityLabel={t(style.label)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            key={reaction}
            onPress={() => onReact(selected ? null : reaction)}
            style={({ pressed }) => [
              styles.option,
              selected && { backgroundColor: style.soft, borderColor: style.tint },
              pressed && styles.optionPressed,
            ]}
          >
            <Ionicons
              color={selected ? style.tint : colors.muted}
              name={selected ? style.icon : style.outlineIcon}
              size={22}
            />
            <Text numberOfLines={1} style={[styles.optionLabel, selected && { color: style.tint }]}>{t(style.label)}</Text>
          </Pressable>;
        })}
      </View>
      {viewerReaction ? <Pressable
        accessibilityRole="button"
        onPress={() => onReact(null)}
        style={({ pressed }) => [styles.clear, pressed && styles.optionPressed]}
      >
        <Text style={styles.clearText}>{t('Remove my reaction')}</Text>
      </Pressable> : null}
    </View>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  loading: { gap: spacing.md, paddingVertical: spacing.sm },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  rows: { gap: spacing.md, paddingBottom: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  rowIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  rowCopy: { flex: 1, gap: 6 },
  rowHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  rowLabel: { ...type.bodyStrong, color: colors.ink },
  rowCount: { ...type.callout, fontWeight: '700', color: colors.muted },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.surfaceSunken, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  empty: { ...type.body, color: colors.muted, paddingVertical: spacing.sm },
  picker: {
    gap: spacing.md, marginTop: spacing.sm, paddingTop: spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border,
  },
  pickerTitle: { ...type.overline, color: colors.muted },
  pickerRow: { flexDirection: 'row', gap: spacing.sm },
  option: {
    flex: 1, minHeight: 76, borderRadius: radii.md, borderWidth: 1.5, borderColor: colors.borderSoft,
    backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 4,
  },
  optionPressed: { opacity: 0.72 },
  optionLabel: { ...type.caption, fontSize: 11, fontWeight: '700', color: colors.muted },
  clear: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  clearText: { ...type.callout, fontWeight: '700', color: colors.danger },
});
