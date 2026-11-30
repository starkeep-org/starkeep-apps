/**
 * A dialog that asks for a title: "New album", "Rename", and the name of the
 * album a link to several photos needs.
 *
 * Android has no text prompt of its own (`Alert.prompt` is iOS only), so this
 * is a small `Modal` with one field.
 */

import { useEffect, useState } from "react";
import { Modal, Pressable, Text, TextInput, View } from "react-native";
import { ALBUM_TITLE_MAX, normalizeAlbumTitle } from "@starkeep/photos-albums";
import { colors, styles } from "./theme";

export function TitlePrompt({
  visible,
  heading,
  message,
  initial = "",
  placeholder = "Album title",
  confirmLabel,
  onCancel,
  onSubmit,
}: {
  readonly visible: boolean;
  readonly heading: string;
  /** A line under the heading, when the dialog needs to explain itself. */
  readonly message?: string;
  readonly initial?: string;
  readonly placeholder?: string;
  readonly confirmLabel: string;
  readonly onCancel: () => void;
  /** The title as stored: trimmed, and never empty. */
  readonly onSubmit: (title: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  useEffect(() => {
    if (visible) setDraft(initial);
  }, [visible, initial]);
  const title = normalizeAlbumTitle(draft);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.dialogBackdrop}>
        <View style={styles.dialog}>
          <Text style={styles.dialogTitle}>{heading}</Text>
          {message ? <Text style={styles.muted}>{message}</Text> : null}
          <TextInput
            accessibilityLabel={placeholder}
            value={draft}
            onChangeText={setDraft}
            autoFocus
            maxLength={ALBUM_TITLE_MAX}
            placeholder={placeholder}
            placeholderTextColor={colors.muted}
            style={styles.input}
            onSubmitEditing={() => title && onSubmit(title)}
          />
          <View style={styles.dialogActions}>
            <Pressable accessibilityRole="button" onPress={onCancel} style={styles.dialogAction}>
              <Text style={styles.dialogActionLabel}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: title === null }}
              disabled={title === null}
              onPress={() => title && onSubmit(title)}
              style={styles.dialogAction}
            >
              <Text style={[styles.dialogActionLabel, title === null ? { color: colors.muted } : null]}>
                {confirmLabel}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
