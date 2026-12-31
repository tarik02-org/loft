import type { PluginId } from "@loft/domain/Plugin";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface ToolOwner {
  readonly id: PluginId;
  /** For people. */
  readonly name: string;
  /** None of one that came with this Loft: it has the version of that. */
  readonly version?: string;
}

/** What runs here, for a plugin that says where something happened. */
export class Versions extends Context.Service<
  Versions,
  {
    /** `dev` where Loft runs from its sources. */
    readonly loft: string;
    /** The plugin that has a tool now, by what agents call that; nothing for one of Loft itself or of an MCP server. */
    readonly ofTool: (called: string) => Effect.Effect<ToolOwner | undefined>;
  }
>()("@loft/plugin/server/Versions") {}
