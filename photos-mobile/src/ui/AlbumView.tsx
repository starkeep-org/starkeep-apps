/**
 * One album: its title, size and "Shared" mark above its photos in library
 * order, with a menu for "Share link…", "Rename" and "Delete album".
 *
 * Opened over the Albums tab, as the viewer opens over the grid, so the tab
 * keeps its scroll position underneath. The viewer opened from here adds
 * "Set as cover" and "Remove from album" to its menu (PHOTOS-MOB-109).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, BackHandler, FlatList, Modal, Pressable, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialIcons } from "@expo/vector-icons";
import { DELETE_ANYWAY, type AlbumDeletion } from "@starkeep/photos-albums";
import type { LibraryItem } from "../library";
import type { AlbumStore, AlbumSummary } from "../photos/albums";
import { albumSizeText, deleteAlbumQuestion, EMPTY_ALBUM_TEXT } from "./album-text";
import {
  libraryRowKey,
  libraryRows,
  LibraryRow,
  useLibraryViewer,
  type LibraryGridRow,
  type ViewerHost,
} from "./LibraryGrid";
import type { ViewerMenuAction } from "./LibraryViewer";
import { APP_BAR_HEIGHT, colors, GRID_GAP, libraryColumns, styles } from "./theme";
import { TitlePrompt } from "./TitlePrompt";
import type { LibraryState } from "./use-library";

export function AlbumView({
  album,
  store,
  library,
  viewerHost,
  shared,
  checkLink,
  onShareLink,
  onDelete,
  onChanged,
  onClose,
}: {
  readonly album: AlbumSummary;
  readonly store: AlbumStore;
  readonly library: Pick<LibraryState, "items" | "resolveItems">;
  /** What the viewer opened from here needs, as the grid's viewer has it. */
  readonly viewerHost: ViewerHost;
  /** Whether the album's link still opens. */
  readonly shared: boolean;
  /** Whether the album has a link that still opens, read anew for the question "Delete album" asks. */
  readonly checkLink: (album: AlbumSummary) => Promise<boolean>;
  /** "Share link…" pressed. Absent, the menu leaves it out. */
  readonly onShareLink?: ((album: AlbumSummary) => void) | undefined;
  /** "Delete album" confirmed, or with `anyway`, "Delete anyway?" too. */
  readonly onDelete: (album: AlbumSummary, anyway: boolean) => Promise<AlbumDeletion>;
  /** The album changed here, so the Albums tab should read it again. */
  readonly onChanged: () => void;
  readonly onClose: () => void;
}) {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [members, setMembers] = useState<readonly LibraryItem[]>([]);
  /** The album's photos, those that wait for a file included, or null before the first read. */
  const [count, setCount] = useState<number | null>(null);
  const [title, setTitle] = useState(album.title);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const { resolveItems } = library;

  const load = useCallback(async () => {
    const records = await store.members(album.id);
    const items = await resolveItems(records);
    setMembers(items);
    setCount(records.length);
  }, [store, album.id, resolveItems]);

  // Again whenever the library reloads: a sync may have changed the album.
  useEffect(() => {
    void load();
  }, [load, library.items]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);

  const changed = useCallback(async () => {
    await load();
    onChanged();
  }, [load, onChanged]);

  const { menuFor: baseMenuFor } = viewerHost;
  const menuFor = useCallback(
    (item: LibraryItem): readonly ViewerMenuAction[] => [
      ...(baseMenuFor?.(item) ?? []),
      {
        label: "Set as cover",
        onPress: (target) => void store.setCover(album.id, target.record.id).then(changed),
      },
      {
        label: "Remove from album",
        onPress: (target) => void store.remove(album.id, [target.record.id]).then(changed),
      },
    ],
    [baseMenuFor, store, album.id, changed],
  );
  const viewer = useLibraryViewer({ ...viewerHost, menuFor }, members);

  const columns = libraryColumns(window);
  const rows = useMemo(() => libraryRows(members, window.width, columns), [members, window.width, columns]);
  const openItem = viewer.open;
  const renderRow = useCallback(
    ({ item }: { item: LibraryGridRow }) => <LibraryRow row={item} onOpen={openItem} />,
    [openItem],
  );

  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  /** Whether Photos is at work on a deletion, so a second press asks nothing. */
  const deleting = useRef(false);
  const confirmDelete = async () => {
    if (deleting.current) return;
    deleting.current = true;
    const hasLink = await checkLink(album).finally(() => (deleting.current = false));
    if (!open.current) return;
    Alert.alert("Delete album", deleteAlbumQuestion(title, hasLink), [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void remove(false) },
    ]);
  };
  const remove = async (anyway: boolean) => {
    deleting.current = true;
    let outcome: AlbumDeletion;
    try {
      outcome = await onDelete({ ...album, title }, anyway);
    } catch (err) {
      Alert.alert(`Could not delete "${title}"`, err instanceof Error ? err.message : String(err));
      return;
    } finally {
      deleting.current = false;
    }
    // Only this album's view: the member may have another one open by now.
    if (outcome === "deleted" && open.current) onClose();
    // Also after the member left the album, which would otherwise stay without a word.
    if (outcome === "link-may-stay") {
      Alert.alert(DELETE_ANYWAY.title, DELETE_ANYWAY.message(title), [
        { text: DELETE_ANYWAY.keep, style: "cancel" },
        { text: DELETE_ANYWAY.delete, style: "destructive", onPress: () => void remove(true) },
      ]);
    }
  };

  const menu: Array<{ label: string; onPress: () => void }> = [
    ...(onShareLink ? [{ label: "Share link…", onPress: () => onShareLink({ ...album, title }) }] : []),
    { label: "Rename", onPress: () => setRenaming(true) },
    { label: "Delete album", onPress: () => void confirmDelete() },
  ];

  return (
    <View style={styles.overlay}>
      <View style={{ paddingTop: insets.top }}>
        <View style={styles.appBar}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onClose} style={styles.iconButton}>
            <MaterialIcons name="arrow-back" size={24} color={colors.heading} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.appBarTitle} numberOfLines={1}>
              {title}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Album options"
            onPress={() => setMenuOpen(true)}
            style={styles.iconButton}
          >
            <MaterialIcons name="more-vert" size={24} color={colors.heading} />
          </Pressable>
        </View>
        <Text style={[styles.albumMeta, styles.listGutter, { paddingBottom: 8 }]}>
          {albumSizeText(count ?? album.memberCount, shared)}
        </Text>
      </View>
      <FlatList
        data={rows}
        keyExtractor={libraryRowKey}
        renderItem={renderRow}
        contentContainerStyle={{ paddingBottom: insets.bottom + GRID_GAP }}
        ListEmptyComponent={
          count === 0 ? <Text style={[styles.muted, styles.listGutter, { paddingTop: 24 }]}>{EMPTY_ALBUM_TEXT}</Text> : null
        }
        windowSize={5}
      />
      {viewer.element}
      <Modal visible={menuOpen} transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
        <Pressable style={styles.menuBackdrop} onPress={() => setMenuOpen(false)}>
          <View style={[styles.menu, { left: undefined, right: 8, top: insets.top + APP_BAR_HEIGHT - 8 }]}>
            {menu.map((entry) => (
              <Pressable
                key={entry.label}
                accessibilityRole="menuitem"
                onPress={() => {
                  setMenuOpen(false);
                  entry.onPress();
                }}
                style={styles.menuItem}
              >
                <Text style={styles.menuItemLabel}>{entry.label}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
      <TitlePrompt
        visible={renaming}
        heading="Rename album"
        initial={title}
        confirmLabel="Save"
        onCancel={() => setRenaming(false)}
        onSubmit={(next) => {
          setRenaming(false);
          void store.rename(album.id, next).then(() => {
            setTitle(next);
            onChanged();
          });
        }}
      />
    </View>
  );
}
