/**
 * The link screen in each of its states (PHOTOS-MOB-120 to PHOTOS-MOB-132).
 */
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";
import { LinkSheet, type LinkTarget } from "../src/ui/LinkSheet";
import type { LinksState } from "../src/ui/use-links";
import {
  changeLink,
  type LinkClient,
  type LinkList,
  type LinkProblem,
  type PhotosLink,
} from "../src/photos/public-links";
import { copyLinkAddress, shareLinkAddress } from "../src/ui/use-share";

// The share module itself is native. The screen hands it the address.
jest.mock("../src/ui/use-share", () => ({
  copyLinkAddress: jest.fn(() => true),
  shareLinkAddress: jest.fn(async () => undefined),
}));

const ALBUM = "4de58a3c4d2a33014de58a3c4d2a3301";
const BEACH: LinkTarget = { kind: "album", albumId: ALBUM, title: "Beach" };
const PHOTO: LinkTarget = { kind: "photo", photoId: "r1", title: "IMG_0042.jpg" };
const DAY = 24 * 60 * 60 * 1000;

function link(overrides: Partial<PhotosLink> = {}): PhotosLink {
  return {
    id: "0b6f2a4e-1c3d-4e5f-8a9b-0c1d2e3f4a5b",
    albumId: ALBUM,
    photoId: null,
    linkToken: "tok",
    title: "Beach",
    createdAtMs: 0,
    expiresAtMs: Date.now() + 7 * DAY,
    ...overrides,
  };
}

function client(overrides: Partial<LinkClient> = {}): LinkClient {
  const ok = async () => ({ ok: true as const, value: link() });
  return {
    list: async () => ({ ok: true, value: { mayPublish: true, links: [] } }),
    createForAlbum: jest.fn(ok),
    createForPhoto: jest.fn(ok),
    update: jest.fn(ok),
    stop: jest.fn(async () => ({ ok: true as const, value: null })),
    addressOf: (l) => `https://cloud.example/apps/photos/p/${l.linkToken}`,
    ...overrides,
  };
}

function links(state: { list: LinkList | null; problem?: LinkProblem | null; client?: LinkClient }): LinksState {
  const { list } = state;
  const cloud: LinkClient = {
    ...(state.client ?? client()),
    ...(list ? { list: async () => ({ ok: true as const, value: list }) } : {}),
  };
  return {
    client: cloud,
    list,
    problem: state.problem ?? null,
    sharedAlbumIds: new Set(),
    refresh: jest.fn(async () => undefined),
    change: (source, change) => changeLink(cloud, source, change),
    knownLinks: () => [],
    stopLeftovers: async () => undefined,
  };
}

async function open(target: LinkTarget, state: LinksState) {
  render(<LinkSheet target={target} links={state} onClose={jest.fn()} />);
  await act(async () => undefined);
}

describe("the link screen", () => {
  it("offers a photo's link with its title and a 30-day lifetime", async () => {
    await open(PHOTO, links({ list: { mayPublish: true, links: [] } }));
    expect(screen.getByText("Public link: IMG_0042.jpg")).toBeTruthy();
    expect(screen.getByText(/Anyone with the link can see this photo\./)).toBeTruthy();
    expect(screen.getByLabelText("Title visitors see").props.value).toBe("IMG_0042.jpg");
    expect(screen.getByRole("button", { name: "30 days", selected: true })).toBeTruthy();
  });

  it("makes an album's link with the title and lifetime chosen", async () => {
    const c = client();
    await open(BEACH, links({ list: { mayPublish: true, links: [] }, client: c }));
    expect(screen.getByText(/including photos you add later\./)).toBeTruthy();
    fireEvent.press(screen.getByText("7 days"));
    await act(async () => {
      fireEvent.press(screen.getByText("Create link"));
    });
    expect(c.createForAlbum).toHaveBeenCalledWith(ALBUM, "Beach", "7d");
  });

  it("shows a live link's address and expiry, and offers Send, Copy, Replace and Stop", async () => {
    await open(BEACH, links({ list: { mayPublish: true, links: [link()] } }));
    expect(screen.getByText("https://cloud.example/apps/photos/p/tok")).toBeTruthy();
    expect(screen.getByText(/^Expires /)).toBeTruthy();
    for (const label of ["Send link", "Copy", "Replace link", "Stop sharing"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });

  it("sends the address to another app, and copies it", async () => {
    await open(BEACH, links({ list: { mayPublish: true, links: [link()] } }));
    fireEvent.press(screen.getByText("Send link"));
    expect(shareLinkAddress).toHaveBeenCalledWith("https://cloud.example/apps/photos/p/tok", null);
    fireEvent.press(screen.getByText("Copy"));
    expect(copyLinkAddress).toHaveBeenCalledWith("https://cloud.example/apps/photos/p/tok");
    expect(screen.getByText("Copied")).toBeTruthy();
  });

  it("says an expired link expired, and brings it back with a new lifetime", async () => {
    const c = client();
    await open(BEACH, links({ list: { mayPublish: true, links: [link({ expiresAtMs: Date.now() - DAY })] }, client: c }));
    expect(screen.getByText("Expired")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText("30 days"));
    });
    expect(c.update).toHaveBeenCalledWith(link().id, { lifetime: "30d" });
  });

  it("asks before stopping, as web Photos asks", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await open(BEACH, links({ list: { mayPublish: true, links: [link()] } }));
    fireEvent.press(screen.getByText("Stop sharing"));
    expect(alert).toHaveBeenCalledWith(
      "Stop sharing",
      "Stop sharing? Anyone holding the link loses access.",
      expect.any(Array),
    );
    alert.mockRestore();
  });

  it("tells a signed-out member that links need the cloud", async () => {
    await open(PHOTO, links({ list: null, problem: { kind: "signed-out" } }));
    expect(screen.getByText("Links need the cloud. Sign in to make one.")).toBeTruthy();
    expect(screen.queryByText("Try again")).toBeNull();
  });

  it("tells an offline member that links need a connection, and offers Try again", async () => {
    const state = links({ list: null, problem: { kind: "offline" } });
    await open(BEACH, state);
    expect(screen.getByText("Links need a connection.")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText("Try again"));
    });
    expect(state.refresh).toHaveBeenCalledTimes(2);
  });

  it("tells a member whose Photos was not approved whom to ask", async () => {
    await open(BEACH, links({ list: { mayPublish: false, links: [] } }));
    expect(screen.getByText("Photos wasn't approved to publish links. Ask whoever runs Starkeep.")).toBeTruthy();
    expect(screen.queryByText("Create link")).toBeNull();
  });

  it("keeps an existing link stoppable when Photos may no longer publish", async () => {
    await open(BEACH, links({ list: { mayPublish: false, links: [link()] } }));
    expect(screen.getByText("Stop sharing")).toBeTruthy();
    expect(screen.queryByText("Replace link")).toBeNull();
  });

  it("explains a photo that has not reached the cloud, and tries again", async () => {
    const c = client({
      createForPhoto: jest.fn(async () => ({ ok: false as const, problem: { kind: "not-in-cloud" as const } })),
    });
    await open(PHOTO, links({ list: { mayPublish: true, links: [] }, client: c }));
    await act(async () => {
      fireEvent.press(screen.getByText("Create link"));
    });
    expect(screen.getByText("This photo hasn't reached the cloud yet.")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText("Try again"));
    });
    expect(c.createForPhoto).toHaveBeenCalledTimes(2);
  });
});
