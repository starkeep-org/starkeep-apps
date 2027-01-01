/**
 * A stand-in for Starkeep's groups, on top of the stand-in for shared data of
 * core's testkit, which knows no groups: one stand-in for each group with its
 * entries and files, and one for the people. The lists of people and the checks of
 * a right are this file's own. It does not check the app's signature in a call
 * about groups, it orders the entries of all groups by group, and each group has
 * room for 1 GB of its own.
 */
import { USER_TOKEN_HEADER, signRequest } from "@starkeep/app-client";

type Right = "read" | "write";
interface Group {
  owner: string;
  people: Map<string, Right>;
  deleted: boolean;
  entries: FakeSharedData;
}
interface FakePerson {
  id: string;
  name: string | null;
  mayUseApp: boolean;
  admin: boolean;
}
/** The part of the testkit's stand-in that this file uses. */
export interface FakeSharedData {
  creds: { appId: string; hmacSecret: string; dataServerUrl: string };
  tokenOf(personId: string): string;
  fetch: typeof fetch;
  serveFiles(): Promise<void>;
  close(): void;
}
interface Options {
  appId: string;
  tables: readonly { name: string; in?: string }[];
  files?: boolean;
  people: readonly FakePerson[];
}

const GROUP_ID = /^set-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SETS = "/app-data/sets";
const refusal = (status: number, error: string, code?: string) => Response.json({ error, code }, { status });
const notFound = () => refusal(404, "Not found");

