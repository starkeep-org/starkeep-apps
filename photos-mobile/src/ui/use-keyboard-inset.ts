/**
 * How much of the bottom of the screen the on-screen keyboard covers.
 *
 * A sheet pinned to the bottom of a modal stays under the keyboard on Android
 * 15 and later, which draw apps edge to edge and no longer resize the window
 * for the keyboard. A sheet with a text field lifts itself by this much, so
 * what the member types into stays above the keys, and so do its results.
 */

import { useEffect, useState } from "react";
import { Keyboard } from "react-native";

export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", (event) => setInset(event.endCoordinates.height));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setInset(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return inset;
}
