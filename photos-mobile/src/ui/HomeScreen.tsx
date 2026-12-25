/**
 * The app. Not a screen you reach by signing in — the one you land on.
 *
 * Everything here works with no session and no network. Signing in is offered
 * from Settings rather than demanded, because a sign-in buys sync and nothing
 * else. A signed-out device is a whole Starkeep node; it is simply the only one
 * that knows what it holds.
 *
 * ## The first-run screen
 *
 * A fresh library asks to sign in before its first import, because importing
 * before the first pull writes over the records other devices made. The
 * screen offers "Import without signing in" too, so a phone that never syncs
 * still works, and a dialog says what that risks. See `media/import-gate.ts`.
 *
 * ## What is on the screen
 *
 * The photographs, under an app bar with a menu, as in the web app. Settings
 * and the viewer open over the grid rather than in place of it, so the grid
 * keeps its scroll position and its decoded tiles underneath them. Landscape
 * hides the app bar and the system bars, and the grid fills the screen.
 *
 * The work that keeps the library current — import, sync, derivation, the
 * background window — runs in `useForegroundWork`, whatever is on screen.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  useWindowDimensions,
  View,
  type ViewToken,
} from "react-native";
// Glide-backed, like the grid. Imported here only for `clearMemoryCache`, so
// the screen can drop the decoded bitmaps when the app leaves the foreground.
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialIcons } from "@expo/vector-icons";
import {
  libraryRowKey,
  libraryRows,
  LibraryRow,
  useLibraryViewer,
  type LibraryGridRow,
  type ViewerHost,
} from "./LibraryGrid";
import type { ViewerMenuAction } from "./LibraryViewer";
import type { LibraryItem } from "../library";
import { libraryProblemText } from "../library-problem";
import { colors, GRID_GAP, libraryColumns, styles } from "./theme";
import { onSessionRejected } from "../auth/session";
import { useLibrary, useNode, useStorage } from "./use-library";
import { useForegroundWork } from "./use-foreground-work";
import { useShare } from "./use-share";
import { useAlbums, type AlbumCard } from "./use-albums";
import { AlbumsTab } from "./AlbumsTab";
import { AlbumView } from "./AlbumView";
import { AlbumPicker } from "./AlbumPicker";
import { TitlePrompt } from "./TitlePrompt";
import type { AlbumSummary } from "../photos/albums";
import type { AlbumDeletion } from "@starkeep/photos-albums";
import type { StarkeepId } from "@starkeep/protocol-primitives";
import { useLinks } from "./use-links";
import { isLive } from "../photos/public-links";
import { raceDeadline, REAL_TIMERS } from "../deadline";
import { LinkSheet, type LinkTarget } from "./LinkSheet";
import { AppBar } from "./AppBar";
import { UpdateBanner } from "./UpdateBanner";
import { SettingsScreen } from "./SettingsScreen";
import { useIsLandscape, useSystemBarsHidden } from "./orientation";

/** How long "Delete album" waits for the links before it asks its question. */
const LINK_CHECK_MS = 3_000;

interface Props {
  /** Open the sign-in screen. */
  readonly onConnect: () => void;
}

