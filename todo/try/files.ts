/** A stand-in for shared files: a store in memory that takes and serves bytes over signed links. */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { SharedFiles } from "../src/server/files";

const LINK_MS = 15 * 60 * 1000;

interface Link {
  key: string;
  until: number;
  /** Only an upload has one. */
  upload?: { type: string; size: number };
}

export interface FakeFiles extends SharedFiles {
  /** Every key that the store holds. */
  keys(): string[];
  put(key: string, type: string, bytes: Buffer): void;
  close(): void;
}

export async function startFiles(port = 0): Promise<FakeFiles> {
  const held = new Map<string, { type: string; bytes: Buffer }>();
  const links = new Map<string, Link>();

  const server = createServer(async (req, res) => {
    const answer = (status: number, body: Buffer | string = "", headers = {}) => {
      res.writeHead(status, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, PUT",
        "access-control-allow-headers": "content-type",
        "x-content-type-options": "nosniff",
        ...headers,
      });
      res.end(body);
    };
    if (req.method === "OPTIONS") return answer(204);
    const token = (req.url ?? "/").slice(1);
    const link = links.get(token);
    if (!link || link.until < Date.now()) return answer(403);
    if (req.method === "GET" && !link.upload) {
      const file = held.get(link.key);
      return file ? answer(200, file.bytes, { "content-type": file.type }) : answer(404);
    }
    if (req.method !== "PUT" || !link.upload) return answer(405);
    const { type, size } = link.upload;
    const parts: Buffer[] = [];
    let received = 0;
    for await (const part of req as AsyncIterable<Buffer>) {
      received += part.length;
      if (received <= size) parts.push(part);
    }
    if (received !== size || req.headers["content-type"] !== type) return answer(400);
    links.delete(token);
    held.set(link.key, { type, bytes: Buffer.concat(parts) });
    return answer(200);
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const linkTo = (link: Omit<Link, "until">) => {
    const token = randomUUID();
    links.set(token, { ...link, until: Date.now() + LINK_MS });
    return `${base}/${token}`;
  };

  return {
    uploadLink: async (key, type, size) => linkTo({ key, upload: { type, size } }),
    viewLink: async (key) => linkTo({ key }),
    stat: async (key) => {
      const file = held.get(key);
      return file ? { type: file.type, size: file.bytes.length } : null;
    },
    remove: async (key) => void held.delete(key),
    keys: () => [...held.keys()],
    put: (key, type, bytes) => void held.set(key, { type, bytes }),
    close: () => server.close(),
  };
}
