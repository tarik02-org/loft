import { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { PLUGIN_ID } from "@loft/domain/limits";
import { PluginId } from "@loft/domain/Plugin";
import type { SettingsPlace } from "@loft/domain/SettingsPlace";
import { Known } from "@loft/domain/Who";
import { ZoneId } from "@loft/domain/Zone";
import * as Schema from "effect/Schema";

export const CHAT = "chat";

/**
 * A bot in one workspace of a service, `slack:T0AC`: the plugin of the service, and what stays the same there for good.
 * Ties and rules are kept by it, so it is the same after a new token or another way to hear.
 */
export const ConnectionId = Schema.String.check(Schema.isPattern(new RegExp(`^${PLUGIN_ID}:[^\\s/]{1,200}$`))).pipe(
  Schema.brand("ConnectionId"),
);
export type ConnectionId = typeof ConnectionId.Type;

/** The plugin of its service. */
export const serviceOf = (id: ConnectionId): PluginId => PluginId.make(id.slice(0, id.indexOf(":")));
/** Its row on the page of its service, which has its rules. */
export const settingsOf = (id: ConnectionId): SettingsPlace => ({ page: serviceOf(id), row: id });

/** What somebody is in a workspace. */
export const PersonKind = Schema.Literals([
  "member",
  /** Let in by a member, to some places only. */
  "guest",
  /** Of another workspace, that shares a place with this one. */
  "stranger",
  "bot",
]);
export type PersonKind = typeof PersonKind.Type;

/** Somebody there, by the word of the service and never of a message. */
export const ChatPerson = Schema.Struct({ known: Known, kind: PersonKind });
export type ChatPerson = typeof ChatPerson.Type;

/** The account by which a workspace knows the person who uses this Loft. */
export const Owner = Schema.Struct({ userId: Schema.String, name: Schema.String });
export type Owner = typeof Owner.Type;

/** A connection, for the page that has them all. */
export const ShownConnection = Schema.Struct({
  id: ConnectionId,
  /** The workspace. */
  name: Schema.String,
  serviceName: Schema.String,
  /** That of the projects which begin there. */
  zoneId: ZoneId,
  status: ConnectionStatus,
  /** None until they have linked it: nobody is answered before that. */
  owner: Schema.NullOr(Owner),
  /** Whether others can bring the bot into a group there. */
  hasGroups: Schema.Boolean,
  /** Those of which the person has not said yet whom it listens to there. */
  newGroups: Schema.Array(Schema.Struct({ place: Schema.String, name: Schema.String })),
});
export type ShownConnection = typeof ShownConnection.Type;

/** What the person writes to the bot, in a chat with it alone, so that Loft knows which account is theirs. */
export const LinkCode = Schema.Struct({
  code: Schema.String,
  /** In milliseconds since the epoch. */
  expiresAt: Schema.Finite,
  /** Opens the chat with the bot there, with the code already in it, where the service has such an address. */
  url: Schema.NullOr(Schema.String),
});
export type LinkCode = typeof LinkCode.Type;
