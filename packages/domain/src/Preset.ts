import * as Schema from "effect/Schema";

import { Holding } from "./Policy.ts";
import { PlaceSettings } from "./Settings.ts";

export const PresetId = Schema.String.pipe(Schema.brand("PresetId"));
export type PresetId = typeof PresetId.Type;

export const SavePreset = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isTrimmed()),
  description: Schema.optionalKey(Schema.String),
  mode: Schema.Literals(["default", "enforced"]),
  priority: Schema.Int,
  settings: PlaceSettings,
  holds: Schema.Array(Holding),
});
export type SavePreset = typeof SavePreset.Type;

export const Preset = Schema.Struct({ id: PresetId, ...SavePreset.fields });
export type Preset = typeof Preset.Type;
