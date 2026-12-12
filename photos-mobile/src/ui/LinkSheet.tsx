/**
 * The link screen: a sheet that makes, sends and manages one photo's or one
 * album's public link, with the facts and confirmations of web Photos' link
 * dialog (PHOTOS-MOB-120 to PHOTOS-MOB-132).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ALBUM_TITLE_MAX, normalizeAlbumTitle } from "@starkeep/photos-albums";
import {
  canRetry,
  changeLanded,
  DEFAULT_LINK_LIFETIME,
  expiryText,
  LINK_LIFETIMES,
  linksTo,
  linkTo,
  problemText,
  type LinkChange,
  type LinkLifetime,
  type LinkProblem,
} from "../photos/public-links";
import { colors, styles } from "./theme";
import { copyLinkAddress, shareLinkAddress } from "./use-share";
import type { LinksState } from "./use-links";
import { useKeyboardInset } from "./use-keyboard-inset";

export type LinkTarget =
  | { readonly kind: "photo"; readonly photoId: string; readonly title: string }
  | { readonly kind: "album"; readonly albumId: string; readonly title: string };

/** A date as the member reads it, in the phone's own time zone. */
function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** A change that failed, kept so that "Try again" repeats that change. */
interface FailedChange {
  readonly change: LinkChange;
  readonly problem: LinkProblem;
}

/** What the screen says about a failed change. */
function failureText({ change, problem }: FailedChange): string {
  // Never a word that could pass for "stopped".
  return change.kind === "stop" ? "Sharing may still be on." : problemText(problem);
}

/**
 * What a dialog says about a change that failed after its screen closed. The
 * change can have landed and lost its answer, so no message claims otherwise.
 */
function lateFailureText(change: LinkChange): string {
  switch (change.kind) {
    case "stop":
      return "Sharing may still be on.";
    case "create":
      return "The link may not have been created.";
    case "lifetime":
    case "replace":
      return "The link may not have changed.";
  }
}

interface LinkSheetProps {
  /** What the sheet links, or null while it is closed. */
  readonly target: LinkTarget | null;
  readonly links: LinksState;
  readonly onClose: () => void;
}

/**
 * One screen per album or photo, keyed by it: a slow or failed change stays
 * with the album or photo it belongs to (PHOTOS-MOB-142).
 */
export function LinkSheet({ target, links, onClose }: LinkSheetProps) {
  if (!target) return null;
  const key = target.kind === "album" ? `album:${target.albumId}` : `photo:${target.photoId}`;
  return <TargetSheet key={key} target={target} links={links} onClose={onClose} />;
}

