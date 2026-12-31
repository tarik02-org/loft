// @module-tag database
import { AttachmentId } from "@loft/domain/Attachment";
import * as Effect from "effect/Effect";
import { beforeAll, expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import type { Server } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";
import { WITH_LOCAL } from "./support/loft/local.ts";

const machine = await forFile(makeMachine);
let server: Server;
let headers: Record<string, string>;
let loft: Effect.Success<ReturnType<Server["loft"]>>;
beforeAll(() =>
  Effect.gen(function* () {
    server = yield* machine.start(WITH_LOCAL);
    const setup = yield* server.request("POST /api/auth/setup", {
      body: { secret: server.setupSecret(), password: PASSWORD },
    });
    headers = { cookie: cookieOf(setup) };
    loft = yield* server.loft(headers);
  }),
);

interface Sent extends RequestInit {
  readonly headers?: Record<string, string>;
}
/** A request of the protocol of https://tus.io. */
const tus = (method: string, path: string, more: Sent = {}, at = server) =>
  Effect.promise(() =>
    fetch(`http://${at.host}${path}`, {
      ...more,
      method,
      headers: { ...headers, "tus-resumable": "1.0.0", ...more.headers },
    }),
  );
const OFFSET = { "content-type": "application/offset+octet-stream" };
const named = (name: string) => `filename ${Buffer.from(name).toString("base64")}`;
/** Tells of a file that is to come, or gives all of it at once. */
const begin = (name: string, size: number, body: RequestInit["body"] | null = null) =>
  tus("POST", "/api/uploads", {
    body,
    headers: { "upload-length": String(size), "upload-metadata": named(name), ...(body === null ? {} : OFFSET) },
  });
const upload = Effect.fnUntraced(function* (name: string, content: string | Uint8Array<ArrayBuffer>) {
  const { status, headers: said } = yield* begin(name, Buffer.byteLength(content), content);
  expect(status).toBe(201);
  return { id: said.get("location")?.split("/").at(-1) ?? "" };
});
const get = (id: string, more: Record<string, string> = {}, method = "GET") =>
  Effect.promise(() =>
    fetch(`http://${server.host}/api/attachments/${id}`, { method, headers: { ...headers, ...more } }),
  );
const statesOf = (ids: ReadonlyArray<string>) => loft["files.states"]({ ids: ids.map((id) => AttachmentId.make(id)) });

it.live("tells whether files are there, to who is signed in", () =>
  Effect.gen(function* () {
    const { id } = yield* upload("a.txt", "one");
    const none = crypto.randomUUID();
    expect(yield* statesOf([id, none])).toEqual([{ id, state: "Here", size: 3, link: null, path: null }]);
    yield* machine.sql((sql) => sql`UPDATE attachments SET file_id = NULL WHERE id::text = ${id}`);
    expect(yield* statesOf([id])).toEqual([{ id, state: "Gone", size: 3, link: null, path: null }]);
    expect((yield* get(id)).status).toBe(404);
    expect((yield* get(id, { cookie: "" })).status).toBe(401);
  }),
);

it.live("has no file at an address with what is no ID", () =>
  Effect.gen(function* () {
    const { id } = yield* upload("notes.txt", "hello");
    for (const name of ["harbour", "%27", `%7B${id}%7D`, id.toUpperCase()]) {
      expect([name, (yield* get(name)).status]).toEqual([name, 404]);
      const file = yield* Effect.promise(() =>
        fetch(`http://${server.host}/api/projects/${name}/file?path=a.txt`, { headers }),
      );
      expect([name, file.status]).toEqual([name, 404]);
    }
    expect((yield* get(id)).status).toBe(200);
  }),
);
