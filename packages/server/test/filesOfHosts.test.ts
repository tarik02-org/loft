// A whole Loft: files that go to a host in pieces and come from there, with a key of the keychain.
// @module-tag database
import { expect, it } from "@effect/vitest";
import { hasSshd, sshdHere } from "@loft/plugin-ssh/testing/sshdHere";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { makeMachine, setUpAsking } from "./support/loft/apiServer.ts";
import { screenOf } from "./support/loft/screenOf.ts";
import { forFile } from "./support/forFile.ts";

const machine = await forFile(makeMachine);
// What a host is reached by has nothing to do with the server's own machine as an environment.
const server = await forFile(machine.start({ LOFT_LOCAL_ENVIRONMENT: "false" }));
const { ask, headers } = await forFile(setUpAsking(server));

const AT = "/api/plugins/ssh/at";
const ofSsh = Effect.fnUntraced(function* (tag: string, payload: unknown) {
  const { text } = yield* server.request("POST /api/plugins/ssh/rpc", { headers, body: { tag, payload } });
  const { exit } = JSON.parse(text);
  return exit._tag === "Success" ? exit.value : yield* Effect.die(new Error(`${tag}: ${text}`));
});
const fetched = (method: string, path: string, more: Record<string, string> = {}, body: Uint8Array | null = null) =>
  Effect.promise(() =>
    fetch(`http://${server.host}${path}`, {
      method,
      headers: { ...headers, "tus-resumable": "1.0.0", ...more },
      body: body === null ? null : new Blob([new Uint8Array(body)]),
    }),
  );
const query = (id: string, path: string) => new URLSearchParams({ id, path }).toString();
const statusOf = (path: string, by: Record<string, string> = headers) =>
  Effect.map(server.request(`GET ${path}`, { headers: by }), ({ status }) => status);
const BYTES = { "content-type": "application/offset+octet-stream" };

/** A host with files, that a key of the keychain gets to. */
const hostHere = Effect.gen(function* () {
  const { home, port, user, key, letIn } = yield* sshdHere();
  const name = `web-${port}`;
  const { id: zoneId } = yield* ask("zones.create", { name, settings: {} });
  yield* ask("credentials.create", {
    store: "loft",
    name,
    description: "",
    zones: NO_ZONE,
    value: { _tag: "NewSsh" },
  });
  const credential = `loft/${name}`;
  yield* letIn(yield* ask("credentials.publicKey", { ref: credential }));
  const said = { address: "127.0.0.1", port, user, credential, jumpIds: [], group: "Pier", about: "" };
  const { id } = yield* ofSsh("saveHost", { ...said, id: null, name, zones: onlyIn(zoneId) });
  yield* ofSsh("trust", { id, key });
  return { home, id, name, zoneId };
});