export function HomeScreen({ onConnect }: Props) {
  const [refreshing, setRefreshing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The hook rather than `Dimensions.get`, because this value has to re-render
  // the screen: the tiles are sized against it, and a rotation that did not
  // re-size them would leave every row measured for the other width.
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const landscape = useIsLandscape();
  useSystemBarsHidden(landscape);
  const { state: node, reopen, reopenWithoutCopy } = useNode();

  /**
   * Why the pool ended this phone's sign-in, when it did: an admin signed the
   * person out everywhere or disabled the account, or the session expired.
   * Settings says so, because otherwise sync would stop without a reason.
   */
  const [sessionEnded, setSessionEnded] = useState<string | null>(null);
  // The session is already cleared when the pool ends it; reopen the node so it
  // drops its cloud.
  useEffect(
    () =>
      onSessionRejected((reason) => {
        setSessionEnded(reason);
        void reopen();
      }),
    [reopen],
  );
  const library = useLibrary(node);
  const storage = useStorage(node);
  const work = useForegroundWork(node, library, storage);

  const { loadMore } = library;
  const loadMoreQuietly = useCallback(() => void loadMore(), [loadMore]);

  /**
   * The viewer, owned here rather than by the grid.
   *
   * A row is mounted and unmounted as it scrolls; the viewer has to outlive
   * every one of them, because it is opened from a tile and must survive that
   * tile being recycled while somebody is looking at the picture. See
   * `useLibraryViewer`.
   */
  /** Which tab the bottom bar has chosen. */
  const [tab, setTab] = useState<"photos" | "albums">("photos");
  const albums = useAlbums(node, library);
  /** The album open over the Albums tab, if any. */
  const [openAlbum, setOpenAlbum] = useState<AlbumSummary | null>(null);
  /** The records the album picker adds, while it is open. */
  const [picking, setPicking] = useState<readonly string[] | null>(null);
  /**
   * The "New album" prompt, while it is open: for the records the picker was
   * adding, or for an empty album from the Albums tab.
   */
  const [naming, setNaming] = useState<{ readonly recordIds: readonly string[] } | null>(null);
  const links = useLinks(node);
  /** The albums whose link still opens. Empty while the cloud cannot answer. */
  const sharedAlbumIds = links.sharedAlbumIds;
  /** What the link screen links, while it is open. */
  const [linkTarget, setLinkTarget] = useState<LinkTarget | null>(null);
  /** The photos a link to several needs an album for, while its prompt is open. */
  const [linkingSeveral, setLinkingSeveral] = useState<readonly string[] | null>(null);

  const addToAlbum = useCallback((recordIds: readonly string[]) => setPicking(recordIds), []);

  /**
   * "Create link": one photo gets its own link; several get a new album
   * first, and the album's link, as web Photos does (PHOTOS-MOB-121).
   */
  const ready = node.status === "ready" ? node : null;
  const createLink = useCallback(
    (recordIds: readonly string[]) => {
      if (recordIds.length !== 1) {
        setLinkingSeveral(recordIds);
        return;
      }
      const recordId = recordIds[0]!;
      void (async () => {
        const record = library.items.find((item) => item.record.id === recordId)?.record ??
          (await ready?.node.databaseAdapter.get(recordId as StarkeepId)) ?? null;
        setLinkTarget({
          kind: "photo",
          photoId: recordId,
          title: record?.originalFilename ?? "Photo",
        });
      })();
    },
    [library.items, ready],
  );
  const sharing = useShare(node, { onAddToAlbum: addToAlbum, onCreateLink: createLink });

  /**
   * The viewer's "More options" menu, wherever the viewer opens. It repeats
   * the share sheet's buttons, because Android 13 and earlier show none.
   */
  const menuFor = useCallback(
    (_item: unknown): readonly ViewerMenuAction[] => [
      { label: "Create link", onPress: (target) => createLink([target.record.id]) },
      { label: "Add to album", onPress: (target) => addToAlbum([target.record.id]) },
    ],
    [addToAlbum, createLink],
  );

  const viewerHost: ViewerHost = useMemo(
    () => ({
      onFetch: library.fetchBlob,
      onFetchRendition: library.fetchRendition,
      onDeriveNow: library.deriveNow,
      onOpenForViewer: library.openForViewer,
      onOpenMotion: library.openMotion,
      onReadInfo: library.readInfo,
      onDelete: library.deleteRecord,
      captions: library.captions,
      onLoadMore: loadMoreQuietly,
      menuFor,
      ...(sharing.available ? { onShare: sharing.share } : {}),
    }),
    [
      library.fetchBlob,
      library.fetchRendition,
      library.deriveNow,
      library.openForViewer,
      library.openMotion,
      library.readInfo,
      library.deleteRecord,
      library.captions,
      loadMoreQuietly,
      menuFor,
      sharing.available,
      sharing.share,
    ],
  );
  const viewer = useLibraryViewer(viewerHost, library.items);

  const { store: albumStore, addAndTell, reload: reloadAlbums } = albums;
  const pickAlbum = useCallback(
    (card: AlbumCard) => {
      const recordIds = picking ?? [];
      setPicking(null);
      void addAndTell(card.album.id, card.album.title, recordIds);
    },
    [picking, addAndTell],
  );
  const createAlbum = useCallback(
    async (title: string, recordIds: readonly string[]) => {
      if (!albumStore) return;
      const album = await albumStore.create(title);
      if (recordIds.length > 0) {
        await addAndTell(album.id, album.title, recordIds);
        return;
      }
      await reloadAlbums();
      const created = await albumStore.get(album.id);
      if (created) setOpenAlbum(created);
    },
    [albumStore, addAndTell, reloadAlbums],
  );
  /**
   * "Delete album", as web Photos deletes one (decision D): every link of the
   * album stops first, by a fresh read of the links. When one may stay live,
   * the album stays and the member decides (PHOTOS-MOB-138). `anyway` is the
   * member's yes: the album goes first, and Photos then tries its links again,
   * whatever comes of it. A phone that cannot reach the cloud deletes an album
   * it knows no link of, the gap PHOTOS-MOB-112 records.
   */
  const { change: changeLink, knownLinks, stopLeftovers, refresh: refreshLinks } = links;
  const deleting = useRef(new Set<string>());
  const deleteAlbum = useCallback(
    async (album: AlbumSummary, anyway: boolean): Promise<AlbumDeletion> => {
      if (!albumStore || deleting.current.has(album.id)) return "running";
      deleting.current.add(album.id);
      try {
        const source = { kind: "album", albumId: album.id } as const;
        if (!anyway) {
          const stopped = await changeLink(source, { kind: "stop" });
          if (!stopped.ok) {
            const { kind } = stopped.problem;
            const now = Date.now();
            if ((kind !== "offline" && kind !== "signed-out") || knownLinks(source).some((link) => isLive(link, now))) {
              return "link-may-stay";
            }
          }
        }
        await albumStore.delete(album.id);
        if (anyway) void stopLeftovers(source);
        await reloadAlbums();
        return "deleted";
      } finally {
        deleting.current.delete(album.id);
      }
    },
    [albumStore, reloadAlbums, changeLink, knownLinks, stopLeftovers],
  );
  /** Whether "Delete album" should say that a link stops, as the cloud has it now. */
  const checkAlbumLink = useCallback(
    async (album: AlbumSummary) => {
      await raceDeadline(refreshLinks(), { ms: LINK_CHECK_MS, timers: REAL_TIMERS });
      const now = Date.now();
      return knownLinks({ kind: "album", albumId: album.id }).some((link) => isLive(link, now));
    },
    [refreshLinks, knownLinks],
  );
  /** The new album for a link to several photos, then its link screen. */
  const linkSeveral = useCallback(
    async (title: string, recordIds: readonly string[]) => {
      if (!albumStore) return;
      const album = await albumStore.create(title);
      await albumStore.add(album.id, recordIds);
      await reloadAlbums();
      setLinkTarget({ kind: "album", albumId: album.id, title: album.title });
    },
    [albumStore, reloadAlbums],
  );
  const closeAlbum = useCallback(() => setOpenAlbum(null), []);
  const albumsChanged = useCallback(() => void reloadAlbums(), [reloadAlbums]);

  // Laid out against the window's current width, so a rotation re-flows the rows
  // rather than leaving them measured for the old one. Landscape keeps the rows
  // clear of a display cutout at either side.
  const gridWidth = landscape ? window.width - insets.left - insets.right : window.width;
  const columns = libraryColumns(window);
  const rows = useMemo(
    () => libraryRows(library.items, gridWidth, columns),
    [library.items, gridWidth, columns],
  );

  const { noteOnScreen } = library;
  // `FlatList` refuses a callback that changes, so the columns come from a ref.
  const columnsRef = useRef(columns);
  columnsRef.current = columns;
  const onRowsOnScreen = useCallback(
    ({ viewableItems }: { viewableItems: readonly ViewToken[] }) => {
      const at = viewableItems.flatMap(({ index }) => (index === null ? [] : [index]));
      if (at.length === 0) return;
      noteOnScreen({
        first: Math.min(...at) * columnsRef.current,
        last: (Math.max(...at) + 1) * columnsRef.current - 1,
      });
    },
    [noteOnScreen],
  );

  const openItem = viewer.open;
  const renderRow = useCallback(
    ({ item }: { item: LibraryGridRow }) => <LibraryRow row={item} onOpen={openItem} />,
    [openItem],
  );

  /**
   * Drop the decoded bitmaps when the app leaves the foreground.
   *
   * `expo-image` keeps Glide's memory cache alive across an unmount, which is
   * what makes scrolling back up instant and is also what a process about to be
   * frozen is holding when Android decides which app to kill.
   */
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") void Image.clearMemoryCache();
    });
    return () => subscription.remove();
  }, []);

  /**
   * What the grid says when it has nothing to draw: "No photos yet" only once a
   * read has finished and found none. Before the first read — while the node is
   * still opening — the grid does not know, and said "No photos yet" anyway.
   * Nothing while every photo waits for its file: the library is not empty, and
   * each photo appears once one of its files arrives (PHOTOS-MOBSYNC-071).
   */
  const empty = library.loaded && library.waiting ? null : (
    <Text style={[styles.muted, styles.listGutter, { paddingTop: 24 }]}>
      {library.loaded && !library.loading ? "No photos yet." : "Loading…"}
    </Text>
  );

  /**
   * The one thing that can sit above the grid: a way back to the camera roll
   * after a person refused access to it. Without it a refusal would be final,
   * because nothing else in the app asks again.
   */
  const accessPrompt =
    work.mediaAccess === "denied" || work.mediaAccess === "blocked" ? (
      <View style={[styles.listGutter, { gap: 10, paddingVertical: 16 }]}>
        <Text style={styles.muted}>
          Starkeep needs access to your photos to add them to your library.
        </Text>
        <Pressable onPress={() => void work.requestMediaAccess()} style={styles.button}>
          <Text style={styles.buttonLabel}>
            {work.mediaAccess === "blocked" ? "Open settings" : "Allow access"}
          </Text>
        </Pressable>
      </View>
    ) : null;

  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  const { importWithoutPull } = work;
  const confirmImportWithoutAccount = useCallback(() => {
    Alert.alert(
      "Import without signing in?",
      "Sign in first if you have used Starkeep on another device or in an earlier install of this app. " +
        "A phone that imports first and signs in later can bring back photos you deleted, " +
        "and can overwrite details your other devices recorded.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Import", onPress: importWithoutPull },
      ],
    );
  }, [importWithoutPull]);
  const confirmImportBeforeSync = useCallback(() => {
    Alert.alert(
      "Import before your library arrives?",
      "Your library tells this phone which of its photos your other devices already hold, " +
        "and which ones you deleted. Importing before it arrives can bring back photos you deleted, " +
        "and can overwrite details your other devices recorded.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Import", onPress: importWithoutPull },
      ],
    );
  }, [importWithoutPull]);

  /**
   * Signed in, and waiting for the first pull's rows. Photos from the cloud
   * arrive in the grid meanwhile, and the camera roll's do not, so the screen
   * says why. Automatic syncs wait for Wi-Fi, so the button lets a person
   * spend their own data now. A phone that cannot reach the cloud would hold
   * the import forever, so the escape hatch is here too, behind its own
   * confirmation.
   */
  const firstPullNotice =
    work.importGate === "first-pull" ? (
      <View style={[styles.listGutter, { gap: 10, paddingVertical: 16 }]}>
        <Text style={styles.muted}>
          {work.syncing
            ? "Syncing your library. The photos on this phone appear once your library arrives."
            : "The photos on this phone appear once your library arrives from the cloud."}
        </Text>
        {work.syncing ? (
          <ActivityIndicator color={colors.muted} />
        ) : (
          <Pressable onPress={work.syncNow} style={styles.button}>
            <Text style={styles.buttonLabel}>Sync now</Text>
          </Pressable>
        )}
        <Pressable onPress={confirmImportBeforeSync} style={{ alignSelf: "center", paddingVertical: 8 }}>
          <Text style={styles.linkLabel}>Import without waiting</Text>
        </Pressable>
      </View>
    ) : null;

  const signInFirst =
    work.importGate === "sign-in" ? (
      <View style={[styles.content, { flex: 1, paddingBottom: insets.bottom + 8 }]}>
        <View style={styles.centered}>
          <Text style={[styles.body, { textAlign: "center" }]}>
            Sign in to sync this phone with your Starkeep library. The photos on this phone appear
            once your library arrives.
          </Text>
          <Pressable onPress={onConnect} style={styles.button}>
            <Text style={styles.buttonLabel}>Sign in to Starkeep Cloud</Text>
          </Pressable>
        </View>
        <Pressable onPress={confirmImportWithoutAccount} style={{ alignSelf: "center", paddingVertical: 8 }}>
          <Text style={styles.linkLabel}>Import without signing in</Text>
        </Pressable>
      </View>
    ) : null;

  /** The library did not open, so no grid, album or tab has anything behind it. */
  const problem = node.status === "failed" ? libraryProblemText(node.problem) : null;
  const notOpened = problem ? (
    <View style={[styles.content, { flex: 1, paddingBottom: insets.bottom + 8 }]}>
      <View style={styles.centered}>
        <Text style={[styles.body, { textAlign: "center" }]}>{problem.message}</Text>
        {problem.retry ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void reopen()}
            style={[styles.button, { paddingHorizontal: 24 }]}
          >
            <Text style={styles.buttonLabel}>Try again</Text>
          </Pressable>
        ) : null}
        {problem.withoutCopy ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void reopenWithoutCopy()}
            style={{ minHeight: 48, justifyContent: "center", paddingVertical: 8 }}
          >
            <Text style={[styles.linkLabel, { textAlign: "center" }]}>Continue without a copy</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  ) : null;
  const inPlaceOfTabs = notOpened ?? signInFirst;

  return (
    <View style={styles.safe}>
      {landscape ? null : (
        <AppBar topInset={insets.top} onOpenSettings={() => setSettingsOpen(true)} />
      )}
      {work.updateNeeded ? (
        <UpdateBanner needed={work.updateNeeded} insets={landscape ? insets : { top: 0, left: 0, right: 0 }} />
      ) : null}
      {/* **A list, not a `ScrollView`, and the library's rows are its items.**
          A wrapping `View` inside a scroll view never unmounts anything, so
          every tile ever loaded would stay mounted with its bitmap decoded.
          Paging the library and virtualizing it are one change rather than
          two — a paginated grid that never releases a tile is worse than the
          ceiling it replaces. */}
      {inPlaceOfTabs ?? (tab === "albums" ? (
        <AlbumsTab
          cards={albums.cards}
          loaded={albums.loaded}
          sharedAlbumIds={sharedAlbumIds}
          bottomInset={0}
          onOpen={(card) => setOpenAlbum(card.album)}
          onNewAlbum={() => setNaming({ recordIds: [] })}
        />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={libraryRowKey}
          renderItem={renderRow}
          contentContainerStyle={{
            // The banner already sits below the inset.
            paddingTop: landscape && !work.updateNeeded ? insets.top : 0,
            paddingBottom: (landscape ? insets.bottom : 0) + GRID_GAP,
            paddingLeft: landscape ? insets.left : 0,
            paddingRight: landscape ? insets.right : 0,
          }}
          ListHeaderComponent={firstPullNotice ?? accessPrompt}
          ListEmptyComponent={empty}
          // Only a spinner while the next page loads. Nothing else sits below the
          // grid, so the end of the content is the end of the tiles and
          // `onEndReached` fires when somebody actually reaches it.
          ListFooterComponent={
            library.loadingMore ? (
              <ActivityIndicator color={colors.muted} style={{ marginVertical: 16 }} />
            ) : null
          }
          onEndReachedThreshold={0.5}
          onEndReached={loadMoreQuietly}
          onViewableItemsChanged={onRowsOnScreen}
          onScroll={library.noteMemberHere}
          // Roughly two screens of tiles resident. Enough that a flick does not
          // outrun the renderer, few enough that the decoded bitmaps stay bounded
          // no matter how far the library is scrolled.
          windowSize={5}
          initialNumToRender={7}
          maxToRenderPerBatch={6}
          // **No `removeClippedSubviews`.** It detaches an item's native views
          // while the item stays mounted, which on Android is half of the blank
          // rectangle somebody sees scrolling back over pictures they were just
          // looking at. `windowSize` already bounds how many rows are resident,
          // and it bounds it by unmounting, which releases the bitmaps.
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor="#888"
              onRefresh={() => {
                setRefreshing(true);
                // The spinner waits for the grid only. The catch-up imports,
                // syncs and derives, which can take far longer than a pull should
                // hold the spinner; the grid reloads again as its work lands.
                void work.catchUpNow();
                void library.reload().finally(() => setRefreshing(false));
              }}
            />
          }
        />
      ))}
      {landscape || inPlaceOfTabs ? null : (
        <View style={[styles.bottomBar, { paddingBottom: insets.bottom }]}>
          {(
            [
              { id: "photos", label: "Photos", icon: "photo" },
              { id: "albums", label: "Albums", icon: "photo-album" },
            ] as const
          ).map((entry) => (
            <Pressable
              key={entry.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === entry.id }}
              accessibilityLabel={entry.label}
              onPress={() => setTab(entry.id)}
              style={styles.bottomTab}
            >
              <MaterialIcons name={entry.icon} size={24} color={tab === entry.id ? colors.heading : colors.muted} />
              <Text style={[styles.bottomTabLabel, tab === entry.id ? styles.bottomTabLabelActive : null]}>
                {entry.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {openAlbum && albumStore ? (
        <AlbumView
          key={openAlbum.id}
          album={openAlbum}
          store={albumStore}
          library={library}
          viewerHost={viewerHost}
          shared={sharedAlbumIds.has(openAlbum.id)}
          checkLink={checkAlbumLink}
          onShareLink={(album) => setLinkTarget({ kind: "album", albumId: album.id, title: album.title })}
          onDelete={deleteAlbum}
          onChanged={albumsChanged}
          onClose={closeAlbum}
        />
      ) : null}
      {viewer.element}
      <AlbumPicker
        visible={picking !== null && naming === null}
        cards={albums.cards}
        sharedAlbumIds={sharedAlbumIds}
        onPick={pickAlbum}
        onNewAlbum={() => setNaming({ recordIds: picking ?? [] })}
        onClose={() => setPicking(null)}
      />
      <TitlePrompt
        visible={linkingSeveral !== null}
        heading={`Share ${linkingSeveral?.length ?? 0} photos`}
        message="A public link shows an album. Name one for these photos, and the link screen opens next."
        confirmLabel="Create album"
        onCancel={() => setLinkingSeveral(null)}
        onSubmit={(title) => {
          const recordIds = linkingSeveral ?? [];
          setLinkingSeveral(null);
          void linkSeveral(title, recordIds);
        }}
      />
      <LinkSheet
        target={linkTarget}
        links={links}
        onClose={() => {
          setLinkTarget(null);
          void reloadAlbums();
        }}
      />
      <TitlePrompt
        visible={naming !== null}
        heading="New album"
        confirmLabel="Create"
        onCancel={() => setNaming(null)}
        onSubmit={(title) => {
          const recordIds = naming?.recordIds ?? [];
          setNaming(null);
          setPicking(null);
          void createAlbum(title, recordIds);
        }}
      />
      {settingsOpen ? (
        <SettingsScreen
          node={node}
          storage={storage}
          work={work}
          sessionEnded={sessionEnded}
          onSignIn={onConnect}
          onSignedOut={reopen}
          onClose={closeSettings}
        />
      ) : null}
    </View>
  );
}
