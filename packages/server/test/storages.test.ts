// @module-tag database
import { OWN_STORE } from "@loft/domain/Credential";
import { ABOUT } from "@loft/plugin-s3/Bucket";
import { inBucket } from "@loft/plugin-s3/testing/s3Server";
import { waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Blobs } from "../src/blobs/Blobs.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Storages } from "../src/storages/Storages.ts";
import { bucket } from "./support/fakes/s3Server.ts";
import { folder, keepIn, storage } from "./support/kits/storageKit.ts";
import { attach, attached } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { utf8 } from "./support/plain.ts";

// That the server and its keychain go together with a bucket over the network. What becomes of what is in storages is in
// `movedStorages.test.ts` and `movedArchives.test.ts`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("storages", (it) => {
  it.effect("moves a file to a bucket whose login is in the keychain, and keeps that login there", () =>
    Effect.gen(function* () {
      const storages = yield* Storages;
      const from = yield* folder;
      const { id } = yield* attach("tides.txt", utf8("high at noon"));
      const { place, objects, credential } = yield* bucket;
      const to = yield* storages.add("target", place);
      yield* storages.move(from, to);
      yield* storage(from).pipe(waitUntil("all of it to be moved", ({ moving }) => moving === null));
      expect([objects.size, (yield* storage(from)).count]).toEqual([1, 0]);
      expect(new TextDecoder().decode(yield* attached(id))).toBe("high at noon");
      expect(yield* Effect.flip((yield* makeKeychain()).remove(credential))).toMatchObject({
        _tag: "Rejected",
        reason: { _tag: "InUse" },
      });
    }),
  );

  it.effect("has no storage of a plugin that is turned off, until that is on again", () =>
    Effect.gen(function* () {
      const { turn } = yield* Plugins;
      const id = yield* (yield* Storages).add("away", (yield* bucket).place);
      yield* turn(ABOUT.id, false);
      expect((yield* storage(id)).isAway).toBe(true);
      yield* turn(ABOUT.id, true);
      yield* storage(id).pipe(waitUntil("it to be back", ({ isAway }) => !isAway));
      yield* (yield* Storages).remove(id);
    }),
  );

  /** `endpoint bucket id secret`, of an empty bucket in a real store. */
  const REAL = process.env["LOFT_TEST_S3"]?.split(" ");

  it.effect.skipIf(REAL === undefined)("stores and finds blobs in a real store", () =>
    Effect.gen(function* () {
      const [endpoint = "", name = "", username = "", password = ""] = REAL ?? [];
      const credential = yield* (yield* makeKeychain()).create({
        store: OWN_STORE,
        name: "real-bucket",
        description: "",
        zones: NO_ZONE,
        value: { _tag: "Login", username, password },
      });
      const place = inBucket({ endpoint, region: "us-east-1", bucket: name, prefix: "a/b/" }, credential);
      const store = (yield* Blobs).at(yield* keepIn(place));
      const names = Array.from({ length: 5 }, (_, index) => `some/${index}`);
      yield* Effect.forEach(names, (one) => store.put(one, new Uint8Array(3_000_000).fill(7)), { concurrency: 3 });
      expect(yield* store.list("some/")).toHaveLength(5);
      const bytes = yield* store.get("some/3");
      expect([bytes.length, bytes[2_999_999]]).toEqual([3_000_000, 7]);
      yield* Effect.forEach(names, store.remove);
      yield* store.remove("some/3");
      expect((yield* Effect.flip(store.get("some/3"))).reason._tag).toBe("Missing");
      expect(yield* store.list("some/")).toEqual([]);
    }),
  );
});
