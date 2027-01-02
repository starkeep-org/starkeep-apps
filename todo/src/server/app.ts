/**
 * Todo's server: the page, the data proxy, and what only a server does, which is the first
 * team of a person and files. Starkeep checks who may open a team.
 */
import { createHmac } from "node:crypto";
import { Hono, type Context } from "hono";
import { createDataProxyHandler, loadAppCredentials, sessionAuth, type SharedDataCaller } from "@starkeep/app-client";
import { createSessionRoutes, createSignInPage } from "@starkeep/app-client/auth";
import { honoOriginGate } from "@starkeep/app-client/hono";
import manifest from "../../starkeep.manifest.json" with { type: "json" };
import { Refusal } from "../entries";
import { ATTACHMENT_TYPES, codeFrom, MAX_ATTACHMENT_MB, OTHER_PERSON, PERSON_HEADER, type Attachment } from "../shared";
import { firstEntries, newId, taskIn, text, unlessRefused } from "../work";
import { APP_ID, filesFor, storeFor } from "./store";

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
    const context = { params: Promise.resolve({ action: partsAfter(c, "/api/session/") }) };
    return c.req.method === "POST" ? session.POST(c.req.raw, context) : session.GET(c.req.raw, context);
  });

  /** Runs a route for the signed-in person. */
  const route =
    (run: (args: { person: SignedIn; c: Context }) => Promise<Response>) =>
    async (c: Context) => {
      const person = await options.signedIn(c.req.raw);
      if (!person) return Response.json({ error: "Not signed in" }, { status: 401 });
      const shown = c.req.header(PERSON_HEADER);
      if (shown && shown !== person.id) return Response.json({ error: OTHER_PERSON }, { status: 409 });
      const answer = await run({ person, c }).catch((err: unknown) => {
        if (!(err instanceof Refusal)) throw err;
        return Response.json({ error: err.message }, { status: err.status });
      });
      answer.headers.set("Cache-Control", "no-store");
      if (person.setCookie) answer.headers.append("Set-Cookie", person.setCookie);
      return answer;
    };

  // The page asks here for everything that the browser's copy does not answer.
  const proxy = createDataProxyHandler({ appId: APP_ID, endUserAuth: sessionAuth() });
  app.all(
    "/api/local-data/*",
    route(({ c }) => proxy(c.req.raw, { params: Promise.resolve({ path: partsAfter(c, "/api/local-data/") }) })),
  );

  // Two pages that ask at once get one team. A first team that its owner deleted does not come back.
  app.post(
    "/api/first-team",
    route(async ({ person }) => {
      const entries = firstEntries(FIRST_TEAM, codeFrom(FIRST_TEAM));
      const creation = storeFor(person.caller).createTeam(await firstTeamOf(person), entries);
      const created = await creation.then(
        () => true,
        (err: unknown) => {
          if (err instanceof Refusal && err.reason === "group-exists") return false;
          throw err;
        },
      );
      return Response.json({ created });
    }),
  );

  /** A route about the files of one task. */
  const filesRoute = (
    run: (args: { team: ReturnType<ReturnType<typeof storeFor>["in"]>; files: ReturnType<typeof filesFor>; task: string; c: Context }) => Promise<unknown>,
  ) =>
    route(async ({ person, c }) => {
      const team = c.req.param("team") ?? "";
      const task = c.req.param("id") ?? "";
      const answer = await run({ team: storeFor(person.caller).in(team), files: filesFor(person.caller, team), task, c });
      return Response.json(answer ?? {});
    });

  // The page sends the bytes to Starkeep over a link, and never through this server.
  app.post(
    "/api/teams/:team/tasks/:id/uploads",
    filesRoute(async ({ team, files, task, c }) => {
      await taskIn(team, task);
      const { type, size, hash } = await sent(c);
      if (typeof type !== "string" || !ATTACHMENT_TYPES.includes(type)) {
        throw new Refusal(400, "Only images and Markdown files");
      }
      if (typeof size !== "number" || !(size > 0 && size <= MAX_ATTACHMENT_MB * 1024 * 1024)) {
        throw new Refusal(400, `A file can have up to ${MAX_ATTACHMENT_MB} MB`);
      }
      if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) throw new Refusal(400, "The file is not valid");
      return files.start({ mimeType: type, sizeBytes: size, contentHash: hash });
    }),
  );
  app.post(
    "/api/teams/:team/tasks/:id/attachments",
    filesRoute(async ({ team, files, task: id, c }) => {
      const task = await taskIn(team, id);
      const body = await sent(c);
      const [name, fileId] = [text(body.name, "name"), newId(body.id)];
      // One file belongs to one task, because its removal takes the file from all.
      const [held] = await team.list<Attachment>("attachments", { id: fileId });
      if (held?.task_id === task.id) return;
      if (held) throw new Refusal(400, "The file belongs to another task");
      // Starkeep confirms a file only for the person who uploaded it, and only in this team.
      const file = await files.keep(fileId);
      const created_at = new Date().toISOString();
      const row = { id: file.id, task_id: task.id, name, type: file.mimeType, size: file.sizeBytes, created_at };
      await team.add("attachments", row).catch(async (err: unknown) => {
        // Nothing names the file now, and Starkeep never removes a confirmed file by itself.
        await unlessRefused(files.remove(file.id), null);
        throw err;
      });
    }),
  );
  app.get(
    "/api/teams/:team/tasks/:id/files",
    filesRoute(async ({ team, files, task }) => ({
      links: await files.linksOf(await team.list<Attachment>("attachments", { task_id: task })),
    })),
  );

  app.get("/", (c) => c.html(options.page(), 200, { "Cache-Control": "no-store" }));
  app.notFound((c) => c.json({ error: "Not found" }, 404));
  return app;
}

/**
 * The ID of a person's first team. Two windows that load at once get the same
 * one. It rests on a secret of Todo's server, so nobody else can take it first.
 */
async function firstTeamOf({ id, caller }: SignedIn): Promise<string> {
  const creds = caller.creds ?? (await loadAppCredentials(APP_ID));
  if (!creds) throw new Refusal(501, "Todo needs the cloud");
  const hex = createHmac("sha256", creds.hmacSecret).update(`todo first team v1\n${id}`).digest("hex");
  return `set-${hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5")}`;
}

/** The parts of the request's path below a mount. */
const partsAfter = (c: Context, mount: string): string[] => c.req.path.slice(mount.length).split("/").filter(Boolean);

async function sent(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
}
