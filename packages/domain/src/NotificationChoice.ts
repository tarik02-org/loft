import * as Schema from "effect/Schema";

/** What a person is told of a thread, outside of the app. Each can be turned off. */
export const NotificationKind = Schema.Literals(["asks", "failed", "done"]);
export type NotificationKind = typeof NotificationKind.Type;

/** What settings say of them, by name: each kind, and `names`, whether what a device shows says which thread it is. */
export const NotificationChoice = Schema.Literals([...NotificationKind.literals, "names"]);
export type NotificationChoice = typeof NotificationChoice.Type;
