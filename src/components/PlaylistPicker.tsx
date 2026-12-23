import { memo, useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Image, FlatList, ActivityIndicator, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeContext';
import { spacing, borderRadius, layout, iconSize } from '../theme/spacing';
import { typography } from '../theme/typography';
import { formatDuration } from '../utils/formatters';
import { QUALITY_CHOICES } from '../utils/qualityPreference';
import { displayTitle, totalDurationLabel } from '../utils/playlistDisplay';
import { PlaylistVideo, ResolvedPlaylist } from '../types';
import { BottomSheetMenu } from './BottomSheetMenu';

const GRID_COLUMNS = 3;
const GRID_GAP = spacing.sm;

interface ItemProps {
  video: PlaylistVideo;
  selected: boolean;
  onToggle: (id: string) => void;
}

function Thumbnail({ video, selected }: { video: PlaylistVideo; selected: boolean }) {
  const { colors } = useTheme();
  const [failed, setFailed] = useState(false);
  return (
    <>
      {video.thumbnailUrl && !failed ? (
        <Image
          source={{ uri: video.thumbnailUrl }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.center]}>
          <Ionicons name="film-outline" size={iconSize.lg} color={colors.textMuted} />
        </View>
      )}
      {!selected && <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, opacity: 0.65 }]} />}
      {video.durationSeconds ? (
        <View style={styles.duration}>
          <Text style={styles.durationText}>{formatDuration(video.durationSeconds)}</Text>
        </View>
      ) : null}
    </>
  );
}

function CheckMark({ selected, onImage }: { selected: boolean; onImage?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.check,
        selected
          ? { backgroundColor: colors.primary, borderColor: onImage ? '#FFFFFF' : colors.primary }
          : { backgroundColor: onImage ? 'rgba(0, 0, 0, 0.35)' : 'transparent', borderColor: onImage ? '#FFFFFF' : colors.outline },
      ]}
    >
      {selected && <Ionicons name="checkmark" size={iconSize.xs} color={colors.onPrimary} />}
    </View>
  );
}

/** TikTok: upright covers in a grid, like a TikTok profile. */
const VideoTile = memo(function VideoTile({ video, selected, onToggle, width }: ItemProps & { width: number }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => onToggle(video.id)}
      style={({ pressed }) => [{ width, opacity: pressed ? 0.8 : 1 }]}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={displayTitle(video.title)}
    >
      <View style={[styles.cover, { height: Math.round(width * 1.4), backgroundColor: colors.surfaceContainerHigh }]}>
        <Thumbnail video={video} selected={selected} />
        <View style={styles.tileCheck}>
          <CheckMark selected={selected} onImage />
        </View>
      </View>
      <Text
        style={[styles.tileTitle, { color: selected ? colors.textPrimary : colors.textMuted }]}
        numberOfLines={2}
      >
        {displayTitle(video.title)}
      </Text>
    </Pressable>
  );
});

/** YouTube: wide thumbnails with the title beside them. */
const VideoRow = memo(function VideoRow({ video, selected, onToggle }: ItemProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => onToggle(video.id)}
      android_ripple={{ color: colors.ripple }}
      style={styles.row}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={video.title}
    >
      <View style={[styles.cover, styles.rowThumb, { backgroundColor: colors.surfaceContainerHigh }]}>
        <Thumbnail video={video} selected={selected} />
      </View>
      <View style={styles.flex}>
        <Text
          style={[typography.bodySmall, styles.bold, { color: selected ? colors.textPrimary : colors.textMuted }]}
          numberOfLines={2}
        >
          {video.title}
        </Text>
        <Text style={[typography.caption, { color: colors.textMuted, marginTop: 2 }]} numberOfLines={1}>
          {video.author}
        </Text>
      </View>
      <CheckMark selected={selected} />
    </Pressable>
  );
});

