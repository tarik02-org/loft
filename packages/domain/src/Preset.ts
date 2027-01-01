import * as Schema from "effect/Schema";

import { Holding } from "./Policy.ts";
import { PlaceSettings } from "./Settings.ts";
import { SettingsChange } from "./SettingsChange.ts";

export const PresetId = Schema.String.pipe(Schema.brand("PresetId"));
export type PresetId = typeof PresetId.Type;

export const UpdatePreset = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isTrimmed()),
  description: Schema.optionalKey(Schema.String),
  mode: Schema.Literals(["default", "enforced"]),
  priority: Schema.Int,
  holds: Schema.Array(Holding),
});
export type UpdatePreset = typeof UpdatePreset.Type;

const complete = Schema.makeFilter<SettingsChange>((change) => {
  if ((typeof change.effort === "string" || typeof change.speed === "string") && typeof change.model !== "string") {
    return "Choose a model with its effort and speed";
  }
  if (
    change.handoverOptions &&
    (typeof change.handover !== "string" || Object.keys(change.handoverOptions).some((way) => way !== change.handover))
  ) {
    return "Choose the handoff with its options";
  }
  return typeof change.settleDoneAfterHours !== "number" || change.settleWhenDone === true || "Choose when to settle";
});

export const PresetChange = SettingsChange.check(complete);
export const SavePreset = Schema.Struct({ ...UpdatePreset.fields, settings: PlaceSettings.check(complete) });
export type SavePreset = typeof SavePreset.Type;

export const Preset = Schema.Struct({ id: PresetId, ...UpdatePreset.fields, settings: PlaceSettings });
export type Preset = typeof Preset.Type;
