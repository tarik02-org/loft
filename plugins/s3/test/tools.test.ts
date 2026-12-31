import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import type { OpenBucket } from "../src/Connection.ts";
import { agentHere, bytesOf, connected, kept, S3Here, SECRET, storageIn, storages } from "./s3Here.ts";

/** An agent that has one bucket of a service, which is called as the connection with `-box`. */
const withBox = Effect.fnUntraced(function* (name: string, more: Partial<OpenBucket> = {}) {
  const s3 = yield* connected(name);
  const { connections, connection } = s3;
  const box = `${name}-box`;
  yield* connections.saveBucket({
    id: null,
    connectionId: connection.id,
    name: box,
    bucket: "box",
    prefix: "",
    credential: null,
    about: "",
    ...more,
  });
  const found = (yield* connections.list).find(({ id }) => id === connection.id);
  const agent = yield* agentHere;
  yield* agent.equip(...(found?.buckets ?? []).map(({ id }) => id));
  return { ...s3, ...agent, box };
});
/** An agent that has all buckets of a service but for some. */
const withAll = Effect.fnUntraced(function* (name: string, except: ReadonlyArray<string> = []) {
  const s3 = yield* connected(name, { hasAll: true, except });
  const agent = yield* agentHere;
  yield* agent.equip(s3.connection.id);
  return { ...s3, ...agent };
});
const withoutStorages = Effect.ensuring(Effect.sync(() => void storages.splice(0)));
const failed = (text: unknown) => ({ text, isError: true });
const none = (bucket: string) => failed(expect.stringContaining(`There is no bucket ${bucket} here`));

