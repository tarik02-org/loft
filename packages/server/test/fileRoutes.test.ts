import { AttachmentId } from "@loft/domain/Attachment";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";

import { changeIn } from "../src/blobs/StorageStoreTest.ts";
import { Attachments } from "../src/files/Attachments.ts";
import { PlaceFiles } from "../src/files/PlaceFiles.ts";
import { fileRoutes } from "../src/files/routes.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { isSame, MB } from "./support/kits/bytesHere.ts";
import { awake, bringProvider, endMachines, folders, made } from "./support/kits/machinery.ts";
import { bucketHere, MachinesHere, rowsHere } from "./support/kits/machinesHere.ts";
import { keepIn } from "./support/kits/storageKit.ts";

endMachines();

// That nobody gets there who is not signed in, and that an upload goes on at another server, is in `attachmentsApi.test.ts`.

/** Each byte says where it is. */
const CONTENT = Uint8Array.from({ length: 9 * MB }, (_, at) => (at * 31 + (at >> 8)) % 251);

interface Sent extends RequestInit {
  readonly headers?: Record<string, string>;
}
/** With what a request is broken off that somebody else has begun. */
const breaking = () => new AbortController();

/** Asks the routes, as a request would that came to the server. */
const makeAsking = Effect.gen(function* () {
  const services = yield* Effect.context<Layer.Success<typeof MachinesHere>>();
  const Rest = Layer.mergeAll(Layer.mock(WorkspaceFiles, {}), Layer.mock(PlaceFiles, {}));
  const all = yield* Layer.build(Layer.provideMerge(Rest, Layer.succeedContext(services)));
  const { handler, dispose } = HttpRouter.toWebHandler(fileRoutes.pipe(Layer.provide(Layer.succeedContext(all))), {
    disableLogger: true,
  });
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  const ask = (path: string, sent: Sent = {}) =>
    Effect.promise(() => handler(new Request(`http://loft.test${path}`, sent), all));
  /** A request of the protocol of https://tus.io. */
  const tus = (method: string, path: string, { headers, ...more }: Sent = {}) =>
    ask(path, { ...more, method, headers: { "tus-resumable": "1.0.0", ...headers } });
  /** Tells of a file that is to come, or gives all of it at once. */
  const begin = (name: string, size: number, body: RequestInit["body"] | null = null) =>
    tus("POST", "/api/uploads", {
      body,
      headers: {
        "upload-length": String(size),
        "upload-metadata": `filename ${Buffer.from(name).toString("base64")}`,
        ...(body === null ? {} : OFFSET),
      },
    });
  return {
    get: (id: string, headers: Record<string, string> = {}, method = "GET") =>
      ask(`/api/attachments/${id}`, { method, headers }),
    tus,
    begin,
    upload: Effect.fnUntraced(function* (name: string, content: string | Uint8Array<ArrayBuffer>) {
      const { status, headers } = yield* begin(name, Buffer.byteLength(content), content);
      expect(status).toBe(201);
      return headers.get("location")?.split("/").at(-1) ?? "";
    }),
    /** Sends what comes after so much of it. */
    goOn: (path: string, from: number, body: NonNullable<RequestInit["body"]>, more: Sent = {}) =>
      tus("PATCH", path, { body, headers: { ...OFFSET, "upload-offset": String(from) }, ...more }),
    offsetOf: (path: string) => Effect.map(tus("HEAD", path), ({ headers }) => Number(headers.get("upload-offset"))),
  };
});
const OFFSET = { "content-type": "application/offset+octet-stream" };
const bytesIn = (response: Response) => Effect.promise(() => response.bytes());
const textIn = (response: Response) => Effect.promise(() => response.text());

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })("files over HTTP", (it) => {
  it.effect("are given back as they were taken, whole and in pieces", () =>
    Effect.gen(function* () {
      const { get, upload } = yield* makeAsking;
      const id = yield* upload("notes ü.bin", CONTENT);
      const whole = yield* get(id);
      const etag = whole.headers.get("etag") ?? "";
      expect(whole.status).toBe(200);
      expect(Object.fromEntries(whole.headers)).toMatchObject({
        "accept-ranges": "bytes",
        "content-length": String(CONTENT.length),
        "content-type": "application/octet-stream",
        "content-disposition": "attachment; filename*=UTF-8''notes%20%C3%BC.bin",
        "content-security-policy": "default-src 'none'; sandbox",
        "x-content-type-options": "nosniff",
      });
      expect(isSame(yield* bytesIn(whole), CONTENT)).toBe(true);
      const head = yield* get(id, {}, "HEAD");
      expect([head.status, head.headers.get("content-length"), (yield* bytesIn(head)).length]).toEqual([
        200,
        String(CONTENT.length),
        0,
      ]);

      const size = CONTENT.length;
      const pieces: ReadonlyArray<readonly [string, number, number]> = [
        ["bytes=0-0", 0, 1],
        [`bytes=${8 * MB - 2}-${8 * MB + 1}`, 8 * MB - 2, 8 * MB + 2],
        [`bytes=${size - 5}-`, size - 5, size],
        [`bytes=${size - 5}-${size + 100}`, size - 5, size],
        ["bytes=-7", size - 7, size],
      ];
      for (const [range, from, to] of pieces) {
        const piece = yield* get(id, { range, "if-range": etag });
        expect([range, piece.status, piece.headers.get("content-range")]).toEqual([
          range,
          206,
          `bytes ${from}-${to - 1}/${size}`,
        ]);
        expect(isSame(yield* bytesIn(piece), CONTENT.subarray(from, to))).toBe(true);
      }
      const beyond = yield* get(id, { range: `bytes=${size}-` });
      expect([beyond.status, beyond.headers.get("content-range")]).toEqual([416, `bytes */${size}`]);
      // What is not understood, and what goes on with another file, is answered with all of it.
      for (const asked of [
        { range: "lines=1-2" },
        { range: "bytes=5-2" },
        { range: "bytes=0-1", "if-range": '"other"' },
      ]) {
        const answer = yield* get(id, asked);
        expect([answer.status, (yield* bytesIn(answer)).length]).toEqual([200, size]);
      }
    }),
  );

  it.effect("store video types and serve the bytes a player asks for inline", () =>
    Effect.gen(function* () {
      const { get, upload } = yield* makeAsking;
      const { attachments } = yield* rowsHere;
      for (const [name, type] of Object.entries({
        "clip.MP4": "video/mp4",
        "clip.webm": "video/webm",
        "clip.mov": "video/quicktime",
      })) {
        const id = AttachmentId.make(yield* upload(name, "abcdef"));
        expect(attachments.get(id)?.mimeType).toBe(type);
        const part = yield* get(id, { range: "bytes=2-4" });
        expect([part.status, yield* textIn(part)]).toEqual([206, "cde"]);
        expect(Object.fromEntries(part.headers)).toMatchObject({
          "accept-ranges": "bytes",
          "content-range": "bytes 2-4/6",
          "content-type": type,
          "content-disposition": `inline; filename*=UTF-8''${name}`,
        });
        changeIn(attachments, id, () => true, { mimeType: "application/octet-stream" });
        expect((yield* get(id)).headers.get("content-type")).toBe(type);
      }
    }),
  );

  it.effect("may be empty, and keep pages as downloads", () =>
    Effect.gen(function* () {
      const { get, upload } = yield* makeAsking;
      const empty = yield* get(yield* upload("empty.html", ""));
      expect([empty.status, yield* textIn(empty)]).toEqual([200, ""]);
      expect(empty.headers.get("content-disposition")).toMatch(/^attachment;/);
      const image = yield* get(yield* upload("a.png", "x"));
      expect([image.headers.get("content-type"), image.headers.get("content-disposition")]).toEqual([
        "image/png",
        "inline; filename*=UTF-8''a.png",
      ]);
      // A page has it as a picture all the same, and by itself it is downloaded and not opened, as it could run something.
      const drawing = yield* get(yield* upload("a.svg", "<svg onload='x()'/>"));
      expect(Object.fromEntries(drawing.headers)).toMatchObject({
        "content-type": "image/svg+xml",
        "content-disposition": "attachment; filename*=UTF-8''a.svg",
        "content-security-policy": "default-src 'none'; sandbox",
        "x-content-type-options": "nosniff",
      });
    }),
  );

  it.effect("go on where a request broke off, and an equal one is stored once", () =>
    Effect.gen(function* () {
      const { get, begin, goOn, offsetOf, upload } = yield* makeAsking;
      const { files } = yield* rowsHere;
      const before = files.size;
      const content = CONTENT.map((byte) => 251 - byte);
      const path = (yield* begin("tides.bin", content.length)).headers.get("location") ?? "";
      const leaving = breaking();
      const hanging = Stream.toReadableStream(Stream.concat(Stream.make(content.slice(0, 3 * MB)), Stream.never));
      const broken = yield* Effect.forkChild(
        Effect.exit(goOn(path, 0, hanging, { duplex: "half", signal: leaving.signal })),
      );
      // Nobody tells the server that a connection hangs. Whoever asks how far it is ends the one before.
      yield* Effect.suspend(() => offsetOf(path)).pipe(waitUntil("three megabytes", (at) => at === 3 * MB));
      leaving.abort();
      yield* Fiber.interrupt(broken);
      expect((yield* goOn(path, 0, content)).status).toBe(409);
      const rest = yield* goOn(path, 3 * MB, content.slice(3 * MB));
      expect([rest.status, rest.headers.get("upload-offset")]).toEqual([204, String(content.length)]);
      // Who has not heard the answer to the last piece asks again.
      expect(yield* offsetOf(path)).toBe(content.length);
      const whole = yield* get(path.split("/").at(-1) ?? "");
      expect(whole.headers.get("content-disposition")).toContain("tides.bin");
      expect(isSame(yield* bytesIn(whole), content)).toBe(true);
      yield* upload("again.bin", content);
      expect(files.size).toBe(before + 1);
    }),
  );

  it.effect("are written by one of two servers that go on at the same place, and the other one is told", () =>
    Effect.gen(function* () {
      const [here, there] = [yield* makeAsking, yield* makeAsking];
      // Of its own: of bytes that are stored already, the first one forgets its file while the other one writes there.
      const content = CONTENT.map((byte) => byte ^ 1);
      const path = (yield* here.begin("both.bin", content.length)).headers.get("location") ?? "";
      const ends = yield* Effect.all([here.goOn(path, 0, content), there.goOn(path, 0, content)], { concurrency: 2 });
      expect(ends.map(({ status }) => status).toSorted((one, other) => one - other)).toEqual([204, 409]);
      const whole = yield* there.get(path.split("/").at(-1) ?? "");
      expect(isSame(yield* bytesIn(whole), content)).toBe(true);
    }),
  );

  it.effect("are not taken without a name or if they are too large, and are forgotten if nobody wants them", () =>
    Effect.gen(function* () {
      const { begin, tus, goOn } = yield* makeAsking;
      const { files } = yield* rowsHere;
      const before = files.size;
      expect((yield* begin("a", 2 * 1024 * MB + 1)).status).toBe(413);
      expect((yield* tus("POST", "/api/uploads", { headers: { "upload-length": "1" } })).status).toBe(400);
      expect(files.size).toBe(before);
      const path = (yield* begin("a", 20 * MB)).headers.get("location") ?? "";
      // What is less than a part is sent again with the next one.
      expect((yield* goOn(path, 0, CONTENT)).headers.get("upload-offset")).toBe(String(8 * MB));
      expect(files.size).toBe(before + 1);
      expect((yield* tus("DELETE", path)).status).toBe(204);
      expect([(yield* tus("HEAD", path)).status, files.size]).toEqual([404, before]);
    }),
  );

  it.effect("are told by the status where their store does not answer, also for the first byte of a large one", () =>
    Effect.gen(function* () {
      const { get, upload } = yield* makeAsking;
      let isAway = false;
      yield* keepIn((yield* bucketHere({ ways: [undefined, (method) => isAway && method === "GET"] })).place);
      const id = yield* upload(
        "large.bin",
        CONTENT.map((byte) => 250 - byte),
      );
      isAway = true;
      const answer = yield* get(id, { range: "bytes=0-0" });
      expect([answer.status, yield* textIn(answer)]).toEqual([503, "The file storage isn't responding"]);
      isAway = false;
      expect((yield* get(id, { range: "bytes=0-0" })).status).toBe(206);
    }),
  );

  it.effect("are there at the address of a link too, as they are now, and never as a page", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { get } = yield* makeAsking;
      const of = yield* folders();
      yield* bringProvider(of);
      const { box, projectId } = yield* awake(of);
      const path = `${(yield* made(of))[0]?.folder}/home/page.html`;
      yield* fs.writeFileString(path, "<b>one</b>");
      const link = { name: "page.html", mimeType: "text/html", size: 10, environment: box, path, modifiedAt: 0 };
      const { id } = yield* (yield* Attachments).link(link, projectId);
      const first = yield* get(id);
      expect([first.status, yield* textIn(first)]).toEqual([200, "<b>one</b>"]);
      expect(Object.fromEntries(first.headers)).toMatchObject({
        "cache-control": "no-store",
        "content-type": "application/octet-stream",
        "content-disposition": "attachment; filename*=UTF-8''page.html",
        "content-security-policy": "default-src 'none'; sandbox",
      });
      yield* fs.writeFileString(path, "another text");
      // Whoever goes on with a download gets all of the new file, and no end of it after the beginning of the old one.
      const second = yield* get(id, { range: "bytes=5-", "if-range": first.headers.get("etag") ?? "" });
      expect([second.status, yield* textIn(second)]).toEqual([200, "another text"]);
      yield* fs.remove(path);
      expect((yield* get(id)).status).toBe(404);
    }),
  );

  it.effect("are not found once their bytes are gone, nor at an address of nothing", () =>
    Effect.gen(function* () {
      const { get, upload } = yield* makeAsking;
      const { attachments } = yield* rowsHere;
      const id = yield* upload("notes.txt", "hello");
      expect((yield* get(id)).status).toBe(200);
      expect(changeIn(attachments, AttachmentId.make(id), () => true, { fileId: null })).toBe(true);
      for (const name of [id, "harbour", "%27", crypto.randomUUID()]) {
        expect([name, (yield* get(name)).status]).toEqual([name, 404]);
      }
    }),
  );
});
