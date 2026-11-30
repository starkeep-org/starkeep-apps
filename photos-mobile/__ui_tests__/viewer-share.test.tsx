/**
 * The viewer's "Share" button and its "More options" menu (PHOTOS-MOB-090,
 * PHOTOS-MOB-097).
 */
import { fireEvent, render, screen } from "@testing-library/react-native";
import { LibraryViewer, type ViewerMenuAction } from "../src/ui/LibraryViewer";
import type { LibraryItem } from "../src/library";
import { libraryItem, photoRecord } from "./fixtures";

function viewer(
  items: LibraryItem[],
  openId: string,
  extra: {
    onShare?: (item: LibraryItem, page: readonly LibraryItem[]) => void;
    menuFor?: (item: LibraryItem) => readonly ViewerMenuAction[];
  },
) {
  return (
    <LibraryViewer
      items={items}
      openId={openId}
      resolved={new Map()}
      stage={{ width: 390, height: 600 }}
      window={{ width: 390, height: 844 }}
      insets={{ top: 0, bottom: 0, left: 0, right: 0 }}
      landscape={false}
      focused={false}
      busyId={null}
      onSettle={jest.fn()}
      onNearEnd={jest.fn()}
      onToggleFocus={jest.fn()}
      onPlay={jest.fn(async () => undefined)}
      onOpenMotion={jest.fn(() => new Promise<null>(() => undefined))}
      onReadInfo={jest.fn(async () => null)}
      onDelete={jest.fn(async () => undefined)}
      onShare={extra.onShare}
      menuFor={extra.menuFor}
      onClose={jest.fn()}
    />
  );
}

describe("the viewer's Share button", () => {
  it("shares the open photo with the page around it", () => {
    const items = [libraryItem(photoRecord()), libraryItem(photoRecord()), libraryItem(photoRecord())];
    const onShare = jest.fn();
    render(viewer(items, items[1]!.record.id, { onShare }));
    fireEvent.press(screen.getByLabelText("Share"));
    expect(onShare).toHaveBeenCalledWith(items[1], items);
  });

  it("is absent when the phone cannot share", () => {
    const item = libraryItem(photoRecord());
    render(viewer([item], item.record.id, {}));
    expect(screen.queryByLabelText("Share")).toBeNull();
  });
});

describe("the viewer's More options menu", () => {
  it("lists the actions for the open photo and runs the one pressed", () => {
    const item = libraryItem(photoRecord());
    const createLink = jest.fn();
    const menuFor = () => [
      { label: "Create link", onPress: createLink },
      { label: "Add to album", onPress: jest.fn() },
    ];
    render(viewer([item], item.record.id, { menuFor }));
    fireEvent.press(screen.getByLabelText("More options"));
    expect(screen.getByText("Add to album")).toBeTruthy();
    fireEvent.press(screen.getByText("Create link"));
    expect(createLink).toHaveBeenCalledWith(item);
    expect(screen.queryByText("Add to album")).toBeNull();
  });

  it("is absent when the photo has no actions", () => {
    const item = libraryItem(photoRecord());
    render(viewer([item], item.record.id, { menuFor: () => [] }));
    expect(screen.queryByLabelText("More options")).toBeNull();
  });
});
