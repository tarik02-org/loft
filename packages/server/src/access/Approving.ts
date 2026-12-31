import type { PluginId } from "@loft/domain/Plugin";
import type { WordsPlace } from "@loft/domain/Request";
import type { Source } from "@loft/domain/Settings";
import type { Approval, Approver, ToApprove } from "@loft/plugin/server/Approvers";
import type { OriginsOfPlugin } from "@loft/plugin/server/Origins";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** Asks the approver that the person has chosen, before they are asked themselves. */
export class Approving extends Context.Service<
  Approving,
  {
    readonly register: (plugin: PluginId, approver: Approver) => Effect.Effect<void, never, Scope.Scope>;
    /** By which a plugin says what its messages go back to. */
    readonly registerOrigins: (plugin: PluginId, origins: OriginsOfPlugin) => Effect.Effect<void, never, Scope.Scope>;
    /** What a plugin is called that has one. */
    readonly titleOf: (plugin: PluginId) => string | undefined;
    /** Nothing without an approver. One that is slow, broken or not sure leaves it to the person. */
    readonly decide: (one: Omit<ToApprove, "steps" | "unanswered">) => Effect.Effect<
      | {
          readonly name: string;
          readonly approval: Approval;
          /** Where the words stand that it goes by with a yes, if they have a place in a thread. */
          readonly by: WordsPlace | undefined;
          /** The place whose instructions it goes by with a yes, if it goes by such. */
          readonly standing: Source | undefined;
        }
      | undefined
    >;
  }
>()("@loft/server/access/Approving") {}
