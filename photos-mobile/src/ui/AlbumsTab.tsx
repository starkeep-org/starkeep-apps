/**
 * The Albums tab: every album's cover in a two-column grid, most recently
 * changed first, under a "New album" card. Each card reads its title, its
 * size and "Shared" while its link opens, as Google Photos' Collections tab
 * does (PHOTOS-MOB-101).
 */

import { FlatList, Pressable, Text, View } from "react-native";
import { Image } from "expo-image";
import { MaterialIcons } from "@expo/vector-icons";
import { albumSizeText } from "./album-text";
import { colors, CONTENT_PADDING, styles } from "./theme";
import type { AlbumCard } from "./use-albums";

type Cell = { readonly kind: "new" } | { readonly kind: "album"; readonly card: AlbumCard } | { readonly kind: "gap" };

export function AlbumsTab({
  cards,
  loaded,
  sharedAlbumIds,
  bottomInset,
  onOpen,
  onNewAlbum,
}: {
  readonly cards: readonly AlbumCard[];
  readonly loaded: boolean;
  readonly sharedAlbumIds: ReadonlySet<string>;
  readonly bottomInset: number;
  readonly onOpen: (card: AlbumCard) => void;
  readonly onNewAlbum: () => void;
}) {
  const cells: Cell[] = [{ kind: "new" }, ...cards.map((card) => ({ kind: "album" as const, card }))];
  // An odd count leaves the last card alone in its row; a gap keeps it half wide.
  if (cells.length % 2 === 1) cells.push({ kind: "gap" });

  return (
    <FlatList
      data={cells}
      numColumns={2}
      keyExtractor={(cell, index) => (cell.kind === "album" ? cell.card.album.id : `${cell.kind}-${index}`)}
      columnWrapperStyle={{ gap: 12 }}
      contentContainerStyle={{ padding: CONTENT_PADDING, gap: 16, paddingBottom: bottomInset + 16 }}
      ListFooterComponent={
        loaded && cards.length === 0 ? (
          <Text style={[styles.muted, { paddingTop: 8 }]}>
            No albums yet. Open a photo, press Share, then Add to album.
          </Text>
        ) : null
      }
      renderItem={({ item: cell }) => {
        if (cell.kind === "gap") return <View style={styles.albumCard} />;
        if (cell.kind === "new") {
          return (
            <Pressable accessibilityRole="button" accessibilityLabel="New album" onPress={onNewAlbum} style={styles.albumCard}>
              <View style={[styles.albumCover, { borderWidth: 1, borderColor: colors.border }]}>
                <MaterialIcons name="add" size={36} color={colors.text} />
              </View>
              <Text style={styles.albumTitle}>New album</Text>
            </Pressable>
          );
        }
        const { album, cover } = cell.card;
        return (
          <Pressable accessibilityRole="button" onPress={() => onOpen(cell.card)} style={styles.albumCard}>
            <View style={styles.albumCover}>
              {cover?.uri ? (
                <Image
                  source={{ uri: cover.uri }}
                  {...(cover.thumbHash ? { placeholder: { thumbhash: cover.thumbHash } } : {})}
                  style={{ width: "100%", height: "100%" }}
                  contentFit="cover"
                />
              ) : (
                <MaterialIcons name="photo-album" size={36} color={colors.muted} />
              )}
            </View>
            <View>
              <Text style={styles.albumTitle} numberOfLines={1}>
                {album.title}
              </Text>
              <Text style={styles.albumMeta}>{albumSizeText(album.memberCount, sharedAlbumIds.has(album.id))}</Text>
            </View>
          </Pressable>
        );
      }}
    />
  );
}