export function createFakeGroups(create: (options: Options) => FakeSharedData, options: Options): FakeSharedData {
  const { people } = options;
  const everyone = create({ ...options, tables: [], files: false });
  let served = false;
  /** The group of each link that the stand-in gave. */
  const linked = new Map<string, Group>();
  const personOf = new Map(people.map(({ id }) => [everyone.tokenOf(id), id]));
  const groups = new Map<string, Group>();
  const rightIn = (group: Group | undefined, person: string) =>
    !group || group.deleted ? undefined : group.owner === person ? "owner" : group.people.get(person);
  const shown = (id: string, group: Group, person: string) => ({
    id,
    can: rightIn(group, person)!,
    owner: group.owner,
    people: [...group.people].map(([member, can]) => ({ id: member, can })),
  });
  const groupsOf = (person: string) => [...groups].filter(([, group]) => rightIn(group, person)).sort(([a], [b]) => (a < b ? -1 : 1));

  /** One request to the entries or files of one group. Its stand-in knows them as those of all users. */
  function askGroup(group: Group, person: string, method: string, below: string, body?: string) {
    const { entries } = group;
    const path = `${SETS}/set-everyone/${below}`;
    const signed = signRequest({ ...entries.creds, method, path, body, appServer: below.startsWith("files") });
    const headers = { ...signed, [USER_TOKEN_HEADER]: entries.tokenOf(person) };
    return entries.fetch(`${entries.creds.dataServerUrl}${path}`, { method, headers, ...(body ? { body } : {}) });
  }

  /** One table over all groups of the person. The page token is the number of entries that went before. */
  async function readAll(person: string, table: string, params: URLSearchParams): Promise<Response> {
    const [limit, from] = [Number(params.get("limit") ?? 30), Number(params.get("page_token") ?? 0)];
    const rows: unknown[] = [];
    for (const [id, group] of groupsOf(person)) {
      let next: string | null = null;
      do {
        const search = new URLSearchParams({ limit: "500" });
        if (params.has("where")) search.set("where", params.get("where")!);
        if (next) search.set("page_token", next);
        const res = await askGroup(group, person, "GET", `db/${table}?${search}`);
        if (!res.ok) return res;
        const page = (await res.json()) as { rows: object[]; page_token: string | null };
        rows.push(...page.rows.map((row) => ({ ...row, group_id: id })));
        next = page.page_token;
      } while (next);
    }
    const more = rows.length > from + limit;
    return Response.json({ rows: rows.slice(from, from + limit), truncated: more, page_token: more ? String(from + limit) : null });
  }

  /** The four requests about files. Everybody in the group gets links, and a writer does the rest. */
  async function askFiles(group: Group, person: string, method: string, path: string, body: string): Promise<Response> {
    if (path !== "files/links" && rightIn(group, person) === "read") return refusal(403, "You can only read this group", "read-only");
    const res = await askGroup(group, person, method, path, body);
    if (!res.ok) return res;
    const answered = (await res.json()) as { url?: string; links?: { url: string }[] };
    for (const url of [answered.url, ...(answered.links ?? []).map((link) => link.url)]) if (url) linked.set(url, group);
    return Response.json(answered);
  }

  async function answer(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const linkedTo = linked.get(request.url);
    if (linkedTo) return linkedTo.deleted ? new Response("NoSuchKey", { status: 404 }) : linkedTo.entries.fetch(input, init);
    const below = `${new URL(everyone.creds.dataServerUrl).pathname}${SETS}/`;
    const [set = "", kind, name, ...more] = url.pathname.startsWith(below) ? url.pathname.slice(below.length).split("/") : [];
    if (set !== "groups" && !GROUP_ID.test(set)) return everyone.fetch(input, init);

    const { method } = request;
    const person = personOf.get(request.headers.get(USER_TOKEN_HEADER) ?? "");
    if (!person) return refusal(401, "Invalid or expired end-user token");
    if (more.length > 0 && kind !== "files") return notFound();
    const body = await request.text();
    if (set === "groups") {
      if (kind === "db" && name && method === "GET") return readAll(person, name, url.searchParams);
      if (kind) return notFound();
      if (method === "GET") return Response.json({ groups: groupsOf(person).map(([id, group]) => shown(id, group, person)) });
      const { id } = JSON.parse(body) as { id: string };
      if (method !== "POST" || !GROUP_ID.test(id)) return refusal(400, "The ID is not valid");
      if (!groups.has(id)) {
        // The owner of a group deletes the entries of others, as an admin does among all users.
        const members = people.map((p) => ({ ...p, admin: p.id === person }));
        const entries = create({ ...options, people: members });
        groups.set(id, { owner: person, people: new Map(), deleted: false, entries });
        if (served) await entries.serveFiles();
      }
      const group = groups.get(id)!;
      if (rightIn(group, person) !== "owner") return refusal(409, "Pick another id", "group-exists");
      return Response.json({ group: shown(id, group, person) });
    }

    const group = groups.get(set);
    const can = rightIn(group, person);
    if (!group || !can) return notFound();
    if (kind === "db" && name) {
      if (method !== "GET" && can === "read") return refusal(403, "You can only read this group", "read-only");
      return askGroup(group, person, method, `db/${name}${url.search}`, body);
    }
    if (kind === "files" && options.files) return askFiles(group, person, method, [kind, name, ...more].filter(Boolean).join("/"), body);
    if (kind === "people" && method === "GET" && url.searchParams.has("ids")) {
      const asked = url.searchParams.get("ids")!.split(",");
      return Response.json(asked.map((id) => ({ id, name: people.find((p) => p.id === id)?.name ?? undefined })));
    }
    if (kind !== undefined && !(kind === "members" && name)) return notFound();
    if (can !== "owner") return refusal(403, "Only the owner of the group may do this", "not-owner");
    if (!kind) {
      if (method !== "DELETE") return notFound();
      group.deleted = true;
      group.entries.close();
      return Response.json({});
    }
    if (name === person) return refusal(400, "The owner always has every right");
    if (method === "DELETE") group.people.delete(name!);
    else {
      if (!people.some((p) => p.id === name && p.mayUseApp && p.name !== null)) return refusal(400, "Unknown person");
      group.people.set(name!, (JSON.parse(body) as { can: Right }).can);
    }
    return Response.json({});
  }

  return {
    creds: everyone.creds,
    tokenOf: (id) => everyone.tokenOf(id),
    /** Call it before the first group, because each group serves its own files. */
    async serveFiles() {
      served = true;
    },
    close: () => [everyone, ...[...groups.values()].map(({ entries }) => entries)].forEach((each) => each.close()),
    fetch: answer as typeof fetch,
  };
}
