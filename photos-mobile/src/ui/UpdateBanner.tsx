/**
 * The strip that says why nothing syncs: the phone and the cloud run different
 * sync versions, and one of them needs an update.
 *
 * Over both tabs, in portrait and landscape. It has no button and no way to
 * dismiss it, because nothing on the phone can end the state. It goes once the
 * versions match.
 */
import { Text, View } from "react-native";
import { styles } from "./theme";

/** The side that runs the older sync version. */
export type UpdateNeeded = "cloud" | "device";

export function updateText(needed: UpdateNeeded): string {
  return needed === "cloud" ? "The cloud needs an update." : "Update Photos.";
}

export function UpdateBanner({
  needed,
  insets,
}: {
  readonly needed: UpdateNeeded;
  /** The room the strip leaves around its text, where no bar above it does. */
  readonly insets: { readonly top: number; readonly left: number; readonly right: number };
}) {
  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.banner,
        { marginTop: insets.top, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right },
      ]}
    >
      <Text style={styles.bannerTitle}>Update required</Text>
      <Text style={styles.body}>{updateText(needed)}</Text>
    </View>
  );
}
