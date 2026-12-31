// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { expect, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { McpRegistryLive } from "../src/mcp/McpRegistryLive.ts";
import { SentCalls } from "../src/mcp/SentCalls.ts";
import { SentCallsLive } from "../src/mcp/SentCallsLive.ts";
import { SecretsLive } from "../src/secrets/SecretsLive.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";
import { McpGround, mcpStoresContract, SEEN, serverIn } from "./support/contracts/mcpStores.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asZones = rows(Schema.Struct({ id: ZoneId }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));

const Ground = Layer.effect(
  McpGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    zone: Effect.flatMap(now, (time) =>
      sql`INSERT INTO zones (name, created_at) VALUES (gen_random_uuid()::text, ${time}) RETURNING id::text`.pipe(
        asZones,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
    ),
    thread: Effect.flatMap(now, (time) =>
      sql`
        WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
        INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, 'Wells', 'demo/echo', ${time}, ${time} FROM project RETURNING id::text
      `.pipe(
        asThreads,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
    ),
  })),
);
const Folder = Layer.effect(
  DataDirectory,
  Effect.gen(function* () {
    return { path: yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped() };
  }),
);
const Stores = Layer.mergeAll(McpRegistryLive, Layer.provide(SentCallsLive, SecretsLive), Ground).pipe(
  Layer.provide(Folder),
  Layer.provideMerge(MigratedDatabase),
  Layer.provide([NodeServices.layer, NodeCrypto.layer]),
);

mcpStoresContract(Stores);

const dies = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) => Exit.isFailure(exit) && Cause.hasDies(exit.cause));

layer(Stores)("the tables of MCP servers", (it) => {
  it.effect("go on with the servers that can be read, say which one cannot, and take that for no other", () =>
    Effect.gen(function* () {
      const said: Array<unknown> = [];
      const logger = Logger.make(({ message }) => said.push(...[message].flat()));
      const registry = yield* McpRegistry;
      const sql = yield* SqlClient.SqlClient;
      const [well, broken] = [serverIn(), serverIn()];
      yield* registry.create(well, { level: null });
      yield* registry.create(broken, { level: null });
      yield* registry.see(well, SEEN);
      yield* sql`UPDATE mcp_servers SET sign_in = '{"_tag": "Magic", "word": "s3cret"}' WHERE name = ${broken.name}`;
      const names = Effect.map(registry.list, (all) =>
        all.map(({ name }) => name).filter((name) => name === well.name || name === broken.name),
      ).pipe(Effect.provideService(Logger.CurrentLoggers, new Set([logger])));
      const listed = [yield* names, yield* names];
      const refused = [yield* dies(registry.get(broken.name)), yield* dies(registry.all)];
      yield* sql`DELETE FROM mcp_servers WHERE name = ${broken.name}`;
      expect(listed).toEqual([[well.name], [well.name]]);
      // It is not taken for one that is not there, and `all` finds it.
      expect(refused).toEqual([true, true]);
      // Once, by its name, and with nothing of what is in it.
      const texts = said.map((one) => JSON.stringify(one));
      expect(texts.filter((text) => text.includes(`"table":"mcp_servers","row":"${broken.name}"`))).toHaveLength(1);
      expect(texts.join("\n")).not.toContain("s3cret");
    }),
  );

  it.effect("have what a server wants back only sealed, and forget the calls of a thread with it", () =>
    Effect.gen(function* () {
      const calls = yield* SentCalls;
      const sql = yield* SqlClient.SqlClient;
      const threadId = yield* (yield* McpGround).thread;
      const call = { threadId, callId: CallId.make("a") };
      yield* calls.sent(call);
      yield* calls.asked(call, { asks: [], requestState: "s3cret of the server", isRefusal: false });
      const kept = yield* sql`SELECT row_to_json(c)::text AS all FROM mcp_calls c WHERE thread_id = ${threadId}`;
      yield* sql`DELETE FROM threads WHERE id = ${threadId}`;
      expect(kept).toHaveLength(1);
      expect(JSON.stringify(kept)).not.toContain(Buffer.from("s3cret").toString("hex"));
      expect((yield* calls.state(call)).round).toBe(0);
    }),
  );
});
