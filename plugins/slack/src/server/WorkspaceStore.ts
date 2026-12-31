import { CredentialRef } from "@loft/domain/Credential";
import { ZoneId } from "@loft/domain/Zone";
import type { ConnectionRows } from "@loft/plugin-chat/contract/connectionRows";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { WorkspaceId } from "../Workspace.ts";
import type { Way } from "../Workspace.ts";

const all = {
  id: WorkspaceId,
  teamId: Schema.String,
  appId: Schema.String,
  name: Schema.String,
  /** Its pages in Slack: `https://acme.slack.com/`. */
  url: Schema.String,
  zoneId: ZoneId,
  botToken: CredentialRef,
  hookKey: Schema.String,
  /** Goes up whenever a person has changed something. */
  version: Schema.Int,
  isHeard: Schema.Boolean,
  problem: Schema.NullOr(Schema.String),
  needsPerson: Schema.Boolean,
  tokenProblem: Schema.NullOr(Schema.String),
  createdAt: Schema.Finite,
};
const BySocket = Schema.Struct({ ...all, way: Schema.Literal("socket"), appToken: CredentialRef });
export type BySocket = typeof BySocket.Type;
/** One as the server has it. */
export const StoredWorkspace = Schema.Union([
  BySocket,
  /** The token of a socket that it had before is kept. */
  Schema.Struct({ ...all, way: Schema.Literal("webhook"), appToken: Schema.NullOr(CredentialRef) }),
]);
export type StoredWorkspace = typeof StoredWorkspace.Type;

/** What a person has said of one, and Slack of its bot. */
export interface WrittenWorkspace extends Pick<
  StoredWorkspace,
  "id" | "teamId" | "appId" | "name" | "url" | "zoneId" | "botToken" | "appToken" | "hookKey"
> {
  readonly way: Way;
  /** What requests are signed with, sealed. The one that there is stays without it. */
  readonly secret: Uint8Array | null;
  /** The one that it takes the place of; none of a new one. */
  readonly version: number | null;
}

/** The table `workspaces`: it asks nobody, seals nothing and opens nothing. */
export class WorkspaceStore extends Context.Service<
  WorkspaceStore,
  ConnectionRows & {
    /** The oldest first. One with a socket is heard only while a server has it. */
    readonly list: Effect.Effect<ReadonlyArray<StoredWorkspace>>;
    /** The one whose address ends so, if it is heard there. */
    readonly at: (hookKey: string) => Effect.Effect<StoredWorkspace | undefined>;
    /** Answers with what there is then; nothing if somebody else changed, added or removed it meanwhile. */
    readonly write: (workspace: WrittenWorkspace) => Effect.Effect<StoredWorkspace | undefined>;
    readonly secretOf: (id: WorkspaceId) => Effect.Effect<Uint8Array | undefined>;
    /** Each with the name that it was sealed under. */
    readonly secrets: Effect.Effect<ReadonlyArray<{ readonly name: string; readonly sealed: Uint8Array }>>;
    readonly setTokenProblem: (id: WorkspaceId, problem: string | null) => Effect.Effect<void>;
  }
>()("slack/WorkspaceStore") {}
