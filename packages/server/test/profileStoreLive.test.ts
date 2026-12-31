// @module-tag database
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ProfileStore } from "../src/profiles/ProfileStore.ts";
import { ProfileStoreLive } from "../src/profiles/ProfileStoreLive.ts";
import { profileOf, profileStoreContract } from "./support/contracts/profileStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const Store = Layer.provideMerge(ProfileStoreLive, MigratedDatabase);

profileStoreContract(Store);

layer(Store)("the table of profiles", (it) => {
  it.effect("lists the others where one cannot be read, and does not take that one for deleted", () =>
    Effect.gen(function* () {
      const { add, get, list, remove } = yield* ProfileStore;
      const sql = yield* SqlClient.SqlClient;
      const [good, bad] = [yield* add(profileOf()), yield* add(profileOf())];
      yield* sql`UPDATE profiles SET max_steps = -1 WHERE id = ${bad}`;
      const listed = (yield* list).map(({ id }) => id);
      const read = yield* Effect.exit(get(bad));
      yield* remove(bad);
      expect(listed).toContain(good);
      expect(listed).not.toContain(bad);
      expect(read._tag).toBe("Failure");
      expect(yield* get(bad)).toBeUndefined();
    }),
  );
});
