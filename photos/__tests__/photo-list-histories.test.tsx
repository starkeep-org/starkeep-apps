// @vitest-environment jsdom
/**
 * The photo list of an open page under random histories.
 *
 * Photos come, change, go and return on two devices, one of which sends late.
 * The member scrolls and opens Albums and photos meanwhile. Every request takes
 * a random time to reach the server and to come back, and some fail. Once the
 * server answers everything and the page has checked twice, the page must show
 * what a fresh page shows, and then fall silent.
 *
 * One seed gives one history. `PHOTO_LIST_SEEDS=1-2000` runs a range of them,
 * and `PHOTO_LIST_TRACE=1` prints what happened.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useCallback, useState } from "react";
import { compareCaptureOrder, type AppImage } from "../src/photos-lib/client";
import { PhotoProvider, usePhotoContext } from "../src/photos-ui";
import { withinPages } from "../src/lib/shown-photos";
import { usePhotoFreshness } from "../src/lib/usePhotoFreshness";
import { usePhotoPages } from "../src/lib/use-photo-pages";
import { FakeEventSource, FakePlane, type FakeRecord } from "./album-fake-plane";

const signedFetch = vi.fn();

vi.mock("@starkeep/app-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@starkeep/app-client")>()),
  loadAppCredentials: async () => ({ appId: "photos", hmacSecret: "s", dataServerUrl: "http://data.test" }),
  signedFetch: (_creds: unknown, path: string, init?: RequestInit) => signedFetch(path, init),
}));

const [FIRST = 1, LAST = FIRST] = (process.env.PHOTO_LIST_SEEDS ?? "1-150").split("-").map(Number);
const TRACE = process.env.PHOTO_LIST_TRACE !== undefined;
const SEEDS = Array.from({ length: LAST - FIRST + 1 }, (_, i) => FIRST + i);
const BEACH = "b".repeat(32);
const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 1);
const iso = (ms: number) => new Date(ms).toISOString();

/** Numbers from 0 up to 1, the same ones for the same seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** What a photo shows, short enough to read in a failure. */
const text = (photos: AppImage[]) =>
  photos.map((p) => `${p.id} ${p.exif.capturedAt} changed ${p.updatedAt}${p.albumIds?.length ? " Beach" : ""}`);

/** The hooks, joined as `app.tsx` joins them. */
function usePage() {
  const { state, dispatch } = usePhotoContext();
  const [albumsShown, showAlbums] = useState(false);
  const [openPhotoId, open] = useState<string | null>(null);
  const close = useCallback(() => open(null), []);
  const pages = usePhotoPages({ albumsShown, openPhotoId, refused: false, onRefusal: () => {}, onMissing: close });
  const { kick } = usePhotoFreshness({
    onInitialLoad: (images, nextCursor) => dispatch({ type: "ADD_PAGE", images, nextCursor }),
    onMerge: (images) => pages.change({ type: "UPSERT_IMAGES", images }),
    onRemove: (ids) => pages.change({ type: "REMOVE_IMAGES", ids }),
    onReadAgain: pages.readAgain,
    onLoadingChange: (loading) => dispatch({ type: "SET_LOADING", loading }),
    onError: () => {},
  });
  return { state, pages, kick, showAlbums, openPhotoId, open };
}

/** Fire timers in order until none is left. A page that keeps asking never gets there. */
async function untilSilent(): Promise<void> {
  for (let fired = 0; vi.getTimerCount() > 0; fired++) {
    if (fired === 3_000) throw new Error("the page keeps asking");
    await act(async () => void (await vi.advanceTimersToNextTimerAsync()));
  }
}

async function openPage() {
  const page = renderHook(usePage, { wrapper: PhotoProvider });
  await act(async () => {});
  const now = () => page.result.current;
  return {
    now,
    close: page.unmount,
    grid: () => {
      const { images, pageEnd, nextCursor } = now().state;
      return withinPages([...images].sort(compareCaptureOrder), pageEnd, nextCursor !== null);
    },
    scrollToTheLastPhoto: async () => {
      for (let i = 0; i < 50 && now().state.nextCursor !== null; i++) {
        act(() => now().pages.loadMore());
        await untilSilent();
      }
    },
  };
}

