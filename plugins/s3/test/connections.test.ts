import { expect, layer } from "@effect/vitest";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";

import type { ConnectionId, SaveBucket } from "../src/Connection.ts";
import { connected, HARBOUR, kept, PIER, S3Here, said, storageIn, storages } from "./s3Here.ts";

const bucketOf = (connectionId: ConnectionId, more: Partial<SaveBucket> = {}): SaveBucket => ({
  id: null,
  connectionId,
  name: "photos",
  bucket: "box",
  prefix: "",
  credential: null,
  about: "",
  ...more,
});
const refusal = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), ({ message }) => message);

layer(S3Here, { excludeTestServices: true })("connections to S3", (it) => {
  it.effect("find the buckets that the key lists, open none by themselves, and add each once", () =>
    Effect.gen(function* () {
      const { buckets, connection, connections } = yield* connected("finds");
      buckets.set("photos", new Map());
      expect(connection.buckets).toEqual([]);
      expect(yield* connections.find(connection.id)).toEqual({ names: ["box", "photos"], own: [], whyNot: null });
      yield* connections.add(connection.id, ["photos", "photos"]);
      yield* connections.add(connection.id, ["photos", "box"]);
      const found = (yield* connections.list).find(({ id }) => id === connection.id);
      expect(found?.buckets.map(({ bucket }) => bucket)).toEqual(["box", "photos"]);
    }).pipe(Effect.scoped),
  );

  it.effect("say why nothing is found with a key that may not list, and refuse all buckets with it", () =>
    Effect.gen(function* () {
      const { keys, connection, connections } = yield* connected("narrow");
      keys.set("AKID", { buckets: ["box"] });
      const whyNot = "The access key of narrow isn't allowed to do that";
      expect(yield* connections.find(connection.id)).toEqual({ names: [], own: [], whyNot });
      expect(yield* refusal(connections.save({ ...connection, hasAll: true }))).toBe(
        `For all buckets, the access key has to be allowed to list them. ${whyNot}`,
      );
      // One that is known by its name can be added all the same.
      yield* connections.saveBucket(bucketOf(connection.id, { name: "narrow-box" }));
      const found = (yield* connections.list).find(({ id }) => id === connection.id);
      expect([found?.hasAll, found?.buckets.map(({ name }) => name)]).toEqual([false, ["narrow-box"]]);
    }).pipe(Effect.scoped),
  );

  it.effect("add no bucket that isn't there, nor one that Loft keeps its files in", () =>
    Effect.gen(function* () {
      const { buckets, connection, connections } = yield* connected("closes");
      buckets.set("loft-files", new Map());
      buckets.set("shared", new Map());
      storages.push(storageIn("loft-files", ""), storageIn("shared", "loft/"));
      const { id } = connection;
      expect(yield* connections.find(id)).toEqual({ names: ["box", "shared"], own: ["loft-files"], whyNot: null });
      const own = "Loft keeps its own files in loft-files, so agents can't use it";
      expect(yield* refusal(connections.add(id, ["box", "loft-files"]))).toBe(own);
      expect(yield* refusal(connections.saveBucket(bucketOf(id, { bucket: "loft-files", prefix: "a/" })))).toContain(
        "Loft keeps its own files",
      );
      expect(yield* refusal(connections.saveBucket(bucketOf(id, { bucket: "shared", prefix: "loft/a/" })))).toContain(
        "Loft keeps its own files",
      );
      expect(yield* refusal(connections.saveBucket(bucketOf(id, { bucket: "nowhere" })))).toBe(
        "The bucket of photos doesn't exist",
      );
      expect((yield* connections.list).find((one) => one.id === id)?.buckets).toEqual([]);
    }).pipe(Effect.ensuring(Effect.sync(() => void storages.splice(0))), Effect.scoped),
  );

  it.effect("have names that no other connection or bucket has, and take what is said of a bucket along", () =>
    Effect.gen(function* () {
      const { connection, connections } = yield* connected("names");
      const { id } = connection;
      expect(yield* refusal(connected("NAMES").pipe(Effect.scoped))).toBe("There is a NAMES already");
      expect(yield* refusal(connections.saveBucket(bucketOf(id, { name: "names" })))).toBe("There is a names already");
      yield* connections.saveBucket(bucketOf(id, { name: "names-a" }));
      const bucket = (yield* connections.list).flatMap(({ buckets }) => buckets).find(({ name }) => name === "names-a");
      yield* connections.saveBucket(bucketOf(id, { id: bucket?.id ?? null, name: "names-b" }));
      expect(yield* refusal(connections.save({ ...connection, name: "other" }))).toContain("names can't be renamed");
      yield* connections.remove(id);
      expect(said.filter((one) => one.startsWith("s3/names"))).toEqual([
        "s3/names-a is names-b",
        "s3/names is gone",
        "s3/names-b is gone",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("have keys that are for all their zones, or for the server alone", () =>
    Effect.gen(function* () {
      const both = { zones: onlyIn(PIER, HARBOUR) };
      const narrow = kept("of-pier", { zones: onlyIn(PIER) });
      expect(yield* refusal(connected("zones", { ...both, credential: narrow }).pipe(Effect.scoped))).toBe(
        "loft/of-pier isn't in all zones of zones",
      );
      const token = kept("token", { kind: "secret" });
      expect(yield* refusal(connected("zones", { credential: token }).pipe(Effect.scoped))).toBe(
        "loft/token isn't a login with an access key",
      );
      const { connection, connections } = yield* connected("zones");
      yield* connections.saveBucket(bucketOf(connection.id, { name: "zones-a", credential: narrow }));
      expect(yield* refusal(connections.save({ ...connection, ...both }))).toBe(
        "loft/of-pier isn't in all zones of zones-a",
      );
    }).pipe(Effect.scoped),
  );

  it.effect("are saved once for a request that comes twice", () =>
    Effect.gen(function* () {
      const { connection, connections } = yield* connected("twice");
      const newId = crypto.randomUUID();
      const bucket = bucketOf(connection.id, { name: "twice-a" });
      yield* connections.saveBucket(bucket, newId);
      yield* connections.saveBucket(bucket, newId);
      expect((yield* connections.list).find(({ id }) => id === connection.id)?.buckets).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
