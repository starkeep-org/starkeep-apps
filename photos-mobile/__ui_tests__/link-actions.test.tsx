/**
 * What the link screen does with a change that fails, answers late or meets a
 * second link (PHOTOS-MOB-134 to PHOTOS-MOB-144), or loses the end of its
 * answer (PHOTOS-MOB-381).
 *
 * The screen runs over the real `useLinks` and the real link client, against
 * a fake of the cloud's link routes.
 */
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";
import { LinkSheet, type LinkTarget } from "../src/ui/LinkSheet";
import { useLinks } from "../src/ui/use-links";
import type { NodeState } from "../src/ui/use-library";
import { cloud } from "./fake-link-cloud";

jest.mock("../src/platform", () => require("./fake-link-cloud").platform);
// The share module itself is native. Nothing here sends an address.
jest.mock("../src/ui/use-share", () => ({
  copyLinkAddress: jest.fn(),
  shareLinkAddress: jest.fn(),
}));

const ALBUM = "4de58a3c4d2a33014de58a3c4d2a3301";
const BEACH: LinkTarget = { kind: "album", albumId: ALBUM, title: "Beach" };
const PHOTO: LinkTarget = {
  kind: "photo",
  photoId: "r1",
  title: "IMG_0042.jpg",
};
const DAY = 24 * 60 * 60 * 1000;

const NODE = {
  status: "ready",
  node: { sync: async () => null },
} as unknown as NodeState;

function Phone({ target }: { target: LinkTarget | null }) {
  return (
    <LinkSheet
      target={target}
      links={useLinks(NODE)}
      onClose={() => undefined}
    />
  );
}

async function settle() {
  for (let round = 0; round < 8; round += 1) await act(async () => undefined);
}

async function open(target: LinkTarget | null) {
  const view = render(<Phone target={target} />);
  await settle();
  return {
    async show(next: LinkTarget | null) {
      view.rerender(<Phone target={next} />);
      await settle();
    },
  };
}

async function press(label: string) {
  fireEvent.press(screen.getByText(label));
  await settle();
}

const address = (token: string) =>
  `https://cloud.example/apps/photos/p/${token}`;

/** The messages Photos showed with no choice in them, as "title: text". */
let told: string[];

beforeEach(() => {
  cloud.reset();
  told = [];
  // The member confirms every question.
  jest
    .spyOn(Alert, "alert")
    .mockImplementation((title, message, buttons?: AlertButton[]) => {
      const confirm = buttons?.find((button) => button.style !== "cancel");
      if (buttons && buttons.length > 1) confirm?.onPress?.();
      else told.push(`${title}: ${message}`);
    });
});
afterEach(() => jest.restoreAllMocks());