beforeEach(() => {
  vi.stubGlobal("EventSource", FakeEventSource);
  for (const level of ["log", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: START });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the photo list of an open page", () => {
  it.each(SEEDS)("ends as a fresh page shows it, history %i", async (seed) => {
    const random = randomFrom(seed);
    /** Its own numbers, so that a change to the page leaves the history as it is. */
    const network = randomFrom(-seed);
    const pick = <T,>(from: readonly T[]): T | undefined => from[Math.floor(random() * from.length)];
    const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
    const trace = (line: string) => {
      if (TRACE) process.stdout.write(`${String(Date.now() - START).padStart(6)} ${line}\n`);
    };

    const plane = new FakePlane();
    plane.pageSize = 2 + Math.floor(random() * 3);
    // Some servers are too old for the question from the start, or become so. They miss late changes by design.
    const old = random() < 0.2;
    if (old && random() < 0.5) plane.answersChanges = false;
    const failing = pick([0, 0.1, 0.3])!;
    let calm = false;
    let asked = 0;

    /** Slow now and then, so that one answer can outlast many others. */
    const travel = () => (calm ? 5 : Math.ceil(network() * (network() < 0.2 ? 2_000 : 200)));
    const busy = () => !calm && network() < failing / 2;
    const BUSY = () => Response.json({ message: "Service Unavailable" }, { status: 503 });
    /** Whether the page's value has worked: not between a fresh reading of the list and the next check. */
    let valueWorked = true;
    let lists = 0;
    signedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      await wait(travel());
      const answer = busy() ? BUSY() : await plane.signed(path, init);
      if (TRACE) trace(`  data server ${answer.status} ${path} ${(await answer.clone().text()).match(/"p\d+"/g) ?? ""}`);
      await wait(travel());
      return answer;
    });
    const route = plane.browserFetch({ runtimeConfig: {} });
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (!String(input).includes("/library")) return route(input, init);
      const id = ++asked;
      trace(`ask ${id} ${input}`);
      if (String(input).includes("newest_change") && ++lists > 1) valueWorked = false;
      await wait(travel());
      const { access } = plane;
      const answer = busy() ? BUSY() : await route(input, init);
      await wait(travel());
      trace(`hear ${id} ${answer.status}`);
      if (answer.ok && init?.method === "POST") valueWorked = access === plane.access;
      return answer;
    });

    let made = 0;
    /** The phone's clock stands a day before the computer's, and both move on. */
    let phone = START - DAY;
    /** Stamp a change of `record`: the phone's changes arrive late, and never win over a newer one. */
    const stamp = (record: FakeRecord, since: string) => {
      const late = iso((phone += 1_000));
      const fromPhone = !old && random() < 0.5 && late > since;
      record.updatedAt = fromPhone ? late : iso(Date.now());
      record.writer = fromPhone ? "phone" : "computer";
    };
    const place = () => iso(START - Math.ceil(random() * 100) * DAY);
    const add = () => {
      const record = plane.addPhoto(`p${++made}`, random() < 0.1 ? null : place());
      if (random() < 0.3) record.albums.add(BEACH);
      return record;
    };
    for (let i = 4 + Math.floor(random() * 12); i > 0; i--) add().updatedAt = iso(START - 2 * DAY + made);

    const gone = new Map<string, FakeRecord>();
    const remove = (id: string): void => {
      const record = plane.records.get(id)!;
      const { updatedAt } = record;
      stamp(record, updatedAt);
      gone.set(id, record);
      plane.removeRecord(id, record.updatedAt, record.writer);
    };

    const page = await openPage();
    const anyone = () => pick([...plane.records.keys()]);
    const events: Array<[weight: number, name: string, happen: () => unknown]> = [
      [3, "add", () => {
        const record = add();
        stamp(record, "");
        record.createdAt = record.updatedAt;
        return record.id;
      }],
      [3, "change", () => {
        const record = plane.records.get(anyone() ?? "");
        if (!record) return;
        stamp(record, record.updatedAt);
        if (random() < 0.5) record.capturedAt = place();
        if (random() < 0.3 && !record.albums.delete(BEACH)) record.albums.add(BEACH);
        return record.id;
      }],
      [5, "delete", () => {
        const id = anyone();
        if (id) remove(id);
        return id;
      }],
      [2, "restore", () => {
        const record = pick([...gone.values()]);
        if (!record) return;
        gone.delete(record.id);
        plane.tombstones.delete(record.id);
        stamp(record, record.updatedAt);
        plane.records.set(record.id, record);
        return record.id;
      }],
      [1, "member deletes", () => {
        const id = pick(page.grid())?.id;
        if (!id || !plane.records.has(id)) return;
        remove(id);
        // It never returns here. The page can miss the return of a photo that the member
        // deleted while the page's request for a new value was on its way.
        gone.delete(id);
        page.now().pages.change({ type: "OPTIMISTIC_DELETE", id });
        return id;
      }],
      [8, "check", () => page.now().kick()],
      [10, "scroll", () => page.now().pages.loadMore()],
      [2, "albums", () => page.now().showAlbums(random() < 0.7)],
      [2, "open photo", () => {
        const id = random() < 0.3 ? null : (anyone() ?? null);
        page.now().open(id);
        return id;
      }],
      // The page gives values up after two refusals with no answer in between, and then misses late changes by design.
      [5, "refuse values", () => {
        if (!old && !valueWorked) return "not yet";
        valueWorked = false;
        return `access ${(plane.access += 1)}`;
      }],
      [old ? 1 : 0, "older server", () => void (plane.answersChanges = false)],
    ];
    const deck = events.flatMap((event) => Array.from({ length: event[0] }, () => event));
    // In a quarter of the histories the member closes Photos in the middle.
    const closing = random() < 0.25;
    const length = 10 + Math.floor(random() * 60);
    let at = 0;
    for (let i = 0; i < length; i++) {
      const [, name, happen] = pick(deck)!;
      setTimeout(() => trace(`${name} ${String(happen())}`), (at += Math.ceil(random() * (random() < 0.3 ? 600 : 60))));
    }
    if (closing) {
      setTimeout(() => {
        trace("close");
        page.close();
      }, Math.ceil(at * random()));
    }
    setTimeout(() => {
      trace("calm");
      calm = true;
    }, at);
    await untilSilent();
    if (closing) return;

    // Two checks bring everything, and a third finds nothing left to ask for.
    for (let i = 0; i < 3; i++) {
      asked = 0;
      act(() => page.now().kick());
      await untilSilent();
    }
    expect(asked, "requests of a check that brings nothing").toBeLessThanOrEqual(2);

    const fresh = await openPage();
    await untilSilent();
    await fresh.scrollToTheLastPhoto();
    const all = fresh.grid();
    expect(all.map((p) => p.id).sort()).toEqual([...plane.records.keys()].sort());
    const { state, pages, openPhotoId } = page.now();
    expect(state.loaded).toBe(true);
    expect(text(page.grid())).toEqual(text(withinPages(all, state.pageEnd, state.nextCursor !== null)));
    expect(openPhotoId === null || state.images.some((p) => p.id === openPhotoId)).toBe(true);
    if (pages.albumPhotosKnown) {
      const inAlbum = (of: AppImage[]) => text(of.filter((p) => p.albumIds?.includes(BEACH)).sort(compareCaptureOrder));
      expect(inAlbum(state.images)).toEqual(inAlbum(all));
    }
    await page.scrollToTheLastPhoto();
    expect(text(page.grid())).toEqual(text(all));
  });
});
