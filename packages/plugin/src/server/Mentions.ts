import type { Known } from "@loft/domain/Who";
import type { ToolCall, ToolFailure, ToolOutput } from "@loft/engine/Tool";
import type * as Effect from "effect/Effect";
import type { Caller } from "./Caller.ts";
import { Opening } from "../Opening.ts";

/** Things that messages can speak of, as `loft:<plugin>/<kind>/<id>`. The app's half says how they look. */
export interface PluginMentions {
  readonly kind: string;
  /**
   * The tool of the plugin that reads the same, as rules know it, such as `pulls/read`: they decide about both alike. The
   * plugin does not run without it.
   */
  readonly like: string;
  /**
   * What `read_mention` answers. Anybody may write a link, and a thread may have it from another zone: so it is asked
   * here whether the thread may read that.
   */
  readonly read: (id: string, call: ToolCall) => Effect.Effect<string | ToolOutput, ToolFailure, Caller>;
  /**
   * Of a person: who they are in a service, as far as the thread may know. By that, a text that names them reaches them
   * there (`written` of `People`).
   */
  readonly whoIn?: (id: string, service: string) => Effect.Effect<ReadonlyArray<Known>, never, Caller>;
}

/** Lets agents read what messages speak of. */
export class Mentions extends Opening<Mentions, PluginMentions>()("@loft/plugin/server/Mentions") {}
