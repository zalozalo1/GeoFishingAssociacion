import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AuthenticatedImage } from '@/components/authenticated-image';
import { ReactionBar, reactionLabel } from '@/components/reaction-bar';
import { Avatar, Card, ErrorState, IconButton, InlineError, LoadingState, MetricChip } from '@/components/ui';
import { LocationPickerMap } from '@/components/LocationPickerMap';
import { colors, radii, spacing } from '@/constants/colors';
import { useSetReactionMutation } from '@/hooks/use-social';
import { useDeleteTripMutation, useTripDetailsQuery } from '@/hooks/use-trips';
import { useAuthStore } from '@/stores/auth-store';
import type { Reaction } from '@/types/models';

const fallback = require('../../../assets/images/fisherman-hero.jpg');

export default function Detail() {
  const { id } = useLocalSearchParams<{ id: string }>(); const user = useAuthStore((state) => state.user);
  const detailsQuery = useTripDetailsQuery(id, Boolean(user));
  const deleteMutation = useDeleteTripMutation();
  const reactionMutation = useSetReactionMutation();
  if (!user) return null;
  if (detailsQuery.isPending) return <LoadingState label="Loading trip details" />;
  if (detailsQuery.isError && !detailsQuery.data) return <ErrorState title="Trip unavailable" body={detailsQuery.error.message}
    onRetry={() => void detailsQuery.refetch()} />;
  const details = detailsQuery.data;
  const { trip } = details;
  const cover = details.photos[0];
  const isOwn = trip.userId === user.id;
  const react = async (reaction: Reaction | null) => {
    try {
      await reactionMutation.mutateAsync({ tripId: trip.id, reaction, previous: trip.viewerReaction });
    } catch (error) {
      Alert.alert('Could not save your reaction', error instanceof Error ? error.message : 'Try again');
    }
  };
  const confirmDelete = () => Alert.alert(`Delete ${trip.spotName}?`, `This removes the trip, ${details.catches.length} catches, ${details.photos.length} photos and every comment on it.`, [
    { text: 'Keep trip', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => {
      try {
        await deleteMutation.mutateAsync({ id: trip.id, version: trip.version, photoCount: trip.photoCount });
        router.replace('/(tabs)/trips');
      } catch (error) {
        Alert.alert('Could not delete trip', error instanceof Error ? error.message : 'Try again');
      }
    } },
  ]);
  const duration = Math.max(0, new Date(trip.endedAt).getTime() - new Date(trip.startedAt).getTime());
  const durationLabel = `${Math.floor(duration / 3600000)}h ${Math.floor((duration % 3600000) / 60000)}m`;
  const hasWeatherMetrics = Boolean(trip.airPressureHpa || trip.waterTemperature != null
    || trip.airTemperatureC != null || trip.windSpeedKph != null || trip.weatherSummary);
  return <ScrollView contentContainerStyle={styles.content}
    refreshControl={<RefreshControl refreshing={detailsQuery.isRefetching}
      onRefresh={() => void detailsQuery.refetch()} tintColor={colors.primary} />}>
    {detailsQuery.isError ? <View style={styles.inlineError}><InlineError body={detailsQuery.error.message}
      onRetry={() => void detailsQuery.refetch()} /></View> : null}
    <View style={styles.authorRow}><Avatar name={trip.author.name} /><View style={styles.authorCopy}><Text style={styles.author}>{trip.author.name}{isOwn ? <Text style={styles.youTag}>  ·  You</Text> : null}</Text><Text style={styles.authorMeta}>{new Date(trip.startedAt).toLocaleString()}</Text></View>{isOwn ? <><IconButton icon="create-outline" label={`Edit trip at ${trip.spotName}`} color={colors.primaryDark} onPress={() => router.push({ pathname: '/trip/edit', params: { id: trip.id } })} /><IconButton icon="trash-outline" label={`Delete trip at ${trip.spotName}`} color={colors.danger} onPress={confirmDelete} /></> : null}</View>
    <View style={styles.hero}>
      {cover ? <AuthenticatedImage accessibilityLabel={`Fishing trip at ${trip.spotName}`} ownerId={trip.userId}
        photoId={cover.id} version={cover.version} style={styles.heroImage} />
        : <Image accessibilityLabel="Fishing" source={fallback} style={styles.heroImage} contentFit="cover" />}
      {!cover ? <View style={styles.scrim} /> : null}<View style={styles.heroCopy}><Text style={styles.spot}>{trip.spotName}</Text><Text style={styles.date}>{durationLabel} · {trip.fishingMode}</Text></View>
    </View>
    <ReactionBar
      commentCount={trip.commentCount}
      onOpenComments={() => router.push({ pathname: '/trip/comments', params: { id: trip.id } })}
      onReact={(reaction) => void react(reaction)}
      reactionCount={trip.reactionCount}
      viewerReaction={trip.viewerReaction}
    />
    {details.reactionSummary.length ? <View style={styles.reactionSummary}>
      {details.reactionSummary.map((entry) => <MetricChip icon="ellipse" key={entry.reaction}>
        {`${reactionLabel(entry.reaction)} ${entry.count}`}
      </MetricChip>)}
    </View> : null}
    {trip.notes ? <Text style={styles.caption}><Text style={styles.author}>{trip.author.name} </Text>{trip.notes}</Text> : null}
    <View style={styles.metrics}><MetricChip icon="fish-outline">{details.catches.length} catches</MetricChip><MetricChip icon="flash-outline">{trip.biteCount ?? 0} bites</MetricChip><MetricChip icon={trip.fishingMode === 'boat' ? 'boat-outline' : 'walk-outline'}>{trip.fishingMode}</MetricChip></View>

    <Text style={styles.section}>Trip setup</Text>
    <Card style={styles.infoCard}><InfoRow icon="options-outline" label="Setup" value={trip.equipment} /><InfoRow icon="fish-outline" label="Bait" value={trip.initialBait === trip.currentBait ? trip.initialBait : `${trip.initialBait} → ${trip.currentBait}`} />{trip.targetSpecies ? <InfoRow icon="locate-outline" label="Targets" value={trip.targetSpecies} /> : null}</Card>
    {(hasWeatherMetrics || trip.weatherDescription) ? <><Text style={styles.section}>Conditions</Text>{hasWeatherMetrics ? <View style={styles.conditions}>
      {trip.airTemperatureC != null ? <Condition icon="thermometer-outline" value={`${trip.airTemperatureC}°C`} label="Air" /> : null}
      {trip.windSpeedKph != null ? <Condition icon="leaf-outline" value={`${trip.windSpeedKph} km/h`} label="Wind" /> : null}
      {trip.airPressureHpa ? <Condition icon="speedometer-outline" value={`${Math.round(trip.airPressureHpa)} hPa`} label="Pressure" /> : null}
      {trip.waterTemperature != null ? <Condition icon="water-outline" value={`${trip.waterTemperature}°C`} label="Water" /> : null}
      {trip.weatherSummary ? <Condition icon="partly-sunny-outline" value={trip.weatherSummary} label="Weather" /> : null}
    </View> : null}
    {trip.weatherDescription ? <Card style={styles.weatherDescriptionCard}><Ionicons name="document-text-outline" size={22} color={colors.primaryDark} /><View style={styles.weatherDescriptionCopy}><Text style={styles.weatherDescriptionLabel}>Weather description</Text><Text style={styles.weatherDescriptionText}>{trip.weatherDescription}</Text></View></Card> : null}</> : null}

    {(trip.catchRating || trip.catchReview) ? <><Text style={styles.section}>Catch review</Text><Card style={styles.reviewCard}>
      {trip.catchRating ? <View accessibilityLabel={`${trip.catchRating} out of 5 stars`} style={styles.reviewStars}>{[1, 2, 3, 4, 5].map((star) => <Ionicons key={star} name={star <= trip.catchRating! ? 'star' : 'star-outline'} size={27} color={colors.accent} />)}</View> : null}
      {trip.catchReview ? <Text style={styles.reviewText}>{trip.catchReview}</Text> : null}
    </Card></> : null}

    <Text style={styles.section}>Fishing spot</Text><View style={styles.mapWrap}><LocationPickerMap latitude={trip.latitude} longitude={trip.longitude} onLocationChange={() => {}} height={210} editable={false} /></View>
    <Text style={styles.coordinates}>{trip.latitude.toFixed(5)}, {trip.longitude.toFixed(5)}</Text>

    {details.photos.length ? <><Text style={styles.section}>Photos <Text style={styles.count}>{details.photos.length}</Text></Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photos}>{details.photos.map((photo) => <AuthenticatedImage accessibilityLabel="Trip photo" key={photo.id} ownerId={trip.userId} photoId={photo.id} version={photo.version} style={styles.photo} />)}</ScrollView></> : null}
    <Text style={styles.section}>Catches <Text style={styles.count}>{details.catches.length}</Text></Text>
    {details.catches.length ? details.catches.map((item) => <Card key={item.id} style={styles.catchCard}><View style={styles.fishIcon}><Ionicons name="fish" size={24} color={colors.primaryDark} /></View><View style={styles.catchCopy}><Text style={styles.catch}>{item.species}</Text><Text style={styles.meta}>{item.weight ?? '—'} kg · {item.length ?? '—'} cm · {item.bait}</Text></View><Text style={styles.catchTime}>{new Date(item.occurredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text></Card>) : <Text style={styles.emptyText}>No catches recorded on this trip.</Text>}
    {details.events.length ? <><Text style={styles.section}>Timeline</Text>{details.events.map((event) => <View key={event.id} style={styles.timeline}><View style={styles.timelineDot} /><View style={styles.timelineCopy}><Text style={styles.timelineTitle}>{event.type.replace('_', ' ')}</Text><Text style={styles.meta}>{event.value || new Date(event.occurredAt).toLocaleTimeString()}</Text></View></View>)}</> : null}
    <Text style={styles.section}>Comments <Text style={styles.count}>{trip.commentCount}</Text></Text>
    <Pressable accessibilityRole="button" accessibilityLabel="Open comments"
      onPress={() => router.push({ pathname: '/trip/comments', params: { id: trip.id } })}
      style={({ pressed }) => [styles.commentsLink, pressed && styles.commentsLinkPressed]}>
      <Ionicons color={colors.primaryDark} name="chatbubbles-outline" size={22} />
      <Text style={styles.commentsLinkText}>
        {trip.commentCount ? `Read all ${trip.commentCount} comments` : 'Be the first to comment'}
      </Text>
      <Ionicons color={colors.primary} name="chevron-forward" size={20} />
    </Pressable>
    <Text style={styles.sourceNote}>{trip.weatherSource ? `Weather suggested by ${trip.weatherSource}${trip.weatherObservedAt ? ` at ${new Date(trip.weatherObservedAt).toLocaleString()}` : ''}.` : ''}</Text>
  </ScrollView>;
}

function InfoRow({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }) { return <View style={styles.infoRow}><Ionicons name={icon} size={20} color={colors.primary} /><View style={styles.infoCopy}><Text style={styles.infoLabel}>{label}</Text><Text style={styles.infoValue}>{value}</Text></View></View>; }
function Condition({ icon, value, label }: { icon: keyof typeof Ionicons.glyphMap; value: string; label: string }) { return <View style={styles.condition}><Ionicons name={icon} size={23} color={colors.primaryDark} /><Text numberOfLines={2} style={styles.conditionValue}>{value}</Text><Text style={styles.conditionLabel}>{label}</Text></View>; }

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 48, backgroundColor: colors.background }, authorRow: { minHeight: 66, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center' }, authorCopy: { flex: 1, marginLeft: 10 }, author: { color: colors.ink, fontWeight: '900' }, youTag: { color: colors.muted, fontSize: 12, fontWeight: '700' }, authorMeta: { color: colors.muted, fontSize: 12, marginTop: 2 },
  hero: { width: '100%', aspectRatio: 4 / 3, justifyContent: 'flex-end', overflow: 'hidden', backgroundColor: colors.water }, heroImage: { ...StyleSheet.absoluteFill }, scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(5,43,64,0.20)' }, heroCopy: { padding: spacing.lg, backgroundColor: 'rgba(5,43,64,0.42)' }, spot: { color: colors.white, fontSize: 29, fontWeight: '900', letterSpacing: -0.7 }, date: { color: '#E5F2EF', marginTop: 4 },
  caption: { color: colors.inkSoft, paddingHorizontal: spacing.md, lineHeight: 21, marginTop: 12, marginBottom: 12 }, metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingHorizontal: spacing.md },
  section: { color: colors.ink, fontSize: 20, fontWeight: '900', marginTop: spacing.lg, marginBottom: spacing.sm, paddingHorizontal: spacing.md }, count: { color: colors.muted, fontSize: 15 }, infoCard: { marginHorizontal: spacing.md, gap: spacing.md },
  infoRow: { flexDirection: 'row', gap: 11, alignItems: 'flex-start' }, infoCopy: { flex: 1 }, infoLabel: { color: colors.muted, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.8 }, infoValue: { color: colors.ink, lineHeight: 21, marginTop: 2, fontWeight: '600' },
  conditions: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: spacing.md, gap: spacing.sm }, condition: { flexGrow: 1, flexBasis: '30%', minHeight: 106, borderRadius: radii.md, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', padding: 9 }, conditionValue: { color: colors.ink, fontSize: 15, fontWeight: '900', textAlign: 'center', marginTop: 7 }, conditionLabel: { color: colors.muted, fontSize: 10, marginTop: 3, textAlign: 'center' },
  weatherDescriptionCard: { marginHorizontal: spacing.md, marginTop: spacing.sm, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, backgroundColor: colors.surface },
  weatherDescriptionCopy: { flex: 1 }, weatherDescriptionLabel: { color: colors.muted, fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.7 },
  weatherDescriptionText: { color: colors.inkSoft, fontSize: 14, lineHeight: 21, marginTop: 4 },
  mapWrap: { marginHorizontal: spacing.md, borderRadius: radii.lg, overflow: 'hidden' }, coordinates: { color: colors.muted, fontSize: 11, textAlign: 'center', marginTop: 7 }, photos: { paddingHorizontal: spacing.md, gap: spacing.sm }, photo: { width: 245, height: 245, borderRadius: radii.lg },
  reviewCard: { marginHorizontal: spacing.md, gap: spacing.sm }, reviewStars: { flexDirection: 'row', gap: 4 }, reviewText: { color: colors.inkSoft, fontSize: 15, lineHeight: 22 },
  catchCard: { marginHorizontal: spacing.md, marginBottom: spacing.sm, flexDirection: 'row', alignItems: 'center' }, fishIcon: { width: 45, height: 45, borderRadius: 15, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }, catchCopy: { flex: 1, marginLeft: 11 }, catch: { fontWeight: '900', color: colors.ink, fontSize: 16 }, meta: { color: colors.muted, marginTop: 3, fontSize: 12 }, catchTime: { color: colors.muted, fontSize: 11 }, emptyText: { color: colors.muted, paddingHorizontal: spacing.md },
  timeline: { minHeight: 58, flexDirection: 'row', marginHorizontal: spacing.lg }, timelineDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary, marginTop: 6, marginRight: 13 }, timelineCopy: { flex: 1, borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 12, marginBottom: 12 }, timelineTitle: { color: colors.ink, fontWeight: '800', textTransform: 'capitalize' }, sourceNote: { color: colors.muted, fontSize: 10, textAlign: 'center', padding: spacing.lg },
  inlineError: { paddingHorizontal: spacing.md, paddingTop: spacing.md },
  reactionSummary: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  commentsLink: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginHorizontal: spacing.md, minHeight: 54, paddingHorizontal: spacing.md, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  commentsLinkPressed: { opacity: 0.85 },
  commentsLinkText: { flex: 1, color: colors.ink, fontWeight: '800' },
});
