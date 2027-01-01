// @module-tag database
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { makeProfileQueries } from "../src/profiles/ProfilesLive.ts";
import { profileOf, profileStoreContract } from "./support/contracts/profileStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

profileStoreContract(MigratedDatabase, makeProfileQueries());

layer(MigratedDatabase)("the table of profiles", (it) => {
  it.effect("lists the others where one cannot be read, and does not take that one for deleted", () =>
    Effect.gen(function* () {
      const { add, get, list, remove } = yield* makeProfileQueries();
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
