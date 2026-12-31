import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound, Rejected } from "./error.ts";
import { PluginData, PluginId, PluginInfo } from "./Plugin.ts";
import { FoundPlugin, PluginSource } from "./PluginBuild.ts";
import { SessionNeeded } from "./Secret.ts";

export class PluginRpcs extends RpcGroup.make(
  /** All that are installed: now, and whenever something changes about them. */
  Rpc.make("watch", { success: Schema.Array(PluginInfo), stream: true }),
  /** Looks at the file of a plugin, or gets it from where it is. Nothing of it is run, and nothing is added yet. */
  Rpc.make("open", { payload: { file: Schema.Uint8ArrayFromBase64 }, success: FoundPlugin, error: Rejected }),
  Rpc.make("find", {
    payload: { source: PluginSource },
    success: FoundPlugin,
    /** `NotFound`: there is no such repository, or an account is needed to see it. */
    error: Schema.Union([NotFound, Rejected]),
  }),
  /**
   * Runs one that was looked at, in the place of the version that is there. It can do all that Loft can, so a person has
   * to know where it is from. One that did not start is tried again. Where it is not signed, or with a key that nobody
   * trusts yet, it takes a person who is signed in at the app; they trust the key by saying whose it is.
   */
  Rpc.make("take", {
    payload: {
      build: Schema.String,
      publisher: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(100))),
    },
    error: Schema.Union([NotFound, Rejected, SessionNeeded]),
  }),
  /** What they have signed goes on, and nothing newer of theirs comes by itself. */
  Rpc.make("distrust", { payload: { fingerprint: Schema.String } }),
  /** Whether newer versions are taken without asking, but for those with another first number. */
  Rpc.make("updateItself", { payload: { id: PluginId, isOn: Schema.Boolean }, error: NotFound }),
  Rpc.make("keep", { payload: { id: PluginId, isOn: Schema.Boolean }, error: NotFound }),
  /** Takes away one that was added. Its data stays. */
  Rpc.make("remove", { payload: { id: PluginId }, error: NotFound }),
  Rpc.make("turn", { payload: { id: PluginId, isOn: Schema.Boolean }, error: NotFound }),
  Rpc.make("data", { payload: { id: PluginId }, success: PluginData, error: NotFound }),
  /** Deletes all that is in `data`, of a plugin that is turned off. In threads its plain texts stay. */
  Rpc.make("erase", { payload: { id: PluginId }, error: Schema.Union([NotFound, Rejected]) }),
).prefix("plugins.") {}
