/** The grid tells the library which tiles are on screen, for the photos that it downloads near them. */
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { FlatList } from "react-native";
import { HomeScreen } from "../src/ui/HomeScreen";

type Rendered = { type: unknown; props: Record<string, unknown> };

const mockNoteOnScreen = jest.fn();
const mockNoteMemberHere = jest.fn();
let mockImportGate = "open";
let mockItems: { record: { id: string; type: string } }[] = [];
jest.mock("../src/ui/AlbumsTab", () => ({ AlbumsTab: () => null }));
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
  useForegroundWork: () => ({ mediaAccess: "granted", importGate: mockImportGate, updateNeeded: null }),
}));
jest.mock("../src/ui/LibraryGrid", () => ({ ...jest.requireActual("../src/ui/LibraryGrid"), LibraryRow: () => null }));

it("counts tiles, not rows, with two tiles to a row in portrait", () => {
  const { UNSAFE_getByType } = render(<HomeScreen onConnect={jest.fn()} />);
  const { onViewableItemsChanged } = UNSAFE_getByType(FlatList).props;
  act(() => onViewableItemsChanged({ viewableItems: [{ index: 3 }, { index: 4 }, { index: 7 }], changed: [] }));
  expect(mockNoteOnScreen).toHaveBeenLastCalledWith({ first: 6, last: 15 });
});

const ROW = 100;
const HEIGHT = 4.5 * ROW;
const photos = (count: number, name = "photo") =>
  Array.from({ length: count }, (_, i) => ({ record: { id: `${name}-${i}`, type: "image/jpeg" } }));

/** The height of the note that stands above the grid until the first sync ends. */
const NOTE = 2 * ROW;

/** The grid with its real list, whose rows the test lays out in Android's place. */
function openGrid() {
  const { UNSAFE_getByType, rerender } = render(<HomeScreen onConnect={jest.fn()} />);
  const grid = () => UNSAFE_getByType(FlatList);
  const scrollView = () =>
    grid().findAll((node: Rendered) => typeof node.type === "string" && node.props.onScroll)[0]!;
  const layOut = () => {
    act(() => scrollView().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: HEIGHT } } }));
    act(() => scrollView().props.onContentSizeChange(400, (mockItems.length / 2) * ROW));
    // The list renders its rows in batches. Android sends the place of each new row in an event of its own.
    for (let batch = 0; batch < 6; batch += 1) {
      const top = mockImportGate === "open" ? 0 : NOTE;
      const rows = grid().findAll((node: Rendered) => typeof node.type !== "string" && node.props.onCellLayout);
      for (const { props } of rows) {
        const layout = { x: 0, y: top + props.index * ROW, width: 400, height: ROW };
        act(() => props.onCellLayout({ nativeEvent: { layout } }, props.cellKey, props.index));
      }
      act(() => jest.advanceTimersByTime(500));
    }
  };
  layOut();
  return {
    layOut,
    scrollTo: (y: number) => {
      const nativeEvent = {
        contentOffset: { x: 0, y },
        contentSize: { width: 400, height: (mockItems.length / 2) * ROW },
        layoutMeasurement: { width: 400, height: HEIGHT },
      };
      act(() => scrollView().props.onScroll({ timeStamp: y, nativeEvent }));
      layOut();
    },
    showItems: (items: typeof mockItems) => {
      mockItems = items;
      rerender(<HomeScreen onConnect={jest.fn()} />);
      layOut();
    },
    endFirstSync: () => {
      mockImportGate = "open";
      rerender(<HomeScreen onConnect={jest.fn()} />);
      layOut();
    },
    pressTab: (name: string) => fireEvent.press(screen.getByLabelText(name)),
  };
}
const reports = () => mockNoteOnScreen.mock.calls.map(([tiles]) => tiles);

beforeEach(() => {
  jest.useFakeTimers();
  mockNoteOnScreen.mockClear();
  mockNoteMemberHere.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
});

it("reports a photo that arrives at the top row by row, and tells it from a scroll", () => {
  mockItems = photos(40);
  const grid = openGrid();
  mockNoteOnScreen.mockClear();

  grid.showItems([...photos(1, "new"), ...mockItems]);
  expect(reports()).toEqual([1, 3, 5, 7, 9].map((last) => ({ first: 0, last })));
  expect(mockNoteMemberHere).not.toHaveBeenCalled();

  grid.scrollTo(20);
  expect(mockNoteMemberHere).toHaveBeenCalled();
});

it.each([1, 2, 3, 10])("keeps the first tile on a scrolled grid when %i more arrive above it", (count) => {
  mockItems = photos(200);
  const grid = openGrid();
  for (let y = 200; y <= 2_000; y += 200) grid.scrollTo(y);
  expect(reports().at(-1)).toEqual({ first: 40, last: 49 });
  mockNoteOnScreen.mockClear();
  mockNoteMemberHere.mockClear();

  grid.showItems([...photos(count, "new"), ...mockItems]);
  expect(reports()).not.toHaveLength(0);
  expect(new Set(reports().map(({ first }) => first))).toEqual(new Set([40]));
  expect(mockNoteMemberHere).not.toHaveBeenCalled();
});

it("tells a visit to the Albums tab from a scroll", () => {
  mockItems = photos(40);
  const grid = openGrid();
  grid.pressTab("Albums");
  expect(screen.UNSAFE_queryByType(FlatList)).toBeNull();
  grid.pressTab("Photos");
  grid.layOut();
  expect(new Set(reports().map(({ first }) => first))).toEqual(new Set([0]));
  expect(mockNoteMemberHere).not.toHaveBeenCalled();
});

it.each([
  [0, 0, 0],
  [2_000, 36, 40],
])("reports the tiles that move up when the note above the grid goes away, at offset %i", (offset, before, after) => {
  mockImportGate = "first-pull";
  mockItems = photos(200);
  const grid = openGrid();
  for (let y = 200; y <= offset; y += 200) grid.scrollTo(y);
  expect(reports().at(-1)?.first).toBe(before);
  mockNoteMemberHere.mockClear();
  grid.endFirstSync();
  expect(reports().at(-1)?.first).toBe(after);
  expect(mockNoteMemberHere).not.toHaveBeenCalled();
});