export function PlaylistPicker({
  playlist,
  initialQuality,
  busy,
  onDownload,
  onBack,
}: {
  playlist: ResolvedPlaylist;
  initialQuality: string;
  busy: boolean;
  onDownload: (videos: PlaylistVideo[], quality: string) => void;
  onBack: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  const [quality, setQuality] = useState(initialQuality);
  const [showQualityMenu, setShowQualityMenu] = useState(false);

  const isGrid = playlist.platform === 'tiktok';
  const tileWidth = Math.floor((screenWidth - layout.gutter * 2 - GRID_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS);
  const total = playlist.videos.length;
  const chosen = useMemo(() => playlist.videos.filter((v) => !skipped.has(v.id)), [playlist, skipped]);
  const allSelected = chosen.length === total;
  const disabled = busy || chosen.length === 0;
  const qualityLabel = QUALITY_CHOICES.find((q) => q.id === quality)?.label ?? quality;

  const toggle = useCallback((id: string) => {
    setSkipped((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: PlaylistVideo }) =>
      isGrid ? (
        <VideoTile video={item} selected={!skipped.has(item.id)} onToggle={toggle} width={tileWidth} />
      ) : (
        <VideoRow video={item} selected={!skipped.has(item.id)} onToggle={toggle} />
      ),
    [isGrid, skipped, tileWidth, toggle]
  );

  const meta = [
    isGrid ? 'TikTok collection' : 'YouTube playlist',
    `${total} ${total === 1 ? 'video' : 'videos'}`,
    totalDurationLabel(playlist.videos),
  ].filter(Boolean);

  const notes = [
    playlist.truncated ? `This list is longer. Only the first ${playlist.maxVideos} videos are shown.` : '',
    playlist.unavailableCount > 0
      ? `${playlist.unavailableCount} private or deleted ${playlist.unavailableCount === 1 ? 'video was' : 'videos were'} left out.`
      : '',
  ].filter(Boolean);

  return (
    <View style={[styles.flex, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          android_ripple={{ color: colors.ripple, borderless: true, radius: 24 }}
          style={styles.back}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={iconSize.lg} color={colors.textPrimary} />
        </Pressable>
        <View style={styles.flex}>
          <Text style={[typography.h2, { color: colors.textPrimary }]} numberOfLines={1} accessibilityRole="header">
            {playlist.title}
          </Text>
          <Text style={[typography.caption, { color: colors.textSecondary }]} numberOfLines={1}>
            {meta.join(' • ')}
          </Text>
        </View>
      </View>

      <View style={[styles.toolbar, { borderBottomColor: colors.surfaceBorder }]}>
        <Text style={[typography.bodySmall, styles.bold, { color: colors.textPrimary }]}>
          {`${chosen.length} of ${total} selected`}
        </Text>
        <Pressable
          onPress={() => setSkipped(allSelected ? new Set(playlist.videos.map((v) => v.id)) : new Set())}
          style={styles.toolbarButton}
          hitSlop={4}
          accessibilityRole="button"
        >
          <Text style={[typography.labelLarge, { color: colors.primary }]}>
            {allSelected ? 'Clear all' : 'Select all'}
          </Text>
        </Pressable>
      </View>

      <FlatList
        data={playlist.videos}
        keyExtractor={(video) => video.id}
        renderItem={renderItem}
        extraData={skipped}
        numColumns={isGrid ? GRID_COLUMNS : 1}
        {...(isGrid ? { columnWrapperStyle: styles.gridRow } : {})}
        contentContainerStyle={isGrid ? styles.gridContent : styles.listContent}
        initialNumToRender={12}
        windowSize={7}
        ListHeaderComponent={
          notes.length > 0 ? (
            <View style={[styles.notes, !isGrid && styles.notesInList, { backgroundColor: colors.surfaceContainerHigh }]}>
              {notes.map((note) => (
                <Text key={note} style={[typography.caption, { color: colors.textSecondary }]}>
                  {note}
                </Text>
              ))}
            </View>
          ) : undefined
        }
      />

      <View
        style={[
          styles.bottomBar,
          {
            backgroundColor: colors.surfaceElevated,
            borderTopColor: colors.surfaceBorder,
            paddingBottom: Math.max(insets.bottom, spacing.md),
          },
        ]}
      >
        <Pressable
          onPress={() => setShowQualityMenu(true)}
          android_ripple={{ color: colors.ripple }}
          style={[styles.qualityButton, { backgroundColor: colors.surfaceContainerHigh }]}
          accessibilityRole="button"
          accessibilityLabel={`Quality for all videos: ${qualityLabel}. Tap to change.`}
        >
          <Text style={[typography.labelLarge, { color: colors.textPrimary }]} numberOfLines={1}>
            {quality === 'audio' ? 'MP3' : qualityLabel}
          </Text>
          <Ionicons name="chevron-down" size={iconSize.sm} color={colors.textSecondary} />
        </Pressable>
        <Pressable
          onPress={() => onDownload(chosen, quality)}
          disabled={disabled}
          android_ripple={{ color: colors.ripplePrimary }}
          style={[styles.downloadButton, { backgroundColor: colors.primary, opacity: disabled ? 0.5 : 1 }]}
          accessibilityRole="button"
          accessibilityState={{ disabled, busy }}
        >
          {busy && <ActivityIndicator size="small" color={colors.onPrimary} />}
          <Text style={[typography.labelLarge, { color: colors.onPrimary }]} numberOfLines={1}>
            {chosen.length === 0
              ? 'Select a video'
              : `Download ${chosen.length} ${chosen.length === 1 ? 'video' : 'videos'}`}
          </Text>
        </Pressable>
      </View>

      <BottomSheetMenu
        visible={showQualityMenu}
        onClose={() => setShowQualityMenu(false)}
        title="Quality for all videos"
        actions={QUALITY_CHOICES.map((choice) => ({
          key: choice.id,
          label: choice.label,
          icon: choice.id === quality ? 'checkmark-circle' : choice.id === 'audio' ? 'musical-notes-outline' : 'videocam-outline',
          onPress: () => setQuality(choice.id),
        }))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  bold: { fontWeight: '600' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: layout.gutter,
    paddingLeft: spacing.sm,
    paddingTop: spacing.sm,
    gap: spacing.xs,
  },
  back: {
    width: spacing.touchTargetMin,
    height: spacing.touchTargetMin,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layout.gutter,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  toolbarButton: {
    minHeight: spacing.touchTargetMin,
    justifyContent: 'center',
  },
  notes: {
    borderRadius: borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  notesInList: {
    marginHorizontal: layout.gutter,
    marginTop: spacing.sm,
  },
  gridContent: {
    paddingHorizontal: layout.gutter,
    paddingTop: spacing.lg,
    paddingBottom: spacing.lg,
  },
  gridRow: {
    gap: GRID_GAP,
    marginBottom: spacing.lg,
  },
  listContent: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
  },
  cover: {
    borderRadius: borderRadius.md,
    overflow: 'hidden',
  },
  tileCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
  },
  tileTitle: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    marginTop: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: layout.gutter,
    paddingVertical: spacing.sm,
  },
  rowThumb: {
    width: 128,
    height: 72,
  },
  check: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  duration: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: borderRadius.xs,
  },
  durationText: {
    color: '#FFFFFF',
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600',
  },
  bottomBar: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: layout.gutter,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  qualityButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minWidth: 96,
    minHeight: 52,
    paddingHorizontal: spacing.lg,
    borderRadius: borderRadius.md,
  },
  downloadButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    minHeight: 52,
    borderRadius: borderRadius.md,
  },
});
