/**
 * Todo's server: the page, and a route for each kind of work. `work.ts` holds the checks
 * of entries. This file holds what only a server does: the first team, numbers, people
 * and files. Starkeep checks who may open a team.
 */
import { Hono, type Context } from "hono";
import { isGroupId, type SharedDataCaller } from "@starkeep/app-client";
import { createSessionRoutes, createSignInPage } from "@starkeep/app-client/auth";
import { honoOriginGate } from "@starkeep/app-client/hono";
import manifest from "../../starkeep.manifest.json" with { type: "json" };
import { Refusal } from "../entries";
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_MB, OTHER_PERSON, PERSON_HEADER, type Attachment, type Settled } from "../shared";
import * as work from "../work";
import { ABOUT, freeCode, MAX_NUMBERS, newId, numberTasks, taskIn, text, unlessRefused, type AboutRow, type TaskRow } from "../work";
import { APP_ID, storeFor, type TeamStore, type Store } from "./store";

export interface SignedIn {
  id: string;
  caller: SharedDataCaller;
  /** A renewed session cookie, for the answer. */
  setCookie?: string;
}

const FIRST_TEAM = "My tasks";

export function createApp(options: {
  signedIn: (req: Request) => Promise<SignedIn | null>;
  page: () => string;
}): Hono {
  const app = new Hono();
  const [handler] = manifest.infraRequirements.compute.handlers;
  app.use("*", honoOriginGate({ publicPaths: handler!.publicPaths, signInPath: "/sign-in" }));

  const signInPage = createSignInPage({ appId: APP_ID, appName: manifest.name });
  app.get("/sign-in", () => signInPage());
  const session = createSessionRoutes({ appId: APP_ID });
  app.on(["GET", "POST"], "/api/session/*", (c) => {
    const action = c.req.path.slice("/api/session/".length).split("/").filter(Boolean);
    const context = { params: Promise.resolve({ action }) };
    return c.req.method === "POST" ? session.POST(c.req.raw, context) : session.GET(c.req.raw, context);
  });

  /** Runs a route for the signed-in person. A route returns the JSON body of its answer. */
  const route =
    (run: (args: { store: Store; me: string; c: Context }) => Promise<unknown>) =>
    async (c: Context) => {
      const person = await options.signedIn(c.req.raw);
      if (!person) return Response.json({ error: "Not signed in" }, { status: 401 });
      const shown = c.req.header(PERSON_HEADER);
      if (shown && shown !== person.id) {
        return Response.json({ error: OTHER_PERSON }, { status: 409 });
      }
      const answer = await run({ store: storeFor(person.caller), me: person.id, c }).then(
        (body) => Response.json(body ?? {}),
        (err: unknown) => {
          if (!(err instanceof Refusal)) throw err;
          return Response.json({ error: err.message }, { status: err.status });
        },
      );
      answer.headers.set("Cache-Control", "no-store");
      if (person.setCookie) answer.headers.append("Set-Cookie", person.setCookie);
      return answer;
    };

  /** A route about one team. Starkeep checks the person's right in it at each call of `team`. */
  const teamRoute = (
    run: (args: { store: Store; team: TeamStore; teamId: string; me: string; c: Context }) => Promise<unknown>,
  ) =>
    route(async ({ store, me, c }) => {
      const teamId = param(c, "team");
      return run({ store, team: store.in(teamId), teamId, me, c });
    });

  app.get("/api/all", route(({ store, me }) => work.everything(store, me)));
  app.get("/api/find", route(({ store, c }) => work.find(store, c.req.query("q") ?? "")));
  // Reading writes nothing. The page asks for this when an answer of `/api/all` lacks something.
  app.post(
    "/api/settle",
    route(async ({ store, me, c }): Promise<Settled> => {
      const { first, unfinished, tasks } = await sent(c);
      const named = namedTasks(tasks);
      const changed = first === true || unfinished === true ? await settleTeams(store, me) : false;
      const numbers: Settled["numbers"] = {};
      for (const [team, ids] of named) {
        // A refusal says that the person lost the team or the right to write since the page read it.
        numbers[team] = Object.fromEntries(await unlessRefused(numberTasks(store.in(team), ids), []));
      }
      return { changed, numbers };
    }),
  );

  app.post(
    "/api/teams",
    route(async ({ store, me, c }) => {
      const body = await sent(c);
      const [id, name] = [newTeamId(body.id), text(body.name, "name")];
      const own = await store.listAll<AboutRow>("teams", { created_by: me });
      const used = new Set(own.filter((about) => about.group_id !== id).map((about) => about.code));
      if (!(await store.createTeam(id))) throw new Refusal(409, "The ID is taken");
      // Another page that saw the team without its entry may have added one with another name.
      await store.in(id).put("teams", { id: ABOUT, name, code: freeCode(name, used), statuses: null });
    }),
  );
  app.patch(
    "/api/teams/:team",
    teamRoute(async ({ store, teamId, c }) => work.renameTeam(store, teamId, (await sent(c)).name)),
  );
  app.put(
    "/api/teams/:team/code",
    teamRoute(async ({ store, teamId, me, c }) => work.setCode(store, teamId, me, (await sent(c)).code)),
  );
  app.put(
    "/api/teams/:team/statuses",
    teamRoute(async ({ store, teamId, c }) => work.setStatuses(store, teamId, await sent(c))),
  );
  app.delete(
    "/api/teams/:team",
    teamRoute(({ team }) => team.deleteTeam()),
  );

  app.put(
    "/api/teams/:team/members/:person",
    teamRoute(async ({ team, c }) => {
      const can = (await sent(c)).canWrite === true ? "write" : "read";
      await team.setPerson(param(c, "person"), can).catch((err: unknown) => {
        if (err instanceof Refusal && err.status === 400) throw new Refusal(400, "This person cannot be added");
        throw err;
      });
    }),
  );
  app.delete(
    "/api/teams/:team/members/:person",
    teamRoute(async ({ team, c }) => {
      const person = param(c, "person");
      await team.removePerson(person);
      for (const { id } of await team.list<TaskRow>("tasks", { assignee: person })) {
        await team.change("tasks", { id }, { assignee: null });
      }
    }),
  );

  app.post(
    "/api/teams/:team/projects",
    teamRoute(async ({ store, teamId, c }) => work.addProject(store, teamId, await sent(c))),
  );
  app.patch(
    "/api/teams/:team/projects/:id",
    teamRoute(async ({ store, teamId, c }) => work.renameProject(store, teamId, param(c, "id"), (await sent(c)).name)),
  );
  app.delete(
    "/api/teams/:team/projects/:id",
    teamRoute(({ store, teamId, c }) => work.deleteProject(store, teamId, param(c, "id"))),
  );

  app.post(
    "/api/teams/:team/tasks",
    teamRoute(async ({ store, team, teamId, c }) => {
      const body = await sent(c);
      await work.addTask(store, teamId, body);
      // The task is stored. Without a number, it gets one when a page of a person who can write next asks.
      await unlessRefused(numberTasks(team, [newId(body.id)]), null);
    }),
  );
  app.patch(
    "/api/teams/:team/tasks/:id",
    teamRoute(async ({ store, teamId, c }) => work.changeTask(store, teamId, param(c, "id"), await sent(c))),
  );
  app.delete(
    "/api/teams/:team/tasks/:id",
    teamRoute(async ({ store, team, teamId, me, c }) => {
      const id = param(c, "id");
      const files = await team.list<Attachment>("attachments", { task_id: id });
      // The entries go first, so no entry names a file that is gone.
      await work.deleteTask(store, teamId, me, id);
      for (const file of files) await team.removeFile(file.id);
    }),
  );
  app.get(
    "/api/teams/:team/tasks/:id/texts",
    teamRoute(({ store, teamId, c }) => work.textsOf(store, teamId, param(c, "id"))),
  );

  const relationPath = "/api/teams/:team/tasks/:id/relations/:otherTeam/:other";
  const both = (c: Context) =>
    [
      { team: param(c, "team"), id: param(c, "id") },
      { team: param(c, "otherTeam"), id: param(c, "other") },
    ] as const;
  app.put(relationPath, teamRoute(({ store, c }) => work.relate(store, ...both(c))));
  app.delete(relationPath, teamRoute(({ store, c }) => work.unrelate(store, ...both(c))));

  app.post(
    "/api/teams/:team/tasks/:id/comments",
    teamRoute(async ({ store, teamId, c }) => work.addComment(store, teamId, param(c, "id"), await sent(c))),
  );
  app.delete(
    "/api/teams/:team/comments/:id",
    teamRoute(({ store, teamId, c }) => work.deleteComment(store, teamId, param(c, "id"))),
  );

  // The page sends the bytes to Starkeep over a link, and never through this server.
  app.post(
    "/api/teams/:team/tasks/:id/uploads",
    teamRoute(async ({ team, c }) => {
      await taskIn(team, param(c, "id"));
      const { type, size, hash } = await sent(c);
      if (typeof type !== "string" || !ATTACHMENT_TYPES.includes(type)) {
        throw new Refusal(400, "Only images and Markdown files");
      }
      if (typeof size !== "number" || !(size > 0 && size <= MAX_ATTACHMENT_MB * 1024 * 1024)) {
        throw new Refusal(400, `A file can have up to ${MAX_ATTACHMENT_MB} MB`);
      }
      if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) throw new Refusal(400, "The file is not valid");
      return team.startFile({ mimeType: type, sizeBytes: size, contentHash: hash });
    }),
  );
  app.post(
    "/api/teams/:team/tasks/:id/attachments",
    teamRoute(async ({ team, c }) => {
      const task = await taskIn(team, param(c, "id"));
      const body = await sent(c);
      const [name, id] = [text(body.name, "name"), newId(body.id)];
      // One file belongs to one task, because its removal takes the file from all.
      const [held] = await team.list<Attachment>("attachments", { id });
      if (held?.task_id === task.id) return;
      if (held) throw new Refusal(400, "The file belongs to another task");
      // Starkeep confirms a file only for the person who uploaded it, and only in this team.
      const file = await team.keepFile(id);
      const created_at = new Date().toISOString();
      const row = { id: file.id, task_id: task.id, name, type: file.mimeType, size: file.sizeBytes, created_at };
      await team.add("attachments", row).catch(async (err: unknown) => {
        // Nothing names the file now, and Starkeep never removes a confirmed file by itself.
        await unlessRefused(team.removeFile(file.id), null);
        throw err;
      });
    }),
  );
  app.get(
    "/api/teams/:team/tasks/:id/files",
    teamRoute(async ({ team, c }) => ({
      links: await team.linksOf(await team.list<Attachment>("attachments", { task_id: param(c, "id") })),
    })),
  );
  app.delete(
    "/api/teams/:team/attachments/:id",
    teamRoute(async ({ team, c }) => {
      const [attachment] = await team.list<Attachment>("attachments", { id: param(c, "id") });
      if (!attachment) throw new Refusal(404, "Not found");
      await removeAttachment(team, attachment.id);
    }),
  );

  app.get("/", (c) => c.html(options.page(), 200, { "Cache-Control": "no-store" }));
  app.notFound((c) => c.json({ error: "Not found" }, 404));
  return app;
}

