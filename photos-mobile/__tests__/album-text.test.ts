import { describe, expect, it } from "vitest";
import { addedText, albumSizeText, atCapText, deleteAlbumQuestion } from "../src/ui/album-text";

describe("album text", () => {
  it("counts items, and marks a shared album", () => {
    expect(albumSizeText(1, false)).toBe("1 item");
    expect(albumSizeText(12, true)).toBe("12 items · Shared");
    expect(albumSizeText(0, false)).toBe("0 items");
  });

  it("confirms an addition", () => {
    expect(addedText(3, "Trip")).toBe("Added 3 photos to Trip");
    expect(addedText(1, "Trip")).toBe("Added 1 photo to Trip");
  });

  it("names the photo that could not join", () => {
    expect(atCapText(["beach.jpg"], 32)).toBe('"beach.jpg" is already in 32 albums, the most a photo can join.');
    expect(atCapText(["a.jpg", "b.jpg", "c.jpg"], 32)).toBe(
      '"a.jpg" and 2 more photos are already in 32 albums, the most a photo can join.',
    );
  });

  it("asks before deleting, and warns about a link", () => {
    expect(deleteAlbumQuestion("Beach", false)).toBe('Delete the album "Beach"? The photos stay in your library.');
    expect(deleteAlbumQuestion("Beach", true)).toBe(
      'Delete the album "Beach"? The photos stay in your library. Its public link stops working too.',
    );
  });
});
