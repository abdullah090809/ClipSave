import { memo, useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Image, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../theme/ThemeContext';
import { spacing, borderRadius } from '../theme/spacing';
import { typography } from '../theme/typography';
import { formatDuration } from '../utils/formatters';
import { QUALITY_CHOICES } from '../utils/qualityPreference';
import { PlaylistVideo, ResolvedPlaylist } from '../types';

/** Rows shown at first, and added by each "Show more". A list can have 200 videos. */
const PAGE_SIZE = 20;

const VideoRow = memo(function VideoRow({
  video,
  position,
  selected,
  onToggle,
}: {
  video: PlaylistVideo;
  position: number;
  selected: boolean;
  onToggle: (id: string) => void;
}) {
  const { colors } = useTheme();
  const duration = video.durationSeconds ? formatDuration(video.durationSeconds) : '';
  return (
    <Pressable
      onPress={() => onToggle(video.id)}
      android_ripple={{ color: colors.ripple }}
      style={[styles.row, { borderTopColor: colors.surfaceBorder, opacity: selected ? 1 : 0.55 }]}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${position}. ${video.title}`}
    >
      <Ionicons
        name={selected ? 'checkbox' : 'square-outline'}
        size={22}
        color={selected ? colors.primary : colors.textMuted}
      />
      {video.thumbnailUrl ? (
        <Image source={{ uri: video.thumbnailUrl }} style={styles.thumbnail} resizeMode="cover" />
      ) : (
        <View style={[styles.thumbnail, styles.thumbnailEmpty, { backgroundColor: colors.surfaceContainerHigh }]}>
          <Ionicons name="film-outline" size={18} color={colors.textMuted} />
        </View>
      )}
      <View style={styles.rowText}>
        <Text style={[typography.bodySmall, { color: colors.textPrimary, fontWeight: '600' }]} numberOfLines={2}>
          {video.title}
        </Text>
        <Text style={[typography.caption, { color: colors.textMuted, marginTop: 2 }]} numberOfLines={1}>
          {[duration, video.author].filter(Boolean).join(' • ')}
        </Text>
      </View>
    </Pressable>
  );
});

export function PlaylistPicker({
  playlist,
  initialQuality,
  busy,
  onDownload,
  onClose,
}: {
  playlist: ResolvedPlaylist;
  initialQuality: string;
  busy: boolean;
  onDownload: (videos: PlaylistVideo[], quality: string) => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  const [quality, setQuality] = useState(initialQuality);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const total = playlist.videos.length;
  const chosen = useMemo(() => playlist.videos.filter((v) => !skipped.has(v.id)), [playlist, skipped]);
  const allSelected = chosen.length === total;
  const hiddenCount = total - visibleCount;

  const toggle = useCallback((id: string) => {
    setSkipped((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const notes = [
    playlist.truncated ? `This list is longer. Only the first ${playlist.maxVideos} videos are shown.` : '',
    playlist.unavailableCount > 0
      ? `${playlist.unavailableCount} private or deleted ${playlist.unavailableCount === 1 ? 'video was' : 'videos were'} left out.`
      : '',
  ].filter(Boolean);

  const disabled = busy || chosen.length === 0;

  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceContainer, borderColor: colors.surfaceBorder }]}>
      <View style={styles.header}>
        <View style={styles.rowText}>
          <Text style={[typography.bodyMedium, { color: colors.textPrimary, fontWeight: '700' }]} numberOfLines={2}>
            {playlist.title}
          </Text>
          <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 2 }]}>
            {playlist.platform === 'youtube' ? 'YouTube playlist' : 'TikTok collection'}
            {` • ${total} ${total === 1 ? 'video' : 'videos'}`}
          </Text>
        </View>
        <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close list">
          <Ionicons name="close" size={20} color={colors.textMuted} />
        </Pressable>
      </View>

      {notes.map((note) => (
        <Text key={note} style={[typography.caption, { color: colors.textSecondary, marginTop: spacing.xs }]}>
          {note}
        </Text>
      ))}

      <Text style={[typography.captionMedium, styles.sectionLabel, { color: colors.textSecondary }]}>
        Quality for all videos
      </Text>
      <View style={styles.pills}>
        {QUALITY_CHOICES.map((choice) => {
          const isSelected = choice.id === quality;
          return (
            <Pressable
              key={choice.id}
              onPress={() => setQuality(choice.id)}
              style={[
                styles.pill,
                {
                  backgroundColor: isSelected ? colors.primary : colors.surfaceContainerHigh,
                  borderColor: isSelected ? colors.primary : colors.outlineVariant,
                },
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`Quality: ${choice.label}`}
            >
              <Text
                style={[
                  typography.micro,
                  { color: isSelected ? colors.onPrimary : colors.textPrimary, fontWeight: isSelected ? '700' : '600' },
                ]}
              >
                {choice.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Pressable
        onPress={() => onDownload(chosen, quality)}
        disabled={disabled}
        android_ripple={{ color: colors.ripplePrimary }}
        style={[styles.downloadButton, { backgroundColor: colors.primary, opacity: disabled ? 0.5 : 1 }]}
        accessibilityRole="button"
        accessibilityState={{ disabled, busy }}
      >
        {busy ? (
          <ActivityIndicator size="small" color={colors.onPrimary} />
        ) : (
          <Ionicons name="download" size={18} color={colors.onPrimary} />
        )}
        <Text style={[typography.labelMedium, { color: colors.onPrimary, fontWeight: '700' }]}>
          {chosen.length === 0
            ? 'Choose at least one video'
            : `Download ${chosen.length} ${chosen.length === 1 ? 'video' : 'videos'}`}
        </Text>
      </Pressable>

      <Pressable
        onPress={() => setSkipped(allSelected ? new Set(playlist.videos.map((v) => v.id)) : new Set())}
        style={styles.textButton}
        accessibilityRole="button"
      >
        <Text style={[typography.labelMedium, { color: colors.primary, fontWeight: '700' }]}>
          {allSelected ? 'Untick all' : 'Tick all'}
        </Text>
      </Pressable>

      {playlist.videos.slice(0, visibleCount).map((video, index) => (
        <VideoRow
          key={video.id}
          video={video}
          position={index + 1}
          selected={!skipped.has(video.id)}
          onToggle={toggle}
        />
      ))}

      {hiddenCount > 0 && (
        <Pressable
          onPress={() => setVisibleCount((n) => n + PAGE_SIZE)}
          style={styles.textButton}
          accessibilityRole="button"
        >
          <Text style={[typography.labelMedium, { color: colors.primary, fontWeight: '700' }]}>
            {`Show ${Math.min(PAGE_SIZE, hiddenCount)} more (${hiddenCount} not shown)`}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: borderRadius.lg,
    padding: spacing.md,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  sectionLabel: {
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  pills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  pill: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: borderRadius.full,
    borderWidth: 1,
  },
  downloadButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: borderRadius.md,
    minHeight: 48,
    marginTop: spacing.md,
  },
  textButton: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowText: {
    flex: 1,
  },
  thumbnail: {
    width: 56,
    height: 56,
    borderRadius: borderRadius.sm,
  },
  thumbnailEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
