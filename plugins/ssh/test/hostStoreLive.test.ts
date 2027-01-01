// @module-tag database
import { expect, it } from "@effect/vitest";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { now } from "@loft/database/time";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { HostId } from "../src/Host.ts";
import { HostStoreLive, makeHostStore } from "../src/server/HostStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { HostGround, hostStoreContract } from "./hostStoreContract.ts";

const asZones = rows(Schema.Struct({ id: ZoneId }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE zones (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_ssh`;
    yield* Effect.all(Object.values(migrations), { discard: true });
  }),
);
const asIds = rows(Schema.Struct({ id: HostId }));

it.effect("goes on through the same hosts where each had only the one before it, now with all of them in its own", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE zones (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_ssh`;
    yield* Effect.andThen(migrations["0001_Tables"], migrations["0002_Uploads"]);
    const add = Effect.fnUntraced(function* (name: string, before: HostId | null) {
      const { id } = yield* sql`
        INSERT INTO plugin_ssh.hosts (id, name, address, port, user_name, jump_id, about, created_at)
        VALUES (gen_random_uuid(), ${name}, 'here', 22, 'me', ${before}, '', ${yield* now}) RETURNING id::text
      `.pipe(asIds, inserted, query);
      return id;
    });
    const nimbus = yield* add("nimbus", null);
    const gate = yield* add("gate", nimbus);
    const shelf = yield* add("shelf", gate);
    yield* add("lamp", shelf);
    yield* migrations["0003_Jumps"];
    yield* migrations["0004_DropJumpForeignKey"];

    const store = yield* makeHostStore();
    const ways = Effect.map(store.all, (hosts) =>
      Object.fromEntries(hosts.map(({ name, jumpIds }) => [name, jumpIds])),
    );
    expect(yield* ways).toEqual({
      nimbus: [],
      gate: [nimbus],
      shelf: [nimbus, gate],
      lamp: [nimbus, gate, shelf],
    });
    // Removing a host that older rows still reference through `hosts.jump_id` succeeds.
    yield* store.remove(nimbus);
    expect(yield* ways).toEqual({
      gate: [],
      shelf: [gate],
      lamp: [gate, shelf],
    });
  }).pipe(Effect.provide(DatabaseTest)),
);

const Ground = Layer.effect(
  HostGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    zone: sql`INSERT INTO zones DEFAULT VALUES RETURNING id::text`.pipe(
      asZones,
      inserted,
      query,
      Effect.map(({ id }) => id),
    ),
  })),
);

hostStoreContract(
  Layer.merge(HostStoreLive, Ground).pipe(Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest)),
);
