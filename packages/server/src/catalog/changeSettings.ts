import { rows, uuid } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import type { PresetId } from "@loft/domain/Preset";
import type { ProjectId } from "@loft/domain/Project";
import { Settings, GlobalSettings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import type { GlobalSettingsChange } from "@loft/domain/SettingsChange";
import type { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const stored = (schema: Schema.Codec<GlobalSettings, typeof GlobalSettings.Encoded>) => ({
  read: rows(Schema.Struct({ settings: schema })),
  encode: Schema.encodeEffect(Schema.fromJsonString(schema)),
});
const global = stored(GlobalSettings);
const local = stored(Settings);

/** Whose settings: each has an ID but those that hold everywhere, or a change would be one of all rows. */
type Whose =
  | readonly ["global_settings"]
  | readonly ["zones", ZoneId]
  | readonly ["projects", ProjectId]
  | readonly ["settings_presets", PresetId];

/**
 * Changes the settings of one place in the transaction of the caller, or leaves them if there is no change after all.
 * Answers whether it is there and was changed. Its row is locked before any of it is read, so that of two changes at once
 * each finds what the other has done.
 */
export const changeSettings = Effect.fn("changeSettings")(function* (
  [place, id]: Whose,
  change: GlobalSettingsChange | ((settings: GlobalSettings) => Effect.Effect<GlobalSettingsChange | undefined>),
) {
  const sql = yield* SqlClient.SqlClient;
  const { read, encode } = place === "global_settings" ? global : local;
  const condition = id === undefined ? sql`true` : sql`id = ${uuid(id)}`;
  const [row] = yield* sql`SELECT settings FROM ${sql(place)} WHERE ${condition} FOR NO KEY UPDATE`.pipe(read, query);
  if (row === undefined) {
    return false;
  }
  const patch = typeof change === "function" ? yield* change(row.settings) : change;
  if (patch === undefined) {
    return false;
  }
  const json = yield* Effect.orDie(encode(changedBy(row.settings, patch)));
  const updated = place === "settings_presets" ? sql`, updated_at = ${yield* now}` : sql``;
  yield* query(sql`UPDATE ${sql(place)} SET settings = ${json}::text::jsonb${updated} WHERE ${condition}`);
  return true;
});
