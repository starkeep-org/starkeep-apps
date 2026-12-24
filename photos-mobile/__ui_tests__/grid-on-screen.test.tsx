/** The grid tells the library which tiles are on screen, for the photos that it downloads near them. */
import { act, render } from "@testing-library/react-native";
import { FlatList } from "react-native";
import { HomeScreen } from "../src/ui/HomeScreen";

const mockNoteOnScreen = jest.fn();
jest.mock("../src/platform", () => ({}));
jest.mock("../src/auth/session", () => ({ onSessionRejected: () => () => undefined }));
jest.mock("../src/ui/use-library", () => ({
  useNode: () => ({ state: { status: "starting" }, reopen: async () => undefined }),
  useLibrary: () => ({ items: [], loaded: true, reload: async () => undefined, noteOnScreen: mockNoteOnScreen }),
  useStorage: () => ({ report: null, error: null, refresh: () => undefined, ceilings: null }),
}));
jest.mock("../src/ui/use-foreground-work", () => ({
  useForegroundWork: () => ({ mediaAccess: "granted", importGate: "open", updateNeeded: null }),
}));

it("counts tiles, not rows, with two tiles to a row in portrait", () => {
  const { UNSAFE_getByType } = render(<HomeScreen onConnect={jest.fn()} />);
  const { onViewableItemsChanged } = UNSAFE_getByType(FlatList).props;
  act(() => onViewableItemsChanged({ viewableItems: [{ index: 3 }, { index: 4 }, { index: 7 }], changed: [] }));
  expect(mockNoteOnScreen).toHaveBeenLastCalledWith({ first: 6, last: 15 });
});
