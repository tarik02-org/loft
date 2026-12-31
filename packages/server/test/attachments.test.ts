// @module-tag database
import { ModelId } from "@loft/domain/Model";
import type * as Attachment from "@loft/domain/Attachment";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Attachments } from "../src/files/Attachments.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Threads } from "../src/threads/Threads.ts";
import { bytesOf, isSame, MB } from "./support/kits/bytesHere.ts";
import { attach, attached, environment, say, settled, thread, zone } from "./support/loft/acting.ts";
import { toldBy } from "./support/toldBy.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { PIXEL, call, resultOf, texts, utf8 } from "./support/plain.ts";

const crc = (bytes: Uint8Array): number => {
  let sum = 0xff_ff_ff_ff;
  for (const byte of bytes) {
    sum ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      sum = (sum >>> 1) ^ (sum & 1 ? 0xed_b8_83_20 : 0);
    }
  }
  return (sum ^ 0xff_ff_ff_ff) >>> 0;
};
const numbers = (...values: ReadonlyArray<number>) => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((value, index) => {
    view.setUint32(index * 4, value);
  });
  return new Uint8Array(view.buffer);
};
const chunk = (type: string, data: Uint8Array) => {
  const named = Buffer.concat([utf8(type), data]);
  return Buffer.concat([numbers(data.length), named, numbers(crc(named))]);
};
/** A black picture, or one with truncated IDAT data when `truncateIdatTo` is set. */
const picture = Effect.fnUntraced(function* (width: number, height: number, truncateIdatTo?: number) {
  const raw = new Uint8Array(height * (1 + width));
  if (truncateIdatTo !== undefined) {
    for (let index = 0; index < raw.length; index += 1) {
      raw[index] = index % (1 + width) === 0 ? 0 : (index * 37) & 0xff;
    }
  }
  const lines = new Blob([raw]).stream();
  const packed = yield* Effect.promise(() => new Response(lines.pipeThrough(new CompressionStream("deflate"))).bytes());
  const header = Buffer.concat([numbers(width, height), Uint8Array.of(8, 0, 0, 0, 0)]);
  const signature = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  return new Uint8Array(
    Buffer.concat([
      signature,
      chunk("IHDR", header),
      chunk("IDAT", truncateIdatTo === undefined ? packed : packed.subarray(0, truncateIdatTo)),
      chunk("IEND", new Uint8Array()),
    ]),
  );
});

