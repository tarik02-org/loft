// @module-tag database
import { expect, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { OwnerStore } from "../src/auth/OwnerStore.ts";
import { OwnerStoreLive } from "../src/auth/OwnerStoreLive.ts";
import { ownerStoreContract } from "./support/contracts/ownerStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const Store = Layer.provideMerge(OwnerStoreLive, MigratedDatabase);

ownerStoreContract(Store);

layer(Store)("the tables of how the owner signs in", (it) => {
  it.effect("let nobody in by what cannot be read", () =>
    Effect.gen(function* () {
      const [store, sql] = [yield* OwnerStore, yield* SqlClient.SqlClient];
      yield* store.addSession({
        hash: "endless",
        address: "192.0.2.1",
        userAgent: "",
        device: null,
        expiresAt: new Date(Date.now() + 60_000),
      });
      yield* sql`UPDATE sessions SET expires_at = 'infinity'`;
      yield* store.addPasskey({ credential: "c", name: "", host: "h", publicKey: Uint8Array.of(1), counter: 0 });
      yield* sql`UPDATE passkeys SET counter = -1`;
      for (const exit of [
        yield* Effect.exit(Effect.asVoid(store.session("endless", "Browser"))),
        yield* Effect.exit(Effect.asVoid(store.passkey("c", "h"))),
      ]) {
        expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
      }
    }),
  );
});
