import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound, Rejected } from "./error.ts";
import { ImageModel } from "./imageModels.ts";
import { Model } from "./Model.ts";
import {
  GivenProviderName,
  MarkedProvider,
  Provider,
  ProviderCheck,
  ProviderMark,
  ProviderName,
  ProviderPreset,
  ProviderUnavailable,
  SaveModel,
  SaveProvider,
} from "./Provider.ts";
import { HealthKey, ProviderIssue } from "./ProviderHealth.ts";
import { TurnLimits } from "./TurnSlot.ts";
import { Zones } from "./Zones.ts";

const one = { name: ProviderName };

export class ProviderRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Provider) }),
  Rpc.make("health", { success: Schema.Array(ProviderIssue) }),
  Rpc.make("resetHealth", { payload: HealthKey.fields }),
  Rpc.make("presets", { success: Schema.Array(ProviderPreset) }),
  /** Adds one or changes it. */
  Rpc.make("save", {
    payload: { ...one, ...SaveProvider.fields },
    success: Provider,
    error: Schema.Union([ProviderUnavailable, Rejected]),
  }),
  /** Asks which models it has, and one of them for a word. */
  Rpc.make("check", { payload: one, success: ProviderCheck, error: NotFound }),
  Rpc.make("saveModels", {
    payload: { ...one, models: Schema.Array(SaveModel) },
    success: Provider,
    error: NotFound,
  }),
  /** One that the provider does not list. */
  Rpc.make("addModel", { payload: { ...one, id: Schema.NonEmptyString }, success: Provider, error: NotFound }),
  Rpc.make("removeModel", { payload: { ...one, id: Schema.String }, success: Provider, error: NotFound }),
  /** How all of them look, and for which zones they are. */
  Rpc.make("marks", { success: Schema.Array(MarkedProvider) }),
  /** `null` for the usual look. */
  Rpc.make("setMark", {
    payload: { name: GivenProviderName, mark: Schema.NullOr(ProviderMark) },
    error: NotFound,
  }),
  Rpc.make("setZones", { payload: { name: GivenProviderName, zones: Zones }, error: NotFound }),
  /** In place of all that were set. They count in all zones, as they guard an account that is shared. */
  Rpc.make("setTurnLimits", { payload: { name: GivenProviderName, limits: TurnLimits }, error: NotFound }),
  Rpc.make("remove", { payload: { name: GivenProviderName } }),
  /** What all of them offer, with every engine that can use it. */
  Rpc.make("models", { success: Schema.Array(Model) }),
  /** Those that make images, as far as Loft can ask them, in the order of their providers. */
  Rpc.make("imageModels", { success: Schema.Array(ImageModel) }),
).prefix("providers.") {}