describe("trying a failed link change again", () => {
  it("stops the link, and makes no new one, after a failed stop (PHOTOS-MOB-134)", async () => {
    cloud.addAlbumLink(ALBUM);
    await open(BEACH);
    cloud.connection = "offline";
    await press("Stop sharing");
    expect(cloud.linksTo(ALBUM)).toHaveLength(1);

    cloud.connection = "good";
    await press("Try again");
    expect(cloud.requests).not.toContain("POST");
    expect(cloud.linksTo(ALBUM)).toEqual([]);
    expect(screen.getByText("Create link")).toBeTruthy();
  });

  it("says after a failed stop that sharing may still be on, and never that it stopped (PHOTOS-MOB-134)", async () => {
    cloud.addAlbumLink(ALBUM);
    await open(BEACH);
    cloud.connection = "offline";
    await press("Stop sharing");
    expect(screen.getByText("Sharing may still be on.")).toBeTruthy();
    expect(screen.getByText("Try again")).toBeTruthy();
    expect(screen.queryByText("Create link")).toBeNull();
  });

  it("keeps one link when the first attempt made it and lost its answer (PHOTOS-MOB-135)", async () => {
    await open(BEACH);
    const release = cloud.hold("POST");
    await press("Create link");
    cloud.connection = "lost";
    release();
    await settle();
    expect(cloud.linksTo(ALBUM)).toHaveLength(1);

    cloud.connection = "good";
    await press("Try again");
    expect(cloud.linksTo(ALBUM)).toHaveLength(1);
    expect(
      screen.getByText(address(cloud.linksTo(ALBUM)[0]!.linkToken)),
    ).toBeTruthy();
  });

  it("replaces the link after a failed replacement, and makes no second one (PHOTOS-MOB-136)", async () => {
    const before = cloud.addAlbumLink(ALBUM, Date.now() + 30 * DAY).linkToken;
    await open(BEACH);
    cloud.connection = "offline";
    await press("Replace link");
    expect(screen.getByText("Links need a connection.")).toBeTruthy();

    cloud.connection = "good";
    await press("Try again");
    const [link, ...others] = cloud.linksTo(ALBUM);
    expect(others).toEqual([]);
    expect(link!.linkToken).not.toBe(before);
    expect(screen.getByText(address(link!.linkToken))).toBeTruthy();
  });

  it("gives the link its new lifetime after a failed change, at the same address (PHOTOS-MOB-136)", async () => {
    const before = cloud.addAlbumLink(ALBUM, Date.now() + 30 * DAY).linkToken;
    await open(BEACH);
    cloud.connection = "offline";
    await press("7 days");

    cloud.connection = "good";
    await press("Try again");
    const [link, ...others] = cloud.linksTo(ALBUM);
    expect(others).toEqual([]);
    expect(link!.linkToken).toBe(before);
    expect(Math.round((link!.expiresAtMs! - Date.now()) / DAY)).toBe(7);
  });

  it("says that a busy cloud is not answering, and offers Try again (PHOTOS-MOB-144)", async () => {
    jest.useFakeTimers();
    try {
      cloud.connection = "busy";
      await open(BEACH);
      await act(async () => jest.advanceTimersByTimeAsync(5_000));
      expect(screen.getByText("The cloud isn't answering.")).toBeTruthy();

      cloud.connection = "good";
      await press("Try again");
      expect(screen.getByText("Create link")).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("a link change whose answer breaks off", () => {
  type Row = {
    change: string;
    /** The links "Beach" has before the change, as expiry times. */
    links: Array<number | null>;
    act: () => Promise<void>;
    message: string;
    /** Checks the screen and the cloud once "Try again" went through. */
    result: (before: {
      token: string | null;
      expiresAtMs: number | null;
    }) => void;
  };

  const create: Row = {
    change: "Create link",
    links: [],
    act: () => press("Create link"),
    message: "The cloud isn't answering.",
    result: () => {
      expect(cloud.linksTo(ALBUM)).toHaveLength(1);
      expect(
        screen.getByText(address(cloud.linksTo(ALBUM)[0]!.linkToken)),
      ).toBeTruthy();
    },
  };
  const stop: Row = {
    change: "Stop sharing",
    links: [null],
    act: () => press("Stop sharing"),
    message: "Sharing may still be on.",
    result: () => {
      expect(cloud.linksTo(ALBUM)).toEqual([]);
      expect(screen.getByText("Create link")).toBeTruthy();
    },
  };
  const replace: Row = {
    change: "Replace link",
    links: [30 * DAY],
    act: () => press("Replace link"),
    message: "The cloud isn't answering.",
    result: (before) => {
      const [link, ...others] = cloud.linksTo(ALBUM);
      expect(others).toEqual([]);
      expect(link!.linkToken).not.toBe(before.token);
      expect(link!.expiresAtMs).toBe(before.expiresAtMs);
      expect(screen.getByText(address(link!.linkToken))).toBeTruthy();
    },
  };
  const lifetime: Row = {
    change: "a lifetime of 7 days",
    links: [30 * DAY],
    act: () => press("7 days"),
    message: "The cloud isn't answering.",
    result: (before) => {
      const [link, ...others] = cloud.linksTo(ALBUM);
      expect(others).toEqual([]);
      expect(link!.linkToken).toBe(before.token);
      expect(Math.round((link!.expiresAtMs! - Date.now()) / DAY)).toBe(7);
      expect(screen.getByText(address(link!.linkToken))).toBeTruthy();
    },
  };

  /** The member makes the row's change while the answer breaks off, then presses "Try again" once it holds. */
  async function breakOffThenTryAgain(row: Row): Promise<void> {
    for (const lifetime of row.links)
      cloud.addAlbumLink(
        ALBUM,
        lifetime === null ? null : Date.now() + lifetime,
      );
    const first = cloud.linksTo(ALBUM)[0];
    const before = {
      token: first?.linkToken ?? null,
      expiresAtMs: first?.expiresAtMs ?? null,
    };
    await open(BEACH);
    jest.useFakeTimers();
    try {
      cloud.connection = "cut";
      await row.act();
      await act(async () => jest.advanceTimersByTimeAsync(20_000));
      expect(screen.getByText(row.message)).toBeTruthy();
      expect(screen.getByText("Try again")).toBeTruthy();

      cloud.connection = "good";
      await press("Try again");
      await act(async () => jest.advanceTimersByTimeAsync(5_000));
    } finally {
      jest.useRealTimers();
    }
    row.result(before);
  }

  it("says the cloud isn't answering after Create link, and makes one link on Try again (PHOTOS-MOB-381)", () =>
    breakOffThenTryAgain(create));

  it("says sharing may still be on after Stop sharing, and stops the link on Try again (PHOTOS-MOB-381)", () =>
    breakOffThenTryAgain(stop));

  it("says the cloud isn't answering after Replace link, and leaves one new address on Try again (PHOTOS-MOB-381)", () =>
    breakOffThenTryAgain(replace));

  it("says the cloud isn't answering after a new lifetime, and keeps the address on Try again (PHOTOS-MOB-381)", () =>
    breakOffThenTryAgain(lifetime));
});

describe("an answer that arrives after the member moved on", () => {
  it("shows no trouble with a photo's link on the next album's screen, and publishes nothing there (PHOTOS-MOB-142)", async () => {
    const phone = await open(PHOTO);
    const release = cloud.hold("POST");
    await press("Create link");
    await phone.show(null);
    await phone.show(BEACH);

    cloud.connection = "offline";
    release();
    await settle();
    cloud.connection = "good";
    expect(screen.queryByText("Try again")).toBeNull();
    expect(screen.getByText("Create link")).toBeTruthy();
    expect(screen.getByLabelText("Title visitors see").props.value).toBe(
      "Beach",
    );
    expect(cloud.linksTo(ALBUM)).toEqual([]);
  });

  it("stays off the album's screen when that screen replaces the photo's", async () => {
    const phone = await open(PHOTO);
    const release = cloud.hold("POST");
    await press("Create link");
    await phone.show(BEACH);
    cloud.connection = "offline";
    release();
    await settle();
    expect(screen.queryByText("Try again")).toBeNull();
    expect(screen.getByText("Create link")).toBeTruthy();
  });

  it("shows the album's link although a change elsewhere fails while the screen reads it (PHOTOS-MOB-129)", async () => {
    const phone = await open(PHOTO);
    const failPhoto = cloud.hold("POST");
    await press("Create link");
    // Made in web Photos, after the phone last read the links.
    const link = cloud.addAlbumLink(ALBUM);
    const answerAlbum = cloud.hold("GET");
    await phone.show(BEACH);

    cloud.connection = "offline";
    failPhoto();
    await settle();
    cloud.connection = "good";
    answerAlbum();
    await settle();
    expect(screen.queryByText("Create link")).toBeNull();
    expect(screen.getByText(address(link.linkToken))).toBeTruthy();
  });

  it("tells a member who closed the screen that sharing may still be on (PHOTOS-MOB-143)", async () => {
    cloud.addAlbumLink(ALBUM);
    const phone = await open(BEACH);
    const release = cloud.hold("DELETE");
    await press("Stop sharing");
    await phone.show(null);
    expect(told).toEqual([]);

    cloud.connection = "offline";
    release();
    await settle();
    expect(told).toEqual(["Beach: Sharing may still be on."]);
  });

  it("never says for certain that a link was not created, because its answer got lost (PHOTOS-MOB-148)", async () => {
    const phone = await open(BEACH);
    const release = cloud.hold("POST");
    await press("Create link");
    await phone.show(null);
    cloud.connection = "lost";
    release();
    await settle();
    expect(cloud.linksTo(ALBUM)).toHaveLength(1);
    expect(told).toEqual(["Beach: The link may not have been created."]);
  });

  it("makes one link when the member reopens the screen and presses Create link again", async () => {
    const phone = await open(BEACH);
    const release = cloud.hold("POST");
    await press("Create link");
    await phone.show(null);
    await phone.show(BEACH);
    // A second press waits for the first, and finds its link.
    await press("Create link");
    release();
    await settle();
    expect(cloud.linksTo(ALBUM)).toHaveLength(1);
    await press("Stop sharing");
    expect(cloud.linksTo(ALBUM)).toEqual([]);
  });
});

describe("an album that got two links", () => {
  it("shows the link that stays open longest (PHOTOS-MOB-140)", async () => {
    cloud.addAlbumLink(ALBUM, Date.now() + DAY);
    const forever = cloud.addAlbumLink(ALBUM, null);
    await open(BEACH);
    // Once as the link's expiry, and once as a lifetime to pick.
    expect(screen.getAllByText("Never expires")).toHaveLength(2);
    expect(screen.getByText(address(forever.linkToken))).toBeTruthy();
  });

  it("has none once the member stops sharing (PHOTOS-MOB-139)", async () => {
    cloud.addAlbumLink(ALBUM);
    cloud.addAlbumLink(ALBUM);
    await open(BEACH);
    await press("Stop sharing");
    expect(cloud.linksTo(ALBUM)).toEqual([]);
    expect(screen.getByText("Create link")).toBeTruthy();
  });
});
