/**
 * The album picker and the Albums tab (PHOTOS-MOB-101, PHOTOS-MOB-103 to
 * PHOTOS-MOB-105).
 */
import { fireEvent, render, screen } from "@testing-library/react-native";
import { AlbumPicker } from "../src/ui/AlbumPicker";
import { AlbumsTab } from "../src/ui/AlbumsTab";
import type { AlbumCard } from "../src/ui/use-albums";

function card(id: string, title: string, memberCount: number, lastModifiedMs: number): AlbumCard {
  return {
    album: { id, title, coverRecordId: null, createdAtMs: 0, memberCount, cover: null, lastModifiedMs },
    cover: null,
  };
}

const BEACH = card("a".repeat(32), "Beach", 12, 10);
const GARDEN = card("b".repeat(32), "Garden", 1, 30);
const BEACH_2025 = card("c".repeat(32), "Beach 2025", 3, 20);
const CARDS = [BEACH, GARDEN, BEACH_2025];

function picker(overrides: Partial<Parameters<typeof AlbumPicker>[0]> = {}) {
  return (
    <AlbumPicker
      visible
      cards={CARDS}
      sharedAlbumIds={new Set([BEACH.album.id])}
      onPick={jest.fn()}
      onNewAlbum={jest.fn()}
      onClose={jest.fn()}
      {...overrides}
    />
  );
}

/** The album titles in the order the list draws them. */
function order(): string[] {
  return screen
    .getAllByText(/^(Beach|Garden|Beach 2025)$/)
    .map((node) => node.props.children as string);
}

describe("the album picker", () => {
  it("lists every album under New album, most recently changed first, with its size", () => {
    render(picker());
    expect(screen.getByText("New album")).toBeTruthy();
    expect(order()).toEqual(["Garden", "Beach 2025", "Beach"]);
    expect(screen.getByText("12 items · Shared")).toBeTruthy();
    expect(screen.getByText("1 item")).toBeTruthy();
    expect(screen.queryByText("Shared with me")).toBeNull();
    expect(screen.queryByText("My albums")).toBeNull();
  });

  it("searches all albums", () => {
    render(picker());
    fireEvent.changeText(screen.getByLabelText("Search all albums"), "bea");
    expect(order()).toEqual(["Beach 2025", "Beach"]);
  });

  it("sorts by title", () => {
    render(picker());
    fireEvent.press(screen.getByText("Last modified"));
    expect(screen.getByText("Title")).toBeTruthy();
    expect(order()).toEqual(["Beach", "Beach 2025", "Garden"]);
  });

  it("hands back the album picked, and New album", () => {
    const onPick = jest.fn();
    const onNewAlbum = jest.fn();
    render(picker({ onPick, onNewAlbum }));
    fireEvent.press(screen.getByText("Garden"));
    expect(onPick).toHaveBeenCalledWith(GARDEN);
    fireEvent.press(screen.getByText("New album"));
    expect(onNewAlbum).toHaveBeenCalled();
  });
});

describe("the Albums tab", () => {
  it("shows New album first, then each album with its size and Shared mark", () => {
    const onOpen = jest.fn();
    render(
      <AlbumsTab
        cards={[GARDEN, BEACH]}
        loaded
        sharedAlbumIds={new Set([BEACH.album.id])}
        bottomInset={0}
        onOpen={onOpen}
        onNewAlbum={jest.fn()}
      />,
    );
    expect(screen.getByLabelText("New album")).toBeTruthy();
    expect(order()).toEqual(["Garden", "Beach"]);
    expect(screen.getByText("12 items · Shared")).toBeTruthy();
    expect(screen.getByText("1 item")).toBeTruthy();
    fireEvent.press(screen.getByText("Beach"));
    expect(onOpen).toHaveBeenCalledWith(BEACH);
  });

  it("explains how to make an album when there is none", () => {
    render(
      <AlbumsTab cards={[]} loaded sharedAlbumIds={new Set()} bottomInset={0} onOpen={jest.fn()} onNewAlbum={jest.fn()} />,
    );
    expect(screen.getByText("No albums yet. Open a photo, press Share, then Add to album.")).toBeTruthy();
  });
});
