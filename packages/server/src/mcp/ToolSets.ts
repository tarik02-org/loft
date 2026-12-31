import type { PluginId } from "@loft/domain/Plugin";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/**
 * The names under which plugins have tools. Agents call tools by them and rules know tools by them, as they do with the
 * names of MCP servers, so each is of one plugin or of one server.
 */
export class ToolSets extends Context.Service<
  ToolSets,
  {
    /** Is a defect if another plugin has it, which says so where people see why a plugin does not start. */
    readonly take: (
      set: string,
      plugin: { readonly id: PluginId; readonly name: string },
    ) => Effect.Effect<void, never, Scope.Scope>;
    /** What people call the plugin that has it now. */
    readonly ownerOf: (set: string) => Effect.Effect<string | undefined>;
  }
>()("@loft/server/mcp/ToolSets") {}