/**
 * Creates the first team of a person who owns none, and gives a name to each own
 * team whose creation stopped halfway. Two pages that ask at once get one team.
 */
async function settleTeams(store: Store, me: string): Promise<boolean> {
  const [places, first] = await Promise.all([store.teams(), store.firstTeamOf(me)]);
  const own = places.filter(({ can }) => can === "owner").map(({ id }) => id);
  if (own.length === 0) {
    // Null for a person who deleted the first team. It does not come back.
    if (!(await store.createTeam(first))) return false;
    own.push(first);
  }
  const codeOf = new Map((await store.listAll<AboutRow>("teams")).map((about) => [about.group_id, about.code]));
  const unnamed = own.filter((id) => !codeOf.has(id));
  for (const id of unnamed) {
    const name = id === first ? FIRST_TEAM : work.NO_NAME;
    const code = freeCode(name, new Set(own.map((team) => codeOf.get(team))));
    // A refusal says that somebody deleted the team since the first question.
    await unlessRefused(store.in(id).add("teams", { id: ABOUT, name, code, statuses: null }), null);
    codeOf.set(id, code);
  }
  return unnamed.length > 0;
}

/** The tasks that the page wants numbers for, by team, and no more than one request numbers. */
function namedTasks(value: unknown): [string, string[]][] {
  let free = MAX_NUMBERS;
  return Object.entries(typeof value === "object" && value !== null ? value : {}).map(([team, ids]: [string, unknown]) => {
    const taken = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string").slice(0, free);
    free -= taken.length;
    return [newTeamId(team), taken];
  });
}

/** The entry goes first, so no entry names a file that is gone. */
async function removeAttachment(team: TeamStore, id: string): Promise<void> {
  await team.remove("attachments", { id });
  await team.removeFile(id);
}

const param = (c: Context, name: string): string => c.req.param(name) ?? "";

async function sent(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
}

function newTeamId(value: unknown): string {
  if (!isGroupId(value)) throw new Refusal(400, "The ID is not valid");
  return value;
}