layer(S3Here, { excludeTestServices: true, timeout: "1 minute" })("agents on buckets", (it) => {
  it.effect("see the buckets that they have, and in these folders and objects, page by page", () =>
    Effect.gen(function* () {
      const { box, objects, use } = yield* withBox("lists", { about: "Pictures of tides" });
      for (const key of ["a/1", "a/2", "b", "c", "d"]) {
        objects.set(key, bytesOf(key));
      }
      expect((yield* use("buckets")).text).toBe(
        '{"buckets":[{"bucket":"lists-box","connection":"lists","about":"Pictures of tides"}]}',
      );
      const first = yield* use("list", { bucket: box });
      expect(first.text).toBe("a/\nb (1 B, 2026-12-29 10:00 UTC)\n[There are more. Go on with `page`: 2]");
      expect((yield* use("list", { bucket: box, page: "2" })).text).toMatch(/^c .*\nd .*\)$/);
      expect((yield* use("list", { bucket: box, prefix: "a/" })).text).toMatch(/^a\/1 .*\na\/2 .*\)$/);
      expect((yield* use("list", { bucket: box, deep: true })).text).toMatch(/^a\/1 .*\na\/2 .*\n\[There are more/);
      expect(yield* use("list", { bucket: "other" })).toEqual(failed(expect.stringContaining("no bucket other here")));
    }).pipe(Effect.scoped),
  );

  it.effect("read texts in parts without half of a character, and images as they are", () =>
    Effect.gen(function* () {
      const { box, objects, use } = yield* withBox("reads");
      const read = (key: string, more = {}) => use("read", { bucket: box, key, ...more });
      objects.set("tide.txt", bytesOf("приплив"));
      expect((yield* read("tide.txt")).text).toBe("приплив");
      expect((yield* read("tide.txt", { bytes: 5 })).text).toBe("пр\n[Bytes 0 to 3 of 14. Go on with `from`: 4]");
      expect((yield* read("tide.txt", { from: 5 })).text).toBe("плив");
      expect((yield* read("tide.txt", { from: 14 })).text).toBe("[It has 14 bytes]");
      objects.set("empty", new Uint8Array());
      expect((yield* read("empty")).text).toBe("[It is empty]");
      objects.set("long", bytesOf("x".repeat(100_000)));
      expect((yield* read("long")).text).toMatch(/x\n\[Bytes 0 to 47999 of 100000\. Go on with `from`: 48000\]$/);
      objects.set("photo", Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0]));
      expect((yield* read("photo")).text).toBe("photo (10 B, 2026-12-29 10:00 UTC)");
      objects.set("app.bin", Uint8Array.from([0, 1, 2, 255]));
      expect(yield* read("app.bin")).toEqual(failed(expect.stringContaining("is no text")));
      expect(yield* read("nothing")).toEqual(failed("There is no nothing in reads-box"));
      expect(JSON.parse((yield* use("stat", { bucket: box, key: "tide.txt" })).text)).toMatchObject({
        key: "tide.txt",
        size: 14,
        modifiedAt: "2026-12-29T10:00:00.000Z",
      });
    }).pipe(Effect.scoped),
  );

  it.effect("copy a large file there in parts and back, and leave no part of one that fails", () =>
    Effect.gen(function* () {
      const { box, objects, onBoat, seen, uploads, use, keys } = yield* withBox("copies");
      const bytes = Uint8Array.from({ length: 20 * 1024 * 1024 }, (_, index) => index % 251);
      onBoat.set("/work/app.tar", bytes);
      const upload = { bucket: box, at: "boat", from: "/work/app.tar", key: "backups/" };
      expect((yield* use("upload", upload)).text).toBe("Copied 20 MB to backups/app.tar in copies-box");
      expect(Buffer.compare(objects.get("backups/app.tar") ?? new Uint8Array(), bytes)).toBe(0);
      expect([seen.uploads, seen.largest]).toEqual([1, 8 * 1024 * 1024]);
      yield* use("download", { bucket: box, key: "backups/app.tar", at: "boat", to: "/back/" });
      expect(Buffer.compare(onBoat.get("/back/app.tar") ?? new Uint8Array(), bytes)).toBe(0);
      keys.set("AKID", { buckets: [] });
      expect(yield* use("upload", upload)).toEqual(failed("The access key of copies-box isn't allowed to do that"));
      expect(uploads.size).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("tell the person what is replaced or deleted, and whether it can be had back", () =>
    Effect.gen(function* () {
      const { box, intended, keys, objects, use, versioned } = yield* withBox("asks");
      objects.set("a/1", bytesOf("one"));
      objects.set("a/2", bytesOf("two!"));
      const about = { target: box, group: "asks" };
      const upload = { bucket: box, at: "boat", from: "/work/1", key: "a/" };
      expect(yield* intended("upload", { ...upload, key: "b/" })).toEqual([
        { ...about, detail: "boat: /work/1 → b/1" },
      ]);
      expect(yield* intended("upload", upload)).toEqual([
        {
          ...about,
          detail: "boat: /work/1 → a/1",
          doubt: "a/1 exists already (3 B, 2026-12-29 10:00 UTC) and is replaced. It can't be brought back.",
        },
      ]);
      expect(yield* intended("delete", { bucket: box, keys: ["a/1", "a/2"] })).toEqual([
        {
          ...about,
          detail: "a/1 (3 B, 2026-12-29 10:00 UTC)\na/2 (4 B, 2026-12-29 10:00 UTC)",
          doubt: "It can't be brought back.",
        },
      ]);
      versioned.add("box");
      expect(yield* intended("delete", { bucket: box, keys: ["a/1"] })).toMatchObject([
        { doubt: "The bucket keeps older versions." },
      ]);
      // Nobody is asked about what cannot be.
      const refused = yield* Effect.flip(intended("delete", { bucket: box, keys: ["a/1", "a/3"] }));
      expect(refused.message).toBe("There is no a/3 in asks-box, and nothing was deleted");
      expect((yield* use("delete", { bucket: box, keys: ["a/1", "a/2"] })).text).toBe(
        "Deleted 2 objects from asks-box",
      );
      expect([...objects.keys()]).toEqual([]);
      keys.set("AKID", { buckets: [] });
      expect(yield* intended("upload", upload)).toMatchObject([
        { doubt: expect.stringContaining("Loft can't tell whether a/1 exists already") },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("make links that end soon, and that the person hears are for anyone", () =>
    Effect.gen(function* () {
      const { box, endpoint, intended, objects, use } = yield* withBox("links");
      objects.set("a b.txt", bytesOf("for all"));
      const wanted = { bucket: box, key: "a b.txt", minutes: 5 };
      expect(yield* intended("link", wanted)).toMatchObject([
        { detail: "a b.txt (7 B)", doubt: "Anyone with the link can download it for 5 minutes." },
      ]);
      const [url = ""] = (yield* use("link", wanted)).text.split("\n");
      const { origin, pathname, searchParams } = new URL(url);
      expect([origin, pathname, searchParams.get("X-Amz-Expires")]).toEqual([endpoint, "/box/a%20b.txt", "300"]);
      expect(yield* Effect.promise(() => fetch(url).then((answer) => answer.text()))).toBe("for all");
      expect((yield* use("link", { ...wanted, minutes: 600 })).isError).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("get to nothing outside of the prefix, by any tool", () =>
    Effect.gen(function* () {
      const { box, intended, objects, onBoat, seen, use } = yield* withBox("prefix", { prefix: "logs/" });
      objects.set("logs/today", bytesOf("high tide"));
      objects.set("ledger", bytesOf("gold"));
      onBoat.set("/work/a", bytesOf("a"));
      expect((yield* use("list", { bucket: box })).text).toMatch(/^logs\/today .*\)$/);
      expect((yield* use("read", { bucket: box, key: "logs/today" })).text).toBe("high tide");
      const before = seen.requests.length;
      const closed = failed("Only what begins with `logs/` is open to you in prefix-box");
      for (const key of ["ledger", "/logs/today", "logs", "x/logs/today"]) {
        const at = { bucket: box, key };
        expect(yield* use("list", { bucket: box, prefix: key })).toEqual(closed);
        expect(yield* use("stat", at)).toEqual(closed);
        expect(yield* use("read", at)).toEqual(closed);
        expect(yield* use("link", at)).toEqual(closed);
        expect(yield* use("download", { ...at, to: "/back" })).toEqual(closed);
        expect(yield* use("upload", { ...at, from: "/work/a" })).toEqual(closed);
        expect(yield* use("delete", { bucket: box, keys: ["logs/today", key] })).toEqual(closed);
        expect((yield* Effect.flip(intended("delete", { bucket: box, keys: [key] }))).message).toBe(closed.text);
      }
      // Nor by a way up, which the client of S3 refuses.
      expect((yield* use("read", { bucket: box, key: "logs/../ledger" })).isError).toBe(true);
      expect(seen.requests).toHaveLength(before);
      expect([...objects.keys()]).toEqual(["logs/today", "ledger"]);
    }).pipe(Effect.scoped),
  );

  it.effect("get to nothing that Loft keeps there, from the moment on that a storage is added", () =>
    Effect.gen(function* () {
      const { box, objects, onBoat, use } = yield* withBox("shares");
      objects.set("loft/files/1", bytesOf("sealed"));
      objects.set("lofty", bytesOf("a hill"));
      objects.set("z", bytesOf("last"));
      onBoat.set("/work/a", bytesOf("a"));
      expect((yield* use("read", { bucket: box, key: "loft/files/1" })).text).toBe("sealed");
      storages.push(storageIn("box", "loft/"));
      const closed = (key: string) => failed(`${key} is among Loft's own files, which no agent can use`);
      for (const key of ["loft/files/1", "loft/", "/loft/files/1", "loft//files/1"]) {
        const at = { bucket: box, key };
        expect(yield* use("list", { bucket: box, prefix: key })).toEqual(closed(key));
        expect(yield* use("stat", at)).toEqual(closed(key));
        expect(yield* use("read", at)).toEqual(closed(key));
        expect(yield* use("link", at)).toEqual(closed(key));
        expect(yield* use("download", { ...at, to: "/back" })).toEqual(closed(key));
        expect(yield* use("upload", { ...at, key: `${key}x`, from: "/work/a" })).toEqual(closed(`${key}x`));
        expect(yield* use("delete", { bucket: box, keys: ["z", key] })).toEqual(closed(key));
      }
      expect((yield* use("list", { bucket: box })).text).toMatch(/^lofty .*\n\[There are more/);
      expect((yield* use("list", { bucket: box, prefix: "lo" })).text).toMatch(/^lofty .*\)$/);
      // The first page has nothing else, so the next one is looked at.
      objects.set("loft/files/2", bytesOf("sealed too"));
      expect((yield* use("list", { bucket: box, deep: true })).text).toMatch(/^lofty .*\nz .*\)$/);
      expect([...objects.keys()].toSorted()).toEqual(["loft/files/1", "loft/files/2", "lofty", "z"]);

      storages.push(storageIn("box", ""));
      expect((yield* use("buckets")).text).toBe('{"buckets":[]}');
      expect(yield* use("list", { bucket: box })).toEqual(
        failed("Loft keeps its own files in shares-box, so agents can't use it"),
      );
    }).pipe(withoutStorages, Effect.scoped),
  );

  it.effect("have all buckets of a connection, also one that is made later, but for the exceptions", () =>
    Effect.gen(function* () {
      const { buckets, connection, connections, equip, intended, use } = yield* withAll("every", ["ledger"]);
      buckets.set("ledger", new Map([["gold", bytesOf("1000")]]));
      buckets.set("loft-files", new Map([["1", bytesOf("sealed")]]));
      const named = Effect.map(use("buckets"), ({ text }) =>
        (JSON.parse(text) as { buckets: ReadonlyArray<{ bucket: string }> }).buckets.map(({ bucket }) => bucket),
      );
      storages.push(storageIn("loft-files", ""));
      expect(yield* named).toEqual(["every/box"]);
      buckets.set("later", new Map([["a", bytesOf("new")]]));
      expect(yield* named).toEqual(["every/box", "every/later"]);
      expect((yield* use("read", { bucket: "every/later", key: "a" })).text).toBe("new");
      // Policies speak of the connection.
      expect(yield* intended("delete", { bucket: "every/later", keys: ["a"] })).toMatchObject([
        { target: "every", group: "every", detail: "every/later: a (3 B, 2026-12-29 10:00 UTC)" },
      ]);
      for (const [bucket, key] of [
        ["every/ledger", "gold"],
        ["every/loft-files", "1"],
        ["later", "a"],
        ["other/later", "a"],
      ] as const) {
        expect(yield* use("read", { bucket, key })).toEqual(none(bucket));
      }

      // With a row of its own it is reached by that alone, as its folder and its rules say.
      yield* connections.saveBucket({
        id: null,
        connectionId: connection.id,
        name: "later",
        bucket: "later",
        prefix: "open/",
        credential: null,
        about: "",
      });
      expect(yield* named).toEqual(["every/box"]);
      expect(yield* use("read", { bucket: "every/later", key: "a" })).toEqual(none("every/later"));
      const own = (yield* connections.list).flatMap((one) => one.buckets).find(({ name }) => name === "later");
      yield* equip(connection.id, own?.id ?? "");
      expect(yield* named).toEqual(["later", "every/box"]);
      expect((yield* use("read", { bucket: "later", key: "a" })).isError).toBe(true);
    }).pipe(withoutStorages, Effect.scoped),
  );

  it.effect("get to no bucket that the key does not list, though it exists, and to none without a list", () =>
    Effect.gen(function* () {
      const { buckets, keys, seen, use } = yield* withAll("listed");
      // Of somebody else, as buckets that anyone may write to are.
      expect((yield* use("list", { bucket: "listed/nowhere" })).isError).toBe(true);
      expect(seen.requests.some((one) => one.includes("nowhere"))).toBe(false);
      keys.set("AKID", {});
      buckets.set("later", new Map());
      expect(JSON.parse((yield* use("buckets")).text)).toEqual({
        buckets: [],
        problems: ["The access key of listed isn't allowed to do that"],
      });
      expect(yield* use("list", { bucket: "listed/box" })).toEqual(
        failed("The access key of listed isn't allowed to do that"),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("use the key of the bucket in place of that of the connection", () =>
    Effect.gen(function* () {
      const s3 = yield* connected("own-key");
      const { connection, connections, keys, objects } = s3;
      keys.set("OWN", { buckets: ["box"] });
      keys.set("AKID", { lists: true, buckets: [""] });
      objects.set("a", bytesOf("mine"));
      yield* connections.saveBucket({
        id: null,
        connectionId: connection.id,
        name: "own-key-box",
        bucket: "box",
        prefix: "",
        credential: kept("own", { username: "OWN" }),
        about: "",
      });
      const row = (yield* connections.list)
        .flatMap(({ buckets }) => buckets)
        .find(({ name }) => name === "own-key-box");
      const { equip, use } = yield* agentHere;
      yield* equip(row?.id ?? "");
      expect((yield* use("read", { bucket: "own-key-box", key: "a" })).text).toBe("mine");
    }).pipe(Effect.scoped),
  );

  it.effect("read nothing of a key, whatever a service answers", () =>
    Effect.gen(function* () {
      const { box, echoing, intended, objects, onBoat, use } = yield* withBox("secrets");
      objects.set("a", bytesOf("a"));
      onBoat.set("/work/a", bytesOf("a"));
      const at = { bucket: box, key: "a" };
      const answers = Effect.forEach(
        [
          use("buckets"),
          use("list", { bucket: box }),
          use("stat", at),
          use("read", at),
          use("download", { ...at, to: "/back" }),
          use("upload", { ...at, from: "/work/a" }),
          use("delete", { bucket: box, keys: ["a"] }),
        ],
        (one) => one,
      );
      const well = yield* answers;
      expect(well.filter(({ isError }) => isError)).toEqual([]);
      const link = yield* use("link", at);
      echoing.add("box");
      const asked = yield* Effect.flip(intended("upload", { ...at, from: "/work/a" }));
      const badly = yield* answers;
      expect(badly.filter(({ isError }) => isError)).toHaveLength(6);
      expect(badly[1]?.text).toContain("You sent");
      const all = [...well, ...badly, { text: asked.message }].map(({ text }) => text).join("\n");
      expect([all.includes(SECRET), all.includes("AKID")]).toEqual([false, false]);
      // A link has to name the key that signed it, and never its secret.
      expect([link.text.includes("X-Amz-Credential=AKID"), link.text.includes(SECRET)]).toEqual([true, false]);
    }).pipe(Effect.scoped),
  );
});
