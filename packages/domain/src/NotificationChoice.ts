import * as Schema from "effect/Schema";

/** The ID of its plugin, and its name behind that where the plugin has several. */
export const ChannelId = Schema.String.pipe(Schema.brand("ChannelId"));
export type ChannelId = typeof ChannelId.Type;

export const ActiveChannels = Schema.Union([
  Schema.Literal("all"),
  Schema.UniqueArray(ChannelId.check(Schema.isNonEmpty())),
]);
export type ActiveChannels = typeof ActiveChannels.Type;

export const usesChannel = (active: ActiveChannels, id: ChannelId): boolean => active === "all" || active.includes(id);

/** What a person is told of a thread, outside of the app. Each can be turned off. */
export const NotificationKind = Schema.Literals(["asks", "failed", "done"]);
export type NotificationKind = typeof NotificationKind.Type;

/** What settings say of them, by name: each kind, and `names`, whether what a device shows says which thread it is. */
export const NotificationChoice = Schema.Literals([...NotificationKind.literals, "names"]);
export type NotificationChoice = typeof NotificationChoice.Type;