function TargetSheet({ target, links, onClose }: LinkSheetProps & { readonly target: LinkTarget }) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  const { client, refresh } = links;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<FailedChange | null>(null);
  const [title, setTitle] = useState(target.title);
  const [lifetime, setLifetime] = useState<LinkLifetime>(DEFAULT_LINK_LIFETIME);
  const [copied, setCopied] = useState(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  // Read the links again on every open, so a link made on another device shows.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void refresh().then(() => setReady(true));
  }, [refresh]);

  const run = async (change: LinkChange) => {
    setBusy(true);
    setFailed(null);
    const result = await links.change(target, change);
    if (!open.current) {
      if (!result.ok) Alert.alert(target.title, lateFailureText(change));
      return;
    }
    setBusy(false);
    if (!result.ok) setFailed({ change, problem: result.problem });
  };

  const readAgain = async () => {
    setBusy(true);
    await refresh();
    setBusy(false);
  };

  const visitorsSee =
    target.kind === "album"
      ? "Anyone with the link can see this album, including photos you add later."
      : "Anyone with the link can see this photo.";
  const existing = links.list ? linkTo(links.list.links, target) : null;
  // A later read can show that the change landed after all.
  const failure =
    failed && !(links.list && changeLanded(linksTo(links.list.links, target), failed.change)) ? failed : null;
  const listProblem = ready && !links.list ? links.problem : null;
  const address = existing && client ? client.addressOf(existing) : null;
  const normalized = normalizeAlbumTitle(title);

  const confirmReplace = () =>
    Alert.alert(
      "Replace link",
      `Replace the link? The current link stops working, and the ${target.kind === "album" ? "album" : "photo"} is shared at a new one.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Replace",
          onPress: () => {
            if (existing) void run({ kind: "replace", linkToken: existing.linkToken });
          },
        },
      ],
    );

  const confirmStop = () =>
    Alert.alert("Stop sharing", "Stop sharing? Anyone holding the link loses access.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Stop sharing",
        style: "destructive",
        onPress: () => void run({ kind: "stop" }),
      },
    ]);

  const lifetimeChips = (selected: LinkLifetime | null, onPick: (id: LinkLifetime) => void) => (
    <View style={styles.chips}>
      {LINK_LIFETIMES.map((choice) => {
        const on = choice.id === selected;
        return (
          <Pressable
            key={choice.id}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            disabled={busy}
            onPress={() => onPick(choice.id)}
            style={[styles.chip, on ? styles.chipSelected : null]}
          >
            <Text style={on ? styles.chipLabelSelected : styles.chipLabel}>{choice.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  const tryAgain = (onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={[styles.button, busy ? styles.buttonDisabled : null]}
    >
      <Text style={styles.buttonLabel}>Try again</Text>
    </Pressable>
  );
  /** Repeats the change that failed, whatever it was. */
  const retryFailed =
    failure && (failure.change.kind === "stop" || canRetry(failure.problem))
      ? tryAgain(() => void run(failure.change))
      : null;

  let body: React.ReactNode;
  if (!ready) {
    body = <ActivityIndicator color={colors.muted} style={{ marginVertical: 24 }} />;
  } else if (failure && !existing) {
    body = (
      <View style={{ gap: 12, paddingVertical: 8 }}>
        <Text style={styles.body}>{failureText(failure)}</Text>
        {retryFailed}
      </View>
    );
  } else if (listProblem) {
    body = (
      <View style={{ gap: 12, paddingVertical: 8 }}>
        <Text style={styles.body}>{problemText(listProblem)}</Text>
        {canRetry(listProblem) ? tryAgain(() => void readAgain()) : null}
      </View>
    );
  } else if (existing && address) {
    body = (
      <View style={{ gap: 14 }}>
        <Text style={styles.mono} selectable>
          {address}
        </Text>
        <Text style={[styles.body, existing.expiresAtMs !== null && existing.expiresAtMs <= Date.now() ? { color: colors.danger } : null]}>
          {expiryText(existing, Date.now(), formatDate)}
        </Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => void shareLinkAddress(address, null)}
            style={[styles.button, { flex: 1 }]}
          >
            <Text style={styles.buttonLabel}>Send link</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              if (copyLinkAddress(address)) {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }
            }}
            style={[styles.button, { flex: 1, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }]}
          >
            <Text style={[styles.buttonLabel, { color: colors.text }]}>{copied ? "Copied" : "Copy"}</Text>
          </Pressable>
        </View>
        {failure ? <Text style={styles.error}>{failureText(failure)}</Text> : null}
        {retryFailed}
        {links.list?.mayPublish ? (
          <>
            <Text style={styles.sectionTitle}>Lifetime from now</Text>
            {lifetimeChips(null, (id) => void run({ kind: "lifetime", lifetime: id }))}
            <Pressable accessibilityRole="button" disabled={busy} onPress={confirmReplace} style={styles.menuItem}>
              <Text style={styles.menuItemLabel}>Replace link</Text>
            </Pressable>
          </>
        ) : null}
        <Pressable accessibilityRole="button" disabled={busy} onPress={confirmStop} style={styles.menuItem}>
          <Text style={[styles.menuItemLabel, { color: colors.danger }]}>Stop sharing</Text>
        </Pressable>
      </View>
    );
  } else if (links.list && !links.list.mayPublish) {
    body = <Text style={styles.body}>{problemText({ kind: "not-approved" })}</Text>;
  } else {
    body = (
      <View style={{ gap: 14 }}>
        <Text style={styles.sectionTitle}>Title visitors see</Text>
        <TextInput
          accessibilityLabel="Title visitors see"
          value={title}
          onChangeText={setTitle}
          maxLength={ALBUM_TITLE_MAX}
          style={styles.input}
        />
        <Text style={styles.sectionTitle}>Link expires after</Text>
        {lifetimeChips(lifetime, setLifetime)}
        <Pressable
          accessibilityRole="button"
          disabled={busy || normalized === null}
          onPress={() => {
            if (normalized !== null) void run({ kind: "create", title: normalized, lifetime });
          }}
          style={[styles.button, busy || normalized === null ? styles.buttonDisabled : null]}
        >
          <Text style={styles.buttonLabel}>{busy ? "Creating…" : "Create link"}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose}>
        <Pressable
          style={[
            styles.sheet,
            // Above the keyboard while the member edits the title.
            keyboard > 0 ? { marginBottom: keyboard, paddingBottom: 16 } : { paddingBottom: insets.bottom + 16 },
          ]}
        >
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingVertical: 8 }}>
            <Text style={styles.sheetTitle}>Public link: {target.title}</Text>
            <Text style={styles.muted}>
              {visitorsSee} Visitors can save what they see.
            </Text>
            {body}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
