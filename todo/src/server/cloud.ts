/** The cloud entry: the platform's web adapter in front of the app. */
import { readFileSync } from "node:fs";
import { mintIdToken } from "@starkeep/app-client/auth";
import { honoUpstream } from "@starkeep/app-client/hono";
import { createWebAppHandler } from "@starkeep/app-client/web";
import manifest from "../../starkeep.manifest.json" with { type: "json" };
import { createApp } from "./app";
import { APP_ID } from "./store";

const assetsDir = new URL("./assets/", import.meta.url);
const html = readFileSync(new URL("index.html", assetsDir), "utf8");

const app = createApp({
  page: () => html,
  signedIn: async (req) => {
    const minted = await mintIdToken(req, APP_ID);
    if (!minted) return null;
    const { token, claims, setCookie } = minted;
    return { id: claims.sub, caller: { userToken: token }, ...(setCookie ? { setCookie } : {}) };
  },
});

export const handler = await createWebAppHandler({
  basePath: `/apps/${APP_ID}`,
  assetsDir,
  staticPaths: manifest.infraRequirements.compute.handlers[0]!.staticAssetPaths,
  immutablePaths: ["/_immutable/*"],
  requestUpstream: Promise.resolve({ handler: honoUpstream(app) }),
});
