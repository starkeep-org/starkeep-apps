/**
 * The open photograph's caption in the viewer.
 *
 * The caption sits in the chrome, under the photograph, for the record on
 * screen only. A read that lands after a swipe must not caption the next
 * photograph, and a caption saved in the info sheet replaces the shown one.
 */
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import type { AppSpecificOperations } from "@starkeep/shared-space-api";
import { LibraryViewer } from "../src/ui/LibraryViewer";
import type { LibraryItem } from "../src/library";
import { createCaptionStore, type CaptionStore } from "../src/photos/captions";
import { libraryItem, photoRecord } from "./fixtures";

function viewer(items: LibraryItem[], openId: string, captions: CaptionStore) {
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
      captions={captions}
      onClose={jest.fn()}
    />
  );
}

function captionsOf(byId: Record<string, string | null | Promise<string | null>>): CaptionStore {
  return {
    get: jest.fn(async (id: string) => byId[id] ?? null),
    set: jest.fn(async () => null),
    editBlockedReason: () => null,
  };
}

async function settle() {
  await act(async () => undefined);
}

describe("the viewer's caption", () => {
  it("shows the open photograph's caption", async () => {
    const item = libraryItem(photoRecord());
    render(viewer([item], item.record.id, captionsOf({ [item.record.id]: "A cat" })));
    await settle();
    expect(screen.getByText("A cat")).toBeTruthy();
  });

  it("shows nothing for a photograph with no caption", async () => {
    const item = libraryItem(photoRecord());
    render(viewer([item], item.record.id, captionsOf({})));
    await settle();
    expect(screen.queryByText("A cat")).toBeNull();
  });

  it("does not caption the next photograph with a read that lands after the swipe", async () => {
    const first = libraryItem(photoRecord());
    const second = libraryItem(photoRecord());
    let finishFirst: (text: string) => void = () => undefined;
    const captions = captionsOf({
      [first.record.id]: new Promise<string>((done) => (finishFirst = done)),
      [second.record.id]: null,
    });
    const { rerender } = render(viewer([first, second], first.record.id, captions));
    rerender(viewer([first, second], second.record.id, captions));
    await settle();
    await act(async () => finishFirst("A cat"));
    expect(screen.queryByText("A cat")).toBeNull();
  });

  it("shows a caption saved in the info sheet in place of the old one", async () => {
    const item = libraryItem(photoRecord());
    const captions: CaptionStore = {
      get: jest.fn(async () => "A cat"),
      set: jest.fn(async (_id: string, text: string) => text),
      editBlockedReason: () => null,
    };
    render(viewer([item], item.record.id, captions));
    await settle();

    fireEvent.press(screen.getByLabelText("Photo info"));
    await settle();
    fireEvent.press(screen.getByLabelText("Edit caption"));
    fireEvent.changeText(screen.getByLabelText("Caption"), "A sleeping cat");
    await act(async () => fireEvent.press(screen.getByLabelText("Save")));
    // Once in the sheet and once under the photograph.
    expect(screen.getAllByText("A sleeping cat")).toHaveLength(2);
    expect(screen.queryByText("A cat")).toBeNull();
  });
});

/** Photos' private caption table on this phone, in memory. */
function captionTable(): AppSpecificOperations {
  const rows = new Map<string, Record<string, unknown>>();
  return {
    insertRow: jest.fn(async (_table: string, row: Record<string, unknown>) => {
      const id = String(row["record_id"]);
      rows.set(id, { ...rows.get(id), ...row });
      return { written: true };
    }),
    query: jest.fn(async (_table: string, params: { where?: string }) => {
      const { record_id: id } = JSON.parse(params.where ?? "{}") as { record_id?: string };
      const row = id === undefined ? undefined : rows.get(id);
      return { mode: "rows", rows: row ? [row] : [] };
    }),
  } as unknown as AppSpecificOperations;
}

/** A text node's words, joined. */
function wordsOf(children: unknown): string {
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(wordsOf).join("");
  return "";
}

/** Every text on screen. */
function shownTexts(): string[] {
  return screen.UNSAFE_queryAllByType(Text).map((node) => wordsOf(node.props.children));
}

describe("a caption on a phone that is signed in and has synced captions", () => {
  it.failing(
    "holds the first 2,000 characters of a longer paste and shows that none remain (PHOTOS-MOB-042)",
    async () => {
      // Fails as expected, STA-229: the field stops at 2,000 characters with no counter.
      const item = libraryItem(photoRecord());
      render(viewer([item], item.record.id, captionsOf({})));
      await settle();
      fireEvent.press(screen.getByLabelText("Photo info"));
      await settle();
      fireEvent.press(screen.getByLabelText("Edit caption"));

      const pasted = "Lunch at the lake. ".repeat(132).slice(0, 2500);
      fireEvent.changeText(screen.getByLabelText("Caption"), pasted);
      const field = screen.getByLabelText("Caption");
      // The phone's own text field stops at `maxLength`.
      const held = String(field.props.value).slice(0, field.props.maxLength ?? undefined);
      expect(held).toBe(pasted.slice(0, 2000));
      expect(shownTexts()).toContainEqual(
        expect.stringMatching(
          /\b0\b\D*\b(left|remain|remaining|remains)\b|\b2,?000\s*\/\s*2,?000\b/i,
        ),
      );
    },
  );
});

describe("a caption on a phone that never signed in", () => {
  it.failing("shows a caption the member saved over the photo (PHOTOS-MOB-044)", async () => {
    // Fails as expected, STA-230: "Edit caption" is greyed out, and the sheet reads "Sign in to edit captions."
    const item = libraryItem(photoRecord());
    const captions = createCaptionStore({
      view: captionTable(),
      hasCloud: false,
      pulled: () => false,
    });
    render(viewer([item], item.record.id, captions));
    await settle();

    fireEvent.press(screen.getByLabelText("Photo info"));
    await settle();
    // Under the test renderer a press on a disabled control is not a tap the
    // member can make, so the control must be enabled first.
    expect(screen.getByLabelText("Edit caption")).toBeEnabled();
    fireEvent.press(screen.getByLabelText("Edit caption"));
    fireEvent.changeText(screen.getByLabelText("Caption"), "Lunch at the lake");
    await act(async () => fireEvent.press(screen.getByLabelText("Save")));
    fireEvent.press(screen.getByLabelText("Close"));
    await settle();
    expect(screen.getByText("Lunch at the lake")).toBeTruthy();
  });
});
