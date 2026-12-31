import type * as Effect from "effect/Effect";
import type { Caller } from "./Caller.ts";
import type { PluginTool } from "./PluginTool.ts";
import { Opening } from "../Opening.ts";

interface Named {
  /**
   * The set that they are in, for a plugin whose tools are about several things: in `pulls`, agents call `read` by
   * `pulls__read`, and rules by `pulls/read`. Without it, that is the plugin's ID. Lower case letters, digits and `-`. No
   * other plugin and no MCP server can have tools under the same name while the plugin runs.
   */
  readonly set?: string;
  readonly areNamedPlainly?: false;
}
interface NamedPlainly {
  readonly set?: never;
  /**
   * Agents call them by the plugin's ID and one line, `notes_add` and not `notes__add`, as they do Loft's own: for tools
   * that agents, skills and people already know so. Rules know them as any others, by `notes/add`.
   */
  readonly areNamedPlainly: true;
}

export interface InsteadOfLogin {
  /** An address on the host, such as `https://github.com`. */
  readonly address: string;
  /** Which tools the agent uses in the place of `git`, in a line. */
  readonly use: string;
}

/** Tools, however they are named. */
export interface SomeTools {
  readonly tools: ReadonlyArray<PluginTool>;
  /** Extra tools discovered for this thread, in the same set. */
  readonly moreTools?: Effect.Effect<ReadonlyArray<PluginTool>, never, Caller>;
  /** What agents are told when they have the tools: when to use them, in a sentence or two. */
  readonly instructions: string;
  /** Asked before each message. Without it, agents always have the tools. */
  readonly areUseful?: Effect.Effect<boolean, never, Caller>;
  /**
   * Agents don't have them while somebody outside has a hand in the work, a program or a person in a chat: for what is
   * between the person and their agents. A call that began before still asks `reachOf` of `Work`.
   */
  readonly areForPersonAlone?: true;
  /**
   * The hosts on which these tools stand in for a login of Git. Asked before each command of an agent: where Git finds no
   * login for one of them, it ends at once with these words, and nobody is asked to type one.
   */
  readonly insteadOfLogin?: Effect.Effect<ReadonlyArray<InsteadOfLogin>, never, Caller>;
}

export type PluginTools = SomeTools & (Named | NamedPlainly);

/** Gives agents tools. */
export class Tools extends Opening<Tools, PluginTools>()("@loft/plugin/server/Tools") {}
