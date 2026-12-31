import { rows, uuid } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import type { ProjectId } from "@loft/domain/Project";
import { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import type { SettingsChange } from "@loft/domain/SettingsChange";
import type { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const asSettings = rows(Schema.Struct({ settings: Settings }));
const encodeSettings = Schema.encodeEffect(Schema.fromJsonString(Settings));

/** Whose settings: each has an ID but those that hold everywhere, or a change would be one of all rows. */
type Whose = readonly ["global_settings"] | readonly ["zones", ZoneId] | readonly ["projects", ProjectId];

/**
 * Changes the settings of one place in the transaction of the caller. Answers whether it is there. Its row is locked before any of it is read, so that of two changes at once each finds what the other has done.
 */
export const changeSettings = Effect.fn("changeSettings")(function* ([place, id]: Whose, change: SettingsChange) {
  const sql = yield* SqlClient.SqlClient;
  const condition = id === undefined ? sql`true` : sql`id = ${uuid(id)}`;
  const [row] = yield* sql`SELECT settings FROM ${sql(place)} WHERE ${condition} FOR NO KEY UPDATE`.pipe(
    asSettings,
    query,
  );
  if (row === undefined) {
    return false;
  }
  const json = yield* Effect.orDie(encodeSettings(changedBy(row.settings, change)));
  yield* query(sql`UPDATE ${sql(place)} SET settings = ${json}::text::jsonb WHERE ${condition}`);
  return true;
});
