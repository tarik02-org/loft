// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { McpServerName } from "@loft/domain/McpServer";
import { ProjectId } from "@loft/domain/Project";
import { SkillName } from "@loft/domain/Skill";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { CalledSkillStore } from "../src/skills/CalledSkillStore.ts";
import { CalledSkillStoreLive } from "../src/skills/CalledSkillStoreLive.ts";
import { SkillStore } from "../src/skills/SkillStore.ts";
import { SkillStoreLive } from "../src/skills/SkillStoreLive.ts";
import { CalledSkillGround, calledSkillStoreContract } from "./support/contracts/calledSkillStore.ts";
import { newName, OWN, skillStoreContract, versionOf } from "./support/contracts/skillStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asIds = rows(Schema.Struct({ id: ProjectId }));
const asNames = rows(Schema.Struct({ name: McpServerName }));

const Ground = Layer.effect(
  CalledSkillGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    project: Effect.flatMap(now, (time) =>
      sql`INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id::text`.pipe(
        asIds,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
    ),
    server: sql`
      INSERT INTO mcp_servers (name, at, sign_in)
      VALUES ('s' || left(gen_random_uuid()::text, 8), '{"_tag": "Address", "url": "http://127.0.0.1:9/mcp", "isPrivate": true}', '{"_tag":"None"}') RETURNING name
    `.pipe(
      asNames,
      inserted,
      Effect.map(({ name }) => name),
      query,
    ),
  })),
);
const Stores = Layer.provideMerge(Layer.mergeAll(SkillStoreLive, CalledSkillStoreLive, Ground), MigratedDatabase);

skillStoreContract(Stores);
calledSkillStoreContract(Stores);

layer(Stores)("the tables of skills", (it) => {
  it.effect("leave out what only a later version knows, but still tell which credential it uses", () =>
    Effect.gen(function* () {
      const store = yield* SkillStore;
      const sql = yield* SqlClient.SqlClient;
      const [known, later] = [newName(), newName()];
      yield* store.add(known, OWN, versionOf(known, {}));
      yield* store.add(later, OWN, versionOf(later, {}));
      yield* sql`UPDATE skills SET source = '{"_tag":"Later","credential":"loft/forge"}' WHERE name = ${later}`;
      const isOurs = ({ name }: { readonly name: string }) => name === known || name === later;
      const [listed, users] = [yield* store.list, yield* store.credentialUsers];
      yield* store.remove(later);
      expect(listed.filter(isOurs).map(({ name }) => name)).toEqual([known]);
      expect(users.filter(isOurs)).toEqual([{ name: later, ref: "loft/forge" }]);
    }),
  );

  it.effect("lose what was called of a server with that server", () =>
    Effect.gen(function* () {
      const [store, ground] = [yield* CalledSkillStore, yield* CalledSkillGround];
      const sql = yield* SqlClient.SqlClient;
      const [projectId, server] = [yield* ground.project, yield* ground.server];
      const version = versionOf("forms", { "SKILL.md": "Use a pen." });
      yield* store.put(projectId, { server, name: SkillName.make("forms"), version });
      yield* sql`DELETE FROM mcp_servers WHERE name = ${server}`;
      expect([yield* store.ofProject(projectId), yield* store.files(projectId)]).toEqual([[], []]);
    }),
  );
});
