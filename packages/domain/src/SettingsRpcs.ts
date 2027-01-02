import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { CreateLevel, Level, SaveLevel } from "./Level.ts";
import { LevelId } from "./LevelId.ts";
import { made } from "./newId.ts";
import { NotFound, Rejected } from "./error.ts";
import { Policy, PolicyId, SavePolicy } from "./Policy.ts";
import { Preset, PresetChange, PresetId, SavePreset, UpdatePreset } from "./Preset.ts";
import { GlobalSettings } from "./Settings.ts";
import { GlobalSettingsChange } from "./SettingsChange.ts";
import { SayOfTools, ToolWords } from "./ToolWords.ts";

const GeneralRpcs = RpcGroup.make(
  Rpc.make("get", { success: GlobalSettings }),
  /** Changes what is said for everywhere. */
  Rpc.make("change", { payload: GlobalSettingsChange }),
  /** Of Loft itself; `dev` unless it was built as a release or a nightly. */
).prefix("settings.");

const PolicyRpcs = RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Policy) }),
  Rpc.make("create", {
    payload: { ...made, ...SavePolicy.fields },
    success: Policy,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("update", {
    payload: { policyId: PolicyId, ...SavePolicy.fields },
    success: Policy,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("remove", { payload: { policyId: PolicyId } }),
).prefix("policies.");

const PresetRpcs = RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Preset) }),
  Rpc.make("create", {
    payload: { ...made, ...SavePreset.fields },
    success: Preset,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("update", {
    payload: { presetId: PresetId, ...UpdatePreset.fields },
    success: Preset,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("configure", {
    payload: { presetId: PresetId, settings: PresetChange },
    success: Preset,
    error: NotFound,
  }),
  Rpc.make("remove", { payload: { presetId: PresetId } }),
).prefix("presets.");

const LevelRpcs = RpcGroup.make(
  /** Those that a person has made, also what was removed since: things may still name it. */
  Rpc.make("list", { success: Schema.Array(Level) }),
  Rpc.make("create", { payload: { ...made, ...CreateLevel.fields }, success: Level, error: Rejected }),
  Rpc.make("update", {
    payload: { levelId: LevelId, ...SaveLevel.fields },
    success: Level,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** All that is on it has the other one from then on. */
  Rpc.make("remove", { payload: { levelId: LevelId, replacedBy: LevelId }, error: Rejected }),
).prefix("levels.");

const ToolRpcs = RpcGroup.make(
  /** Of each set of tools of which something is said. */
  Rpc.make("words", { success: Schema.Array(ToolWords) }),
  Rpc.make("say", { payload: SayOfTools }),
).prefix("tools.");

export class SettingsRpcs extends GeneralRpcs.merge(PolicyRpcs, PresetRpcs, LevelRpcs, ToolRpcs) {}
