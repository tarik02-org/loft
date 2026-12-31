import type { PluginTarget } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Which tab to show. It is kept with the layout, so it must be all that the tab needs to be shown again. */
export const TabAddress = Schema.Struct({
  plugin: PluginId,
  tab: Schema.String,
  /** What it is of, as the plugin has it. */
  params: Schema.Json,
});
export type TabAddress = typeof TabAddress.Type;

/** What decides where a tab opens: `docs/internals/interface.md`. */
export interface TabKind {
  /** What a person moves to another place counts for all of its name. */
  readonly name: string;
  /**
   * - `main`: what one reads or works on at length, beside the conversations.
   * - `side`: lists and views that one looks at beside a conversation.
   * - `bottom`: terminals.
   */
  readonly area: "main" | "side" | "bottom";
  /** Whether a plain press opens it only to be looked at: the next such tab takes its place, unless it is kept. */
  readonly isLookedAt: boolean;
  /** Whether it comes up over all others, until the person has restored one of its kind. */
  readonly isMaximized: boolean;
  /** Whether something opens it that nobody has pressed, as an agent does: then a person can say what becomes of it. */
  readonly isOffered: boolean;
}

export interface TabOf<Params> {
  readonly plugin: PluginId;
  readonly name: string;
  readonly kind: TabKind;
  /** The address of one. */
  readonly at: (params: Params) => TabAddress;
  /** What it is of, by what an address has; nothing if that is not as this version of the plugin has it. */
  readonly read: (params: Schema.Json) => Option.Option<Params>;
  /** What a message speaks of when the tab is dragged into it; nothing if it cannot be. */
  readonly mention: (params: Params, projectId: ProjectId) => PluginTarget | undefined;
}

export interface TabOfOptions<Params, Encoded extends Schema.Json> {
  readonly plugin: string;
  readonly name: string;
  readonly params: Schema.Codec<Params, Encoded>;
  /** What a message speaks of when the tab is dragged into it, by a kind that the plugin has a look for in `Mentions`. */
  readonly mention?: (params: Params, projectId: ProjectId) => Pick<PluginTarget, "kind" | "id">;
  /** At the side, if it is not said. */
  readonly area?: TabKind["area"];
  /** For something there is much of, such as issues, and that has nothing of its own that would be lost. */
  readonly isLookedAt?: boolean;
  /** For what needs all the room there is. */
  readonly isMaximized?: boolean;
  /** For a kind that the plugin opens with `offer`. */
  readonly isOffered?: boolean;
  /** The name of another kind that it becomes or belongs to: a person who moves one of them moves both. */
  readonly countsAs?: string;
}

/** What tabs of a kind are of, and how they behave. How they look is said by `makeTab`. */
export const tabOf = <Params, Encoded extends Schema.Json>({
  plugin,
  name,
  params: schema,
  mention,
  area = "side",
  isLookedAt = false,
  isMaximized = false,
  isOffered = false,
  countsAs = name,
}: TabOfOptions<Params, Encoded>): TabOf<Params> => {
  const encode = Schema.encodeSync(schema);
  const id = PluginId.make(plugin);
  return {
    plugin: id,
    name,
    kind: { name: `${plugin}/${countsAs}`, area, isLookedAt, isMaximized, isOffered },
    at: (params) => ({ plugin: id, tab: name, params: encode(params) }),
    read: Schema.decodeUnknownOption(schema),
    mention: (params, projectId) => (mention === undefined ? undefined : { plugin: id, ...mention(params, projectId) }),
  };
};
