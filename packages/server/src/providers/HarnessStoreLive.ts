import { makeFitting, rows, uuid } from "@loft/database/Store";
import { HarnessModel, HarnessRepository, HarnessState } from "@loft/domain/Harness";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { HarnessStore, StoredHarness } from "./HarnessStore.ts";

const asHarnesses = rows(StoredHarness);
const asNames = rows(Schema.Struct({ name: Schema.String }));
const encodeState = Schema.encodeEffect(Schema.fromJsonString(HarnessState));
const encodeRepository = Schema.encodeEffect(Schema.fromJsonString(HarnessRepository));
const encodeModels = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(HarnessModel)));

export const makeHarnessStore = Effect.fn("makeHarnessStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("harnesses", StoredHarness, "name");
  const all = sql`
    SELECT name, kind, environment_id AS "environmentId", folder, program, repository, state, models, chosen
    FROM harnesses ORDER BY name
  `;

  const allInStore = asHarnesses(all);
  const list = fitting(all);

  const has = Effect.fn("HarnessStore.has")(function* (name: string) {
    return (yield* asNames(sql`SELECT name FROM harnesses WHERE name = ${name}`)).length > 0;
  });

  const save = Effect.fn("HarnessStore.save")(function* ({
    name,
    kind,
    environmentId,
    folder,
    program,
    repository,
    chosen,
  }: Omit<StoredHarness, "state" | "models">) {
    const from = repository === null ? null : yield* Effect.orDie(encodeRepository(repository));
    yield* sql`
      INSERT INTO harnesses (name, kind, environment_id, folder, program, repository, chosen)
      VALUES (${name}, ${kind}, ${uuid(environmentId)}, ${folder}, ${program}, ${from}::text::jsonb, ${chosen})
      ON CONFLICT (name) DO UPDATE SET kind = excluded.kind, environment_id = excluded.environment_id,
        folder = excluded.folder, program = excluded.program, repository = excluded.repository, state = NULL,
        chosen = CASE WHEN harnesses.environment_id = excluded.environment_id AND harnesses.folder = excluded.folder
            AND harnesses.repository - 'credential' IS NOT DISTINCT FROM excluded.repository - 'credential'
          THEN harnesses.chosen ELSE excluded.chosen END
    `;
  });

  const say: HarnessStore["Service"]["say"] = Effect.fn("HarnessStore.say")(function* (
    { name, environmentId, folder, program },
    said,
  ) {
    const state = yield* Effect.orDie(encodeState(said.state));
    const models = yield* Effect.orDie(encodeModels(said.models));
    yield* sql`
      UPDATE harnesses SET state = ${state}::text::jsonb, models = ${models}::text::jsonb
      WHERE name = ${name} AND environment_id IS NOT DISTINCT FROM ${uuid(environmentId)}::uuid AND folder = ${folder}
        AND program IS NOT DISTINCT FROM ${program}
        AND (state IS DISTINCT FROM ${state}::text::jsonb OR models <> ${models}::text::jsonb)
    `;
  });

  const choose = Effect.fn("HarnessStore.choose")(function* (
    { name, environmentId, folder }: Pick<StoredHarness, "name" | "environmentId" | "folder">,
    version: string,
  ) {
    yield* sql`
      UPDATE harnesses SET chosen = ${version}
      WHERE name = ${name} AND environment_id IS NOT DISTINCT FROM ${uuid(environmentId)}::uuid AND folder = ${folder}
        AND program IS NULL
    `;
  });

  const remove = Effect.fn("HarnessStore.remove")(function* (name: string) {
    const gone = yield* asNames(sql`DELETE FROM harnesses WHERE name = ${name} RETURNING name`);
    if (gone.length > 0) {
      yield* sql`DELETE FROM provider_marks WHERE provider = ${name}`;
      yield* sql`DELETE FROM provider_places WHERE provider = ${name}`;
      yield* sql`DELETE FROM provider_limits WHERE provider = ${name}`;
      yield* sql`DELETE FROM turned_off WHERE page = ${PROVIDERS} AND row = ${name}`;
    }
  }, sql.withTransaction);

  return HarnessStore.of({ all: allInStore, list, has, save, say, choose, remove });
});

export const HarnessStoreLive = Layer.effect(HarnessStore, makeHarnessStore());