// What becomes of files without an agent is in `savedFiles.test.ts`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("shows the agent images at once, and gives it other files when it asks", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const files = [yield* attach("pixel.png", PIXEL, "image/png"), yield* attach("notes.txt", utf8("line one"))];
      const { id } = yield* thread([env]);
      const position = (yield* (yield* Threads).itemsAfter(id, 0)).at(-1)?.position ?? 0;
      const message = { source: "user", text: "look", attachmentIds: files.map((file) => file.id) } as const;
      // Who lists the files of the project hears of them.
      expect((yield* toldBy((yield* Threads).enqueue(id, message))).heard).toContain("files");
      yield* (yield* AgentRunner).wake(id);
      const items = yield* settled(id, position);
      const text = yield* say(id, call("read", { path: "/attachments/notes.txt", at: "workspace" }));
      yield* say(
        id,
        call("copy", {
          from: { at: "workspace", path: "/attachments/notes.txt" },
          to: { at: env.name, path: `${env.cwd}/new/` },
        }),
      );
      const sent = { files, item: items[0]?.content };
      const answer = texts(items)[1];
      const read = resultOf(text);
      const onMachine = yield* (yield* FileSystem.FileSystem).readFileString(`${env.cwd}/new/notes.txt`);
      expect(sent.item).toEqual({ _tag: "User", text: "look", attachments: sent.files });
      expect(answer).toContain("I see 1 of them");
      expect(read).toMatchObject({ isError: false, text: "line one" });
      expect(onMachine).toBe("line one");
    }),
  );

  it.effect("leaves out an image that is broken or gone, instead of breaking the thread", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const truncated = yield* picture(8, 8, 6);
      const files = [
        yield* attach("broken.png", utf8("not an image"), "image/png"),
        yield* attach("truncated.png", truncated, "image/png"),
        yield* attach("gone.png", PIXEL, "image/png"),
      ];
      const { id, projectId } = yield* thread();
      const attachmentIds = files.map((file) => file.id);
      yield* (yield* Threads).enqueue(id, { source: "user", text: "look", attachmentIds });
      yield* sql`UPDATE attachments SET file_id = NULL WHERE name = 'gone.png'`;
      yield* (yield* AgentRunner).wake(id);
      const answer = texts(yield* settled(id, 2)).at(-1);
      expect(answer).toContain("I see 0 of them");
      // The truncated file stays available in /attachments for inspection.
      expect(Uint8Array.from(yield* (yield* WorkspaceFiles).read(projectId, "/attachments/truncated.png"))).toEqual(
        truncated,
      );
    }),
  );

  it.effect("keeps a file an agent saves, which the person gets with the call", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      yield* say(id, `$ echo done > ${env.cwd}/report.md`);
      const result = resultOf(yield* say(id, call("save_attachment", { path: `${env.cwd}/report.md` })));
      const file: Attachment.Attachment | undefined =
        result?._tag === "ToolResult" ? result.attachments?.[0] : undefined;
      const saved = file;
      const content = file === undefined ? "" : new TextDecoder().decode(yield* attached(file.id));
      expect(result).toMatchObject({ isError: false, text: "Saved report.md" });
      expect(saved).toMatchObject({ name: "report.md", mimeType: "text/markdown", size: 5 });
      expect(content).toBe("done\n");
    }),
  );

  it.effect("keeps attachments of one project from agents and messages of another", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const file = yield* attach("secret.txt", utf8("for one only"));
      const owner = yield* thread();
      yield* threads.enqueue(owner.id, { source: "user", text: "", attachmentIds: [file.id] });
      const { id } = yield* thread();
      const read = resultOf(yield* say(id, call("read", { path: "/attachments/secret.txt" })));
      const before = (yield* threads.list).length;
      const sent = yield* Effect.flip(
        threads.start({
          place: { parentId: null, environmentIds: [] },
          model: ModelId.make("demo/echo"),
          effort: null,
          message: { text: "take it", attachmentIds: [file.id] },
        }),
      );
      const count = (yield* threads.list).length - before;
      expect(read).toMatchObject({ isError: true });
      expect(read?.text).not.toContain("for one only");
      expect(sent).toMatchObject({ _tag: "NotFound", entity: "Attachment" });
      // The thread it was for is not left behind.
      expect(count).toBe(0);
    }),
  );

  it.effect("keeps an image that the agent read for the person, once however often it is read", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id, projectId } = yield* thread([env]);
      const [first, second] = [`${env.cwd}/pier.png`, `${env.cwd}/again.png`];
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFile(first, PIXEL);
      yield* fs.writeFile(second, PIXEL);
      const read = resultOf(yield* say(id, call("read", { path: first })));
      expect(read).toMatchObject({ isError: false, images: [{ name: "pier.png", mimeType: "image/png" }] });
      // It is no file that the agent shows.
      expect(read?.attachments).toBeUndefined();
      const image = read?.images?.[0];
      expect(image === undefined ? undefined : Uint8Array.from(yield* attached(image.id))).toEqual(PIXEL);
      const again = resultOf(yield* say(id, call("read", { path: second })));
      expect(again?.images).toEqual([image]);
      expect(yield* (yield* Attachments).list(projectId)).toHaveLength(1);
      // Nobody put it there, so it is not among what people sent and agents showed.
      const files = yield* WorkspaceFiles;
      const inFolder = (path: string) =>
        Effect.map(files.list(projectId, path), (all) => all.map((entry) => entry.path));
      const [day = ""] = yield* inFolder("/attachments/seen");
      expect(yield* inFolder("/attachments")).toEqual(["/attachments/seen"]);
      expect(day).toMatch(/^\/attachments\/seen\/\d{4}-\d\d-\d\d$/);
      expect(yield* inFolder(day)).toEqual([`${day}/pier.png`]);
      yield* say(id, call("save_attachment", { path: first }));
      expect((yield* inFolder("/attachments")).toSorted()).toEqual(["/attachments/pier.png", "/attachments/seen"]);
      for (const path of ["/attachments/pier.png", `${day}/pier.png`]) {
        expect(Uint8Array.from(yield* files.read(projectId, path))).toEqual(PIXEL);
      }
    }),
  );

  it.effect("shows what a script saved with the script, and the images that its calls got with these", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      yield* (yield* FileSystem.FileSystem).writeFile(`${env.cwd}/pier.png`, PIXEL);
      const code = `
        await tools.write({ path: "${env.cwd}/a.txt", content: "one" });
        await tools.save_attachment({ path: "${env.cwd}/a.txt" });
        await tools.read({ path: "${env.cwd}/pier.png" });
        return "seen";
      `;
      const seen = resultOf(yield* say(id, call("codemode", { code })));
      expect(seen).toMatchObject({ isError: false, text: "seen", attachments: [{ name: "a.txt" }] });
      expect(seen?.images).toBeUndefined();
      expect(seen?.calls?.map(({ images }) => images?.map(({ name }) => name))).toEqual([
        undefined,
        undefined,
        ["pier.png"],
      ]);
    }),
  );

  it.effect("copies and saves large files, whole and with nothing left beside them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const zoneId = (yield* zone).id;
      const [from, to] = [yield* environment(zoneId), yield* environment(zoneId)];
      yield* (yield* Catalog).updateEnvironment(from.id, { ...from, copies: "always" });
      const { id, projectId } = yield* thread([from, to]);
      const content = bytesOf(61 * MB + 5, 9);
      yield* fs.writeFile(`${from.cwd}/big`, content, { mode: 0o755 });
      yield* fs.writeFileString(`${to.cwd}/real`, "before");
      yield* fs.symlink(`${to.cwd}/real`, `${to.cwd}/big`);
      const copied = resultOf(
        yield* say(
          id,
          call("copy", { from: { at: from.name, path: `${from.cwd}/big` }, to: { at: to.name, path: `${to.cwd}/` } }),
        ),
      );
      const saved = resultOf(yield* say(id, call("save_attachment", { at: from.name, path: `${from.cwd}/big` })));
      const back = resultOf(
        yield* say(
          id,
          call("copy", {
            from: { at: "workspace", path: "/attachments/big" },
            to: { at: to.name, path: `${to.cwd}/deep/er/back` },
          }),
        ),
      );
      const held = yield* Effect.flip((yield* WorkspaceFiles).read(projectId, "/attachments/big"));
      const { mode } = yield* fs.stat(`${to.cwd}/big`);
      const seen = {
        errors: [copied, saved, back].map((result) => (result?.isError === false ? "" : result?.text)),
        copy: isSame(yield* fs.readFile(`${to.cwd}/real`), content),
        isExecutable: (mode & 0o100) !== 0,
        back: isSame(yield* fs.readFile(`${to.cwd}/deep/er/back`), content),
        there: (yield* fs.readDirectory(to.cwd)).toSorted(),
        held,
      };
      expect(seen.errors).toEqual(["", "", ""]);
      expect(seen).toMatchObject({ copy: true, isExecutable: true, back: true, there: ["big", "deep", "real"] });
      // The shell of the workspace has what it reads in memory.
      expect(seen.held).toMatchObject({ code: "EFBIG" });
    }),
  );

  it.effect("gives an agent the picture that it reads, made smaller if models do not take it so large", () =>
    Effect.gen(function* () {
      const photo = yield* picture(4000, 1000);
      const env = yield* environment((yield* zone).id);
      yield* (yield* FileSystem.FileSystem).writeFile(`${env.cwd}/photo.png`, photo);
      const { id } = yield* thread([env]);
      const file = yield* attach("photo.png", photo, "image/png");
      yield* (yield* Threads).enqueue(id, { source: "user", text: "", attachmentIds: [file.id] });
      yield* (yield* AgentRunner).wake(id);
      yield* settled(id, 2);
      const read = (at: string, path: string) => Effect.map(say(id, call("read", { at, path })), resultOf);
      const [there, here] = [
        yield* read(env.name, `${env.cwd}/photo.png`),
        yield* read("workspace", "/attachments/photo.png"),
      ];
      for (const result of [there, here]) {
        expect(result).toMatchObject({ isError: false });
        expect(result?.text).toContain("Resized from 4000x1000 to 2000x500");
      }
    }),
  );
});
