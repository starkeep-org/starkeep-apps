/**
 * "Add to album": a sheet over the photo, as Google Photos has.
 *
 * A "Search all albums" field with a back arrow, a sort toggle between "Last
 * modified" and "Title", a "New album" row, and then each album's cover, title
 * and size. No "Shared with me" or "My albums" filters (decision 5 of the
 * STA-92 plan).
 */

import { useEffect, useMemo, useState } from "react";
import { FlatList, Modal, Pressable, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { searchAlbums, sortAlbums, type AlbumSort } from "@starkeep/photos-albums";
import { albumSizeText } from "./album-text";
import { colors, styles } from "./theme";
import type { AlbumCard } from "./use-albums";
import { useKeyboardInset } from "./use-keyboard-inset";

export function AlbumPicker({
  visible,
  cards,
  sharedAlbumIds,
  onPick,
  onNewAlbum,
  onClose,
}: {
  readonly visible: boolean;
  readonly cards: readonly AlbumCard[];
  /** The albums whose link still opens. */
  readonly sharedAlbumIds: ReadonlySet<string>;
  readonly onPick: (card: AlbumCard) => void;
  readonly onNewAlbum: () => void;
  readonly onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<AlbumSort>("last-modified");
  useEffect(() => {
    if (visible) setQuery("");
  }, [visible]);

  const shown = useMemo(() => {
    const rows = cards.map((card) => ({
      id: card.album.id,
      title: card.album.title,
      lastModifiedMs: card.album.lastModifiedMs,
      card,
    }));
    return sortAlbums(searchAlbums(rows, query), sort).map((row) => row.card);
  }, [cards, query, sort]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose}>
        <Pressable
          style={[
            styles.sheet,
            // Above the keyboard while the member searches, so the matches show.
            keyboard > 0
              ? { marginBottom: keyboard, paddingBottom: 8, maxHeight: "85%" }
              : { paddingBottom: insets.bottom + 8, maxHeight: "85%" },
          ]}
        >
          <View style={styles.pickerSearch}>
            <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onClose} style={styles.iconButton}>
              <MaterialIcons name="arrow-back" size={22} color={colors.text} />
            </Pressable>
            <TextInput
              accessibilityLabel="Search all albums"
              placeholder="Search all albums"
              placeholderTextColor={colors.muted}
              value={query}
              onChangeText={setQuery}
              style={{ flex: 1, color: colors.text, fontSize: 16, paddingVertical: 10 }}
            />
          </View>
          <View style={[styles.sheetHeader, { paddingVertical: 8 }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Sorted by ${sort === "title" ? "title" : "last modified"}. Change the sort`}
              onPress={() => setSort((current) => (current === "title" ? "last-modified" : "title"))}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8 }}
            >
              <MaterialIcons name="sort" size={20} color={colors.text} />
              <Text style={styles.body}>{sort === "title" ? "Title" : "Last modified"}</Text>
            </Pressable>
          </View>
          <FlatList
            data={shown}
            keyExtractor={(card) => card.album.id}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              <Pressable accessibilityRole="button" onPress={onNewAlbum} style={styles.pickerRow}>
                <View style={styles.pickerCover}>
                  <MaterialIcons name="add" size={28} color={colors.text} />
                </View>
                <Text style={styles.albumTitle}>New album</Text>
              </Pressable>
            }
            ListEmptyComponent={
              query.trim().length > 0 ? <Text style={[styles.muted, { paddingVertical: 12 }]}>No albums match.</Text> : null
            }
            renderItem={({ item: card }) => (
              <Pressable accessibilityRole="button" onPress={() => onPick(card)} style={styles.pickerRow}>
                <View style={styles.pickerCover}>
                  {card.cover?.uri ? (
                    <Image source={{ uri: card.cover.uri }} style={{ width: 56, height: 56 }} contentFit="cover" />
                  ) : (
                    <MaterialIcons name="photo-album" size={24} color={colors.muted} />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.albumTitle} numberOfLines={1}>
                    {card.album.title}
                  </Text>
                  <Text style={styles.albumMeta}>
                    {albumSizeText(card.album.memberCount, sharedAlbumIds.has(card.album.id))}
                  </Text>
                </View>
              </Pressable>
            )}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}
