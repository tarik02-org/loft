import { Setup } from "@loft/domain/Profile";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const encodeSetup = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(Setup)));

/** How a profile has something work, as a column has it: none is `NULL`, and not the `null` of JSON. */
export const setupColumn = (sql: SqlClient.SqlClient, setup: Setup | null) =>
  Effect.map(Effect.orDie(encodeSetup(setup)), (json) => sql`nullif(${json}::text::jsonb, 'null')`);
