import type { SshTarget } from "@loft/domain/Environment";
import type { Rejected } from "@loft/domain/error";
import type { PluginId } from "@loft/domain/Plugin";
import type { PluginSshPlaces } from "@loft/plugin/server/SshPlaces";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** What plugins have that people use as environments, which follow it. */
export class SshPlaces extends Context.Service<
  SshPlaces,
  {
    /** Until the scope closes. The environments that follow something of it are brought up to date. */
    readonly register: (page: PluginId, places: PluginSshPlaces) => Effect.Effect<void, never, Scope.Scope>;
    /** Has all that follow something of the plugin be reached as it says now. */
    readonly renew: (page: PluginId) => Effect.Effect<void>;
    /** The names of the environments that follow a row. */
    readonly environmentsOf: (page: PluginId, row: string) => Effect.Effect<ReadonlyArray<string>>;
    /** The target of one that follows something, as that is reached now. Any other stays as it is. */
    readonly resolved: (target: SshTarget) => Effect.Effect<SshTarget, Rejected>;
  }
>()("@loft/server/environments/SshPlaces") {}