it.live.skipIf(!hasSshd)("sends a file to a host in pieces, over none that is there unless that is said", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { home, id } = yield* hostHere;
    expect(yield* ofSsh("home", { id })).toBe(home);

    const content = new Uint8Array(200_000).map((_, index) => (index * 13) % 256);
    const path = `${home}/back up & more.tar`;
    const begin = (more = "") =>
      fetched("POST", `${AT}/uploads?${query(id, path)}${more}`, { "upload-length": String(content.length) });
    const begun = yield* begin();
    const at = begun.headers.get("location") ?? "";
    expect([begun.status, at.startsWith(`${AT}/uploads/`)]).toEqual([201, true]);
    const send = (from: number, to: number) =>
      fetched("PATCH", at, { ...BYTES, "upload-offset": String(from) }, content.subarray(from, to));
    expect((yield* send(0, 70_000)).headers.get("upload-offset")).toBe("70000");
    // Nobody sees half of a file by its name.
    expect(yield* fs.exists(path)).toBe(false);
    expect((yield* fetched("HEAD", at)).headers.get("upload-offset")).toBe("70000");
    expect((yield* send(0, 70_000)).status).toBe(409);
    expect((yield* send(70_000, content.length)).status).toBe(204);
    expect(Buffer.compare(yield* fs.readFile(path), content)).toBe(0);
    expect(yield* fs.readDirectory(home)).toEqual(["back up & more.tar"]);

    const refused = yield* begin();
    expect([refused.status, yield* Effect.promise(() => refused.text())]).toEqual([
      422,
      "There is a back up & more.tar already",
    ]);
    const again = (yield* begin("&replaces=yes")).headers.get("location") ?? "";
    yield* fetched("PATCH", again, { ...BYTES, "upload-offset": "0" }, content.subarray(0, 10));
    expect((yield* fetched("DELETE", again)).status).toBe(204);
    expect(yield* fs.readDirectory(home)).toEqual(["back up & more.tar"]);

    const saved = yield* fetched("GET", `${AT}/file?${query(id, path)}`);
    expect(Buffer.compare(new Uint8Array(yield* Effect.promise(() => saved.arrayBuffer())), content)).toBe(0);
    expect(saved.headers.get("content-disposition")).toMatch(/^attachment;/);
    const piece = yield* fetched("GET", `${AT}/file?${query(id, path)}`, { range: "bytes=5-9" });
    expect([piece.status, [...new Uint8Array(yield* Effect.promise(() => piece.arrayBuffer()))]]).toEqual([
      206,
      [...content.subarray(5, 10)],
    ]);
    const gone = yield* fetched("GET", `${AT}/file?${query(id, `${home}/nothing`)}`);
    expect([gone.status, yield* Effect.promise(() => gone.text())]).toEqual([409, `There is no ${home}/nothing`]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live.skipIf(!hasSshd)("opens a shell in a folder of the host, whatever its name is", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { home, id } = yield* hostHere;
    const folder = `${home}/it's "$HOME" & more`;
    yield* fs.makeDirectory(folder);
    const tab = crypto.randomUUID();
    yield* ofSsh("openShell", { id, tab, folder, instead: null });
    const [shell] = yield* ofSsh("shells", null);
    const screen = yield* screenOf(server.host, headers, shell.terminalId);
    yield* screen.type("touch 'here now'");
    yield* fs.exists(`${folder}/here now`).pipe(waitUntil("a file by the shell", (isThere) => isThere));
    yield* ofSsh("closeShell", { tab });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live.skipIf(!hasSshd)(
  "lets an agent copy files to a host and back, as a policy says of the group that it is in",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { home, name, zoneId } = yield* hostHere;
      yield* ask("policies.create", {
        name: "Pier",
        holds: [{ _tag: "Zone", zoneId }],
        // Else a person would be asked, and nobody is here.
        lines: [{ thing: { _tag: "Tool", tool: "ssh/upload", group: "Pier" }, word: "allow" }],
      });
      const settings = { equipment: { "ssh/*": "on" } };
      const project = yield* ask("projects.create", { parentId: null, name: "Copies", zoneId, settings });
      const calls = [
        ["bash", { command: "echo tides > notes", at: "workspace" }],
        ["ssh__upload", { host: name, at: "workspace", from: "notes", path: "~/first" }],
        ["ssh__download", { host: name, path: "first", at: "workspace", to: "back/" }],
        ["ssh__upload", { host: name, at: "workspace", from: "back/first", path: "second" }],
      ] as const;
      yield* ask("threads.start", {
        place: { projectId: project.id },
        model: "demo/echo",
        effort: null,
        message: {
          text: calls.map(([tool, input]) => `! ${tool} ${JSON.stringify(input)}`).join("\nthen "),
          attachmentIds: [],
        },
      });
      yield* fs.exists(`${home}/second`).pipe(waitUntil("a file that went there and back", (isThere) => isThere));
      expect([yield* fs.readFileString(`${home}/second`), yield* fs.readDirectory(home)]).toEqual([
        "tides\n",
        ["first", "second"],
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("answers for a plugin only who is signed in, and only where it takes requests", () =>
  Effect.gen(function* () {
    expect(yield* statusOf(`${AT}/file?id=x&path=/`, {})).toBe(401);
    expect(yield* statusOf(`${AT}/nothing`)).toBe(404);
    expect(yield* statusOf("/api/plugins/aperture/at/file")).toBe(404);
    expect(yield* statusOf(`${AT}/file`)).toBe(400);
  }),
);
