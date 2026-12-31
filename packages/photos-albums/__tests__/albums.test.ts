/**
 * Album membership as labels, and the album rows Photos keeps beside them.
 *
 * The rules pinned here are the ones the proposal sets: a label value names
 * an album by its random id and nothing else; only an original belongs to an
 * album; and a deleted or malformed row is no album.
 */
import { describe, expect, it } from "vitest";
import {
  longestLasting,
  albumIdsOf,
  albumsFromRows,
  chunk,
  coverOf,
  isAlbumId,
  mainAddress,
  newAlbumId,
  normalizeAlbumTitle,
  searchAlbums,
  sortAlbums,
} from "../src/index";

const ID = "4de58a3c4d2a33014de58a3c4d2a3301";
const OTHER = "0123456789abcdef0123456789abcdef";

describe("album ids", () => {
  it("are 128 random bits as lowercase hex", () => {
    const id = newAlbumId();
    expect(isAlbumId(id)).toBe(true);
    expect(newAlbumId()).not.toBe(id);
    expect(newAlbumId((b) => b.fill(255))).toBe("f".repeat(32));
  });

  it("are the whole value: no slug, no name, no upper case", () => {
    expect(isAlbumId(ID)).toBe(true);
    expect(isAlbumId(`${ID}-summer-vacation-2026`)).toBe(false);
    expect(isAlbumId("Summer")).toBe(false);
    expect(isAlbumId(ID.toUpperCase())).toBe(false);
    expect(isAlbumId(undefined)).toBe(false);
  });
});

describe("albumIdsOf", () => {
  it("reads Photos' album labels, once per album, ignoring any value that is not a bare id", () => {
    expect(
      albumIdsOf({
        labels: [
          { app_id: "photos", key: "album", value: ID },
          { app_id: "photos", key: "album", value: `${ID}-slug` },
          { app_id: "photos", key: "album", value: OTHER },
          { app_id: "photos", key: "faces", value: ID },
          { app_id: "slideshow", key: "album", value: OTHER },
        ],
      }),
    ).toEqual([ID, OTHER]);
  });

  it("gives a child record no albums, whatever it carries", () => {
    expect(
      albumIdsOf({ parent_id: "orig", labels: [{ app_id: "photos", key: "album", value: ID }] }),
    ).toEqual([]);
  });
});

describe("albumsFromRows", () => {
  it("keeps live, well-formed rows, newest first", () => {
    const albums = albumsFromRows([
      { album_id: ID, title: " Summer ", cover_record_id: "rec-1", created_at_ms: 10, deleted: false },
      { album_id: OTHER, title: "Winter", cover_record_id: null, created_at_ms: "20", deleted: 0 },
      { album_id: "f".repeat(32), title: "Gone", created_at_ms: 30, deleted: true },
      { album_id: "not-an-id", title: "Bad", created_at_ms: 40, deleted: false },
      { album_id: "e".repeat(32), title: "   ", created_at_ms: 50, deleted: false },
    ]);
    expect(albums).toEqual([
      { id: OTHER, title: "Winter", coverRecordId: null, createdAtMs: 20 },
      { id: ID, title: "Summer", coverRecordId: "rec-1", createdAtMs: 10 },
    ]);
  });
});

describe("titles, covers and batches", () => {
  it("bounds a title", () => {
    expect(normalizeAlbumTitle("  Trip ")).toBe("Trip");
    expect(normalizeAlbumTitle("")).toBeNull();
    expect(normalizeAlbumTitle("x".repeat(201))).toBeNull();
    expect(normalizeAlbumTitle(3)).toBeNull();
  });

  it("uses the chosen cover while it is a member, else the first member", () => {
    const album = { id: ID, title: "T", coverRecordId: "b", createdAtMs: 0 };
    expect(coverOf(album, [{ id: "a" }, { id: "b" }])?.id).toBe("b");
    expect(coverOf(album, [{ id: "a" }])?.id).toBe("a");
    expect(coverOf(album, [])).toBeNull();
  });

  it("splits membership changes into requests", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([])).toEqual([]);
  });
});

describe("sortAlbums", () => {
  const albums = [
    { id: "1", title: "garden", lastModifiedMs: 30 },
    { id: "2", title: "Beach 2025", lastModifiedMs: 10 },
    { id: "3", title: "Beach", lastModifiedMs: 20 },
  ];

  it("puts the most recently changed first", () => {
    expect(sortAlbums(albums, "last-modified").map((a) => a.title)).toEqual(["garden", "Beach", "Beach 2025"]);
  });

  it("sorts by title, ignoring case", () => {
    expect(sortAlbums(albums, "title").map((a) => a.title)).toEqual(["Beach", "Beach 2025", "garden"]);
  });
});

describe("searchAlbums", () => {
  const albums = [{ title: "Beach" }, { title: "Garden" }, { title: "Beach 2025" }, { title: "Été" }];

  it("keeps titles containing the query, ignoring case and accents", () => {
    expect(searchAlbums(albums, "bea").map((a) => a.title)).toEqual(["Beach", "Beach 2025"]);
    expect(searchAlbums(albums, "ete").map((a) => a.title)).toEqual(["Été"]);
  });

  it("keeps every album for an empty query", () => {
    expect(searchAlbums(albums, "  ")).toHaveLength(4);
  });
});

describe("the link Photos shows for an album with several", () => {
  const link = (createdAtMs: number, expiresAtMs: number | null) => ({ createdAtMs, expiresAtMs });

  it("is the one that stays open longest, and the oldest of equals", () => {
    const forever = link(2, null);
    expect(longestLasting([link(1, 50), forever, link(3, null), link(4, 90)])).toBe(forever);
    expect(longestLasting([link(1, 50), link(2, 90)])).toEqual(link(2, 90));
    expect(longestLasting([])).toBeNull();
  });
});

describe("the cloud's main address", () => {
  it.each([
    ["https://photos.example.com", "https://photos.example.com"],
    ["https://photos.example.com/", "https://photos.example.com"],
    ["https://d1abc.cloudfront.net", "https://d1abc.cloudfront.net"],
    ["https://fotos.example.xn--p1ai", "https://fotos.example.xn--p1ai"],
  ])("is taken from %s", (named, address) => {
    expect(mainAddress(named)).toBe(address);
  });

  it.each([
    undefined,
    null,
    7,
    { href: "https://photos.example.com" },
    "",
    "photos.example.com",
    "http://photos.example.com",
    "javascript:alert(1)",
    "https://",
    "https://photos",
    "https://-photos.example.com",
    "https://photos..example.com",
    "https://10.0.0.7",
    "https://photos.example.com:8443",
    "https://photos.example.com/apps",
    "https://photos.example.com//",
    "https://photos.example.com?a=1",
    "https://photos.example.com#top",
    "https://sam@photos.example.com",
    "https://photos.example.com@evil.example",
    "https://photos.example.com\\@evil.example",
    "https://photos.example.com\n",
    " https://photos.example.com",
  ])("is no plain https address in %j", (named) => {
    expect(mainAddress(named)).toBeNull();
  });
});
