/** The grid tells the library which tiles are on screen, for the photos that it downloads near them. */
import { act, render } from "@testing-library/react-native";
import { FlatList } from "react-native";
import { HomeScreen } from "../src/ui/HomeScreen";

type Rendered = { type: unknown; props: Record<string, unknown> };

const mockNoteOnScreen = jest.fn();
const mockNoteMemberHere = jest.fn();
let mockItems: { record: { id: string; type: string } }[] = [];
jest.mock("../src/platform", () => ({}));
jest.mock("../src/auth/session", () => ({ onSessionRejected: () => () => undefined }));
jest.mock("../src/ui/use-library", () => ({
  useNode: () => ({ state: { status: "starting" }, reopen: async () => undefined }),
  useLibrary: () => ({
    items: mockItems,
    loaded: true,
    reload: async () => undefined,
    noteOnScreen: mockNoteOnScreen,
    noteMemberHere: mockNoteMemberHere,
  }),
  useStorage: () => ({ report: null, error: null, refresh: () => undefined, ceilings: null }),
}));
jest.mock("../src/ui/use-foreground-work", () => ({
  useForegroundWork: () => ({ mediaAccess: "granted", importGate: "open", updateNeeded: null }),
}));
jest.mock("../src/ui/LibraryGrid", () => ({ ...jest.requireActual("../src/ui/LibraryGrid"), LibraryRow: () => null }));

it("counts tiles, not rows, with two tiles to a row in portrait", () => {
  const { UNSAFE_getByType } = render(<HomeScreen onConnect={jest.fn()} />);
  const { onViewableItemsChanged } = UNSAFE_getByType(FlatList).props;
  act(() => onViewableItemsChanged({ viewableItems: [{ index: 3 }, { index: 4 }, { index: 7 }], changed: [] }));
  expect(mockNoteOnScreen).toHaveBeenLastCalledWith({ first: 6, last: 15 });
});

it("reports a photo that arrives at the top row by row, and tells it from a scroll", () => {
  const ROW = 100;
  const items = Array.from({ length: 40 }, (_, i) => ({ record: { id: `photo-${i}`, type: "image/jpeg" } }));
  mockItems = items;
  const { UNSAFE_getByType, rerender } = render(<HomeScreen onConnect={jest.fn()} />);
  const grid = () => UNSAFE_getByType(FlatList);
  const scrollView = () =>
    grid().findAll((node: Rendered) => typeof node.type === "string" && node.props.onScroll)[0]!;
  /** Android sends the place of each new row in an event of its own. */
  const layOutRows = () => {
    const rows = grid().findAll((node: Rendered) => typeof node.type !== "string" && node.props.onCellLayout);
    for (const { props } of rows) {
      const layout = { x: 0, y: props.index * ROW, width: 400, height: ROW };
      act(() => props.onCellLayout({ nativeEvent: { layout } }, props.cellKey, props.index));
    }
  };
  act(() => scrollView().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 4.5 * ROW } } }));
  layOutRows();
  mockNoteOnScreen.mockClear();

  mockItems = [{ record: { id: "new", type: "image/jpeg" } }, ...items];
  rerender(<HomeScreen onConnect={jest.fn()} />);
  layOutRows();
  expect(mockNoteOnScreen.mock.calls.map(([tiles]) => tiles)).toEqual(
    [1, 3, 5, 7, 9].map((last) => ({ first: 0, last })),
  );
  expect(mockNoteMemberHere).not.toHaveBeenCalled();

  act(() =>
    scrollView().props.onScroll({
      timeStamp: 1,
      nativeEvent: {
        contentOffset: { x: 0, y: 20 },
        contentSize: { width: 400, height: 21 * ROW },
        layoutMeasurement: { width: 400, height: 4.5 * ROW },
      },
    }),
  );
  expect(mockNoteMemberHere).toHaveBeenCalled();
});
