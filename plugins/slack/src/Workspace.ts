import { CredentialRef } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import { ZoneId } from "@loft/domain/Zone";
import { ConnectionId } from "@loft/plugin-chat/contract/Chat";
import * as Schema from "effect/Schema";

export const PLUGIN = PluginId.make("slack");

export const WorkspaceId = Schema.String.pipe(Schema.brand("slack/WorkspaceId"));
export type WorkspaceId = typeof WorkspaceId.Type;

/** How Slack is heard: over a connection that Loft opens, or by requests that Slack sends to an address of Loft. */
export const Way = Schema.Literals(["socket", "webhook"]);
export type Way = typeof Way.Type;

/** A workspace of Slack that a bot of Loft is in, as people see it. */
export const Workspace = Schema.Struct({
  id: WorkspaceId,
  /** Slack's ID of it, `T0AC`. */
  teamId: Schema.String,
  name: Schema.String,
  way: Way,
  /** What is begun from there is in this zone. */
  zoneId: ZoneId,
  botToken: CredentialRef,
  /** Only for the socket. */
  appToken: Schema.NullOr(CredentialRef),
  /** Where Slack sends requests: only with a webhook, and while Loft has an address that is reached from outside. */
  address: Schema.NullOr(Schema.String),
  /** What a person has to do something about. */
  problem: Schema.NullOr(Schema.String),
});
export type Workspace = typeof Workspace.Type;

/** An address for a workspace that is still to be added, as Slack asks for it when the app is made there. */
export const Draft = Schema.Struct({ hookKey: Schema.String, address: Schema.NullOr(Schema.String) });
export type Draft = typeof Draft.Type;

/** What chats call it, by which its row in the settings is known too. */
export const connectionOf = ({ teamId }: Pick<Workspace, "teamId">) => ConnectionId.make(`${PLUGIN}:${teamId}`);

export const SaveWorkspace = Schema.Struct({
  /** The one that is changed; a new one without it. */
  id: Schema.NullOr(WorkspaceId),
  zoneId: ZoneId,
  botToken: CredentialRef,
  hears: Schema.Union([
    Schema.TaggedStruct("Socket", { appToken: CredentialRef }),
    Schema.TaggedStruct("Webhook", {
      /** Of the draft, for a new one. */
      hookKey: Schema.NullOr(Schema.String),
      /** What Slack signs its requests with. The one that there is stays without it. */
      signingSecret: Schema.NullOr(Schema.RedactedFromValue(Schema.NonEmptyString)),
    }),
  ]),
});
export type SaveWorkspace = typeof SaveWorkspace.Type;

/** Why it cannot be done, in words for a person. */
export class SlackProblem extends Schema.TaggedError<SlackProblem>()("SlackProblem", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}
